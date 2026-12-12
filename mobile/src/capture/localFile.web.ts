// Web test mode only: expo-file-system has no web version, so the files go to localStorage.
const key = (name: string) => `mycelium.${name}`;

export async function readLocal(name: string): Promise<string | null> {
  return globalThis.localStorage?.getItem(key(name)) ?? null;
}

export function writeLocal(name: string, text: string) {
  globalThis.localStorage?.setItem(key(name), text);
}

export function deleteLocal(name: string) {
  globalThis.localStorage?.removeItem(key(name));
}
