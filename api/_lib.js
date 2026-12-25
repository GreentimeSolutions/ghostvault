import crypto from "node:crypto";

export const YOUCOG = "0x92bff5d88157114dfc4a0a00f3496aa7e2e7eba3";
export const YOUCOG_DECIMALS = 18;
export const YOUCOG_THRESHOLD = 10_000_000n * 10n ** 18n;
export const USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
export const PAY_TO = "0x86a3d710c42f568fa165d39c3184f41c9d179470";
export const USDC_PRICE = 1_000_000n; // 1.00 USDC (6 decimals)
export const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
export const RPCS = [
  "https://mainnet.base.org",
  "https://base-rpc.publicnode.com",
  "https://base.llamarpc.com",
];

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code || "error";
  }
}

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

export async function readJson(req) {
  if (req.body && typeof req.body === "object") return req.body;
  if (typeof req.body === "string") {
    try { return JSON.parse(req.body || "{}"); } catch { throw new HttpError(400, "Body must be valid JSON.", "bad_json"); }
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > 16_384) throw new HttpError(413, "Request body too large.", "too_large");
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try { return JSON.parse(raw); } catch { throw new HttpError(400, "Body must be valid JSON.", "bad_json"); }
}

export function methodGuard(req, res, method) {
  if (req.method === "OPTIONS") { res.statusCode = 204; res.end(); return false; }
  if (req.method !== method) {
    res.setHeader("Allow", method);
    send(res, 405, { ok: false, error: "Method not allowed. Use " + method + ".", code: "method_not_allowed" });
    return false;
  }
  return true;
}

export function handleError(res, err) {
  if (err instanceof HttpError) return send(res, err.status, { ok: false, authorized: false, error: err.message, code: err.code });
  console.error("ghostvault api error:", err && err.message);
  return send(res, 502, { ok: false, authorized: false, error: "Could not reach the Base network right now. Please try again in a moment.", code: "rpc_unavailable" });
}

export function pepperConfigured() {
  return typeof process.env.VAULT_PEPPER === "string" && process.env.VAULT_PEPPER.length >= 16;
}

export function sealingKeyFor(envelopeId) {
  if (!pepperConfigured()) throw new HttpError(503, "Vault sealing is not configured on the server.", "pepper_missing");
  const id = String(envelopeId).toLowerCase();
  return crypto.createHmac("sha256", process.env.VAULT_PEPPER).update("ghostvault:v1:" + id).digest("hex");
}

export const isAddress = (a) => typeof a === "string" && /^0x[0-9a-fA-F]{40}$/.test(a.trim());
export const isTxHash = (h) => typeof h === "string" && /^0x[0-9a-fA-F]{64}$/.test(h.trim());
export const isEnvelopeId = (h) => typeof h === "string" && /^[0-9a-fA-F]{32}$/.test(h.trim());

export async function rpc(method, params) {
  let lastErr;
  for (const url of RPCS) {
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 8000);
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (!r.ok) { lastErr = new Error("rpc http " + r.status); continue; }
      const j = await r.json();
      if (j.error) { lastErr = new Error(j.error.message || "rpc error"); continue; }
      return j.result;
    } catch (e) { lastErr = e; }
  }
  throw new HttpError(502, "Could not reach the Base network right now. Please try again in a moment.", "rpc_unavailable");
}

export function formatUnits(value, decimals, maxFrac = 2) {
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const frac = value % base;
  const wholeStr = whole.toLocaleString("en-US");
  if (maxFrac === 0 || frac === 0n) return wholeStr;
  let f = frac.toString().padStart(decimals, "0").slice(0, maxFrac).replace(/0+$/, "");
  return f ? wholeStr + "." + f : wholeStr;
}

export async function checkHolder(address) {
  const addr = address.trim().toLowerCase();
  const data = "0x70a08231" + addr.slice(2).padStart(64, "0");
  const result = await rpc("eth_call", [{ to: YOUCOG, data }, "latest"]);
  const bal = BigInt(result && result !== "0x" ? result : "0x0");
  const authorized = bal >= YOUCOG_THRESHOLD;
  return {
    authorized,
    method: authorized ? "youcog_holder" : null,
    walletAddress: addr,
    balance: bal.toString(),
    balanceFormatted: formatUnits(bal, YOUCOG_DECIMALS),
    threshold: "10000000",
    reason: authorized ? null : "This address holds " + formatUnits(bal, YOUCOG_DECIMALS) + " YOUCOG, below the 10,000,000 YOUCOG community token pass.",
  };
}

