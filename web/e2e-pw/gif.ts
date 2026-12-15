// A minimal animated GIF encoder so specs can make one without fixtures:
// square frames of one colour each, looping. The image data is LZW with
// a clear code before every two pixels, which keeps every code three bits
// long and needs no dictionary.
export function animatedGif(
  size: number,
  colours: [number, number, number][],
): Buffer {
  const palette = Buffer.alloc(12);
  for (const [index, rgb] of colours.slice(0, 4).entries()) {
    palette.set(rgb, index * 3);
  }
  const header = Buffer.alloc(13);
  header.write("GIF89a", 0, "ascii");
  header.writeUInt16LE(size, 6);
  header.writeUInt16LE(size, 8);
  header[10] = 0xf1; // global table of 4 colours
  const loop = Buffer.from([
    0x21,
    0xff,
    0x0b,
    ...Buffer.from("NETSCAPE2.0", "ascii"),
    3,
    1,
    0,
    0,
    0,
  ]);
  const frames = colours.slice(0, 4).map((_, colour) => {
    const control = Buffer.from([0x21, 0xf9, 4, 0, 20, 0, 0, 0]);
    const descriptor = Buffer.alloc(10);
    descriptor[0] = 0x2c;
    descriptor.writeUInt16LE(size, 5);
    descriptor.writeUInt16LE(size, 7);
    return Buffer.concat([control, descriptor, lzw(size * size, colour)]);
  });
  return Buffer.concat([header, palette, loop, ...frames, Buffer.from([0x3b])]);
}

function lzw(pixels: number, colour: number): Buffer {
  const codes: number[] = [];
  for (let pixel = 0; pixel < pixels; pixel += 2) {
    codes.push(4, colour);
    if (pixel + 1 < pixels) codes.push(colour);
  }
  codes.push(5);
  const bytes: number[] = [];
  let bits = 0;
  let count = 0;
  for (const code of codes) {
    bits |= code << count;
    count += 3;
    while (count >= 8) {
      bytes.push(bits & 0xff);
      bits >>= 8;
      count -= 8;
    }
  }
  if (count > 0) bytes.push(bits & 0xff);
  const blocks: number[] = [2];
  for (let at = 0; at < bytes.length; at += 255) {
    const block = bytes.slice(at, at + 255);
    blocks.push(block.length, ...block);
  }
  blocks.push(0);
  return Buffer.from(blocks);
}
