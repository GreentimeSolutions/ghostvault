import test from "node:test";
import assert from "node:assert/strict";
import {
  usdcTransferCalldata, BASE_BUILDER_SUFFIX, sealSecret, openSecret, embedBytes, readPayloadFromPixels,
  maxSecretBytes, capacityBytes, passphraseStrength,
} from "../src/vault.js";
import { evaluateUsdcReceipt, formatUnits, isAddress, isTxHash, isEnvelopeId, PAY_TO, TRANSFER_TOPIC } from "../api/_lib.js";

test("USDC transfer calldata ends with the Base Builder Code ERC-8021 suffix", () => {
  const data = usdcTransferCalldata();
  assert.ok(data.endsWith("62635f71373270387163390b0080218021802180218021802180218021"));
  assert.equal(BASE_BUILDER_SUFFIX, "62635f71373270387163390b0080218021802180218021802180218021");
  assert.ok(data.startsWith("0xa9059cbb"));
  assert.ok(data.includes("86a3d710c42f568fa165d39c3184f41c9d179470"));
  assert.ok(data.includes((1000000).toString(16).padStart(64, "0")));
  // 4 selector + 32 + 32 bytes, plus 29-byte suffix
  assert.equal((data.length - 2) / 2, 4 + 32 + 32 + 29);
});

test("seal and open roundtrip, wrong passphrase fails", async () => {
  const envelopeId = "00112233445566778899aabbccddeeff";
  const sealingKey = "ab".repeat(32);
  const secret = "backup note: ghost 👻 rainbow trail — ünïcode ok";
  const payload = await sealSecret({ plaintext: secret, passphrase: "correct horse", envelopeId, sealingKey });
  assert.equal(await openSecret({ payload, passphrase: "correct horse", sealingKey }), secret);
  await assert.rejects(() => openSecret({ payload, passphrase: "wrong", sealingKey }), /passphrase/);
  await assert.rejects(() => openSecret({ payload, passphrase: "correct horse", sealingKey: "cd".repeat(32) }), /passphrase/);
});

test("LSB embed and extract roundtrip on RGBA pixels", async () => {
  const w = 64, h = 64;
  const pixels = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < pixels.length; i++) pixels[i] = (i * 37) % 256;
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const alphaBefore = pixels.filter((_, i) => i % 4 === 3);
  const envelopeId = "ffeeddccbbaa99887766554433221100";
  const sealingKey = "11".repeat(32);
  const payload = await sealSecret({ plaintext: "hello vault", passphrase: "pw-123456", envelopeId, sealingKey });
  embedBytes(pixels, payload);
  assert.deepEqual(pixels.filter((_, i) => i % 4 === 3), alphaBefore);
  const found = readPayloadFromPixels(pixels);
  assert.ok(found);
  assert.equal(found.header.envelopeId, envelopeId);
  assert.equal(await openSecret({ payload: found.payload, passphrase: "pw-123456", sealingKey }), "hello vault");
  const clean = new Uint8ClampedArray(w * h * 4).fill(200);
  assert.equal(readPayloadFromPixels(clean), null);
  assert.equal(capacityBytes(512, 512), 98304);
  assert.equal(maxSecretBytes(512, 512), 98304 - 52 - 16);
});

test("USDC receipt evaluation", () => {
  const pad = (a) => "0x" + a.replace(/^0x/, "").padStart(64, "0");
  const good = {
    status: "0x1",
    blockNumber: "0x10",
    logs: [{ address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", topics: [TRANSFER_TOPIC, pad("0x" + "1".repeat(40)), pad(PAY_TO)], data: "0x" + (1000000).toString(16) }],
  };
  assert.equal(evaluateUsdcReceipt(good).authorized, true);
  assert.equal(evaluateUsdcReceipt({ ...good, status: "0x0" }).authorized, false);
  const under = structuredClone(good); under.logs[0].data = "0x" + (999999).toString(16);
  assert.equal(evaluateUsdcReceipt(under).code, "underpaid");
  const wrongTo = structuredClone(good); wrongTo.logs[0].topics[2] = pad("0x" + "2".repeat(40));
  assert.equal(evaluateUsdcReceipt(wrongTo).authorized, false);
  const wrongToken = structuredClone(good); wrongToken.logs[0].address = "0x" + "3".repeat(40);
  assert.equal(evaluateUsdcReceipt(wrongToken).authorized, false);
  assert.equal(evaluateUsdcReceipt(null).code, "tx_not_found");
});

test("validators and formatting", () => {
  assert.ok(isAddress("0x3067ab541253746AB353b842Fdc0970ffBDe13c7"));
  assert.ok(!isAddress("0x123"));
  assert.ok(isTxHash("0x" + "a".repeat(64)));
  assert.ok(!isTxHash("0xabc"));
  assert.ok(isEnvelopeId("a".repeat(32)));
  assert.ok(!isEnvelopeId("a".repeat(31)));
  assert.equal(formatUnits(1234567890000000000000000000n, 18), "1,234,567,890");
  assert.equal(formatUnits(1500000n, 6), "1.5");
  assert.equal(passphraseStrength("").score, 0);
  assert.ok(passphraseStrength("Tr0ub4dour&-correct").score >= 4);
});

import { makeTrialCookieValue, isValidTrialUsed, trialCookieHeader, parseCookies } from "../api/_lib.js";

test("free trial cookie is signed, tamper-proof, and has required attributes", () => {
  process.env.VAULT_PEPPER = process.env.VAULT_PEPPER || "unit-test-pepper-0123456789abcdef";
  const v = makeTrialCookieValue();
  assert.ok(isValidTrialUsed(v));
  assert.ok(!isValidTrialUsed(v.slice(0, -2) + "xx"));
  assert.ok(!isValidTrialUsed("used.abc.forged"));
  assert.ok(!isValidTrialUsed(undefined));
  const h = trialCookieHeader(v);
  for (const attr of ["HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=31536000", "Secure"]) assert.ok(h.includes(attr), attr);
  assert.ok(h.startsWith("gv_trial=" + v));
  assert.equal(parseCookies({ headers: { cookie: "a=1; gv_trial=" + v } }).gv_trial, v);
});
