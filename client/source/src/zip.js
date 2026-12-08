// A .zip file made in the browser, with no library: the files are "stored" (not compressed), which is
// enough for two small text files. Windows, macOS and the Arduino IDE all open it.
// The layout is the standard one (PKWARE APPNOTE): for each file a 30-byte local header, its name and
// its bytes; then a 46-byte central directory entry for each file; then one 22-byte end record.

// the CRC-32 check every zip entry carries (the usual table: one value for each of the 256 byte values)
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// files: [{ name: 'folder/file.ino', text: '...' }]; date: when the files were made (for the file list)
export function makeZip(files, date = new Date()) {
  const enc = new TextEncoder();
  // the date and time in the old MS-DOS form zip files use (2-second steps, years from 1980)
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
  const dosDate = ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const UTF8_NAMES = 0x0800;   // flag: the names are UTF-8
  const parts = [], central = [];
  let offset = 0;

  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);        // "PK\3\4": a local file header
    local.setUint16(4, 20, true);                // version needed to open it (2.0)
    local.setUint16(6, UTF8_NAMES, true);
    local.setUint16(8, 0, true);                 // method 0: stored, not compressed
    local.setUint16(10, dosTime, true);
    local.setUint16(12, dosDate, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, data.length, true);      // size in the zip
    local.setUint32(22, data.length, true);      // size unpacked (the same: stored)
    local.setUint16(26, name.length, true);
    local.setUint16(28, 0, true);                // no extra field
    parts.push(local, name, data);

    const cen = new DataView(new ArrayBuffer(46));
    cen.setUint32(0, 0x02014b50, true);          // "PK\1\2": a central directory entry
    cen.setUint16(4, 20, true);                  // made by version 2.0
    cen.setUint16(6, 20, true);                  // version needed
    cen.setUint16(8, UTF8_NAMES, true);
    cen.setUint16(10, 0, true);                  // stored
    cen.setUint16(12, dosTime, true);
    cen.setUint16(14, dosDate, true);
    cen.setUint32(16, crc, true);
    cen.setUint32(20, data.length, true);
    cen.setUint32(24, data.length, true);
    cen.setUint16(28, name.length, true);
    // 30: extra field length, 32: comment length, 34: disk, 36: internal and 38: external attributes, all 0
    cen.setUint32(42, offset, true);             // where this file's local header starts
    central.push(cen, name);
    offset += 30 + name.length + data.length;
  }

  const centralSize = central.reduce((s, p) => s + p.byteLength, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);            // "PK\5\6": the end record
  end.setUint16(8, files.length, true);          // entries on this disk
  end.setUint16(10, files.length, true);         // entries in all
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);               // where the central directory starts
  return new Blob([...parts, ...central, end], { type: 'application/zip' });
}
