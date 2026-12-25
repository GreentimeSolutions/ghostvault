// Pure-JS PNG codec for bit-exact steganography. No <canvas> is used for PNG output or PNG decoding,
// so RGB least-significant bits survive untouched across Android Chrome, Samsung Internet, iOS Safari and desktop.

export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function pipeBytes(bytes, stream) {
  const blob = new Blob([bytes]);
  const out = await new Response(blob.stream().pipeThrough(stream)).arrayBuffer();
  return new Uint8Array(out);
}

export async function zlibCompress(bytes) {
  return pipeBytes(bytes, new CompressionStream("deflate"));
}
export async function zlibDecompress(bytes) {
  return pipeBytes(bytes, new DecompressionStream("deflate"));
}

function chunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

// Encode RGBA pixels (length = w*h*4) as an 8-bit truecolor RGB PNG (color type 2), filter 0,
// with only IHDR, IDAT, IEND. Alpha is ignored (callers flatten transparency onto opaque first).
export async function encodePngRgb(rgba, width, height) {
  const stride = width * 3;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const s = (y * width + x) * 4;
      const d = rowStart + 1 + x * 3;
      raw[d] = rgba[s];
      raw[d + 1] = rgba[s + 1];
      raw[d + 2] = rgba[s + 2];
    }
  }
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width, false);
  dv.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // color type RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = await zlibCompress(raw);
  const parts = [new Uint8Array(PNG_SIGNATURE), chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { out.set(p, off); off += p.length; }
  return out;
}

export function isPng(bytes) {
  if (!bytes || bytes.length < 8) return false;
  return PNG_SIGNATURE.every((b, i) => bytes[i] === b);
}
export function isJpeg(bytes) {
  return !!bytes && bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}
export function isWebp(bytes) {
  return !!bytes && bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
}

export function listChunks(bytes) {
  const chunks = [];
  let i = 8;
  while (i + 8 <= bytes.length) {
    const len = new DataView(bytes.buffer, bytes.byteOffset + i, 4).getUint32(0, false);
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    chunks.push({ type, length: len, offset: i });
    i += 12 + len;
    if (type === "IEND") break;
  }
  return { chunks, end: i };
}

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export class PngError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

