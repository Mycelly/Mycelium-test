// RFC 8484 helpers. Only the question name is read; nothing else from the query is kept.

export function b64urlDecode(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
    return Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
}

export interface Question {
  name: string;
  /** -1 if the message ends before the type. */
  type: number;
  cls: number;
  /** Offset just after the question section. */
  end: number;
}

/** First question, name lowercase without trailing dot. null if the message is not a plain DNS query. */
export function parseQuestion(msg: Uint8Array): Question | null {
  if (msg.length < 17) return null;
  if (((msg[4] << 8) | msg[5]) < 1) return null;
  const labels: string[] = [];
  let i = 12;
  for (;;) {
    if (i >= msg.length) return null;
    const len = msg[i++];
    if (len === 0) break;
    if (len > 63 || i + len > msg.length) return null;
    labels.push(String.fromCharCode(...msg.subarray(i, i + len)).toLowerCase());
    i += len;
  }
  const name = labels.join('.');
  if (!name || name.length > 253 || !/^[a-z0-9_.-]+$/.test(name)) return null;
  const full = i + 4 <= msg.length;
  return { name, type: full ? (msg[i] << 8) | msg[i + 1] : -1, cls: full ? (msg[i + 2] << 8) | msg[i + 3] : -1, end: full ? i + 4 : i };
}

export const questionName = (msg: Uint8Array): string | null => parseQuestion(msg)?.name ?? null;

/** A standard query (QR=0, opcode 0) with one IN question we can answer ourselves. */
export function canAnswer(msg: Uint8Array, q: Question): boolean {
  return (msg[2] & 0xf8) === 0 && ((msg[4] << 8) | msg[5]) === 1 && q.cls === 1 && q.type > 0;
}

/** TTL of blocked answers, including the negative-answer time in their SOA, so Undo or Allow applies within seconds. */
export const BLOCK_TTL = 2;
/** Longest TTL in answers for tracker domains (SOA minimum included), so a block or unblock reaches the phone within seconds. */
export const TRACKER_TTL = 2;
const A = 1;
const SOA = 6;
const AAAA = 28;
const OPT = 41;

/** Offset just after a name (labels ending in 0 or in a compression pointer), or -1. Pointers are not followed. */
function skipName(m: Uint8Array, i: number): number {
  for (let labels = 0; labels < 128; labels++) {
    if (i >= m.length) return -1;
    const len = m[i];
    if (len === 0) return i + 1;
    if ((len & 0xc0) === 0xc0) return i + 2 <= m.length ? i + 2 : -1;
    if (len > 63) return -1;
    i += 1 + len;
  }
  return -1;
}

/**
 * Copy of a DNS response with every record TTL in answer, authority and additional capped at `max`. The OPT
 * record's TTL field (extended rcode, version, DO flag) is left alone. Names are skipped, never rewritten, so
 * compression pointers stay valid. `minTtl`: lowest TTL after capping (null: no records). null if not a complete response.
 */
export function capTtls(msg: Uint8Array, max: number): { msg: Uint8Array<ArrayBuffer>; minTtl: number | null } | null {
  if (msg.length < 12 || !(msg[2] & 0x80)) return null;
  const u16 = (at: number) => (msg[at] << 8) | msg[at + 1];
  let i = 12;
  for (let n = u16(4); n > 0; n--) {
    i = skipName(msg, i);
    if (i < 0 || i + 4 > msg.length) return null;
    i += 4;
  }
  const ttlAt: number[] = [];
  for (let n = u16(6) + u16(8) + u16(10); n > 0; n--) {
    i = skipName(msg, i);
    if (i < 0 || i + 10 > msg.length) return null;
    const type = u16(i);
    const len = u16(i + 8);
    if (type !== OPT) ttlAt.push(i + 4);
    i += 10 + len;
    if (i > msg.length) return null;
    // SOA MINIMUM (last field) is the negative-answer TTL: capped too.
    if (type === SOA && len >= 22) ttlAt.push(i - 4);
  }
  if (i !== msg.length) return null;
  const out = new Uint8Array(msg);
  const view = new DataView(out.buffer);
  let minTtl: number | null = null;
  for (const at of ttlAt) {
    const ttl = Math.min(view.getUint32(at), max);
    view.setUint32(at, ttl);
    minTtl = minTtl === null ? ttl : Math.min(minTtl, ttl);
  }
  return { msg: out, minTtl };
}

const CNAME = 5;

/**
 * Tracker answers without their CNAME chain: the records of the asked type, renamed to the question name (a
 * pointer), TTL = lowest in the chain; authority dropped, OPT kept. Otherwise the phone learns the target (for
 * graph.facebook.com: star.fallback.c10r.facebook.com), asks for it directly and gets past Block and Undo.
 * null (pass the message on as is) when there is no CNAME, nothing of the asked type, or the message is odd.
 */
