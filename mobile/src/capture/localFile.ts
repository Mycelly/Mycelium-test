// Native: small JSON files in the app's documents folder on this phone. Web test mode uses localFile.web.ts.
import { File, Paths } from 'expo-file-system';

const file = (name: string) => new File(Paths.document, `${name}.json`);

export async function readLocal(name: string): Promise<string | null> {
  const f = file(name);
  return f.exists ? f.text() : null;
}

export function writeLocal(name: string, text: string) {
  const f = file(name);
  if (!f.exists) f.create();
  f.write(text);
}

export function deleteLocal(name: string) {
  const f = file(name);
  if (f.exists) f.delete();
}
