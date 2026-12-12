// After npm ci, run node scripts/build-exe.mjs --node <native Node 26 binary> --out <output file>.
// The target Node supplies both zipFiles and --build-sea. No bundler or extra package is needed.
// On Windows the build removes what --build-sea leaves of Node's signature (scripts/unsign.mjs), so the
// release can sign the result. Leave the source binary signed.
// On macOS the build signs the result ad hoc and checks it before moving it into place.
import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { parseArgs } from 'node:util';
import { withoutSignature } from './unsign.mjs';

const { values } = parseArgs({ options: { node: { type: 'string' }, out: { type: 'string' } } });
if (!values.node || !values.out) throw new Error('Use --node <Node 26 binary> --out <output file>.');
const node = realpathSync(values.node);
const out = resolve(values.out);
if (node !== realpathSync(process.execPath)) {
  execFileSync(node, [import.meta.filename, '--node', node, '--out', out], { stdio: 'inherit' });
} else {
  const { zipFiles } = await import('node:zlib');
  if (process.versions.node.split('.')[0] !== '26' || !zipFiles) throw new Error('Use a Node 26 binary with ZIP and SEA VFS support, such as 26.15.0.');
  if (existsSync(out) && realpathSync(out) === node) throw new Error('Choose an output separate from Node.');
  const root = resolve(import.meta.dirname, '..');
  const files = [];
  function collect(dir) {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const name = dir + '/' + entry.name;
      if (entry.isFile()) files.push([join(root, name), name]);
      else if (entry.isDirectory() && entry.name !== 'node_modules') collect(name);
    }
  }
  for (const dir of ['src', 'hook', 'public']) collect(dir);
  files.push([join(root, 'package.json'), 'package.json']);
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json')));
  for (const [dir, pkg] of Object.entries(lock.packages)) {
    if (!dir) continue;
    if (JSON.parse(readFileSync(join(root, dir, 'package.json'))).version !== pkg.version) throw new Error('Run npm ci to install the locked version of ' + dir);
    collect(dir);
  }
  mkdirSync(dirname(out), { recursive: true });
  const stage = mkdtempSync(join(dirname(out), '.nasc-rooms-build-'));
  try {
    const archive = join(stage, 'assets.zip');
    await pipeline(zipFiles(files), createWriteStream(archive));
    const output = join(stage, process.platform === 'win32' ? 'program.exe' : 'program');
    const config = join(stage, 'sea.json');
    writeFileSync(config, JSON.stringify({
      main: join(import.meta.dirname, 'sea-main.mjs'), mainFormat: 'module', output,
      useVfs: true, vfsArchive: archive, execArgvExtension: 'none', disableExperimentalSEAWarning: true,
    }));
    execFileSync(node, ['--build-sea', config], { stdio: 'inherit' });
    if (process.platform === 'darwin') {
      execFileSync('/usr/bin/codesign', ['--force', '--sign', '-', output], { stdio: 'inherit' });
      execFileSync('/usr/bin/codesign', ['--verify', '--strict', output], { stdio: 'inherit' });
    }
    if (process.platform === 'win32') writeFileSync(output, withoutSignature(readFileSync(output)));
    renameSync(output, out);
    console.log(`${basename(out)}: ${statSync(out).size} bytes`);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}
