import {
  capacityBytes, maxSecretBytes, sealSecret, openSecret, embedBytes, readPayloadFromPixels,
  usdcTransferCalldata, passphraseStrength, USDC_BASE, PAY_TO,
} from "./vault.js";

const $ = (id) => document.getElementById(id);
const BASE_CHAIN_HEX = "0x2105";

const state = {
  encodeCanvas: null,
  encodedBlob: null,
  encodedUrl: null,
  encodedName: null,
  extractPayload: null,
  extractEnvelopeId: null,
  access: null, // { walletAddress?, txHash?, method, label }
};

function setStatus(el, msg, kind) {
  el.textContent = msg || "";
  el.className = "status" + (kind ? " " + kind : "");
}

let toastTimer;
function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = {};
  try { data = await res.json(); } catch { data = {}; }
  return { status: res.status, data };
}

// ---------- Tabs ----------
function showTab(which) {
  const enc = which === "encode";
  $("tabEncode").classList.toggle("active", enc);
  $("tabExtract").classList.toggle("active", !enc);
  $("tabEncode").setAttribute("aria-selected", String(enc));
  $("tabExtract").setAttribute("aria-selected", String(!enc));
  $("panelEncode").hidden = !enc;
  $("panelExtract").hidden = enc;
  window.scrollTo({ top: 0, behavior: "smooth" });
}
$("tabEncode").addEventListener("click", () => showTab("encode"));
$("tabExtract").addEventListener("click", () => showTab("extract"));

$("passPill").addEventListener("click", () => {
  const d = $("passDrawer");
  d.hidden = !d.hidden;
  $("passPill").setAttribute("aria-expanded", String(!d.hidden));
});

// ---------- Image helpers ----------
async function fileToCanvas(file) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bmp, 0, 0);
  bmp.close && bmp.close();
  return c;
}

function drawPreview(target, source) {
  const maxW = 480;
  const scale = Math.min(1, maxW / source.width);
  target.width = Math.max(1, Math.round(source.width * scale));
  target.height = Math.max(1, Math.round(source.height * scale));
  const ctx = target.getContext("2d");
  ctx.clearRect(0, 0, target.width, target.height);
  ctx.drawImage(source, 0, 0, target.width, target.height);
}

