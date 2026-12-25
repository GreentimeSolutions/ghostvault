import crypto from "node:crypto";
import { send, methodGuard, handleError, sealingKeyFor } from "./_lib.js";

// Issues a fresh random envelope. Never accepts a caller-supplied envelopeId,
// and never receives the secret, passphrase, or image.
export default async function handler(req, res) {
  if (!methodGuard(req, res, "POST")) return;
  try {
    const envelopeId = crypto.randomBytes(16).toString("hex");
    const sealingKey = sealingKeyFor(envelopeId);
    send(res, 200, { ok: true, envelopeId, sealingKey, version: 1 });
  } catch (err) { handleError(res, err); }
}
