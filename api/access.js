import { send, methodGuard, handleError, readJson, verifyAccess } from "./_lib.js";

export default async function handler(req, res) {
  if (!methodGuard(req, res, "POST")) return;
  try {
    const body = (await readJson(req)) || {};
    const result = await verifyAccess(body);
    // A transaction hash that does not prove a 1.00 USDC payment is rejected with 403.
    if (!result.authorized && typeof body.txHash === "string" && body.txHash.trim()) {
      return send(res, 403, { ...result, ok: false, error: result.reason || "Payment not verified.", code: result.code || "payment_not_verified" });
    }
    send(res, 200, result);
  } catch (err) { handleError(res, err); }
}
