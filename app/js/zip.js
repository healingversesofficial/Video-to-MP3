// Puts files into one uncompressed .zip (audio does not shrink further).

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});

async function crc32(blob) {
  let crc = 0xffffffff;
  const STEP = 8 * 1024 * 1024;
  for (let at = 0; at < blob.size; at += STEP) {
    for (const byte of new Uint8Array(await blob.slice(at, at + STEP).arrayBuffer())) {
      crc = TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function header(length, fields) {
  const bytes = new Uint8Array(length);
  const view = new DataView(bytes.buffer);
  for (const [offset, size, value] of fields) {
    if (size === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
  }
  return bytes;
}

export function uniqueNames(names) {
  const used = new Set();
  return names.map((name) => {
    const dot = name.lastIndexOf('.');
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${name.slice(0, dot)} (${n})${name.slice(dot)}`;
    used.add(candidate.toLowerCase());
    return candidate;
  });
}

// `files` is [{ name, blob }].
export async function makeZip(files, now = new Date()) {
  if (files.reduce((sum, f) => sum + f.blob.size + 1024, 0) > 0xffffffff) throw new RangeError('zip over 4 GB');
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const names = uniqueNames(files.map((f) => f.name)).map((n) => new TextEncoder().encode(n));
  const UTF8 = 0x0800;
  const body = [];
  const directory = [];
  let offset = 0;

  for (const [i, { blob }] of files.entries()) {
    const name = names[i];
    const crc = await crc32(blob);
    body.push(header(30, [
      [0, 4, 0x04034b50], [4, 2, 20], [6, 2, UTF8], [10, 2, time], [12, 2, date],
      [14, 4, crc], [18, 4, blob.size], [22, 4, blob.size], [26, 2, name.length],
    ]), name, blob);
    directory.push(header(46, [
      [0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [8, 2, UTF8], [12, 2, time], [14, 2, date],
      [16, 4, crc], [20, 4, blob.size], [24, 4, blob.size], [28, 2, name.length], [42, 4, offset],
    ]), name);
    offset += 30 + name.length + blob.size;
  }

  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const end = header(22, [
    [0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, directorySize], [16, 4, offset],
  ]);
  return new Blob([...body, ...directory, end], { type: 'application/zip' });
}
