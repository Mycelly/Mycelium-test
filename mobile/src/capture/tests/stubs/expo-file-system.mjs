// In-memory stand-in for expo-file-system's File / Paths (only what the capture code uses).
export const files = new Map();

export const Paths = { document: { uri: 'file:///doc/' } };

export class File {
  constructor(dir, name) {
    this.uri = `${dir.uri ?? dir}${name}`;
  }
  get exists() {
    return files.has(this.uri);
  }
  create() {
    if (files.has(this.uri)) throw new Error('exists');
    files.set(this.uri, '');
  }
  delete() {
    if (!files.delete(this.uri)) throw new Error('missing');
  }
  write(content) {
    files.set(this.uri, String(content));
  }
  async text() {
    if (!files.has(this.uri)) throw new Error('missing');
    return files.get(this.uri);
  }
}