export function evaluateUsdcReceipt(receipt) {
  if (!receipt) return { authorized: false, code: "tx_not_found", reason: "Transaction not found on Base yet. If you just paid, wait a few seconds and try again." };
  if (receipt.status !== "0x1") return { authorized: false, code: "tx_failed", reason: "That transaction failed on Base, so no payment was received." };
  let best = 0n;
  let from = null;
  for (const log of receipt.logs || []) {
    if (!log || String(log.address).toLowerCase() !== USDC) continue;
    const topics = log.topics || [];
    if (topics.length < 3 || String(topics[0]).toLowerCase() !== TRANSFER_TOPIC) continue;
    const to = "0x" + String(topics[2]).slice(-40).toLowerCase();
    if (to !== PAY_TO) continue;
    let v = 0n;
    try { v = BigInt(log.data); } catch { v = 0n; }
    if (v > best) { best = v; from = "0x" + String(topics[1]).slice(-40).toLowerCase(); }
  }
  if (best === 0n) return { authorized: false, code: "no_usdc_payment", reason: "No USDC transfer to the GhostVault payment address was found in that transaction." };
  if (best < USDC_PRICE) return { authorized: false, code: "underpaid", reason: "That transaction sent " + formatUnits(best, 6) + " USDC, less than the 1.00 USDC unlock.", paid: formatUnits(best, 6) };
  return { authorized: true, method: "usdc_payment", paid: formatUnits(best, 6), payer: from, blockNumber: receipt.blockNumber ? Number(BigInt(receipt.blockNumber)) : null };
}

export async function checkPayment(txHash) {
  const h = txHash.trim().toLowerCase();
  const receipt = await rpc("eth_getTransactionReceipt", [h]);
  const r = evaluateUsdcReceipt(receipt);
  return { ...r, txHash: h, method: r.authorized ? "usdc_payment" : null };
}

// Verifies whichever credential was supplied. Throws HttpError for malformed input.
export async function verifyAccess(body) {
  const wallet = typeof body.walletAddress === "string" ? body.walletAddress.trim() : "";
  const tx = typeof body.txHash === "string" ? body.txHash.trim() : "";
  if (!wallet && !tx) throw new HttpError(400, "Provide a Base wallet address or a Base USDC transaction hash.", "missing_credential");
  const results = [];
  if (wallet) {
    if (!isAddress(wallet)) throw new HttpError(400, "That is not a valid Base address. It should start with 0x and have 40 hex characters.", "bad_address");
    results.push(await checkHolder(wallet));
  }
  if (tx) {
    if (!isTxHash(tx)) throw new HttpError(400, "That is not a valid transaction hash. It should start with 0x and have 64 hex characters.", "bad_tx_hash");
    results.push(await checkPayment(tx));
  }
  const win = results.find((r) => r.authorized);
  if (win) return { ...win, ok: true };
  const last = results[results.length - 1];
  return { ...last, ok: true, authorized: false, method: null };
}

// ---- Free first unlock trial cookie (stateless, HMAC-signed with VAULT_PEPPER) ----
export const TRIAL_COOKIE = "gv_trial";
export const TRIAL_MAX_AGE = 31536000;

function trialSig(payload) {
  if (!pepperConfigured()) throw new HttpError(503, "Vault sealing is not configured on the server.", "pepper_missing");
  return crypto.createHmac("sha256", process.env.VAULT_PEPPER).update("ghostvault:trial:v1:" + payload).digest("base64url");
}

export function parseCookies(req) {
  const out = {};
  const raw = (req.headers && req.headers.cookie) || "";
  for (const part of String(raw).split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = v;
  }
  return out;
}

export function makeTrialCookieValue(now = Date.now()) {
  const payload = "used." + Math.floor(now / 1000).toString(36);
  return payload + "." + trialSig(payload);
}

export function isValidTrialUsed(value) {
  if (typeof value !== "string") return false;
  const parts = value.split(".");
  if (parts.length !== 3 || parts[0] !== "used" || !/^[0-9a-z]+$/.test(parts[1])) return false;
  const expected = Buffer.from(trialSig(parts[0] + "." + parts[1]));
  const got = Buffer.from(parts[2]);
  return expected.length === got.length && crypto.timingSafeEqual(expected, got);
}

export function trialUsedFromRequest(req) {
  return isValidTrialUsed(parseCookies(req)[TRIAL_COOKIE]);
}

export function trialCookieHeader(value = makeTrialCookieValue()) {
  return TRIAL_COOKIE + "=" + value + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" + TRIAL_MAX_AGE + "; Secure";
}
