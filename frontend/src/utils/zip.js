// A store-only (uncompressed) zip, so a set of documents is one browser download. PDFs and photos are already
// compressed. ponytail: no zip64 (4 GB / 65535 files) and the whole set sits in memory; fine for one job's documents.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// Little-endian record: [byteWidth, value] pairs.
function record(...fields) {
  const out = new Uint8Array(fields.reduce((n, [width]) => n + width, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [width, value] of fields) {
    if (width === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += width;
  }
  return out;
}

/** `entries`: [{ name, ext, blob }]. Characters Windows refuses are replaced and a repeated name gets " (2)". */
export async function zipBlob(entries) {
  const encoder = new TextEncoder();
  const used = new Set();
  const body = [];
  const directory = [];
  let offset = 0;
  for (const { name, ext, blob } of entries) {
    const base = name.replace(/[/\\:*?"<>|]/g, '-');
    let file = `${base}.${ext}`;
    for (let n = 2; used.has(file.toLowerCase()); n += 1) file = `${base} (${n}).${ext}`;
    used.add(file.toLowerCase());
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const path = encoder.encode(file);
    // version 20, flag 0x0800 = UTF-8 name (Thai), method 0 = stored, date 1980-01-01.
    const common = [[2, 20], [2, 0x0800], [2, 0], [2, 0], [2, 0x21], [4, crc32(bytes)], [4, bytes.length], [4, bytes.length], [2, path.length], [2, 0]];
    const local = record([4, 0x04034b50], ...common);
    body.push(local, path, bytes);
    directory.push(record([4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]), path);
    offset += local.length + path.length + bytes.length;
  }
  const size = directory.reduce((n, part) => n + part.length, 0);
  const end = record([4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, size], [4, offset], [2, 0]);
  return new Blob([...body, ...directory, end], { type: 'application/zip' });
}
