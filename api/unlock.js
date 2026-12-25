import { send, methodGuard, handleError, readJson, verifyAccess, sealingKeyFor, isEnvelopeId, HttpError } from "./_lib.js";

// Returns the sealing key for an envelope ONLY after live on-chain verification
// of a 10,000,000 YOUCOG holder pass or a 1.00 USDC payment on Base.
export default async function handler(req, res) {
  if (!methodGuard(req, res, "POST")) return;
  try {
    const body = (await readJson(req)) || {};
    if (!isEnvelopeId(body.envelopeId)) {
      return send(res, 400, { ok: false, authorized: false, error: "Missing or invalid envelopeId.", code: "bad_envelope" });
    }
    const envelopeId = body.envelopeId.trim().toLowerCase();
    let access;
    try {
      access = await verifyAccess(body);
    } catch (err) {
      if (err instanceof HttpError && err.code === "missing_credential") {
        return send(res, 403, { ok: false, authorized: false, envelopeId, error: "Access pass required to reveal this secret. Provide a Base wallet address or a Base USDC transaction hash.", code: "access_denied" });
      }
      throw err;
    }
    if (!access.authorized) {
      return send(res, 403, { ...access, ok: false, envelopeId, error: access.reason || "Access pass required to reveal this secret.", code: access.code || "access_denied" });
    }
    const sealingKey = sealingKeyFor(envelopeId);
    send(res, 200, { ...access, ok: true, envelopeId, sealingKey });
  } catch (err) { handleError(res, err); }
}
