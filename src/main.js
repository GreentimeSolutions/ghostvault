import {
  capacityBytes, maxSecretBytes, sealSecret, openSecret, embedBytes, readPayloadFromPixels,
  usdcTransferCalldata, passphraseStrength, USDC_BASE, PAY_TO,
} from "./vault.js";
import { encodePngRgb, decodePng, isPng, isJpeg, isWebp, stealthFilename, JPEG_REENCODED_MESSAGE, PngError } from "./png.js";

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
    // Flatten any transparency onto opaque pixels, then write PNG bytes directly in pure JS
    // (8-bit RGB, no metadata chunks) so the hidden LSBs are stored exactly as embedded.
    const px = img.data;
    for (let i = 0; i < px.length; i += 4) {
      const a = px[i + 3];
      if (a !== 255) {
        px[i] = Math.round((px[i] * a) / 255);
        px[i + 1] = Math.round((px[i + 1] * a) / 255);
        px[i + 2] = Math.round((px[i + 2] * a) / 255);
        px[i + 3] = 255;
      }
    }
    embedBytes(img.data, payload);
    ctx.putImageData(img, 0, 0);
    const pngBytes = await encodePngRgb(px, out.width, out.height);
    const blob = new Blob([pngBytes], { type: "image/png" });
    if (state.encodedUrl) URL.revokeObjectURL(state.encodedUrl);
    state.encodedBlob = blob;
    state.encodedUrl = URL.createObjectURL(blob);
    state.encodedName = stealthFilename();
    $("downloadBtn").href = state.encodedUrl;
    $("downloadBtn").setAttribute("download", state.encodedName);
    $("resultImg").src = state.encodedUrl;
    $("resultInfo").textContent = state.encodedName + " (" + Math.round(blob.size / 1024).toLocaleString() + " KB)";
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
  await loadExtractBlob(state.encodedBlob, state.encodedName || "the PNG");
});

// ---------- Extract ----------
function pixelsToCanvas(rgba, width, height) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
  return c;
}

// Reads the uploaded bytes directly. PNGs are decoded in pure JS so the RGB LSBs are read exactly
// as stored, never through <img>/canvas, which can alter pixels on some Android browsers.
async function loadExtractBlob(blob, name) {
  const detect = $("detectStatus");
  state.extractPayload = null;
  state.extractEnvelopeId = null;
  $("extractPreviewWrap").hidden = true;
  try {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (isJpeg(bytes)) {
      setStatus(detect, JPEG_REENCODED_MESSAGE, "err");
      return;
    }
    if (isWebp(bytes)) {
      setStatus(detect, "This file is a WebP image, not the original PNG, so the hidden data is gone. Send or pick the original PNG as a File/Document instead.", "err");
      return;
    }
    if (!isPng(bytes)) {
      setStatus(detect, "This file is not a PNG. Upload the original PNG" + (name ? " (" + name + " is not a PNG)" : "") + ".", "err");
      return;
    }
    let decoded;
    try {
      decoded = await decodePng(bytes);
    } catch (e) {
      if (e instanceof PngError && e.code === "unsupported") {
        setStatus(detect, "This PNG uses a format GhostVault cannot read (" + e.message + "). Use the original PNG exactly as it was downloaded.", "err");
        return;
      }
      throw e;
    }
    drawPreview($("extractPreview"), pixelsToCanvas(decoded.rgba, decoded.width, decoded.height));
    $("extractPreviewWrap").hidden = false;
    const found = readPayloadFromPixels(decoded.rgba);
    if (!found) {
      setStatus(detect, "No hidden payload found in " + (name || "this image") + ". Make sure it is the original PNG, saved and sent as a File/Document without compression.", "err");
      return;
    }
    state.extractPayload = found.payload;
    state.extractEnvelopeId = found.header.envelopeId;
    setStatus(detect, "GhostVault v1 payload detected (encrypted). Envelope " + found.header.envelopeId.slice(0, 8) + ", " + found.header.length + " bytes.", "ok");
  } catch {
    setStatus(detect, "Could not read that image. Upload the original PNG.", "err");
  }
}

$("extractFile").addEventListener("change", async (e) => {
  const f = e.target.files && e.target.files[0];
  if (!f) return;
  await loadExtractBlob(f, f.name);
});

// ---------- Access + free first unlock ----------
const TRIAL_LS_KEY = "gv_trial_used";
state.trialUsed = false;
state.passVerified = false;

function lsGet(k) { try { return localStorage.getItem(k); } catch { return null; } }
function lsSet(k, v) { try { localStorage.setItem(k, v); } catch {} }

