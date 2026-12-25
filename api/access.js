import { send, methodGuard, handleError, readJson, verifyAccess } from "./_lib.js";

export default async function handler(req, res) {
  if (!methodGuard(req, res, "POST")) return;
  try {
    const body = await readJson(req);
    const result = await verifyAccess(body || {});
    send(res, 200, result);
  } catch (err) { handleError(res, err); }
}