// Decode a PNG into RGBA pixels. Supports bit depth 8 (and palette depths 1/2/4/8), color types
// 0, 2, 3, 4, 6, all filters 0..4, non-interlaced. Returns { width, height, rgba, colorType, bitDepth }.
export async function decodePng(bytes) {
  if (!isPng(bytes)) throw new PngError("Not a PNG file.", "not_png");
  let width = 0, height = 0, bitDepth = 0, colorType = 0, interlace = 0;
  let palette = null, trns = null;
  const idats = [];
  let i = 8;
  let sawIend = false;
  const dvAll = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  while (i + 8 <= bytes.length) {
    const len = dvAll.getUint32(i, false);
    if (i + 12 + len > bytes.length) throw new PngError("PNG is truncated.", "truncated");
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    const data = bytes.subarray(i + 8, i + 8 + len);
    if (type === "IHDR") {
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      width = dv.getUint32(0, false);
      height = dv.getUint32(4, false);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "PLTE") palette = data;
    else if (type === "tRNS") trns = data;
    else if (type === "IDAT") idats.push(data);
    else if (type === "IEND") { sawIend = true; break; }
    i += 12 + len;
  }
  if (!width || !height || !idats.length) throw new PngError("PNG is missing image data.", "bad_png");
  if (interlace !== 0) throw new PngError("Interlaced PNGs are not supported.", "unsupported");
  if (width * height > 80_000_000) throw new PngError("Image is too large to read.", "too_large");
  const channelsByType = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
  const channels = channelsByType[colorType];
  if (!channels) throw new PngError("Unsupported PNG color type.", "unsupported");
  if (colorType === 3 ? ![1, 2, 4, 8].includes(bitDepth) : bitDepth !== 8) {
    throw new PngError("Unsupported PNG bit depth " + bitDepth + ".", "unsupported");
  }
  if (colorType === 3 && !palette) throw new PngError("Palette PNG is missing its palette.", "bad_png");

  const idatLen = idats.reduce((n, d) => n + d.length, 0);
  const idat = new Uint8Array(idatLen);
  let o = 0;
  for (const d of idats) { idat.set(d, o); o += d.length; }
  let raw;
  try { raw = await zlibDecompress(idat); } catch { throw new PngError("PNG image data could not be decompressed.", "bad_png"); }

  const bitsPerPixel = channels * bitDepth;
  const rowBytes = Math.ceil((width * bitsPerPixel) / 8);
  const bpp = Math.max(1, Math.ceil(bitsPerPixel / 8));
  if (raw.length < (rowBytes + 1) * height) throw new PngError("PNG pixel data is incomplete.", "truncated");

  const px = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (rowBytes + 1)];
    const src = y * (rowBytes + 1) + 1;
    const dst = y * rowBytes;
    const up = dst - rowBytes;
    for (let x = 0; x < rowBytes; x++) {
      const v = raw[src + x];
      const a = x >= bpp ? px[dst + x - bpp] : 0;
      const b = y > 0 ? px[up + x] : 0;
      const c = y > 0 && x >= bpp ? px[up + x - bpp] : 0;
      let out;
      switch (filter) {
        case 0: out = v; break;
        case 1: out = v + a; break;
        case 2: out = v + b; break;
        case 3: out = v + ((a + b) >> 1); break;
        case 4: out = v + paeth(a, b, c); break;
        default: throw new PngError("Unknown PNG filter " + filter + ".", "bad_png");
      }
      px[dst + x] = out & 0xff;
    }
  }

  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = (y * width + x) * 4;
      const row = y * rowBytes;
      if (colorType === 2) {
        const s = row + x * 3;
        rgba[d] = px[s]; rgba[d + 1] = px[s + 1]; rgba[d + 2] = px[s + 2]; rgba[d + 3] = 255;
      } else if (colorType === 6) {
        const s = row + x * 4;
        rgba[d] = px[s]; rgba[d + 1] = px[s + 1]; rgba[d + 2] = px[s + 2]; rgba[d + 3] = px[s + 3];
      } else if (colorType === 0) {
        const g = px[row + x];
        rgba[d] = g; rgba[d + 1] = g; rgba[d + 2] = g; rgba[d + 3] = 255;
      } else if (colorType === 4) {
        const s = row + x * 2;
        rgba[d] = px[s]; rgba[d + 1] = px[s]; rgba[d + 2] = px[s]; rgba[d + 3] = px[s + 1];
      } else if (colorType === 3) {
        let idx;
        if (bitDepth === 8) idx = px[row + x];
        else {
          const bitPos = x * bitDepth;
          const byte = px[row + (bitPos >> 3)];
          idx = (byte >> (8 - bitDepth - (bitPos & 7))) & ((1 << bitDepth) - 1);
        }
        rgba[d] = palette[idx * 3] || 0; rgba[d + 1] = palette[idx * 3 + 1] || 0; rgba[d + 2] = palette[idx * 3 + 2] || 0;
        rgba[d + 3] = trns && idx < trns.length ? trns[idx] : 255;
      }
    }
  }
  return { width, height, rgba, colorType, bitDepth, sawIend };
}

// Innocent camera-style filename, e.g. IMG_20261225_065214.png
export function stealthFilename(date = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return "IMG_" + date.getFullYear() + p(date.getMonth() + 1) + p(date.getDate()) + "_" + p(date.getHours()) + p(date.getMinutes()) + p(date.getSeconds()) + ".png";
}

export const JPEG_REENCODED_MESSAGE = "This file was re-encoded as a JPEG (usually by a messaging app or gallery share), which wipes hidden pixel data. Send or pick the original PNG as a File/Document instead.";