function renderAccessState() {
  const pill = $("passPill");
  const status = $("accessStatus");
  const gate = $("gateSupport");
  if (state.passVerified) {
    pill.classList.add("unlocked");
    pill.classList.remove("trial");
    gate.hidden = true;
    $("accessTitle").textContent = "Access Pass Verified";
    return;
  }
  pill.classList.remove("unlocked");
  if (!state.trialUsed) {
    pill.classList.add("trial");
    $("passPillText").textContent = "1 Free Unlock Ready";
    $("accessTitle").textContent = "Your Free First Unlock";
    if (!/^Locked|No wallet|Enter a valid|cancelled|Could not|below/.test(status.textContent)) {
      setStatus(status, "1 Free Unlock Ready. Enter your passphrase below and tap Reveal Secret. No wallet or payment needed.", "ok");
    }
    gate.hidden = true;
  } else {
    pill.classList.remove("trial");
    $("passPillText").textContent = "Free Unlock Used";
    $("accessTitle").textContent = "Free Unlock Used";
    if (!status.classList.contains("err")) {
      setStatus(status, "Your free first unlock has been used. Hold 10,000,000 YOUCOG for unlimited unlocks, or support the ecosystem with a voluntary Base donation.", "locked");
    }
    gate.hidden = false;
    $("passOptions").open = true;
  }
  $("passDrawerStatus").textContent = state.trialUsed ? "Free Unlock Used." : "1 Free Unlock Ready.";
}

function markTrialUsed() {
  state.trialUsed = true;
  lsSet(TRIAL_LS_KEY, "1");
}

async function refreshTrialStatus() {
  state.trialUsed = lsGet(TRIAL_LS_KEY) === "1";
  renderAccessState();
  try {
    const { status, data } = await api("/api/access");
    if (status === 200 && typeof data.trialUsed === "boolean") {
      state.trialUsed = data.trialUsed;
      if (data.trialUsed) lsSet(TRIAL_LS_KEY, "1"); else { try { localStorage.removeItem(TRIAL_LS_KEY); } catch {} }
      renderAccessState();
    }
  } catch {}
}

function setAccess(access, message) {
  state.access = access;
  state.passVerified = true;
  $("passPillText").textContent = "Access Pass: Unlocked";
  setStatus($("accessStatus"), message, "ok");
  $("passDrawerStatus").textContent = message;
  if (/denied|used/i.test($("revealStatus").textContent)) setStatus($("revealStatus"), "");
  renderAccessState();
  $("passDrawerStatus").textContent = message;
}

function denied(message) {
  state.access = null;
  state.passVerified = false;
  const el = $("accessStatus");
  setStatus(el, message, "err");
  $("passDrawerStatus").textContent = message;
  renderAccessStateKeepingStatus();
}

function renderAccessStateKeepingStatus() {
  const pill = $("passPill");
  pill.classList.remove("unlocked");
  if (state.trialUsed) {
    pill.classList.remove("trial");
    $("passPillText").textContent = "Free Unlock Used";
    $("gateSupport").hidden = false;
    $("passOptions").open = true;
  } else {
    pill.classList.add("trial");
    $("passPillText").textContent = "1 Free Unlock Ready";
  }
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
      const msg = "Unlocked with a verified " + data.paid + " USDC donation on Base. Thank you for supporting the Base privacy ecosystem.";
      setAccess({ txHash: data.txHash, method: data.method }, msg);
      return true;
    }
    denied("Locked. " + (data.reason || "No valid access pass found.") + (state.trialUsed ? "" : " Your free first unlock is still ready."));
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

// ---------- Support cards (donation + YOUCOG Deep AI Mission) ----------
function mountSupport(container, variant) {
  if (container.dataset.mounted) return;
  const tpl = $("supportTemplate");
  container.appendChild(tpl.content.cloneNode(true));
  container.dataset.mounted = "1";
  container.querySelectorAll(".pay-addr").forEach((el) => { el.textContent = PAY_TO; });
  if (variant === "gate") {
    container.querySelector("[data-kicker]").textContent = "Keep revealing with GhostVault";
    container.querySelector("[data-title]").textContent = "Your free first unlock has been used";
  } else {
    container.querySelector("[data-kicker]").textContent = "Your free first reveal is complete";
    container.querySelector("[data-title]").textContent = "Enjoyed GhostVault? Help it grow on Base";
  }
}
function mountAllSupport() {
  mountSupport($("postUnlockSupport"), "post");
  mountSupport($("gateSupport"), "gate");
  document.querySelectorAll(".pay-addr").forEach((el) => { el.textContent = PAY_TO; });
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand && document.execCommand("copy");
    ta.remove();
    return !!ok;
  } catch { return false; }
}

