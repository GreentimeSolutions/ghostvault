import test from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { encodePngRgb, decodePng, listChunks, crc32, stealthFilename, isJpeg, isPng, JPEG_REENCODED_MESSAGE } from "../src/png.js";
import { sealSecret, openSecret, embedBytes, readPayloadFromPixels } from "../src/vault.js";

function crc(buf) { return crc32(buf); }
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function paeth(a, b, c) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }

// Build an RGB PNG using a chosen filter type on every scanline.
function buildFilteredRgbPng(rgb, w, h, filter) {
  const bpp = 3, stride = w * 3;
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x++) {
      const v = rgb[y * stride + x];
      const a = x >= bpp ? rgb[y * stride + x - bpp] : 0;
      const b = y > 0 ? rgb[(y - 1) * stride + x] : 0;
      const c = y > 0 && x >= bpp ? rgb[(y - 1) * stride + x - bpp] : 0;
      let f;
      if (filter === 0) f = v;
      else if (filter === 1) f = v - a;
      else if (filter === 2) f = v - b;
      else if (filter === 3) f = v - ((a + b) >> 1);
      else f = v - paeth(a, b, c);
      raw[y * (stride + 1) + 1 + x] = f & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function sampleRgba(w, h) {
  const px = new Uint8ClampedArray(w * h * 4);
  let seed = 12345;
  for (let i = 0; i < px.length; i++) { seed = (seed * 1103515245 + 12345) >>> 0; px[i] = (seed >>> 16) & 0xff; }
  for (let i = 3; i < px.length; i += 4) px[i] = 255;
  return px;
}

test("pure-JS PNG encode -> decode roundtrip recovers exact pixels and payload", async () => {
  const w = 97, h = 61;
  const px = sampleRgba(w, h);
  const envelopeId = "0123456789abcdef0123456789abcdef";
  const sealingKey = "5a".repeat(32);
  const secret = "Android roundtrip 👻 secret";
  const payload = await sealSecret({ plaintext: secret, passphrase: "pw-android", envelopeId, sealingKey });
  embedBytes(px, payload);
  const png = await encodePngRgb(px, w, h);
  const dec = await decodePng(png);
  assert.equal(dec.width, w); assert.equal(dec.height, h);
  assert.equal(dec.colorType, 2);
  assert.deepEqual(Array.from(dec.rgba), Array.from(px));
  const found = readPayloadFromPixels(dec.rgba);
  assert.ok(found);
  assert.equal(found.header.envelopeId, envelopeId);
  assert.equal(await openSecret({ payload: found.payload, passphrase: "pw-android", sealingKey }), secret);
});

test("encoded PNG is valid, has only IHDR/IDAT/IEND, nothing after IEND, no ghostvault string", async () => {
  const w = 40, h = 30;
  const png = await encodePngRgb(sampleRgba(w, h), w, h);
  assert.ok(isPng(png));
  const { chunks, end } = listChunks(png);
  assert.deepEqual(chunks.map((c) => c.type), ["IHDR", "IDAT", "IEND"]);
  assert.equal(end, png.length);
  const text = Buffer.from(png).toString("latin1").toLowerCase();
  assert.ok(!text.includes("ghostvault"));
  assert.ok(!text.includes("youcognito"));
  // CRCs valid
  for (const c of chunks) {
    const stored = Buffer.from(png).readUInt32BE(c.offset + 8 + c.length);
    assert.equal(stored, crc32(png.subarray(c.offset + 4, c.offset + 8 + c.length)));
  }
});

test("decoder supports all 5 PNG filter types", async () => {
  const w = 33, h = 17;
  const rgba = sampleRgba(w, h);
  const rgb = new Uint8Array(w * h * 3);
  for (let p = 0, q = 0; p < rgba.length; p += 4, q += 3) { rgb[q] = rgba[p]; rgb[q + 1] = rgba[p + 1]; rgb[q + 2] = rgba[p + 2]; }
  for (let f = 0; f <= 4; f++) {
    const png = buildFilteredRgbPng(rgb, w, h, f);
    const dec = await decodePng(png);
    assert.deepEqual(Array.from(dec.rgba), Array.from(rgba), "filter " + f);
  }
});

test("decoder reads RGBA (color type 6) PNGs written by other encoders", async () => {
  // previous canvas-generated GhostVault output, if present
  const fs = await import("node:fs");
  const path = "test-artifacts/trial-ghostvault-335ee29f.png";
  if (!fs.existsSync(path)) return;
  const bytes = new Uint8Array(fs.readFileSync(path));
  const dec = await decodePng(bytes);
  assert.equal(dec.colorType, 6);
  const found = readPayloadFromPixels(dec.rgba);
  assert.ok(found, "legacy canvas PNG payload detected by pure-JS decoder");
});

test("JPEG magic-byte detection and warning text", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  assert.ok(isJpeg(jpeg));
  assert.ok(!isPng(jpeg));
  assert.ok(!isJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])));
  assert.equal(JPEG_REENCODED_MESSAGE, "This file was re-encoded as a JPEG (usually by a messaging app or gallery share), which wipes hidden pixel data. Send or pick the original PNG as a File/Document instead.");
});

test("stealth filename looks like a camera photo and never mentions ghostvault", () => {
  const name = stealthFilename(new Date(2026, 11, 25, 6, 52, 14));
  assert.equal(name, "IMG_20261225_065214.png");
  assert.match(stealthFilename(), /^IMG_\d{8}_\d{6}\.png$/);
  assert.ok(!/ghostvault|youcog/i.test(stealthFilename()));
});