function makeSampleGhost() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  const bg = ctx.createLinearGradient(0, 0, 512, 512);
  bg.addColorStop(0, "#0b1026");
  bg.addColorStop(0.55, "#1b1140");
  bg.addColorStop(1, "#062a33");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 512, 512);
  // stars
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = "rgba(255,255,255," + (0.25 + rnd() * 0.6).toFixed(2) + ")";
    ctx.beginPath();
    ctx.arc(rnd() * 512, rnd() * 512, rnd() * 1.8 + 0.4, 0, Math.PI * 2);
    ctx.fill();
  }
  // rainbow trail
  const colors = ["#ff4d6d", "#ff9f1c", "#ffe66d", "#4ade80", "#22d3ee", "#a78bfa"];
  colors.forEach((col, i) => {
    ctx.strokeStyle = col;
    ctx.lineWidth = 9;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(150, 330 + i * 9);
    ctx.bezierCurveTo(110, 400 + i * 6, 70, 420 + i * 5, 20, 470 + i * 4);
    ctx.stroke();
  });
  // glow
  const glow = ctx.createRadialGradient(270, 250, 40, 270, 250, 210);
  glow.addColorStop(0, "rgba(34,211,238,0.35)");
  glow.addColorStop(1, "rgba(34,211,238,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 512, 512);
  // ghost body
  const body = ctx.createLinearGradient(0, 90, 0, 440);
  body.addColorStop(0, "#ffffff");
  body.addColorStop(1, "#c7f4fb");
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(150, 440);
  ctx.lineTo(150, 230);
  ctx.bezierCurveTo(150, 120, 200, 80, 270, 80);
  ctx.bezierCurveTo(340, 80, 390, 120, 390, 230);
  ctx.lineTo(390, 440);
  const waves = 6;
  const w = 240 / waves;
  for (let i = 0; i < waves; i++) {
    const x = 390 - i * w;
    ctx.quadraticCurveTo(x - w / 2, i % 2 === 0 ? 405 : 470, x - w, 440);
  }
  ctx.closePath();
  ctx.fill();
  // eyes
  ctx.fillStyle = "#0b1026";
  ctx.beginPath(); ctx.ellipse(232, 225, 15, 22, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(308, 225, 15, 22, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.beginPath(); ctx.arc(237, 217, 5, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(313, 217, 5, 0, Math.PI * 2); ctx.fill();
  // smile
  ctx.strokeStyle = "#0b1026";
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.arc(270, 262, 18, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  // blush
  ctx.fillStyle = "rgba(251,113,133,0.45)";
  ctx.beginPath(); ctx.ellipse(205, 262, 14, 8, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.ellipse(335, 262, 14, 8, 0, 0, Math.PI * 2); ctx.fill();
  // little duck
  ctx.fillStyle = "#fde047";
  ctx.beginPath(); ctx.ellipse(420, 400, 34, 24, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(444, 372, 17, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#fb923c";
  ctx.beginPath(); ctx.moveTo(458, 370); ctx.lineTo(478, 376); ctx.lineTo(458, 382); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#0b1026";
  ctx.beginPath(); ctx.arc(448, 368, 2.8, 0, Math.PI * 2); ctx.fill();
  return c;
}

// ---------- Encode ----------
function setEncodeImage(canvas, label) {
  state.encodeCanvas = canvas;
  drawPreview($("encodePreview"), canvas);
  $("encodePreviewWrap").hidden = false;
  $("capacityWrap").hidden = false;
  $("encodeImageInfo").textContent = label + " (" + canvas.width + " x " + canvas.height + " px)";
  $("encodeResult").hidden = true;
  updateCapacity();
}

function updateCapacity() {
  const c = state.encodeCanvas;
  if (!c) return;
  const max = maxSecretBytes(c.width, c.height);
  const used = new TextEncoder().encode($("secretInput").value).length;
  $("secretBytes").textContent = used.toLocaleString() + " bytes";
  $("capacityText").textContent = used.toLocaleString() + " / " + max.toLocaleString() + " bytes";
  const pct = max ? Math.min(100, (used / max) * 100) : 100;
  const bar = $("capacityBar");
  bar.style.width = Math.max(pct, used ? 1.5 : 0) + "%";
  bar.className = "meter-fill" + (used > max ? " over" : pct > 85 ? " warn" : "");
  $("capacityNote").textContent = "This image can hide up to " + max.toLocaleString() + " bytes (about " + max.toLocaleString() + " characters) of encrypted secret. Total pixel capacity: " + capacityBytes(c.width, c.height).toLocaleString() + " bytes.";
}

$("encodeFile").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  try {
    const c = await fileToCanvas(f);
    setEncodeImage(c, f.name);
    setStatus($("encodeStatus"), "");
  } catch {
    setStatus($("encodeStatus"), "Could not read that image. Try a PNG, JPG, or WebP.", "err");
  }
});

$("sampleGhost").addEventListener("click", () => {
  setEncodeImage(makeSampleGhost(), "Sample Ghost");
  setStatus($("encodeStatus"), "Sample Ghost loaded. Add your secret and passphrase, then tap Hide Secret.", "ok");
});

$("secretInput").addEventListener("input", updateCapacity);

$("toggleSecret").addEventListener("click", () => {
  const t = $("secretInput");
  const masked = t.classList.toggle("masked");
  $("toggleSecret").textContent = masked ? "Show secret" : "Hide secret";
  $("toggleSecret").setAttribute("aria-pressed", String(!masked));
});
$("secretInput").classList.add("masked");

function wireEye(btnId, inputId) {
  $(btnId).addEventListener("click", () => {
    const i = $(inputId);
    const show = i.type === "password";
    i.type = show ? "text" : "password";
    $(btnId).textContent = show ? "Hide" : "Show";
  });
}
wireEye("toggleEncodePass", "encodePass");
wireEye("toggleExtractPass", "extractPass");

$("encodePass").addEventListener("input", () => {
  const s = passphraseStrength($("encodePass").value);
  const bar = $("strengthBar");
  bar.style.width = (s.score / 5) * 100 + "%";
  bar.className = "meter-fill" + (s.score <= 1 ? " over" : s.score <= 3 ? " warn" : "");
  $("strengthLabel").textContent = "Passphrase strength: " + s.label;
});

function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG export failed"))), "image/png"));
}

$("hideBtn").addEventListener("click", async () => {
  const status = $("encodeStatus");
  const secret = $("secretInput").value;
  const pass = $("encodePass").value;
  if (!state.encodeCanvas) return setStatus(status, "Choose an image or tap Use Sample Ghost first.", "err");
  if (!secret) return setStatus(status, "Type the secret you want to hide.", "err");
  if (!pass) return setStatus(status, "Add a passphrase. You will need it to reveal the secret.", "err");
  const bytes = new TextEncoder().encode(secret).length;
  const max = maxSecretBytes(state.encodeCanvas.width, state.encodeCanvas.height);
  if (bytes > max) return setStatus(status, "That secret is " + bytes.toLocaleString() + " bytes, but this image holds " + max.toLocaleString() + ". Use a bigger image or a shorter secret.", "err");

  const btn = $("hideBtn");
  btn.disabled = true;
  setStatus(status, "Encrypting and hiding your secret...");
  try {
    const { status: s, data } = await api("/api/seal", {});
    if (s !== 200 || !data.envelopeId || !data.sealingKey) throw new Error(data.error || "Could not start a secure envelope.");
    const payload = await sealSecret({ plaintext: secret, passphrase: pass, envelopeId: data.envelopeId, sealingKey: data.sealingKey });
    const src = state.encodeCanvas;
    const out = document.createElement("canvas");
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(src, 0, 0);
    const img = ctx.getImageData(0, 0, out.width, out.height);
    embedBytes(img.data, payload);
    ctx.putImageData(img, 0, 0);
    const blob = await canvasToBlob(out);
    if (state.encodedUrl) URL.revokeObjectURL(state.encodedUrl);
    state.encodedBlob = blob;
    state.encodedUrl = URL.createObjectURL(blob);
    state.encodedName = "ghostvault-" + data.envelopeId.slice(0, 8) + ".png";
    $("downloadBtn").href = state.encodedUrl;
    $("downloadBtn").setAttribute("download", state.encodedName);
    $("resultImg").src = state.encodedUrl;
    $("resultInfo").textContent = state.encodedName + " (" + Math.round(blob.size / 1024).toLocaleString() + " KB), envelope " + data.envelopeId.slice(0, 8);
    $("encodeResult").hidden = false;
    setStatus(status, "Done. Your secret is encrypted and hidden inside the PNG.", "ok");
    $("encodeResult").scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (err) {
    setStatus(status, err.message || "Something went wrong while hiding the secret.", "err");
  } finally {
    btn.disabled = false;
  }
});

$("sendToExtract").addEventListener("click", async () => {
  if (!state.encodedBlob) return;
  showTab("extract");
  await loadExtractBlob(state.encodedBlob, state.encodedName || "ghostvault.png");
});

// ---------- Extract ----------
async function loadExtractBlob(blob, name) {
  const detect = $("detectStatus");
  state.extractPayload = null;
  state.extractEnvelopeId = null;
  try {
    const c = await fileToCanvas(blob);
    drawPreview($("extractPreview"), c);
    $("extractPreviewWrap").hidden = false;
    const px = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
    const found = readPayloadFromPixels(px);
    if (!found) {
      setStatus(detect, "No GhostVault payload found in " + (name || "this image") + ". Make sure it is the original GhostVault PNG.", "err");
      return;
    }
    state.extractPayload = found.payload;
    state.extractEnvelopeId = found.header.envelopeId;
    setStatus(detect, "GhostVault v1 payload detected (encrypted). Envelope " + found.header.envelopeId.slice(0, 8) + ", " + found.header.length + " bytes.", "ok");
  } catch {
    setStatus(detect, "Could not read that image. Upload the original GhostVault PNG.", "err");
  }
}

$("extractFile").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  await loadExtractBlob(f, f.name);
});

// ---------- Access ----------
function setAccess(access, message) {
  state.access = access;
  const pill = $("passPill");
  if (access) {
    pill.classList.add("unlocked");
    $("passPillText").textContent = "Access Pass: Unlocked";
    setStatus($("accessStatus"), message, "ok");
    $("accessStatus").classList.add("ok");
    $("passDrawerStatus").textContent = message;
    if (/denied/i.test($("revealStatus").textContent)) setStatus($("revealStatus"), "");
  } else {
    pill.classList.remove("unlocked");
    $("passPillText").textContent = "Access Pass: Locked";
  }
}

function denied(message) {
  state.access = null;
  $("passPill").classList.remove("unlocked");
  $("passPillText").textContent = "Access Pass: Locked";
  const el = $("accessStatus");
  setStatus(el, message, "err");
  $("passDrawerStatus").textContent = message;
}

async function checkAccess(body, busyEl) {
  if (busyEl) busyEl.disabled = true;
  setStatus($("accessStatus"), "Checking on Base...");
  try {
    const { status, data } = await api("/api/access", body);
    if (status !== 200) { denied("Locked. " + (data.error || data.reason || "Could not verify that pass.")); return false; }
    if (data.authorized && data.method === "youcog_holder") {
      const msg = "Unlocked with the YOUCOG community token pass. " + data.walletAddress + " holds " + data.balanceFormatted + " YOUCOG.";
      setAccess({ walletAddress: data.walletAddress, method: data.method }, msg);
      return true;
    }
    if (data.authorized && data.method === "usdc_payment") {
      const msg = "Unlocked with a verified " + data.paid + " USDC payment on Base.";
      setAccess({ txHash: data.txHash, method: data.method }, msg);
      return true;
    }
    denied("Locked. " + (data.reason || "No valid access pass found."));
    return false;
  } catch {
    denied("Network error while checking Base. Please try again.");
    return false;
  } finally {
    if (busyEl) busyEl.disabled = false;
  }
}

$("checkAddress").addEventListener("click", () => {
  const a = $("manualAddress").value.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) return denied("Enter a valid Base address (0x followed by 40 hex characters).");
  checkAccess({ walletAddress: a }, $("checkAddress"));
});

$("verifyTx").addEventListener("click", () => {
  const h = $("txHashInput").value.trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(h)) return denied("Enter a valid transaction hash (0x followed by 64 hex characters).");
  checkAccess({ txHash: h }, $("verifyTx"));
});

async function ensureBase(eth) {
  const chain = await eth.request({ method: "eth_chainId" });
  if (chain === BASE_CHAIN_HEX) return;
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: BASE_CHAIN_HEX }] });
  } catch (e) {
    if (e && e.code === 4902) {
      await eth.request({ method: "wallet_addEthereumChain", params: [{ chainId: BASE_CHAIN_HEX, chainName: "Base", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://mainnet.base.org"], blockExplorerUrls: ["https://basescan.org"] }] });
    } else {
      throw new Error("Please switch your wallet to the Base network.");
    }
  }
}

$("connectWallet").addEventListener("click", async () => {
  const eth = window.ethereum;
  if (!eth) {
    setStatus($("accessStatus"), "No wallet found in this browser. Open GhostVault inside your wallet's browser, or paste your Base address below to check it.", "locked");
    $("manualAddress").focus();
    return;
  }
  try {
    const accounts = await eth.request({ method: "eth_requestAccounts" });
    const addr = accounts && accounts[0];
    if (!addr) return denied("No account was shared by the wallet.");
    $("manualAddress").value = addr;
    await checkAccess({ walletAddress: addr }, $("connectWallet"));
  } catch (e) {
    denied(e && e.code === 4001 ? "Wallet connection was cancelled." : "Could not connect the wallet.");
  }
});

async function waitForReceipt(eth, hash) {
  for (let i = 0; i < 60; i++) {
    const r = await eth.request({ method: "eth_getTransactionReceipt", params: [hash] });
    if (r) return r;
    await new Promise((res) => setTimeout(res, 2000));
  }
  return null;
}

$("payUsdc").addEventListener("click", async () => {
  const eth = window.ethereum;
  if (!eth) {
    setStatus($("accessStatus"), "No wallet found in this browser. Send 1.00 USDC on Base to " + PAY_TO + " from any wallet, then paste the transaction hash below.", "locked");
    $("txHashInput").focus();
    return;
  }
  try {
    const accounts = await eth.request({ method: "eth_requestAccounts" });
    const from = accounts && accounts[0];
    await ensureBase(eth);
    setStatus($("accessStatus"), "Confirm the 1.00 USDC payment in your wallet...");
    const hash = await eth.request({
      method: "eth_sendTransaction",
      params: [{ from, to: USDC_BASE, data: usdcTransferCalldata(), value: "0x0" }],
    });
    $("txHashInput").value = hash;
    setStatus($("accessStatus"), "Payment sent. Waiting for Base confirmation...");
    await waitForReceipt(eth, hash);
    await checkAccess({ txHash: hash }, $("payUsdc"));
  } catch (e) {
    denied(e && e.code === 4001 ? "Payment was cancelled in the wallet." : "Payment could not be sent: " + ((e && e.message) || "unknown error"));
  }
});

// ---------- Reveal ----------
$("revealBtn").addEventListener("click", async () => {
  const status = $("revealStatus");
  if (!state.extractPayload || !state.extractEnvelopeId) return setStatus(status, "Load a GhostVault PNG first.", "err");
  const pass = $("extractPass").value;
  if (!pass) return setStatus(status, "Enter the passphrase used when the secret was hidden.", "err");
  const btn = $("revealBtn");
  btn.disabled = true;
  setStatus(status, "Checking your access pass...");
  try {
    const body = { envelopeId: state.extractEnvelopeId };
    if (state.access && state.access.walletAddress) body.walletAddress = state.access.walletAddress;
    if (state.access && state.access.txHash) body.txHash = state.access.txHash;
    const { status: s, data } = await api("/api/unlock", body);
    if (s === 403) {
      denied("Locked. " + (data.reason || data.error || "An access pass is required to reveal secrets."));
      return setStatus(status, "Reveal denied. Verify an access pass above first.", "err");
    }
    if (s !== 200 || !data.sealingKey) return setStatus(status, data.error || "Could not unlock right now.", "err");
    if (!state.access) setAccess({ method: data.method }, "Unlocked.");
    setStatus(status, "Decrypting on your device...");
    try {
      const secret = await openSecret({ payload: state.extractPayload, passphrase: pass, sealingKey: data.sealingKey });
      $("revealedSecret").value = secret;
      $("revealResult").hidden = false;
      setStatus(status, "Secret revealed. It was decrypted locally in your browser.", "ok");
    } catch (e) {
      $("revealedSecret").value = "";
      $("revealResult").hidden = true;
      setStatus(status, e.message || "Could not decrypt.", "err");
    }
  } catch {
    setStatus(status, "Network error while unlocking. Please try again.", "err");
  } finally {
    btn.disabled = false;
  }
});

$("copySecret").addEventListener("click", async () => {
  const text = $("revealedSecret").value;
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    toast("Secret copied");
    $("copySecret").textContent = "Copied";
    setTimeout(() => { $("copySecret").textContent = "Copy"; }, 1800);
  } catch {
    $("revealedSecret").select();
    const ok = document.execCommand && document.execCommand("copy");
    toast(ok ? "Secret copied" : "Press and hold the secret to copy it");
  }
});

$("burnSecret").addEventListener("click", () => {
  $("revealedSecret").value = "";
  $("extractPass").value = "";
  $("revealResult").hidden = true;
  state.extractPayload = null;
  state.extractEnvelopeId = null;
  $("extractPreviewWrap").hidden = true;
  setStatus($("detectStatus"), "");
  $("extractFile").value = "";
  setStatus($("revealStatus"), "Burned. The revealed secret and passphrase were cleared from memory.", "ok");
});

$("payToAddr").textContent = PAY_TO;
