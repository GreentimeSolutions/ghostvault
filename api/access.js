import { send, methodGuard, handleError, readJson, verifyAccess, trialUsedFromRequest } from "./_lib.js";

function trialInfo(req) {
  const used = trialUsedFromRequest(req);
  return { trialUsed: used, freeTrialAvailable: !used, trialLabel: used ? "Free Unlock Used" : "1 Free Unlock Ready" };
}

// GET: lightweight status check for the free first unlock.
// POST: verify a YOUCOG holder address or a USDC donation tx, plus trial status.
export default async function handler(req, res) {
  if (req.method === "GET") {
    try { return send(res, 200, { ok: true, ...trialInfo(req) }); } catch (err) { return handleError(res, err); }
  }
  if (!methodGuard(req, res, "POST")) return;
  try {
    const trial = trialInfo(req);
    const body = (await readJson(req)) || {};
    const wallet = typeof body.walletAddress === "string" ? body.walletAddress.trim() : "";
    const tx = typeof body.txHash === "string" ? body.txHash.trim() : "";
    if (!wallet && !tx) return send(res, 200, { ok: true, authorized: false, method: null, ...trial });
    const result = await verifyAccess(body);
    // A transaction hash that does not prove a >= 1.00 USDC donation is rejected with 403.
    if (!result.authorized && tx) {
      return send(res, 403, { ...result, ok: false, ...trial, error: result.reason || "Donation not verified.", code: result.code || "donation_not_verified" });
    }
    send(res, 200, { ...result, ...trial });
  } catch (err) { handleError(res, err); }
}
