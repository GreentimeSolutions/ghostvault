import {
  send, methodGuard, handleError, readJson, verifyAccess, sealingKeyFor, isEnvelopeId, HttpError,
  trialUsedFromRequest, trialCookieHeader,
} from "./_lib.js";

const TRIAL_USED_MESSAGE = "Your free first unlock has been used. To reveal more secrets, connect a wallet holding 10,000,000 YOUCOG (the Youcognito community token on Base) for unlimited GhostVault unlocks, or send a voluntary USDC donation on Base and paste the transaction hash.";

// Returns the sealing key for an envelope when:
//  1. a 10,000,000 YOUCOG holder pass or a verified >= 1.00 USDC Base donation is supplied, or
//  2. the browser's free first unlock has not been used yet (signed gv_trial cookie absent).
export default async function handler(req, res) {
  if (!methodGuard(req, res, "POST")) return;
  try {
    const body = (await readJson(req)) || {};
    if (!isEnvelopeId(body.envelopeId)) {
      return send(res, 400, { ok: false, authorized: false, error: "Missing or invalid envelopeId.", code: "bad_envelope" });
    }
    const envelopeId = body.envelopeId.trim().toLowerCase();
    const hasCredential = (typeof body.walletAddress === "string" && body.walletAddress.trim()) || (typeof body.txHash === "string" && body.txHash.trim());
    const trialUsed = trialUsedFromRequest(req);

    if (hasCredential) {
      const access = await verifyAccess(body);
      if (access.authorized) {
        return send(res, 200, { ...access, ok: true, envelopeId, sealingKey: sealingKeyFor(envelopeId), mode: access.method, trialUsed });
      }
      // A supplied pass that fails does not spend the free first unlock.
      if (!trialUsed) {
        return send(res, 403, { ...access, ok: false, envelopeId, trialUsed, freeTrialAvailable: true, error: (access.reason || "That pass could not be verified.") + " Your free first unlock is still available: clear the pass and tap Reveal Secret.", code: access.code || "access_denied" });
      }
      return send(res, 403, { ...access, ok: false, envelopeId, trialUsed, freeTrialAvailable: false, error: access.reason || TRIAL_USED_MESSAGE, code: access.code || "access_denied" });
    }

    if (!trialUsed) {
      res.setHeader("Set-Cookie", trialCookieHeader());
      return send(res, 200, { ok: true, authorized: true, envelopeId, sealingKey: sealingKeyFor(envelopeId), mode: "free-trial", trialUsed: true, freeTrialAvailable: false });
    }

    return send(res, 403, { ok: false, authorized: false, envelopeId, trialUsed: true, freeTrialAvailable: false, error: TRIAL_USED_MESSAGE, code: "free_trial_used" });
  } catch (err) { handleError(res, err); }
}
