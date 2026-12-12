// Node's Windows binary is signed, and --build-sea leaves that signature behind in a broken state: its bytes
// stay at the end of the file, and the header still points to where they were, which is now inside the
// section --build-sea added. Windows reads such a file as unsigned, and a signing tool refuses it.
// This takes a Windows program's bytes and returns them with no signature: the header's entry cleared and
// the old signature's bytes dropped from the end.
export function withoutSignature(program) {
  const pe = program.readUInt32LE(0x3c);
  if (program.readUInt32LE(pe) !== 0x4550) throw new Error('Not a Windows program.');
  const optional = pe + 24;
  // The certificate table is the fifth data directory, after 96 bytes of header in a 32-bit program and 112 in a 64-bit one.
  const entry = optional + (program.readUInt16LE(optional) === 0x20b ? 112 : 96) + 4 * 8;
  const size = program.readUInt32LE(entry + 4);
  if (!size) return program;
  const sections = program.readUInt16LE(pe + 6), first = optional + program.readUInt16LE(pe + 20);
  let end = 0;
  for (let i = 0; i < sections; i++) end = Math.max(end, program.readUInt32LE(first + i * 40 + 20) + program.readUInt32LE(first + i * 40 + 16));
  // Anything else after the last section is not a signature this knows how to remove.
  if (program.length - end !== size) throw new Error('The signature is not the last ' + size + ' bytes of the program.');
  const bare = Buffer.from(program.subarray(0, end));
  bare.writeUInt32LE(0, entry);
  bare.writeUInt32LE(0, entry + 4);
  return bare;
}