document.addEventListener("click", async (e) => {
  const copyBtn = e.target.closest && e.target.closest(".copy-addr-btn");
  if (copyBtn) {
    const ok = await copyText(PAY_TO);
    copyBtn.textContent = ok ? "Copied" : "Copy Base Address";
    toast(ok ? "Base address copied" : "Press and hold the address to copy it");
    setTimeout(() => { copyBtn.textContent = "Copy Base Address"; }, 1800);
    return;
  }
  const donateBtn = e.target.closest && e.target.closest(".donate-btn");
  if (donateBtn) {
    const statusEl = donateBtn.closest(".support-block").querySelector(".donate-status");
    const eth = window.ethereum;
    if (!eth) {
      setStatus(statusEl, "No wallet found in this browser. Tap Copy Base Address, send 1.00 USDC on Base from your wallet app, then paste the transaction hash under Verify.", "locked");
      $("passOptions").open = true;
      return;
    }
    donateBtn.disabled = true;
    try {
      const accounts = await eth.request({ method: "eth_requestAccounts" });
      const from = accounts && accounts[0];
      await ensureBase(eth);
      setStatus(statusEl, "Confirm the voluntary 1.00 USDC donation in your wallet...");
      const hash = await eth.request({
        method: "eth_sendTransaction",
        params: [{ from, to: USDC_BASE, data: usdcTransferCalldata(), value: "0x0" }],
      });
      $("txHashInput").value = hash;
      setStatus(statusEl, "Thank you! Donation sent. Waiting for Base confirmation...");
      await waitForReceipt(eth, hash);
      const ok = await checkAccess({ txHash: hash }, null);
      setStatus(statusEl, ok ? "Thank you for supporting the Base privacy ecosystem. Your donation is verified, so more reveals are unlocked." : "Donation sent. If it does not verify yet, paste the transaction hash under Verify in a moment.", ok ? "ok" : "locked");
    } catch (err) {
      setStatus(statusEl, err && err.code === 4001 ? "Donation was cancelled in the wallet." : "Donation could not be sent: " + ((err && err.message) || "unknown error"), "err");
    } finally {
      donateBtn.disabled = false;
    }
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
  setStatus(status, "Unlocking...");
  try {
    const body = { envelopeId: state.extractEnvelopeId };
    if (state.access && state.access.walletAddress) body.walletAddress = state.access.walletAddress;
    if (state.access && state.access.txHash) body.txHash = state.access.txHash;
    const { status: s, data } = await api("/api/unlock", body);
    if (s === 403) {
      if (data.trialUsed) markTrialUsed();
      $("revealedSecret").value = "";
      $("revealResult").hidden = true;
      $("postUnlockSupport").hidden = true;
      if (!state.passVerified) {
        setStatus($("accessStatus"), data.freeTrialAvailable ? (data.error || "That pass could not be verified.") : "Your free first unlock has been used. Hold 10,000,000 YOUCOG for unlimited unlocks, or support the ecosystem with a voluntary Base donation.", data.freeTrialAvailable ? "err" : "locked");
      }
      renderAccessStateKeepingStatus();
      if (state.trialUsed && !state.passVerified) {
        $("gateSupport").hidden = false;
        $("gateSupport").scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return setStatus(status, data.freeTrialAvailable ? "That pass could not be verified. Your free first unlock is still ready." : "Reveal locked. Your free first unlock has been used. See the options above to keep revealing.", "err");
    }
    if (s !== 200 || !data.sealingKey) return setStatus(status, data.error || "Could not unlock right now.", "err");
    const freeTrial = data.mode === "free-trial";
    if (freeTrial) markTrialUsed();
    setStatus(status, "Decrypting on your device...");
    try {
      const secret = await openSecret({ payload: state.extractPayload, passphrase: pass, sealingKey: data.sealingKey });
      $("revealedSecret").value = secret;
      $("revealResult").hidden = false;
      setStatus(status, freeTrial ? "Secret revealed with your free first unlock. It was decrypted locally in your browser." : "Secret revealed. It was decrypted locally in your browser.", "ok");
      if (freeTrial) {
        $("postUnlockSupport").hidden = false;
        renderAccessStateKeepingStatus();
        $("passDrawerStatus").textContent = "Free Unlock Used.";
      }
    } catch (e) {
      $("revealedSecret").value = "";
      $("revealResult").hidden = true;
      $("postUnlockSupport").hidden = true;
      setStatus(status, (e.message || "Could not decrypt.") + (freeTrial ? " Note: your free first unlock was used for this attempt." : ""), "err");
      if (freeTrial) renderAccessStateKeepingStatus();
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
  const ok = await copyText(text);
  toast(ok ? "Secret copied" : "Press and hold the secret to copy it");
  if (ok) {
    $("copySecret").textContent = "Copied";
    setTimeout(() => { $("copySecret").textContent = "Copy"; }, 1800);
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

mountAllSupport();
refreshTrialStatus();
