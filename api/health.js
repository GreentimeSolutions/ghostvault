import { send, pepperConfigured, rpc } from "./_lib.js";

export default async function handler(req, res) {
  let baseRpc = false;
  let blockNumber = null;
  try {
    const b = await rpc("eth_blockNumber", []);
    blockNumber = Number(BigInt(b));
    baseRpc = true;
  } catch { baseRpc = false; }
  const pepper = pepperConfigured();
  send(res, 200, {
    ok: baseRpc && pepper,
    service: "ghostvault",
    version: "1.0.0",
    pepperConfigured: pepper,
    baseRpc,
    baseBlockNumber: blockNumber,
    time: new Date().toISOString(),
  });
}