export function flattenCname(msg: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (msg.length < 12 || !(msg[2] & 0x80) || (msg[3] & 15) !== 0) return null;
  const u16 = (at: number) => (msg[at] << 8) | msg[at + 1];
  if (u16(4) !== 1) return null;
  let i = skipName(msg, 12);
  if (i < 0 || i + 4 > msg.length) return null;
  const qtype = u16(i);
  i += 4;
  const qEnd = i;
  const view = new DataView(msg.buffer, msg.byteOffset, msg.byteLength);
  const keep: number[][] = [];
  const opt: number[][] = [];
  let cname = false;
  let ttl = Infinity;
  const an = u16(6);
  for (let n = 0; n < an + u16(8) + u16(10); n++) {
    const start = i;
    i = skipName(msg, i);
    if (i < 0 || i + 10 > msg.length) return null;
    const type = u16(i);
    const len = u16(i + 8);
    const end = i + 10 + len;
    if (end > msg.length) return null;
    if (n < an) {
      if (type === CNAME) cname = true;
      else if (type !== qtype) return null; // e.g. DNAME or RRSIG: leave it alone
      ttl = Math.min(ttl, view.getUint32(i + 4));
      if (type === qtype) keep.push([...msg.subarray(i, i + 4), 0, 0, 0, 0, ...msg.subarray(i + 8, end)]);
    } else if (n >= an + u16(8) && type === OPT) {
      opt.push([...msg.subarray(start, end)]);
    }
    i = end;
  }
  if (i !== msg.length || !cname || !keep.length) return null;
  const t = [(ttl >>> 24) & 255, (ttl >>> 16) & 255, (ttl >>> 8) & 255, ttl & 255];
  const header = [msg[0], msg[1], msg[2], msg[3], 0, 1, keep.length >> 8, keep.length & 255, 0, 0, opt.length >> 8, opt.length & 255];
  const records = keep.flatMap((r) => [0xc0, 0x0c, ...r.slice(0, 4), ...t, ...r.slice(8)]);
  return new Uint8Array([...header, ...msg.subarray(12, qEnd), ...records, ...opt.flat()]);
}

/**
 * Blocked answer: A -> 0.0.0.0, AAAA -> ::, every other type (HTTPS, SVCB, ...) -> NOERROR with no records and an
 * SOA whose TTL and minimum are BLOCK_TTL. Measured on an iPhone (iOS 26): 0.0.0.0 is the fastest to undo (iOS asks
 * again ~20 s after a failed connection, any TTL); "no records" for A/AAAA, or TTL 0, kept it refused 45 s+. No IP hints
 * leak through an HTTPS record. Keeps the query id, question and RD flag.
 */
export function blockedAnswer(msg: Uint8Array, q: Question): Uint8Array<ArrayBuffer> {
  const size = q.type === A ? 4 : q.type === AAAA ? 16 : 0;
  const ttl = [(BLOCK_TTL >>> 24) & 255, (BLOCK_TTL >>> 16) & 255, (BLOCK_TTL >>> 8) & 255, BLOCK_TTL & 255];
  if (size) return reply(msg, q, 0, [0xc0, 0x0c, q.type >> 8, q.type & 255, 0, 1, ...ttl, 0, size, ...new Array<number>(size).fill(0)]);
  // SOA at the question name: root mname and rname, serial 1, refresh/retry/expire/minimum = BLOCK_TTL.
  const soa = [0, 0, 0, 0, 0, 1, ...ttl, ...ttl, ...ttl, ...ttl];
  return reply(msg, q, 0, [], [0xc0, 0x0c, 0, SOA, 0, 1, ...ttl, 0, soa.length, ...soa]);
}

/** SERVFAIL for a query we could not get an answer for (RFC 8484: still HTTP 200). */
export const servfail = (msg: Uint8Array, q: Question): Uint8Array<ArrayBuffer> => reply(msg, q, 2, []);

/** Same id, question and RD flag; at most one answer and one authority record; OPT echoed if the query had one. */
function reply(msg: Uint8Array, q: Question, rcode: number, answer: number[], authority: number[] = []): Uint8Array<ArrayBuffer> {
  const hadOpt = ((msg[10] << 8) | msg[11]) > 0;
  const header = [msg[0], msg[1], 0x80 | (msg[2] & 0x01), 0x80 | rcode, 0, 1, 0, answer.length ? 1 : 0, 0, authority.length ? 1 : 0, 0, hadOpt ? 1 : 0];
  const opt = hadOpt ? [0, 0, 41, 0x10, 0x00, 0, 0, 0, 0, 0, 0] : [];
  return new Uint8Array([...header, ...msg.subarray(12, q.end), ...answer, ...authority, ...opt]);
}
