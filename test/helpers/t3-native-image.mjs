import { CHIPS, chipHere } from '../../lib/mac-chips.mjs';

// The chip of a Mac's program, or null for a Windows one.
const here = process.platform === 'darwin' ? chipHere() : null;

// Inert headers and a single read-only data section. Never run an image.
export function image(manifest, chip = here) {
  if (chip) return macImage(manifest, chip);
  const data = Buffer.from(manifest);
  const bytes = Buffer.alloc(512 + data.length);
  bytes.write('MZ');
  bytes.writeUInt32LE(128, 60);
  bytes.write('PE\0\0', 128);
  bytes.writeUInt16LE(0x8664, 132);
  bytes.writeUInt16LE(1, 134);
  bytes.writeUInt16LE(240, 148);
  bytes.writeUInt16LE(2, 150);
  bytes.writeUInt16LE(0x20b, 152);
  bytes.writeUInt16LE(3, 220);
  bytes.write('.rdata', 392);
  bytes.writeUInt32LE(data.length, 400);
  bytes.writeUInt32LE(data.length, 408);
  bytes.writeUInt32LE(512, 412);
  bytes.writeUInt32LE(0x40000040, 428);
  data.copy(bytes, 512);
  return bytes;
}

// What signing does to an image. On a Mac it takes the place of the linker's own signature, which names nobody.
export function signed(built, chip = here) {
  if (chip) return macImage(built.subarray(512, built.readUInt32LE(264)), chip, 'signature');
  const padded = Buffer.alloc(Math.ceil(built.length / 8) * 8);
  built.copy(padded);
  padded.writeUInt32LE(padded.length, 128 + 168);
  padded.writeUInt32LE(9, 128 + 172);
  return Buffer.concat([padded, Buffer.from('signature')]);
}

// One __TEXT segment with one section, then __LINKEDIT with the signature alone.
function macImage(manifest, chip, publisher = '') {
  const data = Buffer.from(manifest), head = Buffer.alloc(512), blob = Buffer.alloc(28);
  [0xfeedfacf, CHIPS[chip].cpu, 0, 2, 3, 152 + 72 + 16].forEach((word, i) => head.writeUInt32LE(word, i * 4));
  const segment = (at, name, size, sections, from, length, may) => {
    head.writeUInt32LE(0x19, at); head.writeUInt32LE(size, at + 4); head.write(name, at + 8);
    head.writeBigUInt64LE(BigInt(length), at + 32); head.writeBigUInt64LE(BigInt(from), at + 40); head.writeBigUInt64LE(BigInt(length), at + 48);
    head.writeUInt32LE(may, at + 56); head.writeUInt32LE(may, at + 60); head.writeUInt32LE(sections, at + 64);
  };
  const end = 512 + data.length;
  [0xfade0cc0, 28 + publisher.length, 1, 0x10000, 20, 0xfade0b01, 8 + publisher.length].forEach((word, i) => blob.writeUInt32BE(word, i * 4));
  const signature = Buffer.concat([blob, Buffer.from(publisher)]);
  segment(32, '__TEXT', 152, 1, 0, end, 5);
  head.write('__const', 104); head.write('__TEXT', 120);
  head.writeBigUInt64LE(BigInt(data.length), 144); head.writeUInt32LE(512, 152);
  segment(184, '__LINKEDIT', 72, 0, end, signature.length, 1);
  [0x1d, 16, end, signature.length].forEach((word, i) => head.writeUInt32LE(word, 256 + i * 4));
  // The linker's place for it is where signing keeps it: right behind the last data.
  return Buffer.concat([head, data, signature]);
}
