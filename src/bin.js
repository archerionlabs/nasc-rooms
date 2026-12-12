#!/usr/bin/env node
// The nasc-rooms command as npm installs it. Node loads every import of a module before its first line runs, so on
// an older Node, cli.js could fail on one of them before saying why. This file imports nothing: it checks the
// version first, then loads the command.
const node = process.versions.node;
if (Number(node.split('.')[0]) < 22) {
  console.error(`NASC Rooms needs Node 22 or newer. This is Node ${node}. To update: https://github.com/archerionlabs/nasc-rooms#installing-on-other-shells-and-systems`);
  process.exit(1);
}
import('./cli.js');
