// On a Mac: node scripts/build-mac-app.mjs --arm64 <program> --x64 <program> --out <file.dmg>
// Makes NASC Rooms.app, so a nasc-rooms:// link opens NASC Rooms: the applet in scripts/mac-launcher.applescript,
// compiled by osacompile, takes the link and runs the program beside it in Contents/MacOS, one universal program
// made with lipo from the two that scripts/build-exe.mjs built. Then a .dmg with the app and an Applications shortcut.
// With MAC_SIGN_IDENTITY set (a Developer ID Application certificate in a keychain), it signs the program, the app
// and the .dmg with it, a timestamp and the hardened runtime, then notarizes the .dmg with NOTARY_KEY (a .p8 file),
// NOTARY_KEY_ID and NOTARY_ISSUER, staples it and checks it with Gatekeeper. Without it, it signs ad hoc, for tests
// only: Gatekeeper does not open an ad hoc app downloaded from the internet.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { arm64: { type: 'string' }, x64: { type: 'string' }, out: { type: 'string' } } });
if (!values.arm64 || !values.x64 || !values.out) throw new Error('Use --arm64 <program> --x64 <program> --out <file.dmg>.');
const run = (bin, ...args) => execFileSync(bin, args, { stdio: 'inherit' });
const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, '..', 'package.json'), 'utf8'));
const identity = process.env.MAC_SIGN_IDENTITY;
const notary = ['NOTARY_KEY', 'NOTARY_KEY_ID', 'NOTARY_ISSUER'].map((name) => process.env[name]);
if (identity && !notary.every(Boolean)) throw new Error('MAC_SIGN_IDENTITY is set but NOTARY_KEY, NOTARY_KEY_ID or NOTARY_ISSUER is not, so nothing was signed.');
// Node compiles JavaScript to machine code as it runs, which the hardened runtime allows only with these, so Node's own
// signed binary carries both. An ad hoc signature cannot test without them: macOS does not hold it to the runtime.
const entitlements = ['com.apple.security.cs.allow-jit', 'com.apple.security.cs.allow-unsigned-executable-memory'];

const out = resolve(values.out);
const stage = mkdtempSync(join(tmpdir(), 'nasc-rooms-app-'));
try {
  const volume = join(stage, 'volume');
  const app = join(volume, 'NASC Rooms.app');
  mkdirSync(volume);
  run('/usr/bin/osacompile', '-o', app, join(import.meta.dirname, 'mac-launcher.applescript'));
  const program = join(app, 'Contents', 'MacOS', 'nasc-rooms');
  run('/usr/bin/lipo', '-create', '-output', program, resolve(values.arm64), resolve(values.x64));
  chmodSync(program, 0o755); // a workflow's artifacts lose the mode
  const plist = join(app, 'Contents', 'Info.plist');
  for (const [key, type, value] of [
    ['CFBundleIdentifier', '-string', 'com.archerionlabs.rooms'],
    ['CFBundleName', '-string', 'NASC Rooms'],
    ['CFBundleShortVersionString', '-string', version],
    ['CFBundleVersion', '-string', version],
    ['LSUIElement', '-bool', 'YES'], // no Dock icon or menu bar for a launcher that quits at once
    ['CFBundleURLTypes', '-json', JSON.stringify([{ CFBundleURLName: 'NASC Rooms link', CFBundleURLSchemes: ['nasc-rooms'] }])],
  ]) run('/usr/bin/plutil', '-replace', key, type, value, plist);
  run('/usr/bin/plutil', '-lint', plist);

  const entitled = join(stage, 'entitlements.plist');
  writeFileSync(entitled, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${entitlements.map((e) => `<key>${e}</key><true/>`).join('')}</dict></plist>
`);
  const sign = ['--force', '--options', 'runtime', ...(identity ? ['--timestamp', '--sign', identity] : ['--sign', '-'])];
  run('/usr/bin/codesign', ...sign, '--entitlements', entitled, program); // the program inside first, then the app around it
  run('/usr/bin/codesign', ...sign, app);
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', '--verbose=2', app);

  symlinkSync('/Applications', join(volume, 'Applications'));
  rmSync(out, { force: true });
  run('/usr/bin/hdiutil', 'create', '-volname', 'NASC Rooms', '-srcfolder', volume, '-format', 'UDZO', '-ov', out);
  if (!identity) {
    console.log(`${out}: signed ad hoc, not notarized. Only for tests: Gatekeeper does not open it from a download.`);
  } else {
    run('/usr/bin/codesign', '--force', '--timestamp', '--sign', identity, out);
    const auth = ['--key', notary[0], '--key-id', notary[1], '--issuer', notary[2]];
    const submit = spawnSync('/usr/bin/xcrun', ['notarytool', 'submit', out, '--wait', '--output-format', 'json', ...auth], { encoding: 'utf8' });
    let result = {};
    try {
      result = JSON.parse(submit.stdout); // read whatever the exit status, so a refusal still gets its log below
    } catch {}
    console.log(`Notarization ${result.id}: ${result.status}${submit.stderr ? '\n' + submit.stderr : ''}`);
    if (result.status !== 'Accepted') {
      if (result.id) run('/usr/bin/xcrun', 'notarytool', 'log', result.id, ...auth);
      throw new Error('Apple did not notarize the .dmg: what notarytool said is above.');
    }
    run('/usr/bin/xcrun', 'stapler', 'staple', out);
    run('/usr/bin/xcrun', 'stapler', 'validate', out);
    run('/usr/sbin/spctl', '--assess', '--type', 'open', '--context', 'context:primary-signature', '--verbose=2', out);
    console.log(`${out}: signed, notarized and stapled.`);
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}
