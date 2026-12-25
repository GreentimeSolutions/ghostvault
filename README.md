# GhostVault

Hide an encrypted secret (a password, backup note, or message) inside any image, entirely in your browser. Part of the Youcognito Virtual Privacy Ecosystem: https://youcognito.com

## How it works

- **Hide Secret (free):** pick a PNG, JPG, or WebP, or tap Use Sample Ghost. The browser asks `POST /api/seal` for a fresh random `envelopeId`. The server returns that id plus `sealingKey = HMAC-SHA256(VAULT_PEPPER, "ghostvault:v1:" + envelopeId)`. The server never receives the secret, the passphrase, or the image, and `/api/seal` never accepts a caller-supplied id.
- The browser derives an AES-256-GCM key with PBKDF2-SHA256 (150,000 iterations) from `passphrase + ":" + sealingKey` and a random salt, encrypts the secret, and packs `GHV1 | envelopeId | salt | iv | length | ciphertext+tag` into the least significant bits of the image's RGB channels. The result is downloaded as a lossless PNG.
- **Reveal Secret (access pass required):** the browser reads the envelope id from the PNG, then calls `POST /api/unlock`. The server recomputes the sealing key and returns it only after live Base verification of either a wallet holding at least 10,000,000 YOUCOG (the Youcognito community token) or a successful transfer of at least 1.00 USDC to the GhostVault payment address. Decryption then happens locally with the passphrase.

## API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | Reports Base RPC reachability and whether `VAULT_PEPPER` is configured. |
| `POST /api/seal` | Issues `{ envelopeId, sealingKey }` for encoding. |
| `POST /api/access` | `{ walletAddress }` or `{ txHash }` returns `{ authorized, method, ... }`. |
| `POST /api/unlock` | `{ envelopeId, walletAddress \| txHash }` returns `sealingKey` only when authorized (403 otherwise). |

## Environment

- `VAULT_PEPPER`: strong random server secret. Required. Never commit it.

## Develop

```
npm install
npm test
npm run build
```

## Known limits

- The access check trusts the address or transaction hash supplied by the caller. A holder address is public, and a payment transaction hash is public on Base, so the gate is a convenience check rather than proof of ownership. A future version can require a wallet signature and record used payment hashes.
- Anyone who encodes an image receives its sealing key at encode time, so the person who hid a secret can always reveal it.
- Re-saving the PNG as JPG, or taking a screenshot, destroys the hidden data.
