// GhostVault client crypto + steganography. Runs 100% in the browser.
export const MAGIC = [0x47, 0x48, 0x56, 0x31]; // "GHV1"
export const HEADER_LEN = 4 + 16 + 16 + 12 + 4; // 52 bytes
export const PBKDF2_ITERATIONS = 150000;
export const BASE_BUILDER_SUFFIX = "62635f71373270387163390b0080218021802180218021802180218021";
export const USDC_BASE = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const PAY_TO = "0x86a3d710c42f568fa165d39c3184f41c9d179470";

const subtle = () => globalThis.crypto.subtle;

export function hexToBytes(hex) {
  const h = String(hex).replace(/^0x/, "");
  if (h.length % 2) throw new Error("bad hex");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function capacityBytes(width, height) {
  return Math.floor((width * height * 3) / 8);
}
export function maxSecretBytes(width, height) {
  return Math.max(0, capacityBytes(width, height) - HEADER_LEN - 16);
}

export async function deriveAesKey(passphrase, sealingKeyHex, salt) {
  const material = new TextEncoder().encode(passphrase + ":" + sealingKeyHex.toLowerCase());
  const base = await subtle().importKey("raw", material, "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export function packPayload({ envelopeId, salt, iv, ciphertext }) {
  const out = new Uint8Array(HEADER_LEN + ciphertext.length);
  out.set(MAGIC, 0);
  out.set(hexToBytes(envelopeId), 4);
  out.set(salt, 20);
  out.set(iv, 36);
  new DataView(out.buffer).setUint32(48, ciphertext.length, false);
  out.set(ciphertext, HEADER_LEN);
  return out;
}

export function parseHeader(bytes) {
  if (bytes.length < HEADER_LEN) return null;
  for (let i = 0; i < 4; i++) if (bytes[i] !== MAGIC[i]) return null;
  const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(48, false);
  return {
    envelopeId: bytesToHex(bytes.slice(4, 20)),
    salt: bytes.slice(20, 36),
    iv: bytes.slice(36, 48),
    length: len,
  };
}

export async function sealSecret({ plaintext, passphrase, envelopeId, sealingKey }) {
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, sealingKey, salt);
  const pt = new TextEncoder().encode(plaintext);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: hexToBytes(envelopeId) }, key, pt));
  return packPayload({ envelopeId, salt, iv, ciphertext: ct });
}

export async function openSecret({ payload, passphrase, sealingKey }) {
  const header = parseHeader(payload);
  if (!header) throw new Error("No GhostVault payload found.");
  const ct = payload.slice(HEADER_LEN, HEADER_LEN + header.length);
  const key = await deriveAesKey(passphrase, sealingKey, header.salt);
  try {
    const pt = await subtle().decrypt({ name: "AES-GCM", iv: header.iv, additionalData: hexToBytes(header.envelopeId) }, key, ct);
    return new TextDecoder().decode(pt);
  } catch {
    const e = new Error("Could not decrypt. Check your passphrase and try again.");
    e.code = "bad_passphrase";
    throw e;
  }
}

// LSB steganography over RGB channels (alpha untouched), 1 bit per channel, MSB-first.
export function embedBytes(pixels, payload) {
  const totalBits = payload.length * 8;
  if (totalBits > Math.floor((pixels.length / 4) * 3)) throw new Error("Secret is too large for this image.");
  let bit = 0;
  for (let p = 0; p < pixels.length && bit < totalBits; p += 4) {
    for (let c = 0; c < 3 && bit < totalBits; c++, bit++) {
      const b = (payload[bit >> 3] >> (7 - (bit & 7))) & 1;
      pixels[p + c] = (pixels[p + c] & 0xfe) | b;
    }
  }
  return pixels;
}

export function extractBytes(pixels, count) {
  const out = new Uint8Array(count);
  const totalBits = count * 8;
  let bit = 0;
  for (let p = 0; p < pixels.length && bit < totalBits; p += 4) {
    for (let c = 0; c < 3 && bit < totalBits; c++, bit++) {
      out[bit >> 3] = (out[bit >> 3] << 1) | (pixels[p + c] & 1);
    }
  }
  return out;
}

export function readPayloadFromPixels(pixels) {
  const cap = Math.floor((pixels.length / 4) * 3 / 8);
  if (cap < HEADER_LEN) return null;
  const headerBytes = extractBytes(pixels, HEADER_LEN);
  const header = parseHeader(headerBytes);
  if (!header) return null;
  if (header.length < 16 || HEADER_LEN + header.length > cap) return null;
  return { header, payload: extractBytes(pixels, HEADER_LEN + header.length) };
}

// ERC-20 transfer(address,uint256) calldata with the ERC-8021 Base Builder Code suffix appended.
export function usdcTransferCalldata(to = PAY_TO, amount = 1000000n) {
  const addr = to.toLowerCase().replace(/^0x/, "").padStart(64, "0");
  const amt = BigInt(amount).toString(16).padStart(64, "0");
  return "0xa9059cbb" + addr + amt + BASE_BUILDER_SUFFIX;
}

export function passphraseStrength(p) {
  if (!p) return { score: 0, label: "None" };
  let score = 0;
  if (p.length >= 8) score++;
  if (p.length >= 12) score++;
  if (/[a-z]/.test(p) && /[A-Z]/.test(p)) score++;
  if (/\d/.test(p)) score++;
  if (/[^A-Za-z0-9]/.test(p)) score++;
  if (p.length < 6) score = Math.min(score, 1);
  const labels = ["Very weak", "Weak", "Fair", "Good", "Strong", "Very strong"];
  return { score, label: labels[score] };
}
