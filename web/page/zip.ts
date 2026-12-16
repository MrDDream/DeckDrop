// Archive ZIP sans compression, pour télécharger un dossier de la démo.

const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});
const crc32 = (data: Uint8Array) => ~data.reduce((c, byte) => table[(c ^ byte) & 0xff]! ^ (c >>> 8), -1) >>> 0;

/** Suite de nombres petit-boutistes : [taille en octets, valeur]. */
function fields(...list: [2 | 4, number][]) {
  const out = new DataView(new ArrayBuffer(list.reduce((n, [size]) => n + size, 0)));
  let at = 0;
  for (const [size, value] of list) {
    if (size === 2) out.setUint16(at, value, true);
    else out.setUint32(at, value, true);
    at += size;
  }
  return out.buffer;
}

export async function zip(files: [string, Blob][]): Promise<Blob> {
  const parts: BlobPart[] = [];
  const index: BlobPart[] = [];
  let [at, indexSize] = [0, 0];
  for (const [path, data] of files) {
    const name = new TextEncoder().encode(path);
    const crc = crc32(new Uint8Array(await data.arrayBuffer()));
    // Version, noms en UTF-8, sans compression, heure, date (1er janvier 2026), sommes et tailles.
    const common: [2 | 4, number][] = [[2, 20], [2, 0x800], [2, 0], [2, 0], [2, 0x5c21], [4, crc], [4, data.size], [4, data.size], [2, name.length]];
    parts.push(fields([4, 0x04034b50], ...common, [2, 0]), name, data);
    index.push(fields([4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [2, 0], [4, 0], [4, at]), name);
    at += 30 + name.length + data.size;
    indexSize += 46 + name.length;
  }
  return new Blob([...parts, ...index, fields([4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, indexSize], [4, at], [2, 0])], { type: "application/zip" });
}
