import { realpathSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
export function external(file: string) {
  const root = realpathSync(fileURLToPath(new URL('../../../', import.meta.url)));
  const dir = realpathSync(dirname(resolve(file)));
  if (dir === root || dir.startsWith(root + '/'))
    throw Error('Choose an existing directory outside this checkout');
  return resolve(file);
}
