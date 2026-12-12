// The executable loads its hooks without loading the CLI or the server.
import { dirname, isAbsolute } from 'node:path';

if (process.argv[2] === 'hook') {
  const file = process.argv[3];
  if (!file || !isAbsolute(file)) throw new Error('A room hook needs its full state path.');
  process.env.NASC_ROOMS_HOME = dirname(file);
  const { runHook } = await import('./hook/hook.mjs');
  process.exit(await runHook(process.argv.slice(4), ['hook', file]));
} else {
  await import('./src/cli.js');
}
