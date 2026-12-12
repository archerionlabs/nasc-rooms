import { isSea } from 'node:sea';
import { OFFICIAL } from './rooms.js';

export const singleProgram = isSea();

const shellPath = (p) => p.replace(/["\\$`]/g, '\\$&');
const powershellPath = (p) => p.replaceAll("'", "''");

// A settings entry or its JSON on disk, including one left by the other installation.
export function ownsHook(entry, hook) {
  const text = typeof entry === 'string' ? entry : JSON.stringify(entry);
  return text.includes('.nasc-rooms/hook.mjs') || [hook, shellPath(hook), powershellPath(hook)].some((path) =>
    text.includes(path) || text.includes(JSON.stringify(path).slice(1, -1)));
}

// The hook file also names the state folder. Keeping its full path in either command
// lets undo recognize hooks written by either installation, even after an update.
export function commands({ single, executable, cli, hook, platform }) {
  const windows = platform === 'win32';
  const path = (p) => windows ? p.replaceAll('\\', '/') : p;
  const hookArgs = single ? ['hook', hook] : [hook];
  const quoted = (p, powershell) => {
    if (!single) return `"${path(p)}"`;
    const value = path(p);
    if (powershell) return "'" + powershellPath(value) + "'";
    return '"' + shellPath(value) + '"';
  };
  function hookCommand(mode, powershell = false) {
    const prefix = powershell ? '& ' : '';
    return `${prefix}${quoted(executable, powershell)} ${single ? 'hook ' : ''}${quoted(hook, powershell)} ${mode}`;
  }
  const installer = windows ? `irm ${OFFICIAL}/install.ps1 | iex` : `curl -fsSL ${OFFICIAL}/install.sh | sh`;
  return {
    cliArgs: single ? [] : [cli], hookArgs, hookCommand,
    command: windows && !single ? 'nasc-rooms.cmd' : 'nasc-rooms',
    update: single ? installer : `${windows ? 'npm.cmd' : 'npm'} i -g nasc-rooms`,
  };
}
