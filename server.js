const dnsNode = require('dns');
try { if (typeof dnsNode.setDefaultResultOrder === 'function') dnsNode.setDefaultResultOrder('ipv4first'); } catch (e) {}
const express = require('express');
const path = require('path');
const crypto = require('crypto');
const selfbotLib = require('discord.js-selfbot-v13');
const { Client, RichPresence } = selfbotLib;
const SpotifyRPC = selfbotLib.SpotifyRPC; // native Spotify-style activity (Play on Spotify button + logo)

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '20mb' }));

// send the main page compressed, so it loads much faster
let pageCache = null;
function sendPage(req, res) {
  try {
    const file = path.join(__dirname, 'index.html');
    const mtime = fsNode.statSync(file).mtimeMs;
    if (!pageCache || pageCache.mtime !== mtime) {
      const raw = fsNode.readFileSync(file);
      pageCache = { mtime, raw, gz: require('zlib').gzipSync(raw) };
    }
    res.set({ 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', Vary: 'Accept-Encoding' });
    if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
      res.set('Content-Encoding', 'gzip');
      return res.send(pageCache.gz);
    }
    return res.send(pageCache.raw);
  } catch (e) {
    return res.sendFile(path.join(__dirname, 'index.html'));
  }
}
app.use((req, res, next) => { try { rememberOAuth(req, res); } catch (e) {} next(); });

// Pure in-memory per-browser-session store (100% isolated per user/browser)
const userSessions = new Map();
const externalAssetCache = new Map();
let cachedGames = [];
const gameExeById = new Map();

const NEXUS_LOGO_URL = 'https://myimgs.org/storage/images/87001/1000048092.png';
// Verified Discord application IDs that reliably process external assets (mp:external/...)
// Real Discord Application IDs that support /applications/:id/external-assets
const FALLBACK_ASSET_APP_IDS = [
  '463151177836658699', // PreMiD
  '383226320970055681', // Visual Studio Code
  '463097721130188830', // YouTube Music / PreMiD
  '926541425682829352', // SoundCloud
  '802958789555781663', // Crunchyroll
  '356875570916753438', // Twitch
  '438122941302046720'  // Xbox
];

// Periodic cleanup of stale disconnected sessions
setInterval(() => {
  const now = Date.now();
  for (const [sid, entry] of userSessions.entries()) {
    // sessions with a saved token keep trying to reconnect for 24h; others are dropped after 1h
    if (!entry.info.connected && now - entry.lastSeen > (entry.token ? 24 : 1) * 60 * 60 * 1000) {
      if (entry.keepAliveTimer) clearInterval(entry.keepAliveTimer);
      if (entry.rotationTimer) clearInterval(entry.rotationTimer);
      if (entry.dynamicGameTimer) clearTimeout(entry.dynamicGameTimer);
      if (entry.gameSession?.timer) clearInterval(entry.gameSession.timer);
      userSessions.delete(sid);
    }
  }
  for (const [k, v] of hostedMemoryImages.entries()) {
    if (now - v.createdAt > 24 * 60 * 60 * 1000) {
      hostedMemoryImages.delete(k);
    }
  }
}, 15 * 60 * 1000);

function getSessionId(req) {
  const oauthUser = oauthUserFromReq(req); // logged in with Discord (cookie)
  if (oauthUser) return `oauth:${oauthUser.id}`;
  const headerSid = req.headers['x-nexus-session'] || (req.query && req.query.sid) || parseCookies(req).nx_token_sid;
  if (headerSid && /^[a-zA-Z0-9_-]{12,64}$/.test(String(headerSid))) {
    return String(headerSid);
  }
  return crypto.randomBytes(20).toString('hex');
}

function defaultInfo() {
  return {
    connected: false,
    user: null,
    userId: null,
    avatar: null,
    activeGame: null,
    activeDetails: null,
    customStatus: null,
    afkResponder: { enabled: false, message: '' }
  };
}

function getOrCreateSession(sid) {
  if (!userSessions.has(sid)) {
    userSessions.set(sid, {
      sid,
      token: null,
      client: null,
      keepAliveTimer: null,
      reconnecting: false,
      info: defaultInfo(),
      activeRPC: null,
      slots: { game: null, media: null },
      lastSlot: 'game',
      gameSession: null,
      customStatus: null,
      afkConfig: { enabled: false, message: "I'm away right now, I'll reply soon!" },
      afkCooldowns: new Map(),
      device: 'desktop',
      installationId: null,
      installationFetchedAt: 0,
      analyticsToken: null,
      scienceSeq: 0,
      clientLaunchId: crypto.randomUUID(),
      heartbeatSessionId: crypto.randomUUID(),
      lastSeen: Date.now()
    });
  }
  const entry = userSessions.get(sid);
  entry.lastSeen = Date.now();
  // Discord login: rebuild the connection if the in-memory session is new (restart / cleanup)
  if (sid.startsWith('oauth:') && entry.mode !== 'oauth') {
    const user = oauthUsers.get(sid.slice(6));
    if (user) {
      initOAuthEntry(entry, user);
      if (user.slots) {
        entry.slots = { game: user.slots.game || null, media: user.slots.media || null };
        refreshPrimary(entry);
      }
    }
  }
  return entry;
}



function sanitizeImageInput(val) {
  if (!val || typeof val !== 'string') return '';
  let s = val.trim();
  if (!s) return '';
  if (s.startsWith('mp:')) return s;
  if (/^data:[a-zA-Z0-9.+\/-]*;base64,/i.test(s)) return s;

  // links the server can never open (they only exist inside your phone/browser)
  if (/^(blob|javascript|file|ftp|about|chrome|content|intent):/i.test(s)) return '';

  // a single link whose file name has spaces ("https://x.com/my pic.gif"): keep it whole, spaces get encoded
  if (/^https?:\/\//i.test(s) && !/[\n<>"'`]/.test(s) && /\.(png|jpe?g|gif|webp|avif|bmp|heic|tiff?)(\?\S*)?$/i.test(s)) {
    try { return new URL(s).href; } catch (e) {}
  }

  // pull the link out of messy pasted text: "<url>", [label](url), "quotes", several lines, text around it
  const m = s.match(/https?:\/\/[^\s<>"'`\])]+/i);
  if (m) s = m[0].replace(/[.,;:!?]+$/, '');
  else if (s.startsWith('//')) s = `https:${s.split(/\s/)[0]}`;
  else if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(\/\S*)?$/.test(s.split(/\s/)[0])) s = `https://${s.split(/\s/)[0]}`;
  else if (/^[A-Za-z0-9_.-]{1,64}$/.test(s)) return s; // a plain Discord asset name
  else return '';

  try {
    return new URL(s).href; // encodes spaces / non-English characters the way Discord expects
  } catch (e) {
    return '';
  }
}

const hostedMemoryImages = new Map();

async function fetchWithTimeout(url, options = {}, ms = 9000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/* ====================================================================
   IMAGE / GIF PIPELINE (rewritten)
   upload -> public URL -> Discord external-assets -> mp:external/...
   ==================================================================== */
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;      // what we hand to Discord / hosts
const MAX_UPLOAD_BYTES = 12 * 1024 * 1024;    // what users may upload (big GIFs get auto-shrunk)
const MAX_HOSTED_BYTES = 10 * 1024 * 1024;    // total RAM budget for the /i/ self-host fallback
const DOWNLOAD_CAP = MAX_UPLOAD_BYTES;
const ASSET_CACHE_TTL = 3 * 60 * 60 * 1000;
const MAX_HOSTED_IMAGES = 16;

// Public base URL of THIS server (used for the /i/ self-host fallback).
// Set PUBLIC_URL in your env to force it, otherwise it is learned from incoming requests.
let publicBaseUrl = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');

function isPrivateHost(hostWithPort) {
  const h = String(hostWithPort || '').toLowerCase().replace(/:\d+$/, '');
  return !h || h === 'localhost' || h === '[::1]' ||
    /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h);
}

app.use((req, res, next) => {
  if (!process.env.PUBLIC_URL) {
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (host && !isPrivateHost(host)) {
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
      publicBaseUrl = `${proto}://${host}`;
    }
  }
  next();
});

function sniffImageMime(buf) {
  if (!buf || buf.length < 12) return '';
  const head6 = buf.slice(0, 6).toString('latin1');
  if (head6 === 'GIF87a' || head6 === 'GIF89a') return 'image/gif';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return '';
}

function extFromMime(mime) {
  return ({ 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' })[mime] || 'png';
}

/* --- Automatic GIF optimizer (sharp is optional; runs in an isolated child process so native SIGFPE/136 cannot crash the server) --- */
const { spawn: spawnChild } = require('child_process');
let sharpLib = false;
try {
  require.resolve('sharp');
  sharpLib = true;
} catch (e) {
  sharpLib = false;
}

const SHRINK_TARGET_BYTES = 1.5 * 1024 * 1024; // small files load fast in Discord
let shrinkChain = Promise.resolve();

// Only one shrink at a time, so a burst of uploads can't spike CPU/RAM and crash the server
function runShrinkJob(fn) {
  const job = shrinkChain.then(fn, fn);
  shrinkChain = job.catch(() => {});
  return job;
}

const SHARP_WORKER_CODE = `
const sharp = require('sharp');
sharp.cache(false);
sharp.concurrency(1);
if (typeof sharp.simd === 'function') sharp.simd(false);
const op = process.argv[1];
const opts = JSON.parse(process.argv[2] || '{}');
const chunks = [];
process.stdin.on('data', c => chunks.push(c));
process.stdin.on('end', async () => {
  try {
    const buffer = Buffer.concat(chunks);
    if (op === 'gif') {
      const input = () => sharp(buffer, { animated: true, limitInputPixels: 120e6 });
      const meta = await input().metadata();
      const w = meta.width || 0;
      const pageH = meta.pageHeight || meta.height || 0;
      const pages = meta.pages || 1;
      if (!w || !pageH) { process.stdout.write(buffer); return; }
      const maxSide = Math.max(w, pageH);
      const needs = opts.force || buffer.length > ${1.5 * 1024 * 1024} || maxSide > 480 || pages > 120;
      if (!needs || w * pageH * pages * 4 > 450 * 1024 * 1024) { process.stdout.write(buffer); return; }
      const startDim = Math.min(opts.maxDim || 400, maxSide);
      const steps = [startDim, 400, 320, 256, 192].filter((d, i, a) => d <= startDim && a.indexOf(d) === i);
      let best = buffer;
      for (const dim of steps) {
        const out = await input().resize({ width: dim, height: dim, fit: 'inside', withoutEnlargement: true }).gif({ effort: 3, colours: dim <= 256 ? 128 : 256 }).toBuffer();
        if (out.length < best.length) best = out;
        if (out.length <= ${1.5 * 1024 * 1024}) break;
      }
      process.stdout.write(best);
    } else if (op === 'static') {
      const open = () => sharp(buffer, { limitInputPixels: 120e6 });
      const meta = await open().metadata();
      if ((meta.pages || 1) > 1) { process.stdout.write(buffer); return; }
      const maxSide = Math.max(meta.width || 0, meta.height || 0);
      if (!maxSide || (buffer.length <= 1048576 && maxSide <= 1024)) { process.stdout.write(buffer); return; }
      let pipe = open().rotate().resize({ width: 512, height: 512, fit: 'inside', withoutEnlargement: true });
      if (opts.mime === 'image/png') pipe = pipe.png({ compressionLevel: 9, effort: 6 });
      else if (opts.mime === 'image/jpeg') pipe = pipe.jpeg({ quality: 86, mozjpeg: true });
      else pipe = pipe.webp({ quality: 86 });
      const out = await pipe.toBuffer();
      process.stdout.write(out.length < buffer.length ? out : buffer);
    } else if (op === 'toPng') {
      const meta = await sharp(buffer, { limitInputPixels: 120e6 }).metadata();
      if (!['heif', 'avif', 'tiff', 'jxl', 'jp2'].includes(meta.format)) process.exit(2);
      const out = await sharp(buffer, { limitInputPixels: 120e6 }).rotate().resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer();
      process.stdout.write(out);
    } else if (op === 'square') {
      const out = await sharp(buffer, { limitInputPixels: 120e6 }).rotate().resize(512, 512, { fit: 'cover' }).png().toBuffer();
      process.stdout.write(out);
    } else {
      process.exit(2);
    }
  } catch (e) {
    process.exit(1);
  }
});
`;

function runSharpWorker(op, buffer, opts = {}, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const child = spawnChild(process.execPath, ['-e', SHARP_WORKER_CODE, op, JSON.stringify(opts)], {
      stdio: ['pipe', 'pipe', 'ignore']
    });
    const outChunks = [];
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill('SIGKILL'); } catch (e) {}
      reject(new Error('sharp worker timeout'));
    }, timeoutMs);
    if (timer.unref) timer.unref();
    child.stdout.on('data', c => outChunks.push(c));
    child.on('error', err => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', code => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const out = Buffer.concat(outChunks);
      if (code === 0 && out.length > 0) resolve(out);
      else reject(new Error(`sharp worker exited ${code}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(buffer);
  });
}

async function shrinkGifNow(buffer, opts) {
  try {
    const out = await runSharpWorker('gif', buffer, opts, 24000);
    return sniffImageMime(out) === 'image/gif' ? out : buffer;
  } catch (e) {
    return buffer;
  }
}

async function shrinkStaticNow(buffer, mime) {
  try {
    const out = await runSharpWorker('static', buffer, { mime }, 14000);
    return sniffImageMime(out) === mime ? out : buffer;
  } catch (e) {
    return buffer;
  }
}

// Big PNG/JPG/WEBP files are resized too (RPC art is shown small, so 512px is plenty and loads much faster)
async function optimizeStatic(buffer, mime) {
  if (!sharpLib || mime === 'image/gif') return buffer;
  let timer;
  try {
    return await Promise.race([
      runShrinkJob(() => shrinkStaticNow(buffer, mime)),
      new Promise(r => { timer = setTimeout(() => r(buffer), 15000); if (timer.unref) timer.unref(); })
    ]);
  } catch (e) {
    return buffer;
  } finally {
    clearTimeout(timer);
  }
}

async function optimizeGif(buffer, opts = {}) {
  if (!sharpLib || sniffImageMime(buffer) !== 'image/gif') return buffer;
  let timer;
  try {
    return await Promise.race([
      runShrinkJob(() => shrinkGifNow(buffer, opts)),
      new Promise(r => { timer = setTimeout(() => r(buffer), 25000); if (timer.unref) timer.unref(); })
    ]);
  } catch (e) {
    return buffer;
  } finally {
    clearTimeout(timer);
  }
}

/* --- Safe downloading of user-supplied links (blocks internal addresses, caps size) --- */
const dnsPromises = require('dns').promises;

function isPrivateIp(ip) {
  const v = String(ip || '').toLowerCase();
  if (!v) return true;
  if (v.includes(':')) {
    return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') ||
      /^::ffff:(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(v);
  }
  const p = v.split('.').map(Number);
  if (p.length !== 4 || p.some(n => isNaN(n))) return true;
  return p[0] === 0 || p[0] === 10 || p[0] === 127 || (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || p[0] >= 224;
}

async function isSafePublicUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (/^[\d.]+$/.test(host) || host.includes(':')) return !isPrivateIp(host);
    const addrs = await dnsPromises.lookup(host, { all: true });
    return addrs.length > 0 && addrs.every(a => !isPrivateIp(a.address));
  } catch (e) {
    return false;
  }
}

async function readCapped(resp, cap) {
  if (!resp.body || typeof resp.body.getReader !== 'function') {
    const buf = Buffer.from(await resp.arrayBuffer());
    return buf.length > cap ? null : buf;
  }
  const reader = resp.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > cap) {
      try { await reader.cancel(); } catch (e) {}
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

// AVIF / HEIF / TIFF / JPEG-XL photos (phones, screenshots) are turned into PNG so Discord can always show them.
// (SVG is deliberately not rendered: it could be abused to read files from the server.)
async function toSupportedImage(buffer) {
  const mime = sniffImageMime(buffer);
  if (mime) return { buffer, mime };
  if (!sharpLib) return null;
  try {
    const out = await runShrinkJob(() => runSharpWorker('toPng', buffer, {}, 14000));
    return sniffImageMime(out) === 'image/png' ? { buffer: out, mime: 'image/png' } : null;
  } catch (e) {
    return null;
  }
}

function selfHostBuffer(buffer, mime) {
  if (!publicBaseUrl || buffer.length > MAX_IMAGE_BYTES) return '';
  const usedBytes = () => { let n = 0; for (const v of hostedMemoryImages.values()) n += v.buffer.length; return n; };
  while (hostedMemoryImages.size >= MAX_HOSTED_IMAGES ||
         (hostedMemoryImages.size > 0 && usedBytes() + buffer.length > MAX_HOSTED_BYTES)) {
    const oldest = hostedMemoryImages.keys().next().value;
    hostedMemoryImages.delete(oldest);
  }
  const key = `${crypto.randomBytes(8).toString('hex')}.${extFromMime(mime)}`;
  hostedMemoryImages.set(key, { buffer, mime, createdAt: Date.now() });
  return `${publicBaseUrl}/i/${key}`;
}

function makeForm(fields, buffer, mime, filename, fileField) {
  const form = new FormData();
  Object.entries(fields).forEach(([k, v]) => form.append(k, v));
  form.append(fileField, new Blob([buffer], { type: mime }), filename);
  return form;
}

// Make sure a host really serves our file back unchanged (some hosts flatten/recompress GIFs)
async function probeHostedUrl(url, mime, origBytes) {
  if (mime !== 'image/gif' && mime !== 'image/webp') return true;
  try {
    const r = await fetchWithTimeout(url, {
      redirect: 'follow',
      headers: { 'User-Agent': BROWSER_UA, Range: 'bytes=0-1023' }
    }, 4000);
    if (!r.ok) return false; // 200 or 206 are both fine
    let head;
    if (r.body && typeof r.body.getReader === 'function') {
      const rd = r.body.getReader();
      const { value } = await rd.read();
      try { await rd.cancel(); } catch (e) {}
      head = Buffer.from(value || []);
    } else {
      head = Buffer.from(await r.arrayBuffer());
    }
    if (sniffImageMime(head) !== mime) return false; // converted to another format
    const range = r.headers.get('content-range'); // e.g. "bytes 0-1023/12345"
    const total = range ? Number(String(range).split('/')[1]) : Number(r.headers.get('content-length') || 0);
    if (total && total < origBytes * 0.5) return false; // truncated / re-encoded
    return true;
  } catch (e) {
    return true; // can't check right now: don't throw away a good upload
  }
}

async function uploadBufferToPublicHost(buffer, mime, names) {
  const filename = `nexus_${Date.now()}.${extFromMime(mime)}`;
  const b64 = () => buffer.toString('base64');
  const okUrl = t => /^https?:\/\/\S+$/i.test(t) && !/error/i.test(t);

  const hosts = {
    catbox: async () => {
      const r = await fetchWithTimeout('https://catbox.moe/user/api.php', {
        method: 'POST',
        headers: { 'User-Agent': BROWSER_UA },
        body: makeForm({ reqtype: 'fileupload' }, buffer, mime, filename, 'fileToUpload')
      }, 5000);
      const t = (await r.text()).trim();
      if (!r.ok || !okUrl(t)) throw new Error('catbox');
      return t;
    },
    freeimage: async () => {
      const body = new URLSearchParams({
        key: '6d207e02198a847aa98d0a2a901485a5', action: 'upload', source: b64(), format: 'json'
      });
      const r = await fetchWithTimeout('https://freeimage.host/api/1/upload', { method: 'POST', body }, 5000);
      const j = await r.json();
      const u = j?.image?.url;
      if (!r.ok || !u || !okUrl(u)) throw new Error('freeimage');
      return u;
    },
    litterbox: async () => {
      const r = await fetchWithTimeout('https://litterbox.catbox.moe/resources/internals/api.php', {
        method: 'POST',
        headers: { 'User-Agent': BROWSER_UA },
        body: makeForm({ reqtype: 'fileupload', time: '72h' }, buffer, mime, filename, 'fileToUpload')
      }, 5000);
      const t = (await r.text()).trim();
      if (!r.ok || !okUrl(t)) throw new Error('litterbox');
      return t;
    },
    x0: async () => {
      const r = await fetchWithTimeout('https://0x0.st', {
        method: 'POST',
        headers: { 'User-Agent': 'ProjectRPC/2.7 (image host client)' },
        body: makeForm({}, buffer, mime, filename, 'file')
      }, 5000);
      const t = (await r.text()).trim();
      if (!r.ok || !okUrl(t)) throw new Error('0x0');
      return t;
    }
  };

  // Race the hosts; permanent ones start now, backups start a moment later only if nobody has won yet.
  const order = Array.isArray(names) && names.length ? names : ['catbox', 'freeimage', 'litterbox', 'x0'];
  const stagger = Array.isArray(names) && names.length ? {} : { litterbox: 1000, x0: 2000 };
  let settled = false;
  const run = async name => {
    if (stagger[name]) await sleep(stagger[name]);
    if (settled) throw new Error('skipped');
    const url = await hosts[name]();
    // catbox/litterbox/0x0 store files untouched; only freeimage may recompress, so only it is checked
    if (name === 'freeimage' && !(await probeHostedUrl(url, mime, buffer.length))) throw new Error('freeimage altered the file');
    return url;
  };
  const result = Promise.any(order.map(run));
  result.then(() => { settled = true; }, () => { settled = true; });
  try { return await result; } catch (e) { return ''; }
}

async function uploadDataUrlToPublicHost(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([a-zA-Z0-9.+\/-]*);base64,(.+)$/);
  if (!m) return '';
  const rawBuffer = Buffer.from(m[2], 'base64');
  if (!rawBuffer.length || rawBuffer.length > MAX_UPLOAD_BYTES) return '';
  // Trust the real file bytes, not the declared mime (fixes GIFs mislabeled as png/jpg); odd formats become PNG
  const supported = await toSupportedImage(rawBuffer);
  if (!supported) return ''; // not a picture we can use
  const original = supported.buffer;
  const mime = supported.mime;
  // Big / oversized GIFs are shrunk automatically so Discord can always load them
  const buffer = mime === 'image/gif' ? await optimizeGif(original) : await optimizeStatic(original, mime);
  if (buffer.length > MAX_IMAGE_BYTES) return '';

  const hosted = await uploadBufferToPublicHost(buffer, mime);
  if (hosted) return hosted;
  return selfHostBuffer(buffer, mime);
}

function normalizeDiscordCdnUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes('imgur.com') && !u.hostname.startsWith('i.')) {
      const id = u.pathname.replace(/^\/+(gallery\/|a\/)?/, '').split('/')[0].replace(/\.\w+$/, '');
      if (id && /^[a-zA-Z0-9]{5,10}$/.test(id)) {
        return `https://i.imgur.com/${id}.${/gif/i.test(rawUrl) ? 'gif' : 'png'}`;
      }
    }
    if (u.hostname === 'github.com' && u.pathname.includes('/blob/')) {
      return rawUrl.replace('https://github.com/', 'https://raw.githubusercontent.com/').replace('/blob/', '/');
    }
  } catch (e) {}
  return rawUrl;
}

// Discord-hosted image -> "mp:" path. Public assets (game icons, avatars, emojis...) never expire and need no
// request to Discord at all. Attachments are signed links that expire, so they keep their query string.
function discordCdnToMp(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.hostname === 'media.discordapp.net' || u.hostname === 'cdn.discordapp.com') {
      const p = u.pathname.replace(/^\/+/, '');
      if (/^(ephemeral-)?attachments\//.test(p)) return `mp:${p}${u.search || ''}`;
      if (/^(app-icons|app-assets|avatars|icons|banners|emojis|stickers|role-icons|guild-events|splashes|discovery-splashes|channel-icons|clan-badges|avatar-decoration-presets)\//.test(p)) return `mp:${p}`;
    }
  } catch (e) {}
  return '';
}

// What Discord last answered when we asked it to proxy an image (shown to the user when everything fails)
const assetDiag = { last: '' };
let workingAssetAppId = ''; // the application id that last worked for external assets (asset paths work with any id)

async function fetchDiscordExternalAsset(token, appId, imageUrl) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const resp = await fetchWithTimeout(`https://discord.com/api/v9/applications/${appId}/external-assets`, {
        method: 'POST',
        headers: {
          Authorization: token,
          'Content-Type': 'application/json',
          'User-Agent': BROWSER_UA,
          Origin: 'https://discord.com',
          Referer: 'https://discord.com/channels/@me'
        },
        body: JSON.stringify({ urls: [imageUrl] })
      }, 10000);
      if (resp.status === 429) {
        // rate limited: wait the time Discord asks for (max 4s), then try once more
        let wait = 1500;
        try { const j = await resp.json(); wait = Math.min(4000, Math.max(300, Number(j.retry_after) * 1000 || 1500)); } catch (e) {}
        await sleep(wait);
        continue;
      }
      if (!resp.ok) {
        let msg = '';
        try { const j = await resp.json(); msg = String(j.message || j.captcha_key || (j.code ? `code ${j.code}` : '')).slice(0, 80); } catch (e) {}
        assetDiag.last = `HTTP ${resp.status}${msg ? ` ${msg}` : ''}`;
        return '';
      }
      const data = await resp.json();
      const p = Array.isArray(data) && data[0]?.external_asset_path;
      if (p) { workingAssetAppId = appId; return p.startsWith('mp:') ? p : `mp:${p}`; }
      assetDiag.last = 'empty answer';
      return '';
    } catch (e) {
      assetDiag.last = String(e && e.message || 'network error').slice(0, 60);
      return '';
    }
  }
  return '';
}

async function getExternalViaLib(client, appId, imageUrl) {
  try {
    if (typeof RichPresence.getExternal !== 'function') return '';
    const res = await Promise.race([
      RichPresence.getExternal(client, appId, imageUrl),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 10000))
    ]);
    const p = Array.isArray(res) && res[0]?.external_asset_path;
    if (p) { workingAssetAppId = appId; return p.startsWith('mp:') ? p : `mp:${p}`; }
  } catch (e) {
    assetDiag.last = String(e && e.message || 'library error').slice(0, 80);
  }
  return '';
}

function firstNonEmpty(promises) {
  return new Promise(resolve => {
    let left = promises.length;
    if (!left) return resolve('');
    promises.forEach(p => p.then(v => {
      if (v) resolve(v);
      else if (--left === 0) resolve('');
    }, () => { if (--left === 0) resolve(''); }));
  });
}

// Ask Discord to proxy this URL. Hedged: start with the user's app id; if it is slow, race backup
// app ids after 1.5s / 3s. The first valid answer wins, so it's fast without hammering Discord.
function resolveViaDiscord(client, appId, token, imageUrl) {
  // start with the id that worked last time (the asset path works for any application id)
  const ids = [...new Set([workingAssetAppId, appId, ...FALLBACK_ASSET_APP_IDS].filter(Boolean))].slice(0, 3);
  const attempt = id => firstNonEmpty([
    getExternalViaLib(client, id, imageUrl),
    token ? fetchDiscordExternalAsset(token, id, imageUrl) : Promise.resolve('')
  ]);
  return new Promise(resolve => {
    let done = false, launched = 0, pending = 0;
    const timers = [];
    const finish = v => {
      if (done) return;
      done = true;
      timers.forEach(clearTimeout);
      resolve(v || '');
    };
    const launch = () => {
      if (done || launched >= ids.length) return;
      const id = ids[launched++];
      pending++;
      attempt(id).catch(() => '').then(v => {
        pending--;
        if (v) return finish(v);
        if (pending === 0) {
          if (launched >= ids.length) finish('');
          else launch(); // failed fast -> try the next app id right away
        }
      });
    };
    launch();
    timers.push(setTimeout(launch, 1500), setTimeout(launch, 3000));
  });
}

// Check that Discord's proxy can really serve the asset. Only a clear "dead" answer counts as failure
// (404/410/5xx or an html page); anything unclear (403/429/network) is accepted so we never block a good asset.
async function verifyAssetPath(assetPath) {
  const m = /^mp:external\/(.+)$/.exec(String(assetPath || ''));
  if (!m) return true;
  try {
    const r = await fetchWithTimeout(`https://media.discordapp.net/external/${m[1]}`, {
      headers: { 'User-Agent': BROWSER_UA, Range: 'bytes=0-63' }
    }, 1500);
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) return false;
    return true;
  } catch (e) {
    return true;
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function decodeHtml(s) {
  return String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\\\//g, '/');
}

function extractPageImages(html, baseUrl) {
  const patterns = [
    /"contentUrl"\s*:\s*"([^"]+)"/ig,
    /<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/ig,
    /<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]*content=["']([^"']+)["']/ig,
    /<meta[^>]+content=["']([^"']+)["'][^>]*property=["']og:image(?::secure_url)?["']/ig,
    /<meta[^>]+name=["']twitter:image["'][^>]*content=["']([^"']+)["']/ig,
    /<meta[^>]+content=["']([^"']+)["'][^>]*name=["']twitter:image["']/ig
  ];
  const found = [];
  for (const re of patterns) {
    let m;
    while ((m = re.exec(html)) !== null) {
      try {
        const abs = new URL(decodeHtml(m[1]), baseUrl).href;
        if (/^https?:\/\//i.test(abs) && !found.includes(abs)) found.push(abs);
      } catch (e) {}
    }
  }
  // Prefer animated results
  return found.sort((a, b) => (/\.gif(\?|$)/i.test(b) ? 1 : 0) - (/\.gif(\?|$)/i.test(a) ? 1 : 0));
}

async function downloadRemote(url, ms = 7000) {
  try {
    let current = url;
    for (let hop = 0; hop < 4; hop++) {
      if (!(await isSafePublicUrl(current))) return null;
      const resp = await fetchWithTimeout(current, {
        redirect: 'manual',
        headers: { 'User-Agent': BROWSER_UA, Accept: 'image/avif,image/webp,image/gif,image/*,*/*;q=0.8' }
      }, ms);
      const loc = resp.status >= 300 && resp.status < 400 && resp.headers.get('location');
      if (loc) { current = new URL(loc, current).href; continue; }
      if (!resp.ok) return null;
      if (Number(resp.headers.get('content-length') || 0) > DOWNLOAD_CAP) return null;
      const buffer = await readCapped(resp, DOWNLOAD_CAP);
      if (!buffer) return null;
      const ct = (resp.headers.get('content-type') || '').toLowerCase();
      const mime = sniffImageMime(buffer);
      if (mime) return { kind: 'image', buffer, mime };
      if (ct.includes('text/html')) return { kind: 'html', html: buffer.toString('utf8') };
      const converted = await toSupportedImage(buffer); // avif / heif / tiff ...
      if (converted) return { kind: 'image', buffer: converted.buffer, mime: converted.mime };
      return null;
    }
  } catch (e) {}
  return null;
}

const pendingResolves = new Map();

// Same image requested twice at once shares one job. If it takes > 22s we answer "failed" now, but the
// job keeps going and caches its result, so the next broadcast of that image is instant.
async function resolveExternalImage(client, appId, imageInput, token = '', trace = null) {
  const key = String(imageInput || '');
  if (!key) return '';
  let job = pendingResolves.get(key);
  if (!job) {
    job = resolveExternalImageInner(client, appId, imageInput, token, trace).catch(() => '')
      .finally(() => pendingResolves.delete(key));
    pendingResolves.set(key, job);
  }
  let timer;
  const deadline = new Promise(r => { timer = setTimeout(() => r(''), 22000); if (timer.unref) timer.unref(); });
  try { return await Promise.race([job, deadline]); } finally { clearTimeout(timer); }
}

// Links that stop working later (Discord attachments, signed/expiring links): copy them to a permanent host
function isExpiringLink(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if ((u.hostname === 'cdn.discordapp.com' || u.hostname === 'media.discordapp.net') && /^\/(ephemeral-)?attachments\//.test(u.pathname)) return true;
    return /(^|&)(X-Amz-Expires|X-Amz-Signature|Expires|Signature|ex|hm)=/i.test(u.search.replace(/^\?/, ''));
  } catch (e) {
    return false;
  }
}

function buildCandidateImageUrls(rawUrl) {
  const candidates = [];
  const add = u => { if (u && /^https?:\/\//i.test(u) && !candidates.includes(u)) candidates.push(u); };
  if (/^http:\/\//i.test(rawUrl)) add(rawUrl.replace(/^http:/i, 'https:')); // Discord prefers https
  add(rawUrl);
  try {
    const u = new URL(rawUrl);
    if (u.hostname.includes('imgur.com')) {
      const last = u.pathname.split('/').filter(Boolean).pop() || '';
      const baseId = last.replace(/\.(png|jpe?g|gif|webp|mp4|gifv)$/i, '');
      if (baseId) {
        const gif = /gif/i.test(rawUrl);
        (gif ? ['.gif', '.png', '.jpg'] : ['.png', '.jpg', '.gif']).forEach(ext => add(`https://i.imgur.com/${baseId}${ext}`));
      }
    }
    if (u.hostname.includes('giphy.com') && !/^media\d*\.giphy\.com$|^i\.giphy\.com$/.test(u.hostname)) {
      const id = (u.pathname.split('-').pop() || '').split('/')[0].replace(/[^a-zA-Z0-9]/g, '');
      if (id.length >= 4) add(`https://media.giphy.com/media/${id}/giphy.gif`);
    }
    // giphy .mp4 / .webp renditions -> .gif
    if (/media\d*\.giphy\.com/.test(u.hostname)) {
      add(rawUrl.replace(/\/[^/]+\.(mp4|webp)(\?.*)?$/i, '/giphy.gif'));
    }
  } catch (e) {}
  return candidates.slice(0, 4);
}

async function resolveExternalImageInner(client, appId, imageInput, token = '', trace = null) {
  const note = m => { if (trace) trace.push(m); };
  if (!imageInput) return '';
  let target = sanitizeImageInput(imageInput);
  if (!target) return '';
  if (target.startsWith('mp:')) return target;

  if (target.startsWith('data:')) {
    target = await uploadDataUrlToPublicHost(target);
    if (!target) return '';
  }
  if (!/^https?:\/\//i.test(target)) return target; // plain asset key name

  const activeToken = token || client?.token || '';

  // Discord's own public images: use the media proxy path directly (instant, can't fail)
  const directMp = discordCdnToMp(target);
  if (directMp && !/^mp:(ephemeral-)?attachments\//.test(directMp)) return directMp;

  const cached = externalAssetCache.get(target);
  if (cached && Date.now() - cached.at < ASSET_CACHE_TTL) return cached.path;

  const remember = path => {
    while (externalAssetCache.size >= 400) externalAssetCache.delete(externalAssetCache.keys().next().value);
    externalAssetCache.set(target, { path, at: Date.now() });
    return path;
  };

  // 1) Page links (tenor/giphy/any site) -> real image URL
  let direct = normalizeDiscordCdnUrl(target);
  const isTenorPage = /(^|\.)tenor\.com$/i.test(new URL(direct).hostname) && !/\.(gif|png|jpe?g|webp)(\?|$)/i.test(direct);
  const isGiphyPage = /(^|\.)giphy\.com$/i.test(new URL(direct).hostname) && /\/gifs?\//i.test(direct);
  if (isTenorPage || isGiphyPage) {
    const page = await downloadRemote(direct);
    if (page?.kind === 'html') {
      const imgs = extractPageImages(page.html, direct);
      if (imgs[0]) direct = imgs[0];
    }
  }

  // 2) Fast path: let Discord proxy the URL(s). One quick retry covers rate limits / slow GIF fetches.
  //    (Expiring links skip it: they would work today and break tomorrow, so they are saved permanently below.)
  let unverified = '';
  const expiring = isExpiringLink(direct);
  const candidates = expiring ? [] : buildCandidateImageUrls(direct);
  for (let i = 0; i < candidates.length; i++) {
    let out = await resolveViaDiscord(client, appId, activeToken, candidates[i]);
    if (!out && i === 0) {
      await sleep(700);
      out = await resolveViaDiscord(client, appId, activeToken, candidates[i]);
    }
    if (out) {
      if (await verifyAssetPath(out)) return remember(out);
      unverified = unverified || out;
    }
  }

  // 3) Slow path: the origin blocks Discord (hotlink protection / page URL / bad headers).
  //    Download it ourselves, then re-host on DIFFERENT hosts one by one until Discord accepts a copy.
  let dl = await downloadRemote(direct);
  if (!dl && /^http:\/\//i.test(target)) dl = await downloadRemote(target); // the site may only speak plain http
  if (dl?.kind === 'html') {
    const imgs = extractPageImages(dl.html, direct);
    for (const img of imgs.slice(0, 2)) {
      const viaDiscord = await resolveViaDiscord(client, appId, activeToken, img);
      if (viaDiscord && await verifyAssetPath(viaDiscord)) return remember(viaDiscord);
      dl = await downloadRemote(img);
      if (dl?.kind === 'image') break;
    }
  }
  if (!dl) note('could not download the image from that link');
  else if (dl.kind !== 'image') note('that link is a web page, not an image');
  else {
    let buf = dl.buffer;
    const mime = dl.mime;
    buf = mime === 'image/gif' ? await optimizeGif(buf) : await optimizeStatic(buf, mime); // only acts on big files
    if (buf.length > MAX_IMAGE_BYTES) {
      note('file is over 8 MB');
    } else {
      if (expiring) {
        // permanent copy first (catbox / freeimage), so the picture keeps working after the original link expires
        const permanentUrl = await uploadBufferToPublicHost(buf, mime, ['catbox', 'freeimage']);
        if (permanentUrl) {
          const out = await resolveViaDiscord(client, appId, activeToken, permanentUrl);
          if (out && await verifyAssetPath(out)) return remember(out);
          if (out) unverified = unverified || out;
        }
      }
      const pipeline = makeUrl => (async () => {
        try {
          const hostedUrl = await makeUrl();
          if (!hostedUrl || hostedUrl === direct) return '';
          const out = await resolveViaDiscord(client, appId, activeToken, hostedUrl);
          if (!out) return '';
          if (await verifyAssetPath(out)) return out;
          unverified = unverified || out;
        } catch (e) {}
        return '';
      })();
      // GIF Discord keeps refusing: a much smaller copy
      const tiny = async () => {
        if (mime !== 'image/gif') return '';
        const small = await optimizeGif(buf, { force: true, maxDim: 256 });
        if (small === buf || small.length >= buf.length) return '';
        return selfHostBuffer(small, mime) || await uploadBufferToPublicHost(small, mime);
      };
      // Try several independent copies at the same time; the first one Discord accepts wins
      let found = await firstNonEmpty([
        pipeline(() => selfHostBuffer(buf, mime)),
        pipeline(() => uploadBufferToPublicHost(buf, mime, ['freeimage'])),
        pipeline(() => uploadBufferToPublicHost(buf, mime, ['litterbox'])),
        pipeline(() => uploadBufferToPublicHost(buf, mime, ['catbox']))
      ]);
      if (!found) {
        found = await firstNonEmpty([
          pipeline(tiny),
          pipeline(() => uploadBufferToPublicHost(buf, mime, ['x0']))
        ]);
      }
      if (found) return remember(found);
      note(`Discord refused every re-hosted copy${assetDiag.last ? ` - Discord said: ${assetDiag.last}` : ''}`);
    }
  }

  // 4) Last resort: Discord CDN attachment links, or the first answer Discord gave us even if we couldn't verify it
  const mp = directMp;
  if (mp) return mp;
  if (unverified) return unverified;

  return '';
}



function parseDiscordEmojiInput(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return null;

  const customMatch = raw.match(/^<(a)?:([a-zA-Z0-9_]{1,32}):(\d{17,20})>$/);
  if (customMatch) {
    return {
      rawEmoji: raw,
      name: customMatch[2],
      id: customMatch[3],
      animated: Boolean(customMatch[1])
    };
  }

  const shorthandMatch = raw.match(/^(a:)?([a-zA-Z0-9_]{1,32}):(\d{17,20})$/);
  if (shorthandMatch) {
    return {
      rawEmoji: raw,
      name: shorthandMatch[2],
      id: shorthandMatch[3],
      animated: Boolean(shorthandMatch[1])
    };
  }

  return {
    rawEmoji: raw.slice(0, 16),
    name: raw.slice(0, 16),
    id: null,
    animated: false
  };
}

// Activity platform: what Discord shows on the activity card ("Playing on PS5", Quest, Xbox ...)
const ACTIVITY_PLATFORMS = ['desktop', 'xbox', 'samsung', 'ios', 'android', 'embedded', 'ps4', 'ps5', 'meta_quest'];
function resolveActivityPlatform(payload, fallbackDevice) {
  const p = String((payload && payload.platform) || '').toLowerCase().replace(/[\s-]+/g, '_');
  if (ACTIVITY_PLATFORMS.includes(p)) return p;
  if (p === 'quest' || p === 'vr') return 'meta_quest';
  // older saved presets only had "device": keep showing what they showed before
  const d = String((payload && payload.device) || fallbackDevice || 'desktop').toLowerCase();
  if (d === 'vr') return 'meta_quest';
  return ACTIVITY_PLATFORMS.includes(d) ? d : 'desktop';
}

function resolveDeviceProperties(device) {
  const d = (device || 'desktop').toLowerCase();
  if (d === 'vr' || d === 'quest' || d === 'meta_quest') {
    return {
      wsProps: { os: 'Windows', browser: 'Discord Client', device: '' },
      platform: 'meta_quest'
    };
  }
  if (d === 'android') {
    return {
      wsProps: { os: 'Android', browser: 'Discord Android', device: 'Discord Android' },
      platform: 'android'
    };
  }
  if (d === 'ios') {
    return {
      wsProps: { os: 'iOS', browser: 'Discord iOS', device: 'Discord iOS' },
      platform: 'ios'
    };
  }
  if (d === 'browser' || d === 'web') {
    return {
      wsProps: { os: 'Windows', browser: 'Chrome', device: '' },
      platform: 'desktop'
    };
  }
  if (d === 'ps4' || d === 'ps5' || d === 'playstation') {
    return {
      wsProps: { os: 'Windows', browser: 'Discord Client', device: '' },
      platform: d === 'ps4' ? 'ps4' : 'ps5'
    };
  }
  if (d === 'xbox') {
    return {
      wsProps: { os: 'Windows', browser: 'Discord Client', device: '' },
      platform: 'xbox'
    };
  }
  return {
    wsProps: { os: 'Windows', browser: 'Discord Client', device: '' },
    platform: 'desktop'
  };
}

// a game's own icon: leave it out and let Discord draw the game itself, so its profile can open
const isOwnAppIcon = p => String(p.largeImage || '').includes(`cdn.discordapp.com/app-icons/${String(p.appId || '').trim()}/`);

async function buildRichPresence(client, payload, fallbackDevice, token = '', opts = {}) {
  const resolvedAppId = isDiscordId(payload.appId) ? String(payload.appId).trim() : '463151177836658699';
  const platform = resolveActivityPlatform(payload, fallbackDevice);
  // a real game (its own Application ID): Discord links the activity to that game's profile
  const isGameApp = payload.slot !== 'media' && isDiscordId(payload.appId) && resolvedAppId !== '463151177836658699';

  let spotifyInfo = null;
  const budget = Number(opts.budgetMs) || 0;
  let spotifyMatched = false;
  if (payload.mediaKind === 'spotify' && typeof SpotifyRPC === 'function') {
    const lookupP = lookupSpotifyTrack(payload.spotifyLookupUrl, payload.appleTrackId, {
      title: payload.details, artist: payload.state, durationSec: payload.durationSec
    }, { fresh: Boolean(payload._spotifyFresh) });
    payload._spotifyFresh = false;
    let found = null;
    if (budget) {
      found = await Promise.race([lookupP, delayUnref(budget).then(() => null)]);
      if (!found && typeof opts.onLate === 'function') {
        lookupP.then(v => { if (v) opts.onLate(); }).catch(() => {});
      }
    } else {
      found = await lookupP;
    }
    spotifyMatched = Boolean(found);
    // Always the native Spotify activity (logo, progress bar, native Play on Spotify button). Found -> real song id,
    // album, artists, cover and length. Not found (yet) -> a placeholder song id, so the card and the button still
    // look exactly real; the server keeps searching and swaps in the real song by itself.
    spotifyInfo = found || { trackId: '', imageId: '', artistIds: [], artistNames: [], title: '', placeholder: true };
    // use Spotify's own length so the progress bar matches the real song (e.g. 07:39)
    if (spotifyInfo && spotifyInfo.durationSec > 0) payload.durationSec = spotifyInfo.durationSec;
  }
  let rpc = null;
  if (spotifyInfo) {
    try { rpc = new SpotifyRPC(client); } catch (e) { rpc = null; spotifyInfo = null; }
  }
  if (!rpc) {
    rpc = new RichPresence(client)
      .setApplicationId(resolvedAppId)
      .setType(payload.activityType || 'PLAYING')
      .setName(payload.name.trim());
  }

  if (typeof rpc.setPlatform === 'function' && platform !== 'desktop') {
    try { rpc.setPlatform(platform); } catch (e) {}
  }

  // Native Spotify card: exact Spotify title and "Artist 1, Artist 2" like the real one
  const detailsText = (spotifyInfo && spotifyInfo.title) ? spotifyInfo.title : payload.details;
  const stateText = (spotifyInfo && spotifyInfo.artistNames && spotifyInfo.artistNames.length)
    ? spotifyInfo.artistNames.join(', ')
    : payload.state;
  if (detailsText && String(detailsText).trim()) {
    let dStr = String(detailsText).trim().slice(0, 128);
    if (dStr.length < 2) dStr += '\u2800';
    rpc.setDetails(dStr);
  }
  if (stateText && String(stateText).trim()) {
    let sStr = String(stateText).trim().slice(0, 128);
    if (sStr.length < 2) sStr += '\u2800';
    rpc.setState(sStr);
  }

  const pSize = parseInt(payload.partySize, 10);
  const pMax = parseInt(payload.partyMax, 10);
  const cleanPartyId = (payload.partyId && String(payload.partyId).trim())
    ? String(payload.partyId).trim().slice(0, 128)
    : '';
  const cleanPartySecret = (payload.partySecret && String(payload.partySecret).trim())
    ? String(payload.partySecret).trim().slice(0, 128)
    : '';

  const hasValidPartySize = !isNaN(pSize) && !isNaN(pMax) && pSize > 0 && pMax >= pSize;
  if (hasValidPartySize || cleanPartyId) {
    const partyObj = {};
    if (hasValidPartySize) {
      partyObj.max = pMax;
      partyObj.current = pSize;
    }
    if (cleanPartyId) {
      partyObj.id = cleanPartyId;
    }
    try {
      rpc.setParty(partyObj);
    } catch (e) {}
  }

  if (cleanPartySecret) {
    if (typeof rpc.setSecrets === 'function') {
      try {
        rpc.setSecrets({ join: cleanPartySecret });
      } catch (e) {}
    } else {
      rpc.secrets = { ...(rpc.secrets || {}), join: cleanPartySecret };
    }
  }

  const now = Date.now();
  const durationMs = Math.round(Number(payload.durationSec) * 1000);
  const hasProgress = payload.timestampMode === 'progress' && durationMs > 0 && durationMs <= 24 * 3600 * 1000;
  if (hasProgress) {
    if (!payload._anchoredStart) {
      const elapsed = Math.max(0, Math.min(Number(payload.elapsedSec) || 0, Number(payload.durationSec)));
      payload._anchoredStart = now - elapsed * 1000;
    }
    // Loop: jump to the current cycle so the bar restarts seamlessly
    if (payload.loop && now >= payload._anchoredStart + durationMs) {
      payload._anchoredStart += Math.floor((now - payload._anchoredStart) / durationMs) * durationMs;
    }
    payload._anchoredEnd = payload._anchoredStart + durationMs;
  }
  if (!hasProgress && !payload._anchoredStart) {
    if (payload.timestampMode === 'now') {
      payload._anchoredStart = now;
    } else if (payload.timestampMode === 'elapsed_1h') {
      payload._anchoredStart = now - 3600000;
    } else if (payload.timestampMode === 'custom') {
      if (payload.customStartMins !== '' && !isNaN(payload.customStartMins)) {
        payload._anchoredStart = now - (parseFloat(payload.customStartMins) * 60 * 1000);
      } else {
        payload._anchoredStart = now;
      }
    }
  }
  if (payload.timestampMode && payload.timestampMode !== 'none' && payload._anchoredStart) {
    rpc.setStartTimestamp(payload._anchoredStart);
  }
  if (hasProgress && payload.timeStyle !== 'elapsed') {
    rpc.setEndTimestamp(payload._anchoredEnd);
  } else if (payload.timestampMode === 'custom' && payload.customEndMins !== '' && !isNaN(payload.customEndMins)) {
    if (!payload._anchoredEnd) {
      payload._anchoredEnd = now + (parseFloat(payload.customEndMins) * 60 * 1000);
    }
    rpc.setEndTimestamp(payload._anchoredEnd);
  }

  // A real game sends NO picture of its own: Discord draws the game's icon itself and opens the game profile
  // on click, exactly like a game Discord detected on your PC. Only a custom picture you chose is sent.
  const rawSmall = sanitizeImageInput(payload.smallImage);
  const rawLarge = sanitizeImageInput(payload.largeImage);
  const largeInvalid = Boolean(String(payload.largeImage || '').trim() && !rawLarge);

  const traceLarge = [];
  const traceSmall = [];
  let resolvedLarge = '';
  let resolvedSmall = '';
  let imagePending = false;
  let spotifyCoverId = spotifyInfo ? spotifyInfo.imageId : '';
  if (spotifyInfo && !spotifyCoverId) spotifyCoverId = await findSpotifyAlbumCover(payload.largeText, payload.state);
  if (spotifyInfo && spotifyCoverId) {
    resolvedLarge = `spotify:${spotifyCoverId}`; // real Spotify cover: the Spotify card only shows these
  } else {
    const wantSmall = Boolean(rawSmall && !spotifyInfo);
    const pLarge = rawLarge ? resolveExternalImage(client, resolvedAppId, rawLarge, token, traceLarge) : Promise.resolve('');
    const pSmall = wantSmall ? resolveExternalImage(client, resolvedAppId, rawSmall, token, traceSmall) : Promise.resolve('');
    let doneLarge = !rawLarge, doneSmall = !wantSmall;
    pLarge.then(v => { resolvedLarge = v || ''; doneLarge = true; }).catch(() => { doneLarge = true; });
    pSmall.then(v => { resolvedSmall = v || ''; doneSmall = true; }).catch(() => { doneSmall = true; });
    const both = Promise.all([pLarge, pSmall]).catch(() => null);
    if (budget) await Promise.race([both, delayUnref(budget)]); else await both;
    imagePending = !(doneLarge && doneSmall);
    if (imagePending && typeof opts.onLate === 'function') both.then(() => opts.onLate());
  }
  if (spotifyInfo) {
    resolvedSmall = ''; // the real Spotify card has no small image
    try {
      const songId = spotifyInfo.trackId || fakeSpotifyId(`${payload.details}|${payload.state}`);
      if (typeof rpc.setSongId === 'function') rpc.setSongId(songId);
      else rpc.sync_id = songId;
      if (spotifyInfo.artistIds && spotifyInfo.artistIds.length && typeof rpc.setArtistIds === 'function') {
        rpc.setArtistIds(...spotifyInfo.artistIds);
      }
      if (spotifyInfo.albumId && typeof rpc.setAlbumId === 'function') rpc.setAlbumId(spotifyInfo.albumId);
    } catch (e) {}
  }

  if (resolvedLarge) {
    rpc.setAssetsLargeImage(resolvedLarge);
    if (payload.largeText && payload.largeText.trim()) {
      rpc.setAssetsLargeText(payload.largeText.trim().slice(0, 128));
    }
  }

  if (resolvedSmall) {
    rpc.setAssetsSmallImage(resolvedSmall);
    if (payload.smallText && payload.smallText.trim()) {
      rpc.setAssetsSmallText(payload.smallText.trim().slice(0, 128));
    }
  }

  let activeButtons = [];
  if (Array.isArray(payload.buttons) && !spotifyInfo) {
    const validButtons = [];
    payload.buttons.slice(0, 2).forEach(btn => {
      if (btn && btn.label && btn.label.trim() && btn.url && btn.url.trim()) {
        let validUrl = btn.url.trim();
        if (!/^https?:\/\//i.test(validUrl)) validUrl = 'https://' + validUrl;
        validUrl = validUrl.replace(/^http:\/\//i, 'https://'); // Discord only accepts https button links
        try {
          if (new URL(validUrl).protocol !== 'https:' || validUrl.length > 512) throw new Error('bad link');
          const cleanLabel = btn.label.trim().slice(0, 32);
          rpc.addButton(cleanLabel, validUrl);
          validButtons.push({ label: cleanLabel, url: validUrl });
        } catch (e) {}
      }
    });

    if (validButtons.length > 0) {
      rpc.buttons = validButtons.map(b => b.label);
      rpc.metadata = { ...(rpc.metadata || {}), button_urls: validButtons.map(b => b.url) };
      activeButtons = validButtons;
    }
  }

  // Streaming activity: Discord only shows the purple badge for Twitch / YouTube links
  let streamUrl = '';
  if (String(payload.activityType || '').toUpperCase() === 'STREAMING' && payload.streamUrl) {
    try {
      const raw = String(payload.streamUrl).trim();
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      const host = u.hostname.replace(/^www\./, '').toLowerCase();
      const ok = host === 'twitch.tv' || host.endsWith('.twitch.tv') || host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be';
      if (ok) streamUrl = u.href;
    } catch (e) {}
  }
  if (streamUrl) {
    try {
      if (typeof rpc.setURL === 'function') rpc.setURL(streamUrl);
      else rpc.url = streamUrl;
    } catch (e) {}
  }

  // Newer Discord fields (what the member list shows + clickable lines). Best-effort: added to the
  // outgoing activity only if the library lets us extend it, otherwise silently ignored.
  const extra = {};
  if (platform && platform !== 'desktop' && ACTIVITY_PLATFORMS.includes(platform)) extra.platform = platform;
  if (isGameApp && !spotifyInfo) {
    extra.application_id = resolvedAppId; // the game's profile opens when the activity is clicked
    extra.type = 0;
    extra.name = String(payload.name).trim();
  }
  const sdt = { name: 0, state: 1, details: 2 }[String(payload.statusDisplayType || '')];
  if (sdt !== undefined) extra.status_display_type = sdt;
  const cleanLink = u => {
    if (!u || typeof u !== 'string') return '';
    try { return new URL(/^https?:\/\//i.test(u.trim()) ? u.trim() : `https://${u.trim()}`).href; } catch (e) { return ''; }
  };
  const dUrl = cleanLink(payload.detailsUrl);
  const sUrl = cleanLink(payload.stateUrl);
  if (dUrl) extra.details_url = dUrl;
  if (sUrl) extra.state_url = sUrl;
  if (streamUrl) { extra.url = streamUrl; extra.type = 1; }
  if (activeButtons.length) {
    // Also put the buttons straight into the outgoing activity, whatever the library does
    extra.buttons = activeButtons.map(b => b.label);
    extra.metadata = { ...(rpc.metadata || {}), button_urls: activeButtons.map(b => b.url) };
  }
  if (isGameApp && !spotifyInfo && extra.type === 0 && String(payload.activityType || 'PLAYING').toUpperCase() !== 'PLAYING') {
    const t = { STREAMING: 1, LISTENING: 2, WATCHING: 3, COMPETING: 5 }[String(payload.activityType).toUpperCase()];
    if (t !== undefined && !(t === 1 && !streamUrl)) extra.type = t;
  }
  if (Object.keys(extra).length && typeof rpc.toJSON === 'function') {
    const baseToJSON = rpc.toJSON.bind(rpc);
    rpc.toJSON = (...args) => ({ ...baseToJSON(...args), ...extra });
  }

  return {
    rpc,
    spotifyNative: Boolean(spotifyInfo),
    spotifyMatched,
    imagePending,
    imageWarnings: {
      largeFailed: Boolean(!imagePending && largeInvalid),
      smallFailed: Boolean(!imagePending && String(payload.smallImage || '').trim() && !rawSmall && !spotifyInfo),
      largeReason: largeInvalid ? 'that is not a valid image link' : (traceLarge[traceLarge.length - 1] || ''),
      smallReason: !rawSmall ? 'that is not a valid image link' : (traceSmall[traceSmall.length - 1] || '')
    }
  };
}

const spotifyTrackCache = new Map();

async function odesliLookup(query) {
  const call = () => fetchWithTimeout(`https://api.song.link/v1-alpha.1/links?${query}&userCountry=US`,
    { headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' } }, 6000);
  let r = await call();
  if (r.status === 429) { // asked to slow down: wait a moment and ask once more
    const asked = Number(r.headers && r.headers.get && r.headers.get('retry-after')) || 0;
    await sleep(Math.min(3000, asked ? asked * 1000 : 1200));
    r = await call();
  }
  if (!r.ok) throw new Error(`odesli ${r.status}`);
  const j = await r.json();
  const link = j?.linksByPlatform?.spotify;
  const uid = String(link?.entityUniqueId || '');
  const trackId = uid.split('::')[1] || (String(link?.url || '').match(/track\/([A-Za-z0-9]+)/) || [])[1] || '';
  if (!trackId) throw new Error('no spotify match');
  const entity = j?.entitiesByUniqueId?.[uid] || {};
  const thumb = String(entity.thumbnailUrl || '');
  const imageId = (thumb.match(/\/image\/([a-f0-9]{40})/i) || [])[1] || '';
  const artistNames = String(entity.artistName || '').split(/\s*,\s*/).filter(Boolean);
  return { trackId, imageId, title: String(entity.title || ''), artistNames };
}

// Spotify's public embed page lists the artists, cover and length of a track (no login needed)
async function fetchSpotifyEmbed(trackId) {
  try {
    const r = await fetchWithTimeout(`https://open.spotify.com/embed/track/${encodeURIComponent(trackId)}`,
      { headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' } }, 4500);
    if (!r.ok) return null;
    const html = await r.text();
    const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
    if (!m) return null;
    const ent = JSON.parse(m[1])?.props?.pageProps?.state?.data?.entity;
    if (!ent) return null;
    const artistIds = (ent.artists || []).map(a => String(a.uri || '').split(':')[2]).filter(Boolean);
    const artistNames = (ent.artists || []).map(a => String(a.name || '')).filter(Boolean);
    const cover = (ent.coverArt?.sources || []).map(s => s.url).find(u => /\/image\/[a-f0-9]{40}/i.test(u)) || '';
    const imageId = (cover.match(/\/image\/([a-f0-9]{40})/i) || [])[1] || '';
    const durationSec = Math.round(Number(ent.duration || ent.duration_ms || 0) / 1000) || 0;
    const albumUri = String((ent.albumOfTrack && ent.albumOfTrack.uri) || (ent.album && ent.album.uri) || '');
    return { artistIds, artistNames, imageId, durationSec, albumId: albumUri.split(':')[2] || '', title: String(ent.name || ent.title || '') };
  } catch (e) {
    return null;
  }
}

// Search text for a song: no quotes, no "(From ...)" / "- Remastered" tails, only the first artist
// 22-character Spotify-style id (same song -> same id), used only when the real song can't be found
function fakeSpotifyId(seed) {
  const digest = crypto.createHash('sha256').update(String(seed || 'song')).digest();
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  let out = '';
  for (let i = 0; i < 22; i++) out += alphabet[digest[i] % alphabet.length];
  return out;
}

function songQuery(title, artist) {
  const t = String(title || '').replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/\s+-\s+.*$/, '').replace(/["“”`]/g, '').replace(/\s+/g, ' ').trim();
  const a = String(artist || '').split(/\s*(?:,|&|;|\band\b|\bfeat\.?\b|\bft\.?\b|\bx\b)\s*/i)[0].replace(/^by\s+/i, '').replace(/["“”`]/g, '').trim();
  return { t: t || String(title || '').trim(), a };
}

// Genius lists the Spotify link of most songs (public search, no account needed)
async function spotifyViaGenius(title, artist) {
  const sq = songQuery(title, artist);
  const headers = { 'User-Agent': BROWSER_UA, Accept: 'application/json' };
  const s = await fetchJson(`https://genius.com/api/search/multi?per_page=5&q=${encodeURIComponent(`${sq.t} ${sq.a}`.trim())}`, { headers }, 6000);
  const songs = (s?.response?.sections || []).flatMap(sec => sec.hits || []).filter(h => h.type === 'song').map(h => h.result).slice(0, 4);
  const tokens = x => normSongTitle(x).split(' ').filter(Boolean);
  const overlap = (a, b) => { const A = tokens(a), B = new Set(tokens(b)); return A.length ? A.filter(w => B.has(w)).length / A.length : 0; };
  for (const song of songs) {
    const artistOk = !sq.a || normSongTitle(song.primary_artist && song.primary_artist.name || '').includes(normSongTitle(sq.a).split(' ')[0] || '~');
    if (!(sameSong(song.title, title) || sameSong(song.title_with_featured, title) || (artistOk && overlap(song.title, sq.t) >= 0.6))) continue;
    const d = await fetchJson(`https://genius.com/api/songs/${song.id}`, { headers }, 6000);
    for (const m of d?.response?.song?.media || []) {
      const mm = String(m.native_uri || m.url || '').match(/spotify[:/]+track[:/]+([A-Za-z0-9]{22})/);
      if (mm) return { trackId: mm[1], imageId: '', artistIds: [] };
    }
  }
  throw new Error('no genius spotify link');
}

// The public track page (the one used for link previews) lists the album, artists, cover and length
async function fetchSpotifyTrackPage(trackId) {
  try {
    const r = await fetchWithTimeout(`https://open.spotify.com/track/${encodeURIComponent(trackId)}`,
      { headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' } }, 5000);
    if (!r.ok) return null;
    const html = await r.text();
    const all = prop => {
      const out = [];
      const a = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]*?content=["']([^"']*)["']`, 'gi');
      const b = new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*?(?:property|name)=["']${prop}["']`, 'gi');
      for (const m of html.matchAll(a)) out.push(m[1]);
      for (const m of html.matchAll(b)) out.push(m[1]);
      return out;
    };
    const one = prop => all(prop)[0] || '';
    const albumId = (one('music:album').match(/album\/([A-Za-z0-9]{22})/) || [])[1] || '';
    const artistIds = all('music:musician').map(u => (u.match(/artist\/([A-Za-z0-9]{22})/) || [])[1]).filter(Boolean);
    const durationSec = Number(one('music:duration')) || 0;
    const imageId = (one('og:image').match(/\/image\/([a-f0-9]{40})/i) || [])[1] || '';
    const title = decodeHtml(one('og:title'));
    if (!albumId && !artistIds.length && !durationSec && !imageId) return null;
    return { albumId, artistIds, durationSec, imageId, title };
  } catch (e) {
    return null;
  }
}

// same song = equal titles, ignoring "(feat. ...)" / "- Remastered" tails (never a loose "contains")
const normSongTitle = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
function cleanSongTitle(t) {
  return normSongTitle(String(t || '').replace(/\s*[\(\[].*?[\)\]]/g, '').replace(/\s+-\s+.*$/, ''));
}
function sameSong(a, b) {
  const x = cleanSongTitle(a), y = cleanSongTitle(b);
  const fx = normSongTitle(a), fy = normSongTitle(b);
  return Boolean(x && y && (x === y || fx === fy)); // exact (after removing the bracket/remaster tails): "Song 2" is not "Song"
}

// MusicBrainz (free, public): songs often have their Spotify link attached
async function spotifyViaMusicBrainz(title, artist) {
  const headers = { 'User-Agent': 'ProjectRPC/1.0 (discord rpc website)', Accept: 'application/json' };
  const sq = songQuery(title, artist);
  const q = `recording:"${sq.t}" AND artist:"${sq.a}"`;
  const found = await fetchJson(`https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(q)}&fmt=json&limit=5`, { headers }, 6000);
  const recs = (found.recordings || []).filter(r => sameSong(r.title, title)).slice(0, 3);
  for (const rec of recs) {
    const d = await fetchJson(`https://musicbrainz.org/ws/2/recording/${rec.id}?inc=url-rels&fmt=json`, { headers }, 6000);
    for (const rel of d.relations || []) {
      const m = String(rel.url && rel.url.resource || '').match(/open\.spotify\.com\/track\/([A-Za-z0-9]{22})/);
      if (m) return { trackId: m[1], imageId: '', artistIds: [] };
    }
  }
  throw new Error('no musicbrainz spotify link');
}

// Finds Spotify track ids in a search results page: plain links, redirect links (Yahoo/DuckDuckGo), Bing's
// base64 links, and the printed address "open.spotify.com > track > ID"
function extractSpotifyIds(html, kind = 'track') {
  let text = String(html || '');
  try { text = decodeURIComponent(text); } catch (e) {}
  for (const m of String(html || '').matchAll(/[?&;]u=a1([A-Za-z0-9_-]{20,})/g)) {
    try { text += ` ${Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')}`; } catch (e) {}
  }
  const ids = [];
  const add = id => { if (id && !ids.includes(id)) ids.push(id); };
  for (const m of text.matchAll(new RegExp(`open\\.spotify\\.com\\/(?:intl-[a-z-]+\\/)?${kind}\\/([A-Za-z0-9]{22})`, 'g'))) add(m[1]);
  for (const m of text.matchAll(new RegExp(`open\\.spotify\\.com(?:\\s|&nbsp;|&rsaquo;|&#8250;|›|\\/)+${kind}(?:\\s|&nbsp;|&rsaquo;|&#8250;|›|\\/)+([A-Za-z0-9]{22})`, 'g'))) add(m[1]);
  return ids.slice(0, 5);
}
const extractSpotifyTrackIds = html => extractSpotifyIds(html, 'track');

// the web-search part shared by the song search and the album-cover search
async function searchSpotifyPageIds(queryText, kind) {
  const q = `site:open.spotify.com/${kind} ${queryText}`.trim();
  const pages = [
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`,
    `https://www.bing.com/search?q=${encodeURIComponent(q)}`,
    `https://www.bing.com/search?format=rss&q=${encodeURIComponent(q)}`,
    `https://search.brave.com/search?q=${encodeURIComponent(q)}`,
    `https://search.yahoo.com/search?p=${encodeURIComponent(q)}`,
    `https://www.mojeek.com/search?q=${encodeURIComponent(q)}`
  ];
  const fetchPage = async u => {
    const r = await fetchWithTimeout(u, { headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9' } }, 6000);
    if (!r.ok) throw new Error(`search ${r.status}`);
    const ids = extractSpotifyIds(await r.text(), kind);
    if (!ids.length) throw new Error('no spotify links');
    return ids;
  };
  return Promise.any(pages.map(fetchPage));
}

// Spotify's public oEmbed: title + cover of a track / album page
async function fetchSpotifyOEmbed(kind, id) {
  try {
    const r = await fetchWithTimeout(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/${kind}/${id}`)}`,
      { headers: { 'User-Agent': BROWSER_UA } }, 5000);
    if (!r.ok) return null;
    const j = await r.json();
    return { title: String(j.title || ''), imageId: (String(j.thumbnail_url || '').match(/\/image\/([a-f0-9]{40})/i) || [])[1] || '' };
  } catch (e) {
    return null;
  }
}

// A real Spotify cover even when the song itself isn't found: find the ALBUM on Spotify instead
const albumCoverCache = new Map();
async function findSpotifyAlbumCover(album, artist) {
  const sq = songQuery(album, artist);
  if (!sq.t) return '';
  const key = `${sq.t}|${sq.a}`.toLowerCase();
  const hit = albumCoverCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.id;
  let id = '';
  try {
    const ids = await searchSpotifyPageIds(`${sq.t} ${sq.a}`, 'album');
    for (const albumId of ids) {
      const o = await fetchSpotifyOEmbed('album', albumId);
      if (o && o.imageId && sameSong(o.title, album)) { id = o.imageId; break; }
    }
  } catch (e) {}
  while (albumCoverCache.size >= 300) albumCoverCache.delete(albumCoverCache.keys().next().value);
  albumCoverCache.set(key, { id, exp: Date.now() + (id ? 6 * 3600 * 1000 : 60 * 1000) });
  return id;
}

// No account or keys needed: find the song's public Spotify page through a web search, then check it with
// Spotify's public oEmbed (title + cover) so we never pick a wrong song.
async function spotifySearchScrape(title, artist) {
  const sq = songQuery(title, artist);
  const ids = await searchSpotifyPageIds(`${sq.t} ${sq.a}`, 'track');
  for (const id of ids) {
    const o = await fetchSpotifyOEmbed('track', id);
    if (!o || !sameSong(o.title, title)) continue;
    return { trackId: id, imageId: o.imageId, artistIds: [] };
  }
  throw new Error('no matching spotify page');
}

// Maps an Apple Music / iTunes track to the real Spotify track (id, cover, artists) so Discord can draw the
// native Spotify card. Returns null if not found.
const spotifyLookupInflight = new Map();
async function lookupSpotifyTrack(appleUrl, appleTrackId, hint = {}, opts = {}) {
  const k = `${String(appleTrackId || '').replace(/\D/g, '') || String(appleUrl || '')}|${hint && hint.title ? `${hint.title}|${hint.artist || ''}` : ''}|${opts.fresh ? 'f' : ''}`;
  let job = spotifyLookupInflight.get(k);
  if (!job) {
    job = lookupSpotifyTrackInner(appleUrl, appleTrackId, hint, opts).finally(() => spotifyLookupInflight.delete(k));
    spotifyLookupInflight.set(k, job);
  }
  return job;
}

async function lookupSpotifyTrackInner(appleUrl, appleTrackId, hint = {}, opts = {}) {
  const url = String(appleUrl || '');
  const itunesId = String(appleTrackId || '').replace(/\D/g, '');
  const hasHint = Boolean(hint && hint.title);
  if (!itunesId && !/^https?:\/\//i.test(url) && !hasHint) return null;
  const key = `${itunesId || url}|${hasHint ? `${hint.title}|${hint.artist || ''}` : ''}`;
  const hit = spotifyTrackCache.get(key);
  if (!opts.fresh && hit && hit.exp > Date.now()) return hit.info;

  const odesliChain = async () => {
    const calls = [];
    if (itunesId) calls.push(odesliLookup(`platform=itunes&type=song&id=${itunesId}`));
    if (/^https?:\/\//i.test(url)) {
      let clean = url;
      try { const u = new URL(url); const i = u.searchParams.get('i'); clean = `${u.origin}${u.pathname}${i ? `?i=${i}` : ''}`; } catch (e) {}
      calls.push(odesliLookup(`url=${encodeURIComponent(clean)}`));
    }
    if (calls.length) {
      try { return await Promise.any(calls); } catch (e) {}
    }
    if (itunesId) return odesliLookup(`platform=appleMusic&type=song&id=${itunesId}`); // same song, other id type
    throw new Error('no odesli match');
  };
  const sources = () => {
    const list = [];
    if (itunesId || /^https?:\/\//i.test(url)) list.push(odesliChain());
    if (hasHint) {
      list.push(spotifySearchScrape(String(hint.title), String(hint.artist || '')));
      list.push(spotifyViaMusicBrainz(String(hint.title), String(hint.artist || '')));
      list.push(spotifyViaGenius(String(hint.title), String(hint.artist || '')));
    }
    return list;
  };
  let info = null;
  try {
    const first = sources();
    if (first.length) info = await Promise.any(first);
  } catch (e) {
    await sleep(600); // one more try (rate limit / hiccup)
    try {
      const retry = sources();
      if (retry.length) info = await Promise.any(retry);
    } catch (e2) {}
  }
  if (info) {
    // the real Spotify page: exact title, artists, cover and length
    const [extra, page, oembed] = await Promise.all([fetchSpotifyEmbed(info.trackId), fetchSpotifyTrackPage(info.trackId), fetchSpotifyOEmbed('track', info.trackId)]);
    const pick = (...lists) => lists.find(l => Array.isArray(l) && l.length) || [];
    info = {
      ...info,
      imageId: info.imageId || extra?.imageId || page?.imageId || oembed?.imageId || '',
      artistIds: pick(info.artistIds, extra?.artistIds, page?.artistIds),
      artistNames: (extra?.artistNames && extra.artistNames.length) ? extra.artistNames : (info.artistNames || []),
      durationSec: extra?.durationSec || page?.durationSec || 0,
      albumId: info.albumId || extra?.albumId || page?.albumId || '',
      title: extra?.title || page?.title || info.title || ''
    };
  }
  while (spotifyTrackCache.size >= 150) spotifyTrackCache.delete(spotifyTrackCache.keys().next().value);
  spotifyTrackCache.set(key, { info, exp: Date.now() + (info ? 6 * 3600 * 1000 : 5 * 1000) });
  return info;
}

/* ---------- Streaming apps: the server builds the activity (so "next episode"/"random" work 24/7) ---------- */
const MEDIA_CONFIG = {
  spotify: { name: 'Spotify', type: 'LISTENING', appId: process.env.APP_ID_SPOTIFY || '463151177836658699', button: 'Play on Spotify', defaultEnd: 'restart' },
  netflix: { name: 'Netflix', type: 'WATCHING', appId: process.env.APP_ID_NETFLIX || '926541425682829352', button: 'Watch on Netflix', defaultEnd: 'next' },
  crunchyroll: { name: 'Crunchyroll', type: 'WATCHING', appId: process.env.APP_ID_CRUNCHYROLL || '765315211329994762', button: 'Watch', defaultEnd: 'next' },
  youtube: { name: 'YouTube', type: 'WATCHING', appId: process.env.APP_ID_YOUTUBE || '463097721130188830', button: 'Watch Video', defaultEnd: 'restart' }
};
const NETFLIX_LOGO_URL = 'https://www.google.com/s2/favicons?domain=netflix.com&sz=128';
const MEDIA_END_MODES = ['restart', 'stop', 'next', 'random', 'none'];
const clipText = (v, n) => String(v == null ? '' : v).slice(0, n);

function sanitizeMediaItem(it) {
  it = it && typeof it === 'object' ? it : {};
  const out = {
    title: clipText(it.title, 150),
    subtitle: clipText(it.subtitle, 150),
    album: clipText(it.album, 150),
    icon: clipText(it.icon, 600),
    iconAlt: clipText(it.iconAlt, 600),
    durationSec: Math.max(0, Math.min(Number(it.durationSec) || 0, 24 * 3600)),
    appleUrl: clipText(it.appleUrl, 600),
    appleTrackId: Number(it.appleTrackId) || 0,
    showId: Number(it.showId) || 0,
    episodes: Math.max(0, Math.min(Number(it.episodes) || 0, 5000)),
    videoUrl: clipText(it.videoUrl, 300),
    authorUrl: clipText(it.authorUrl, 300),
    episodeTitles: {}
  };
  if (it.episodeTitles && typeof it.episodeTitles === 'object') {
    let n = 0;
    for (const [k, v] of Object.entries(it.episodeTitles)) {
      if (++n > 400) break;
      if (/^\d+$/.test(k)) out.episodeTitles[k] = clipText(v, 150);
    }
  }
  return out;
}

const isDiscordId = v => /^\d{17,20}$/.test(String(v || '').trim());

function buildMediaPayload(spec) {
  const media = spec && spec.media && typeof spec.media === 'object' ? spec.media : {};
  const kind = MEDIA_CONFIG[media.kind] ? media.kind : 'spotify';
  const cfg = MEDIA_CONFIG[kind];
  const appId = cfg.appId; // the built-in Discord application of each service (name + icon)
  const item = sanitizeMediaItem(media.item);
  const ep = media.episode && typeof media.episode === 'object' ? media.episode : {};
  const epNumber = Math.max(1, Math.min(parseInt(ep.number, 10) || 1, 5000));
  const nf = kind === 'netflix' && ep.netflix && ep.netflix.season ? {
    season: Math.max(1, Math.min(parseInt(ep.netflix.season, 10) || 1, 200)),
    number: Math.max(1, Math.min(parseInt(ep.netflix.number, 10) || 1, 5000)),
    name: clipText(ep.netflix.name, 150),
    runtime: Math.max(0, Math.min(Number(ep.netflix.runtime) || 0, 600))
  } : null;

  const title = item.title;
  const artist = item.subtitle.replace(/^by\s+/i, '').replace(/^YouTube\s•\s/, '');
  const q = encodeURIComponent(`${title} ${artist}`.trim());
  let state = item.subtitle;
  let hover = item.album || title;
  let duration = 0;
  let buttons = [];

  if (kind === 'spotify') {
    state = item.subtitle.replace(/^by\s+/i, '').replace(/\s+&\s+/g, ', ');
    duration = item.durationSec || 210;
    buttons = [{ label: cfg.button, url: `https://open.spotify.com/search/${q}` }];
  } else if (kind === 'crunchyroll') {
    state = item.episodeTitles[epNumber] || `Episode ${epNumber}`;
    hover = `Season 1, Episode ${epNumber}`; // this wording is what makes Discord draw the visible "S1E5" line
    duration = item.durationSec || 1440;
    buttons = [{ label: cfg.button, url: `https://www.crunchyroll.com/search?q=${encodeURIComponent(title)}` }];
  } else if (kind === 'netflix') {
    if (nf) { state = nf.name; hover = `Season ${nf.season}, Episode ${nf.number}`; }
    duration = (nf && nf.runtime ? nf.runtime * 60 : 0) || item.durationSec || 2700; // 45 min when unknown
    buttons = [{ label: cfg.button, url: `https://www.netflix.com/search?q=${encodeURIComponent(title)}` }];
  } else {
    state = /^YouTube\s•\s/.test(item.subtitle) ? `by ${item.subtitle.replace(/^YouTube\s•\s/, '')}` : item.subtitle;
    duration = item.durationSec || 600; // 10 min when the video length is unknown
    buttons = [{ label: cfg.button, url: item.videoUrl || `https://www.youtube.com/results?search_query=${q}` }];
    if (item.authorUrl) buttons.push({ label: 'View Channel', url: item.authorUrl });
  }
  if (!title) buttons = [];

  let onEnd = MEDIA_END_MODES.includes(spec.onEnd) ? spec.onEnd : cfg.defaultEnd;
  if (onEnd === 'next' && !(kind === 'crunchyroll' || kind === 'netflix')) onEnd = 'restart';
  if (!(duration > 0)) onEnd = 'none';

  return {
    slot: 'media',
    mediaKind: kind,
    appId,
    activityType: cfg.type,
    name: cfg.name,
    details: title,
    state,
    statusType: clipText(spec.statusType || 'online', 12),
    device: clipText(spec.device || 'desktop', 12),
    largeImage: item.icon,
    largeText: hover || title,
    smallImage: kind === 'netflix' ? NETFLIX_LOGO_URL : '', // only Netflix has a small image: its logo
    smallText: kind === 'netflix' ? 'Netflix' : '',
    timestampMode: duration > 0 ? 'progress' : 'now',
    // Spotify + Crunchyroll show a progress bar (start + end). Netflix + YouTube send only the start time, so
    // Discord shows an elapsed timer (no bar); the end time is still tracked here for "when it ends".
    timeStyle: (kind === 'netflix' || kind === 'youtube') ? 'elapsed' : 'bar',
    durationSec: duration,
    elapsedSec: 0,
    loop: onEnd === 'restart' && duration > 0,
    onEnd,
    restart: Boolean(spec.restart),
    statusDisplayType: 'name',
    detailsUrl: '',
    buttons,
    spotifyLookupUrl: kind === 'spotify' ? item.appleUrl : '',
    appleTrackId: kind === 'spotify' ? item.appleTrackId : 0,
    media: { kind, item, episode: { number: epNumber, index: Number.isInteger(ep.index) ? ep.index : null, netflix: nf } }
  };
}

const showEpisodeCache = new Map();
async function fetchShowEpisodes(showId) {
  const id = String(showId || '').replace(/\D/g, '').slice(0, 9);
  if (!id) return [];
  const hit = showEpisodeCache.get(id);
  if (hit && Date.now() - hit.at < 30 * 60 * 1000) return hit.episodes;
  const data = await fetchJson(`https://api.tvmaze.com/shows/${id}/episodes`, {}, 6000);
  const episodes = (Array.isArray(data) ? data : [])
    .filter(e => e && e.season && e.number)
    .slice(0, 600)
    .map(e => ({ season: e.season, number: e.number, name: String(e.name || `Episode ${e.number}`).slice(0, 120), runtime: e.runtime || 0 }));
  while (showEpisodeCache.size >= 100) showEpisodeCache.delete(showEpisodeCache.keys().next().value);
  showEpisodeCache.set(id, { at: Date.now(), episodes });
  return episodes;
}

async function nextMediaSpec(p) {
  const m = p.media;
  if (!m) return null;
  const base = { slot: 'media', statusType: p.statusType, device: p.device, onEnd: p.onEnd, restart: true };
  if (m.kind === 'crunchyroll') {
    const total = m.item.episodes || 0;
    const n = (m.episode.number || 1) + 1;
    if (total && n > total) return null;
    return { ...base, media: { kind: m.kind, item: m.item, episode: { number: n } } };
  }
  if (m.kind === 'netflix') {
    if (!m.item.showId || !Number.isInteger(m.episode.index)) return null;
    const list = await fetchShowEpisodes(m.item.showId);
    const idx = m.episode.index + 1;
    if (idx >= list.length) return null;
    return { ...base, media: { kind: m.kind, item: m.item, episode: { number: 1, index: idx, netflix: list[idx] } } };
  }
  return null;
}

async function randomMediaSpec(p) {
  const m = p.media;
  if (!m) return null;
  let items = [];
  try {
    if (m.kind === 'spotify' || m.kind === 'youtube') items = await searchMusic(m.kind, '');
    else if (m.kind === 'netflix') items = await searchShows('');
    else if (m.kind === 'crunchyroll') items = await searchAnimeEverywhere('');
  } catch (e) {}
  if (!items.length) items = fallbackResults(m.kind, '');
  items = items.filter(i => i && i.title && i.title !== m.item.title);
  if (!items.length) return null;
  const picked = items[Math.floor(Math.random() * items.length)];
  let episode = { number: 1 };
  if (m.kind === 'netflix') {
    episode = {};
    try {
      const list = picked.showId ? await fetchShowEpisodes(picked.showId) : [];
      if (list.length) episode = { number: 1, index: 0, netflix: list[0] };
    } catch (e) {}
  }
  return { slot: 'media', statusType: p.statusType, device: p.device, onEnd: p.onEnd, restart: true, media: { kind: m.kind, item: picked, episode } };
}

/* ---------- Icons for your own Discord apps (Discord shows the APP's icon next to your name and in voice) ---------- */
// Your large image as a square 512x512 app icon (first frame if it is a GIF)
async function renderAppIcon(url) {
  if (!sharpLib || !/^https?:\/\//i.test(String(url || ''))) return null;
  const dl = await downloadRemote(String(url), 9000);
  if (!dl || dl.kind !== 'image') return null;
  try {
    return await runShrinkJob(() => runSharpWorker('square', dl.buffer, {}, 14000));
  } catch (e) {
    return null; // not a picture sharp can read
  }
}

app.get('/api/img', async (req, res) => {
  try {
    const u = typeof req.query.u === 'string' ? req.query.u.trim() : '';
    if (!/^https?:\/\//i.test(u) || u.length > 1500) return res.status(400).send('Bad link');
    const dl = await downloadRemote(u, 9000);
    if (!dl || dl.kind !== 'image') return res.status(404).send('Could not load that picture');
    return res.set({ 'Content-Type': dl.mime, 'Cache-Control': 'public, max-age=86400' }).send(dl.buffer);
  } catch (e) {
    return res.status(500).send('Could not load that picture');
  }
});

app.get('/api/app-icon', async (req, res) => {
  try {
    const png = await renderAppIcon(req.query.url);
    if (!png) return res.status(404).send('Could not read that image. Upload it first, then try again.');
    return res.set({ 'Content-Type': 'image/png', 'Content-Disposition': 'attachment; filename="my-app-icon.png"', 'Cache-Control': 'no-store' }).send(png);
  } catch (e) {
    return res.status(500).send('Could not make the icon');
  }
});

// Two activities can be live at once, like real Discord: "game" (Playing...) and "media" (Listening / Watching)
const SLOT_NAMES = ['game', 'media'];
function liveSlots(entry) {
  return SLOT_NAMES
    .map(s => [s, entry.slots[s]])
    .filter(([, p]) => p && p.name && String(p.name).trim());
}
function refreshPrimary(entry) {
  entry.activeRPC = entry.slots.game || entry.slots.media || null; // kept for older code paths / responses
}
const lateResyncSeen = new WeakSet();
// An image/song that was still loading when presence went live: update presence once it is ready
function queueLateResync(entry, slot, payload) {
  if (lateResyncSeen.has(payload)) return;
  lateResyncSeen.add(payload);
  const t = setTimeout(() => {
    if (entry.slots[slot] !== payload || !entry.client || !entry.info.connected) return;
    syncFullDiscordPresence(entry, { late: true }).catch(() => {});
  }, 30);
  if (t.unref) t.unref();
}
const delayUnref = ms => new Promise(r => { const t = setTimeout(r, ms); if (t.unref) t.unref(); });


const VALORANT_APP_ID = '700136079567675434';
const VALORANT_RPC_LOGO_B64 = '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';
const VALORANT_RPC_LOGO_BUF = Buffer.from(VALORANT_RPC_LOGO_B64, 'base64');
const VALORANT_RPC_LOGO_DATA_URL = 'data:image/png;base64,' + VALORANT_RPC_LOGO_B64;
let valorantPublicUrl = '';
let valorantPublicUrlPromise = null;
async function getValorantPublicUrl() {
  if (valorantPublicUrl) return valorantPublicUrl;
  if (valorantPublicUrlPromise) return valorantPublicUrlPromise;
  valorantPublicUrlPromise = (async () => {
    try {
      const hosted = await uploadBufferToPublicHost(VALORANT_RPC_LOGO_BUF, 'image/png', ['catbox', 'freeimage', 'litterbox', 'x0']);
      if (hosted && /^https?:\/\//i.test(hosted)) {
        valorantPublicUrl = hosted;
        return hosted;
      }
    } catch (e) {}
    if (publicBaseUrl && /^https?:\/\//i.test(publicBaseUrl)) {
      return publicBaseUrl + '/assets/valorant-rpc.png';
    }
    return VALORANT_RPC_LOGO_DATA_URL;
  })().finally(() => { valorantPublicUrlPromise = null; });
  return valorantPublicUrlPromise;
}
setTimeout(() => { getValorantPublicUrl().catch(() => {}); }, 2500).unref();


/* --- Dynamic About Engine: realistic per-game details/state + live auto-updating matches --- */
const DYNAMIC_GAME_CONFIGS = [
  {
    match: /\bvalorant\b/i,
    presets: [
      { id: 'live_unrated', label: 'Live Unrated Match (Auto Score)', live: true, mode: 'Unrated', target: 13, maps: ['Haven', 'Ascent', 'Bind', 'Split', 'Lotus', 'Sunset', 'Abyss', 'Pearl', 'Breeze', 'Fracture', 'Icebox'], partySize: 1, partyMax: 5 },
      { id: 'live_comp', label: 'Live Competitive (Auto Score)', live: true, mode: 'Competitive', target: 13, maps: ['Ascent', 'Haven', 'Lotus', 'Bind', 'Split', 'Sunset', 'Abyss', 'Pearl', 'Icebox'], partySize: 2, partyMax: 5 },
      { id: 'live_swift', label: 'Live Swiftplay (Auto Score)', live: true, mode: 'Swiftplay', target: 5, maps: ['Bind', 'Split', 'Sunset', 'Breeze', 'Fracture', 'Haven', 'Ascent', 'Abyss'], partySize: 1, partyMax: 5 },
      { id: 'live_spike', label: 'Live Spike Rush (Auto Score)', live: true, mode: 'Spike Rush', target: 4, maps: ['Split', 'Bind', 'Icebox', 'Haven', 'Lotus', 'Pearl'], partySize: 1, partyMax: 5 },
      { id: 'live_premier', label: 'Live Premier Match (Auto Score)', live: true, mode: 'Premier', target: 13, maps: ['Ascent', 'Haven', 'Bind', 'Lotus', 'Split', 'Sunset', 'Abyss'], partySize: 5, partyMax: 5 },
      { id: 'live_tdm', label: 'Live Team Deathmatch (Auto Kills)', live: true, mode: 'Team Deathmatch', killTarget: 100, teamKills: true, maps: ['Piazza', 'District', 'Kasbah', 'Drift', 'Glitch'], partySize: 1, partyMax: 5 },
      { id: 'live_dm', label: 'Live Deathmatch (Auto Kills)', live: true, mode: 'Deathmatch', killTarget: 40, soloKills: true, maps: ['Sunset', 'Ascent', 'Haven', 'Bind', 'Split', 'Lotus', 'Abyss', 'Breeze'] },
      { id: 'live_custom', label: 'Live Custom Game (Auto Score)', live: true, mode: 'Custom Game', target: 13, maps: ['Ascent', 'Haven', 'Icebox', 'Bind', 'Split', 'Lotus', 'Sunset', 'Abyss'], partySize: 4, partyMax: 5 },
      { id: 'agent_select', label: 'Agent Select — Locking In', live: false, mode: 'Agent Select', stateText: 'Picking Agents', maps: ['Haven', 'Ascent', 'Bind', 'Split', 'Lotus', 'Sunset', 'Abyss', 'Pearl'], partySize: 1, partyMax: 5 },
      { id: 'queue', label: 'In Queue (Competitive)', live: false, details: 'In Queue', state: 'Competitive', partySize: 2, partyMax: 5 },
      { id: 'lobby', label: 'In Lobby — Open Party', live: false, details: 'In Lobby', state: 'Open Party', partySize: 1, partyMax: 5 },
      { id: 'range', label: 'The Range — Practice', live: false, details: 'The Range', state: 'Practice' }
    ]
  },
  {
    match: /\bminecraft\b/i,
    presets: [
      {
        id: 'live_session',
        label: 'Live Session (Menu → Survival → Nether → Hypixel)',
        live: true,
        steps: [
          { details: 'Playing Minecraft 26.2', state: 'In Menu' },
          { details: 'Minecraft 26.2', state: 'Loading World...' },
          { details: 'Singleplayer', state: 'Playing Survival' },
          { details: 'Singleplayer', state: 'Mining Diamonds (Y: -54)' },
          { details: 'Singleplayer', state: 'Exploring the Nether' },
          { details: 'Multiplayer', state: 'Hypixel • BedWars (Solos)' }
        ]
      },
      {
        id: 'live_bedwars',
        label: 'Live Hypixel BedWars (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Multiplayer • Hypixel', state: 'BedWars Lobby' },
          { details: 'Hypixel • BedWars', state: 'Protecting Bed • Solos' },
          { details: 'Hypixel • BedWars', state: 'Rushing Mid • Emeralds' },
          { details: 'Hypixel • BedWars', state: 'Bed Destroyed! • Final Kill' }
        ]
      },
      {
        id: 'live_skyblock',
        label: 'Live Hypixel SkyBlock (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Hypixel • SkyBlock', state: 'Private Island' },
          { details: 'Hypixel • SkyBlock', state: 'Dwarven Mines • Mithril' },
          { details: 'Hypixel • SkyBlock', state: 'Catacombs • Floor VII' },
          { details: 'Hypixel • SkyBlock', state: 'Crimson Isle' }
        ]
      },
      { id: 'menu_26_2', label: 'Playing Minecraft 26.2 — In Menu', live: false, details: 'Playing Minecraft 26.2', state: 'In Menu' },
      { id: 'survival', label: 'Singleplayer — Survival', live: false, details: 'Singleplayer', state: 'Playing Survival' },
      { id: 'hardcore', label: 'Singleplayer — Hardcore (Day 142)', live: false, details: 'Singleplayer', state: 'Hardcore • Day 142' },
      { id: 'hypixel', label: 'Multiplayer — Hypixel', live: false, details: 'Multiplayer', state: 'Playing on mc.hypixel.net' },
      { id: 'smp', label: 'Multiplayer — Survival SMP', live: false, details: 'Multiplayer', state: 'Playing on Survival SMP' },
      { id: 'realms', label: 'Minecraft Realms', live: false, details: 'Minecraft Realms', state: 'Playing with Friends' },
      { id: 'creative', label: 'Singleplayer — Creative', live: false, details: 'Singleplayer', state: 'Creative Mode' }
    ]
  },
  {
    match: /\b(counter-?strike|cs2|cs:go)\b/i,
    presets: [
      { id: 'live_premier', label: 'Live Premier Match (Auto Score)', live: true, mode: 'Premier', target: 13, maps: ['Mirage', 'Dust II', 'Inferno', 'Nuke', 'Ancient', 'Anubis', 'Vertigo', 'Overpass', 'Train'], partySize: 1, partyMax: 5 },
      { id: 'live_comp', label: 'Live Competitive (Auto Score)', live: true, mode: 'Competitive', target: 13, maps: ['Dust II', 'Mirage', 'Inferno', 'Vertigo', 'Overpass', 'Nuke', 'Ancient', 'Anubis', 'Train'], partySize: 2, partyMax: 5 },
      { id: 'live_wingman', label: 'Live Wingman 2v2 (Auto Score)', live: true, mode: 'Wingman', target: 9, maps: ['Inferno', 'Nuke', 'Vertigo', 'Overpass', 'Palais', 'Whistle'], partySize: 2, partyMax: 2 },
      { id: 'live_faceit', label: 'Live FACEIT Match (Auto Score)', live: true, mode: 'FACEIT', target: 13, maps: ['Mirage', 'Ancient', 'Anubis', 'Nuke', 'Inferno', 'Dust II'], partySize: 5, partyMax: 5 },
      { id: 'deathmatch', label: 'Deathmatch — Warmup', live: false, mode: 'Deathmatch', stateText: 'Warmup', maps: ['Mirage', 'Dust II', 'Inferno', 'Nuke'] },
      { id: 'arms_race', label: 'Arms Race', live: false, mode: 'Arms Race', stateText: 'In Match', maps: ['Baggage', 'Shoots', 'Pool Day'] },
      { id: 'menu', label: 'Main Menu', live: false, details: 'Main Menu', state: 'In Lobby' }
    ]
  },
  {
    match: /\broblox\b/i,
    presets: [
      {
        id: 'live_hopper',
        label: 'Live Experience Hopper (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Home', state: 'Browsing Experiences' },
          { details: 'Playing Blox Fruits', state: 'by Gamer Robot Inc' },
          { details: 'Playing DOORS', state: 'by LSPLASH' },
          { details: 'Playing BedWars', state: 'by Easy.gg' },
          { details: 'Playing Brookhaven RP', state: 'by Wolfpaq' },
          { details: 'Playing Rivals', state: 'by Nosniy Games' },
          { details: 'Playing Fisch', state: 'by Fisching' },
          { details: 'Playing Dress To Impress', state: 'In Runway' }
        ]
      },
      {
        id: 'live_bloxfruits',
        label: 'Live Blox Fruits Grind (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Blox Fruits', state: 'Third Sea • Sea of Treats' },
          { details: 'Blox Fruits', state: 'Fighting Raid Boss' },
          { details: 'Blox Fruits', state: 'Trading at Cafe' },
          { details: 'Blox Fruits', state: 'Hunting Sea Beasts' }
        ]
      },
      { id: 'home', label: 'Roblox Home', live: false, details: 'Home', state: 'Browsing Experiences' },
      { id: 'blox_fruits', label: 'Playing Blox Fruits', live: false, details: 'Playing Blox Fruits', state: 'by Gamer Robot Inc' },
      { id: 'doors', label: 'Playing DOORS', live: false, details: 'Playing DOORS', state: 'by LSPLASH' },
      { id: 'bedwars', label: 'Playing BedWars', live: false, details: 'Playing BedWars', state: 'by Easy.gg' },
      { id: 'rivals', label: 'Playing Rivals', live: false, details: 'Playing Rivals', state: 'by Nosniy Games' },
      { id: 'fisch', label: 'Playing Fisch', live: false, details: 'Playing Fisch', state: 'by Fisching' },
      { id: 'dti', label: 'Playing Dress To Impress', live: false, details: 'Playing Dress To Impress', state: 'In Runway' },
      { id: 'mm2', label: 'Playing Murder Mystery 2', live: false, details: 'Playing Murder Mystery 2', state: 'by Nikilis' },
      { id: 'brookhaven', label: 'Playing Brookhaven RP', live: false, details: 'Playing Brookhaven RP', state: 'by Wolfpaq' }
    ]
  },
  {
    match: /\bfortnite\b/i,
    presets: [
      {
        id: 'live_br',
        label: 'Live Battle Royale (Auto Alive Count)',
        live: true,
        steps: [
          { details: 'Battle Royale Lobby', state: 'Ready Up', partySize: 1, partyMax: 16 },
          { details: 'Battle Royale - Solos', state: '84 Players Remaining' },
          { details: 'Battle Royale - Solos', state: '52 Players Remaining' },
          { details: 'Battle Royale - Solos', state: '24 Players Remaining' },
          { details: 'Battle Royale - Solos', state: '7 Players Remaining' },
          { details: 'Battle Royale - Solos', state: '2 Players Remaining' }
        ]
      },
      {
        id: 'live_reload',
        label: 'Live Fortnite Reload (Auto-Updating)',
        live: true,
        maps: ['Venture Island', 'Oasis', 'Slurp Rush'],
        steps: [
          { details: 'Reload - Duos', state: '32 Players Remaining', partySize: 2, partyMax: 2 },
          { details: 'Reload - Duos', state: '16 Players Remaining', partySize: 2, partyMax: 2 },
          { details: 'Reload - Duos', state: 'Reboots Disabled • Final 6', partySize: 2, partyMax: 2 }
        ]
      },
      { id: 'ranked_zb', label: 'Ranked Zero Build — Duos', live: false, details: 'Ranked Zero Build - Duos', state: 'In Match', partySize: 2, partyMax: 2 },
      { id: 'zero_build', label: 'Zero Build — Squads', live: false, details: 'Zero Build - Squads', state: 'In Match', partySize: 4, partyMax: 4 },
      { id: 'festival', label: 'Fortnite Festival', live: false, details: 'Fortnite Festival', state: 'Main Stage' },
      { id: 'lego', label: 'LEGO Fortnite', live: false, details: 'LEGO Fortnite', state: 'Exploring Survival World' },
      { id: 'creative', label: 'Creative — Box Fights', live: false, details: 'Creative', state: 'Playing Box Fights' },
      { id: 'lobby', label: 'In Lobby', live: false, details: 'Battle Royale Lobby', state: 'In Lobby', partySize: 1, partyMax: 16 }
    ]
  },
  {
    match: /\bleague of legends\b/i,
    presets: [
      {
        id: 'live_rift',
        label: "Live Summoner's Rift (Auto-Updating)",
        live: true,
        steps: [
          { details: 'In Lobby', state: "Summoner's Rift (Ranked Solo/Duo)", partySize: 1, partyMax: 5 },
          { details: 'In Champion Select', state: 'Ranked Solo/Duo', partySize: 5, partyMax: 5 },
          { details: "Summoner's Rift", state: 'In Game • Laning Phase', partySize: 5, partyMax: 5 },
          { details: "Summoner's Rift", state: 'In Game • Mid Game', partySize: 5, partyMax: 5 },
          { details: "Summoner's Rift", state: 'In Game • Baron Fight', partySize: 5, partyMax: 5 }
        ]
      },
      { id: 'ranked', label: 'Ranked Solo/Duo', live: false, details: "Summoner's Rift", state: 'Ranked Solo/Duo • In Game' },
      { id: 'aram', label: 'ARAM — Howling Abyss', live: false, details: 'Howling Abyss (ARAM)', state: 'In Game' },
      { id: 'tft', label: 'Teamfight Tactics', live: false, details: 'Teamfight Tactics', state: 'Ranked • Stage 4-2' },
      { id: 'lobby', label: 'In Lobby', live: false, details: 'In Lobby', state: 'In Queue' }
    ]
  },
  {
    match: /\b(grand theft auto|gta v|gta 5|gta online)\b/i,
    presets: [
      {
        id: 'live_online',
        label: 'Live GTA Online Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Playing GTA Online', state: 'Freemode - Los Santos' },
          { details: 'Playing GTA Online', state: 'Cayo Perico Heist' },
          { details: 'Playing GTA Online', state: 'Selling Special Cargo' },
          { details: 'Playing GTA Online', state: 'Diamond Casino Heist' }
        ]
      },
      { id: 'fivem', label: 'FiveM Roleplay', live: false, details: 'Los Santos RP', state: 'Cruising Downtown' },
      { id: 'story', label: 'Story Mode', live: false, details: 'Playing Story Mode', state: 'Los Santos' },
      { id: 'freemode', label: 'GTA Online — Freemode', live: false, details: 'Playing GTA Online', state: 'Freemode - Los Santos' }
    ]
  },
  {
    match: /\bapex legends\b/i,
    presets: [
      {
        id: 'live_trios',
        label: 'Live Trios (Auto Squads & Maps)',
        live: true,
        mode: 'Trios',
        maps: ["World's Edge", 'Storm Point', 'Kings Canyon', 'Olympus', 'Broken Moon', 'E-District'],
        stateCycle: ['18 Squads Left', '12 Squads Left', '6 Squads Left • Ring 4', '2 Squads Left • Final Ring'],
        partySize: 3,
        partyMax: 3
      },
      {
        id: 'live_ranked',
        label: 'Live Ranked Leagues (Auto Squads & Maps)',
        live: true,
        mode: 'Ranked Leagues',
        maps: ['Storm Point', "World's Edge", 'Broken Moon', 'E-District', 'Olympus'],
        stateCycle: ['19 Squads Left', '14 Squads Left', '8 Squads Left', '3 Squads Left • Top 3'],
        partySize: 3,
        partyMax: 3
      },
      { id: 'mixtape', label: 'Mixtape — TDM', live: false, mode: 'Mixtape TDM', stateText: 'In Match', maps: ['Habitat 4', 'Phase Runner', 'Skull Town', 'Zeus Station'], partySize: 3, partyMax: 3 },
      { id: 'range', label: 'Firing Range', live: false, details: 'Firing Range', state: 'Warming Up' }
    ]
  },
  {
    match: /\brocket league\b/i,
    presets: [
      { id: 'live_2v2', label: 'Live 2v2 Competitive (Auto Score)', live: true, mode: 'Competitive 2v2', target: 4, maps: ['DFH Stadium', 'Mannfield', 'Champions Field', 'Utopia Coliseum', 'Urban Central', 'Beckwith Park', 'Neo Tokyo', 'Aquadome', 'Forbidden Temple'], partySize: 2, partyMax: 2 },
      { id: 'live_1v1', label: 'Live 1v1 Duel (Auto Score)', live: true, mode: 'Competitive 1v1', target: 5, maps: ['Mannfield', 'DFH Stadium', 'Urban Central', 'Utopia Coliseum', 'Champions Field'] },
      { id: 'standard_3v3', label: 'Competitive 3v3', live: false, mode: 'Competitive 3v3', stateText: 'In Match', maps: ['Mannfield', 'DFH Stadium', 'Champions Field', 'Neo Tokyo', 'Aquadome'], partySize: 3, partyMax: 3 },
      { id: 'tournaments', label: 'Tournaments — Quarterfinals', live: false, details: 'Tournaments', state: 'Quarterfinals', partySize: 3, partyMax: 3 },
      { id: 'training', label: 'In Main Menu — Free Play', live: false, details: 'In Main Menu', state: 'Free Play' }
    ]
  },
  {
    match: /\boverwatch\b/i,
    presets: [
      {
        id: 'live_qp',
        label: 'Live Quick Play (Auto Maps & Phases)',
        live: true,
        mode: 'Quick Play',
        maps: ["King's Row", 'Ilios', 'Colosseo', 'Eichenwalde', 'Lijiang Tower', 'Route 66', 'Numbani', 'Busan', 'Nepal', 'Oasis', 'Hollywood', 'Dorado', 'Esperança', 'Suravasa', 'Samoa'],
        stateCycle: ['Attacking • Point A', 'Round 2 • Contested', 'Escorting Payload', 'Overtime!'],
        partySize: 5,
        partyMax: 5
      },
      {
        id: 'live_comp',
        label: 'Live Competitive (Auto Maps & Phases)',
        live: true,
        mode: 'Competitive',
        maps: ["King's Row", 'Colosseo', 'Eichenwalde', 'Lijiang Tower', 'Route 66', 'Busan', 'Nepal', 'Hollywood', 'Suravasa'],
        stateCycle: ['Round 1 • Attacking', 'Round 2 • Defending', 'Overtime!'],
        partySize: 5,
        partyMax: 5
      },
      { id: 'practice', label: 'Practice Range', live: false, details: 'Practice Range', state: 'Warming Up' }
    ]
  },
  {
    match: /\b(pubg|battlegrounds|bgmi)\b/i,
    presets: [
      {
        id: 'live_br',
        label: 'Live Battle Royale (Auto Alive & Maps)',
        live: true,
        mode: 'Squads',
        maps: ['Erangel', 'Miramar', 'Sanhok', 'Vikendi', 'Taego', 'Deston', 'Rondo', 'Karakin'],
        stateCycle: ['76 Alive • Early Loot', '44 Alive • Zone 3', '19 Alive • Zone 5', '6 Alive • Final Circle'],
        partySize: 4,
        partyMax: 4
      },
      {
        id: 'live_ranked',
        label: 'Live Ranked Squads (Auto Alive & Maps)',
        live: true,
        mode: 'Ranked Squads',
        maps: ['Erangel', 'Miramar', 'Taego', 'Vikendi', 'Rondo'],
        stateCycle: ['58 Alive', '32 Alive', '14 Alive • Top 5', '4 Alive • Final Circle'],
        partySize: 4,
        partyMax: 4
      },
      { id: 'tdm', label: 'Team Deathmatch', live: false, mode: 'TDM', stateText: 'In Match', maps: ['Warehouse', 'Podvosto', 'Pillar Compound', 'Boardwalk'] }
    ]
  },
  {
    match: /\b(call of duty|warzone|modern warfare|black ops)\b/i,
    presets: [
      {
        id: 'live_wz',
        label: 'Live Warzone (Auto Alive & Maps)',
        live: true,
        mode: 'Battle Royale',
        maps: ['Urzikstan', 'Rebirth Island', 'Area 99', "Fortune's Keep", 'Vondel'],
        stateCycle: ['82 Alive', '48 Alive', '21 Alive • Gulag Closed', '6 Alive • Final Circle'],
        partySize: 4,
        partyMax: 4
      },
      {
        id: 'live_mp',
        label: 'Live Multiplayer Hardpoint (Auto Maps)',
        live: true,
        mode: 'Hardpoint',
        maps: ['Nuketown', 'Shipment', 'Rust', 'Babylon', 'Skyline', 'Subsonic', 'Payback', 'Vault'],
        stateCycle: ['In Match • 64 - 58', 'In Match • 142 - 135', 'In Match • 228 - 219'],
        partySize: 1,
        partyMax: 6
      },
      { id: 'zombies', label: 'Zombies', live: false, mode: 'Zombies', stateText: 'Round 18', maps: ['Liberty Falls', 'Terminus', 'Citadelle des Morts'] }
    ]
  },
  {
    match: /\brainbow six|r6\b/i,
    presets: [
      { id: 'live_ranked', label: 'Live Ranked Bomb (Auto Score)', live: true, mode: 'Ranked Bomb', target: 4, maps: ['Oregon', 'Clubhouse', 'Kafe Dostoyevsky', 'Chalet', 'Bank', 'Border', 'Villa', 'Consulate', 'Coastline', 'Nighthaven Labs', 'Lair', 'Emerald Plains'], partySize: 2, partyMax: 5 },
      { id: 'live_standard', label: 'Live Standard Match (Auto Score)', live: true, mode: 'Standard', target: 4, maps: ['Border', 'Oregon', 'Coastline', 'Theme Park', 'Skyscraper', 'Villa'], partySize: 1, partyMax: 5 },
      { id: 'menu', label: 'In Main Menu', live: false, details: 'Main Menu', state: 'In Squad' }
    ]
  },
  {
    match: /\bmarvel rivals\b/i,
    presets: [
      {
        id: 'live_comp',
        label: 'Live Competitive (Auto Maps & Phases)',
        live: true,
        mode: 'Competitive',
        maps: ['Tokyo 2099: Shin-Shibuya', 'Yggsgard: Royal Palace', 'Wakanda: Birnin T’Challa', 'Klyntar: Symbiotic Surface', 'Midtown', 'Central Park'],
        stateCycle: ['Round 1 • Attacking', 'Round 2 • Defending', 'Overtime!'],
        partySize: 6,
        partyMax: 6
      },
      { id: 'quick', label: 'Quick Match', live: false, mode: 'Quick Match', stateText: 'In Match', maps: ['Tokyo 2099', 'Yggsgard', 'Wakanda', 'Midtown'], partySize: 1, partyMax: 6 },
      { id: 'practice', label: 'Practice Range', live: false, details: 'Practice Range', state: 'Testing Heroes' }
    ]
  },
  {
    match: /\bamong us\b/i,
    presets: [
      {
        id: 'live_game',
        label: 'Live Match (Auto Maps & Meetings)',
        live: true,
        mode: 'In Game',
        maps: ['The Skeld', 'MIRA HQ', 'Polus', 'The Airship', 'The Fungle'],
        stateCycle: ['Doing Tasks', 'Body Reported!', 'Emergency Meeting • Voting...', 'Sabotage Active!']
      },
      { id: 'skeld', label: 'Playing on Map', live: false, mode: 'Playing', stateText: 'In Game', maps: ['The Skeld', 'MIRA HQ', 'Polus', 'The Airship', 'The Fungle'] },
      { id: 'lobby', label: 'In Lobby', live: false, details: 'In Lobby', state: 'Waiting for Players (7/10)' }
    ]
  },
  {
    match: /\bdead by daylight\b/i,
    presets: [
      {
        id: 'live_trial',
        label: 'Live Trial (Auto Maps & Generators)',
        live: true,
        mode: 'In Trial',
        maps: ['MacMillan Estate', 'Autohaven Wreckers', 'Coldwind Farm', 'Crotus Prenn Asylum', 'Haddonfield', 'Ormond', 'Raccoon City', 'Eyrie of Crows', 'Garden of Joy'],
        stateCycle: ['Repairing Generators (5 Left)', 'Repairing Generators (3 Left)', '1 Generator Left!', 'Exit Gates Powered!']
      },
      { id: 'survivor', label: 'Playing Survivor', live: false, mode: 'Survivor', stateText: 'In Trial', maps: ['MacMillan Estate', 'Coldwind Farm', 'Ormond', 'Raccoon City'] },
      { id: 'killer', label: 'Playing Killer', live: false, mode: 'Killer', stateText: 'Hunting Survivors', maps: ['MacMillan Estate', 'Autohaven Wreckers', 'Haddonfield', 'Eyrie of Crows'] }
    ]
  },
  {
    match: /\bphasmophobia\b/i,
    presets: [
      {
        id: 'live_phas',
        label: 'Live Investigation (Auto Maps & Phases)',
        live: true,
        mode: 'Investigation',
        maps: ['6 Tanglewood Drive', '10 Ridgeview Court', '13 Willow Street', '42 Edgefield Road', 'Bleasdale Farmhouse', 'Camp Woodwind', 'Sunny Meadows', 'Point Hope', 'Prison'],
        stateCycle: ['Setting Up Gear', 'Checking EMF & Spirit Box', 'Ghost Hunt! Hiding!', 'Packing Up Van'],
        partySize: 4,
        partyMax: 4
      },
      { id: 'lobby', label: 'In Lobby', live: false, details: 'In Lobby', state: 'Buying Equipment' }
    ]
  },
  {
    match: /\blethal company\b/i,
    presets: [
      {
        id: 'live_lc',
        label: 'Live Quota Run (Auto Moons & Phases)',
        live: true,
        mode: 'Quota Run',
        maps: ['Experimentation', 'Assurance', 'Vow', 'Offense', 'March', 'Adamance', 'Rend', 'Dine', 'Titan', 'Artifice'],
        stateCycle: ['Landing Ship', 'Collecting Scrap Inside', 'Carrying Loot Back', 'Taking Off • Quota 340/450'],
        partySize: 4,
        partyMax: 4
      },
      { id: 'orbit', label: 'In Orbit', live: false, details: 'In Orbit', state: 'Waiting for Crew', partySize: 1, partyMax: 4 }
    ]
  },
  {
    match: /\bescape from tarkov\b/i,
    presets: [
      {
        id: 'live_eft',
        label: 'Live Raid (Auto Maps & Phases)',
        live: true,
        mode: 'In Raid',
        maps: ['Customs', 'Woods', 'Shoreline', 'Interchange', 'Reserve', 'Lighthouse', 'Streets of Tarkov', 'Factory', 'The Lab', 'Ground Zero'],
        stateCycle: ['Deploying...', 'Looting High-Value Area', 'Gunfight!', 'Heading to Extract']
      },
      { id: 'stash', label: 'In Stash', live: false, details: 'In Stash', state: 'Modding Weapon' }
    ]
  },
  {
    match: /\bthe finals\b/i,
    presets: [
      {
        id: 'live_finals',
        label: 'Live Cashout (Auto Maps & Phases)',
        live: true,
        mode: 'World Tour',
        maps: ['Monaco', 'Seoul', 'Skyway Stadium', 'Las Vegas', 'SYS$HORIZON', 'Kyoto', 'Fortune Stadium', 'Bernal'],
        stateCycle: ['Round 1 • Vault Open', 'Stealing Cashout!', 'Final Round'],
        partySize: 3,
        partyMax: 3
      },
      { id: 'ranked', label: 'Ranked Tournament', live: false, mode: 'Ranked Tournament', stateText: 'In Match', maps: ['Monaco', 'Seoul', 'Kyoto', 'Las Vegas'], partySize: 3, partyMax: 3 }
    ]
  },
  {
    match: /\bteam fortress 2\b/i,
    presets: [
      {
        id: 'live_tf2',
        label: 'Live Casual Match (Auto Maps)',
        live: true,
        mode: 'Casual',
        maps: ['ctf_2fort', 'pl_upward', 'pl_badwater', 'cp_dustbowl', 'koth_harvest_final', 'plr_hightower', 'cp_process_final'],
        stateCycle: ['In Match', 'Pushing Objective', 'Overtime!']
      },
      { id: 'mvm', label: 'Mann vs. Machine', live: false, mode: 'Mann vs. Machine', stateText: 'Wave 4 / 6', maps: ['mvm_mannhattan', 'mvm_rottenburg', 'mvm_decoy'] }
    ]
  },
  {
    match: /\bgarry's mod\b/i,
    presets: [
      {
        id: 'live_gmod',
        label: 'Live Server Hop (Auto Maps)',
        live: true,
        mode: 'In Server',
        maps: ['gm_construct', 'gm_flatgrass', 'gm_bigcity', 'rp_downtown_v4c_v2', 'ttt_minecraft_b5'],
        stateCycle: ['Sandbox Building', 'DarkRP', 'Trouble in Terrorist Town']
      },
      { id: 'sandbox', label: 'Sandbox', live: false, mode: 'Sandbox', stateText: 'Building', maps: ['gm_construct', 'gm_flatgrass', 'gm_bigcity'] }
    ]
  },
  {
    match: /\bgenshin impact\b/i,
    presets: [
      {
        id: 'live_teyvat',
        label: 'Live Teyvat Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Main Menu', state: 'Entering Teyvat' },
          { details: 'Exploring Natlan', state: 'Daily Commissions' },
          { details: 'Challenging Domain', state: 'Artifact Farming' },
          { details: 'Spiral Abyss', state: 'Floor 12 • Chamber 3' }
        ]
      },
      { id: 'explore', label: 'Exploring Teyvat', live: false, details: 'Teyvat', state: 'Exploring Fontaine' },
      { id: 'abyss', label: 'Spiral Abyss', live: false, details: 'Spiral Abyss', state: 'Floor 12 • Chamber 3' }
    ]
  },
  {
    match: /\bhonkai: star rail\b/i,
    presets: [
      {
        id: 'live_hsr',
        label: 'Live Trailblaze Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Astral Express', state: 'Parlor Car' },
          { details: 'Penacony', state: 'Trailblaze Mission' },
          { details: 'Simulated Universe', state: 'Divergent Universe' },
          { details: 'Memory of Chaos', state: 'Stage 12' }
        ]
      },
      { id: 'moc', label: 'Memory of Chaos', live: false, details: 'Memory of Chaos', state: 'Stage 12' },
      { id: 'su', label: 'Simulated Universe', live: false, details: 'Simulated Universe', state: 'In Run' }
    ]
  },
  {
    match: /\bwuthering waves\b/i,
    presets: [
      {
        id: 'live_wuwa',
        label: 'Live Solaris-3 Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Solaris-3', state: 'Exploring Jinzhou' },
          { details: 'Tacet Field', state: 'Echo Farming' },
          { details: 'Tower of Adversity', state: 'Hazard Zone' }
        ]
      },
      { id: 'explore', label: 'Exploring Solaris-3', live: false, details: 'Solaris-3', state: 'Exploring Rinascita' },
      { id: 'toa', label: 'Tower of Adversity', live: false, details: 'Tower of Adversity', state: 'In Challenge' }
    ]
  },
  {
    match: /\bzenless zone zero\b/i,
    presets: [
      {
        id: 'live_zzz',
        label: 'Live New Eridu Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'New Eridu', state: 'Sixth Street • Random Play' },
          { details: 'Hollow Zero', state: 'Withered Domain' },
          { details: 'Shiyu Defense', state: 'Critical Node 7' }
        ]
      },
      { id: 'hollow', label: 'Hollow Zero', live: false, details: 'Hollow Zero', state: 'Exploring Hollow' },
      { id: 'shiyu', label: 'Shiyu Defense', live: false, details: 'Shiyu Defense', state: 'In Combat' }
    ]
  },
  {
    match: /\bdota 2\b/i,
    presets: [
      {
        id: 'live_match',
        label: 'Live Ranked All Pick (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Main Menu', state: 'Finding Match' },
          { details: 'Hero Selection', state: 'Picking Phase' },
          { details: 'Ranked All Pick', state: 'Laning Stage • 06:30' },
          { details: 'Ranked All Pick', state: 'Roshan Fight • 28:15' }
        ]
      },
      { id: 'turbo', label: 'Turbo Mode', live: false, details: 'Turbo Mode', state: 'In Game' },
      { id: 'menu', label: 'Main Menu', live: false, details: 'Main Menu', state: 'In Lobby' }
    ]
  },
  {
    match: /\belden ring\b/i,
    presets: [
      {
        id: 'live_journey',
        label: 'Live Lands Between Journey (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Limgrave', state: 'Exploring Gatefront' },
          { details: 'Stormveil Castle', state: 'Fighting Godrick the Grafted' },
          { details: 'Caelid', state: 'Surviving Scarlet Rot' },
          { details: 'Realm of Shadow', state: 'Exploring Gravesite Plain' }
        ]
      },
      { id: 'boss', label: 'Boss Fight', live: false, details: 'Elphael, Brace of the Haligtree', state: 'Challenging Malenia' },
      { id: 'menu', label: 'Main Menu', live: false, details: 'Title Screen', state: 'In Menu' }
    ]
  },
  {
    match: /\bred dead redemption\b/i,
    presets: [
      {
        id: 'live_session',
        label: 'Live Frontier Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'The Heartlands', state: 'Riding through Valentine' },
          { details: 'Lemoyne', state: 'Exploring Saint Denis' },
          { details: 'Red Dead Online', state: 'Bounty Hunter Mission' }
        ]
      },
      { id: 'story', label: 'Story Mode', live: false, details: 'New Hanover', state: 'Playing Story Mode' },
      { id: 'online', label: 'Red Dead Online', live: false, details: 'Red Dead Online', state: 'Posse Up' }
    ]
  },
  {
    match: /\brust\b/i,
    presets: [
      {
        id: 'live_wipe',
        label: 'Live Wipe Day (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Wipe Day', state: 'Farming Wood & Stone' },
          { details: 'Roam', state: 'Running Launch Site' },
          { details: 'Base Defense', state: 'Online Raid Alert!' }
        ]
      },
      { id: 'base', label: 'Building Base', live: false, details: 'Survival Server', state: 'Upgrading Honeycomb' },
      { id: 'menu', label: 'Main Menu', live: false, details: 'Main Menu', state: 'Browsing Servers' }
    ]
  },
  {
    match: /\bterraria\b/i,
    presets: [
      {
        id: 'live_world',
        label: 'Live World Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Forest Biome', state: 'Building Starter Base' },
          { details: 'Cavern Layer', state: 'Mining Hellstone' },
          { details: 'Boss Battle', state: 'Fighting Moon Lord' }
        ]
      },
      { id: 'master', label: 'Master Mode', live: false, details: 'Master Mode', state: 'Exploring Corruption' },
      { id: 'menu', label: 'Main Menu', live: false, details: 'Title Screen', state: 'In Menu' }
    ]
  },
  {
    match: /\bosu!\b/i,
    presets: [
      {
        id: 'live_maps',
        label: 'Live Beatmaps (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Song Select', state: 'Picking a Beatmap' },
          { details: 'osu!standard', state: 'Playing 6.4★ Beatmap' },
          { details: 'osu!standard', state: 'Going for Full Combo!' }
        ]
      },
      { id: 'playing', label: 'Playing osu!standard', live: false, details: 'osu!standard', state: 'Clicking Circles' },
      { id: 'afk', label: 'Song Select / AFK', live: false, details: 'Song Select', state: 'Idle' }
    ]
  },
  {
    match: /\bfall guys\b/i,
    presets: [
      {
        id: 'live_show',
        label: 'Live Show (Auto-Updating Rounds)',
        live: true,
        steps: [
          { details: 'Main Show', state: 'Round 1 • Door Dash' },
          { details: 'Main Show', state: 'Round 3 • Hex-A-Gone' },
          { details: 'Final Round!', state: 'Chasing the Crown' }
        ]
      },
      { id: 'squads', label: 'Squads Show', live: false, details: 'Squads Show', state: 'Qualifying' },
      { id: 'lobby', label: 'In Lobby', live: false, details: 'In Lobby', state: 'Ready' }
    ]
  },
  {
    match: /\bgeometry dash\b/i,
    presets: [
      {
        id: 'live_levels',
        label: 'Live Grinding Levels (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Main Menu', state: 'Browsing Featured Levels' },
          { details: 'Bloodbath', state: 'Attempt 142 • Best: 64%' },
          { details: 'Level Editor', state: 'Building Layout' }
        ]
      },
      { id: 'demon', label: 'Playing Extreme Demon', live: false, details: 'Extreme Demon', state: 'Grinding Attempts' },
      { id: 'menu', label: 'Main Menu', live: false, details: 'Main Menu', state: 'In Menu' }
    ]
  },
  {
    match: /\bworld of warcraft\b/i,
    presets: [
      {
        id: 'live_azeroth',
        label: 'Live Azeroth Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Stormwind City', state: 'Checking Auction House' },
          { details: 'Mythic+ Dungeon', state: '+12 Key • Boss Pull' },
          { details: 'Heroic Raid', state: 'Clearing Trash' }
        ]
      },
      { id: 'questing', label: 'Questing', live: false, details: 'Khaz Algar', state: 'Questing' },
      { id: 'select', label: 'Character Select', live: false, details: 'Character Select', state: 'In Menu' }
    ]
  },
  {
    match: /\b(brawl stars|clash royale|free fire|clash of clans)\b/i,
    presets: [
      {
        id: 'live_match',
        label: 'Live Ranked / Ladder (Auto-Updating)',
        live: true,
        steps: [
          { details: 'In Lobby', state: 'Finding Match...' },
          { details: 'Ranked Match', state: 'In Battle • Pushing Trophies' },
          { details: 'In Lobby', state: 'Opening Rewards' }
        ]
      },
      { id: 'ranked', label: 'Ranked Mode', live: false, details: 'Ranked Mode', state: 'In Match' },
      { id: 'lobby', label: 'In Lobby', live: false, details: 'In Lobby', state: 'Ready' }
    ]
  },
  {
    match: /\bpalworld\b/i,
    presets: [
      {
        id: 'live_pal',
        label: 'Live Palpagos Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Palpagos Islands', state: 'Building Base' },
          { details: 'Windswept Hills', state: 'Catching Pals' },
          { details: 'Rayne Syndicate Tower', state: 'Boss Battle' }
        ]
      },
      { id: 'base', label: 'Managing Base', live: false, details: 'Palpagos Islands', state: 'Breeding & Crafting' }
    ]
  },
  {
    match: /\bhelldivers 2\b/i,
    presets: [
      {
        id: 'live_hd2',
        label: 'Live Galactic War (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Super Destroyer', state: 'Selecting Operation', partySize: 1, partyMax: 4 },
          { details: 'Automaton Front', state: 'Difficulty 9 • Helldive', partySize: 4, partyMax: 4 },
          { details: 'Extracting!', state: 'Calling Pelican-1', partySize: 4, partyMax: 4 }
        ]
      },
      { id: 'ship', label: 'On Super Destroyer', live: false, details: 'Super Destroyer', state: 'In Orbit', partySize: 1, partyMax: 4 }
    ]
  },
  {
    match: /\bcyberpunk 2077\b/i,
    presets: [
      {
        id: 'live_cp77',
        label: 'Live Night City (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Night City', state: 'Cruising in Watson' },
          { details: 'Dogtown', state: 'Phantom Liberty Gig' },
          { details: 'Arasaka Tower', state: 'In Combat' }
        ]
      },
      { id: 'nc', label: 'Exploring Night City', live: false, details: 'Night City', state: 'Doing Side Gigs' }
    ]
  },
  {
    match: /\bbaldur's gate 3\b/i,
    presets: [
      {
        id: 'live_bg3',
        label: 'Live Campaign (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Act 1', state: 'Emerald Grove' },
          { details: 'Long Rest', state: 'At Camp' },
          { details: 'Act 3', state: "Baldur's Gate • Lower City" }
        ]
      },
      { id: 'camp', label: 'At Camp', live: false, details: 'Camp', state: 'Talking to Companions' }
    ]
  },
  {
    match: /\bsea of thieves\b/i,
    presets: [
      {
        id: 'live_sot',
        label: 'Live High Seas (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Outpost', state: 'Stocking Supplies', partySize: 4, partyMax: 4 },
          { details: 'High Seas', state: 'Fort of the Damned', partySize: 4, partyMax: 4 },
          { details: 'Naval Battle', state: 'Sinking Galleon!', partySize: 4, partyMax: 4 }
        ]
      },
      { id: 'sail', label: 'Sailing the High Seas', live: false, details: 'High Seas', state: 'On a Voyage' }
    ]
  },
  {
    match: /\bhollow knight\b/i,
    presets: [
      {
        id: 'live_hk',
        label: 'Live Hallownest (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Dirtmouth', state: 'Resting at Bench' },
          { details: 'City of Tears', state: 'Exploring' },
          { details: 'Godhome', state: 'Pantheon of Hallownest' }
        ]
      },
      { id: 'pantheon', label: 'Godhome — Pantheon', live: false, details: 'Godhome', state: 'Boss Rush' }
    ]
  },
  {
    match: /\bstardew valley\b/i,
    presets: [
      {
        id: 'live_sdv',
        label: 'Live Farm Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Pelican Town', state: 'Spring • Day 14' },
          { details: 'Skull Cavern', state: 'Floor 42 • Mining Iridium' },
          { details: 'Ginger Island', state: 'Farming Ancient Fruit' }
        ]
      },
      { id: 'farm', label: 'Tending the Farm', live: false, details: 'Farm', state: 'Spring • Year 2' }
    ]
  },
  {
    match: /\bwarframe\b/i,
    presets: [
      {
        id: 'live_wf',
        label: 'Live Origin System (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Orbiter', state: 'In Arsenal' },
          { details: 'Void Fissure', state: 'Survival • 25m' },
          { details: 'Steel Path', state: 'Exterminate' }
        ]
      },
      { id: 'orbiter', label: 'In Orbiter', live: false, details: 'Orbiter', state: 'Fashion Framing' }
    ]
  },
  {
    match: /\bdestiny 2\b/i,
    presets: [
      {
        id: 'live_d2',
        label: 'Live Guardian Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'The Tower', state: 'Decrypting Engrams', partySize: 1, partyMax: 3 },
          { details: 'Crucible', state: 'Control • In Match', partySize: 6, partyMax: 6 },
          { details: 'Grandmaster Nightfall', state: 'Boss Phase', partySize: 3, partyMax: 3 }
        ]
      },
      { id: 'tower', label: 'In The Tower', live: false, details: 'The Tower', state: 'In Orbit / Tower' }
    ]
  },
  {
    match: /\bhalo infinite\b/i,
    presets: [
      {
        id: 'live_halo',
        label: 'Live Arena (Auto Maps & Phases)',
        live: true,
        mode: 'Ranked Arena',
        maps: ['Recharge', 'Live Fire', 'Streets', 'Aquarius', 'Solitude', 'Forbidden'],
        stateCycle: ['Slayer • In Match', 'Oddball • Holding Skull', 'Strongholds • Capturing'],
        partySize: 4,
        partyMax: 4
      },
      { id: 'btb', label: 'Big Team Battle', live: false, mode: 'Big Team Battle', stateText: 'In Match', maps: ['Fragmentation', 'Highpower', 'Breaker', 'Oasis'] }
    ]
  },
  {
    match: /\bleft 4 dead 2\b/i,
    presets: [
      {
        id: 'live_l4d2',
        label: 'Live Campaign (Auto Maps)',
        live: true,
        mode: 'Campaign',
        maps: ['Dead Center', 'Dark Carnival', 'Swamp Fever', 'Hard Rain', 'The Parish', 'No Mercy'],
        stateCycle: ['Chapter 1 • Safe Room', 'Fighting Horde!', 'Rescue Finale'],
        partySize: 4,
        partyMax: 4
      },
      { id: 'versus', label: 'Versus Mode', live: false, mode: 'Versus', stateText: 'In Match', maps: ['No Mercy', 'Dead Center', 'Dark Carnival'] }
    ]
  },
  {
    match: /\bpayday\b/i,
    presets: [
      {
        id: 'live_pd',
        label: 'Live Heist (Auto Maps & Phases)',
        live: true,
        mode: 'Heist',
        maps: ['First World Bank', 'Shadow Raid', 'Cook Off', 'No Rest for the Wicked', 'Gold & Sharke'],
        stateCycle: ['Stealth • Casing', 'Police Assault in Progress!', 'Securing Loot Bags'],
        partySize: 4,
        partyMax: 4
      }
    ]
  },
  {
    match: /\bdeep rock galactic\b/i,
    presets: [
      {
        id: 'live_drg',
        label: 'Live Mission (Auto Biomes)',
        live: true,
        mode: 'Hazard 5',
        maps: ['Crystalline Caverns', 'Salt Pits', 'Magma Core', 'Hollow Bough', 'Glacial Strata'],
        stateCycle: ['Mining Morkite', 'Swarm Incoming!', 'Running to Drop Pod!'],
        partySize: 4,
        partyMax: 4
      },
      { id: 'rig', label: 'Space Rig 17', live: false, details: 'Space Rig 17', state: 'At the Abyss Bar' }
    ]
  },
  {
    match: /\b(ea sports fc|fifa)\b/i,
    presets: [
      {
        id: 'live_fc',
        label: 'Live Ultimate Team (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Ultimate Team', state: 'Managing Squad' },
          { details: 'Division Rivals', state: 'In Match • 1st Half' },
          { details: 'UT Champions', state: "In Match • 78'" }
        ]
      },
      { id: 'clubs', label: 'Clubs Match', live: false, details: 'Clubs', state: 'In Match' }
    ]
  },
  {
    match: /\b(street fighter 6|tekken 8|mortal kombat)\b/i,
    presets: [
      {
        id: 'live_fg',
        label: 'Live Ranked Set (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Training Mode', state: 'Searching for Opponent' },
          { details: 'Ranked Match', state: 'Game 1 • In Set' },
          { details: 'Ranked Match', state: 'Final Round!' }
        ]
      },
      { id: 'training', label: 'Training Mode', live: false, details: 'Training Mode', state: 'Practicing Combos' }
    ]
  },
  {
    match: /\bvrchat\b/i,
    presets: [
      {
        id: 'live_vrc',
        label: 'Live World Hop (Auto Worlds)',
        live: true,
        mode: 'In World',
        maps: ['The Black Cat', 'Murder 4', 'Prison Escape', 'Just B Club 3.0', 'Sunset Bar'],
        stateCycle: ['Hanging Out', 'Playing with Friends', 'World Hopping']
      }
    ]
  },
  {
    match: /\bvisual studio code\b/i,
    presets: [
      {
        id: 'live_vsc',
        label: 'Live Coding Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Editing server.js', state: 'Workspace: nexus-rpc' },
          { details: 'Editing index.html', state: 'Workspace: nexus-rpc' },
          { details: 'Debugging Node.js', state: 'Workspace: nexus-rpc' }
        ]
      },
      { id: 'idle', label: 'Idling in VS Code', live: false, details: 'Idling', state: 'Workspace: project' }
    ]
  },
  {
    match: /\b(chess\.com|lichess)\b/i,
    presets: [
      {
        id: 'live_chess',
        label: 'Live Chess Session (Auto-Updating)',
        live: true,
        steps: [
          { details: 'Main Menu', state: 'Searching for Opponent' },
          { details: 'Rapid 10+0', state: 'In Game • Move 18' },
          { details: 'Puzzles', state: 'Solving Tactics' }
        ]
      },
      { id: 'rapid', label: 'Playing Rapid 10+0', live: false, details: 'Rapid 10+0', state: 'In Game' }
    ]
  }
];

function getDynamicPresetsForGame(gameName) {
  const gName = String(gameName || 'Game').trim() || 'Game';
  for (const cfg of DYNAMIC_GAME_CONFIGS) {
    if (cfg.match.test(gName)) return cfg.presets;
  }
  return [
    {
      id: 'live_auto',
      label: 'Live Session (Auto-Updating)',
      live: true,
      steps: [
        { details: `Playing ${gName}`, state: 'In Menu' },
        { details: gName, state: 'Loading Session...' },
        { details: `Playing ${gName}`, state: 'In Game' },
        { details: `Playing ${gName}`, state: 'In Match • Active' },
        { details: `Playing ${gName}`, state: 'In Lobby' }
      ]
    },
    { id: 'menu', label: 'In Main Menu', live: false, details: `Playing ${gName}`, state: 'In Menu' },
    { id: 'ingame', label: 'In Game', live: false, details: `Playing ${gName}`, state: 'In Game' },
    { id: 'multiplayer', label: 'Multiplayer / Co-op', live: false, details: `Playing ${gName}`, state: 'In Match' },
    { id: 'lobby', label: 'In Lobby', live: false, details: `Playing ${gName}`, state: 'In Lobby' }
  ];
}

function resolveDynamicMapName(payload, preset, st) {
  if (!Array.isArray(preset.maps) || !preset.maps.length) return '';
  const chosen = String(payload.dynamicMap || '').trim();
  if (chosen && chosen !== 'auto' && preset.maps.includes(chosen)) return chosen;
  return preset.maps[(st.mapIdx || 0) % preset.maps.length];
}

function applyDynamicStepToPayload(payload, preset) {
  if (!preset) return;
  const st = payload.dynState || (payload.dynState = { step: 0, myScore: 0, enemyScore: 0, mapIdx: 0, phase: 'match' });
  const mapName = resolveDynamicMapName(payload, preset, st);

  if (st.phase === 'postmatch') {
    const won = st.myScore >= st.enemyScore;
    if (preset.soloKills) {
      payload.details = `${preset.mode} (${mapName}) • Match Complete`;
      payload.state = `Final: ${st.myScore} / ${preset.killTarget || 40} Kills`;
    } else if (preset.target || preset.teamKills) {
      payload.details = `${preset.mode} (${mapName}) ${st.myScore} - ${st.enemyScore}`;
      payload.state = won ? 'Victory!' : 'Defeat';
    } else {
      payload.details = `${preset.mode || payload.name} • Match Ended`;
      payload.state = 'Post-Match Summary';
    }
    if (preset.partySize && !payload._userSetParty) {
      payload.partySize = preset.partySize;
      payload.partyMax = preset.partyMax || 5;
    }
    return;
  }

  if (st.phase === 'lobby') {
    payload.details = 'In Lobby';
    payload.state = st.lobbyText || 'In Menu';
    if (preset.partySize && !payload._userSetParty) {
      payload.partySize = preset.partySize;
      payload.partyMax = preset.partyMax || 5;
    }
    return;
  }

  if (st.phase === 'queue') {
    payload.details = 'In Queue';
    payload.state = `Finding Match (${preset.mode || 'Matchmaking'})...`;
    if (preset.partySize && !payload._userSetParty) {
      payload.partySize = preset.partySize;
      payload.partyMax = preset.partyMax || 5;
    }
    return;
  }

  if (st.phase === 'agent_select') {
    payload.details = `Agent Select (${mapName || 'Random'})`;
    payload.state = 'Picking Agents';
    if (preset.partySize && !payload._userSetParty) {
      payload.partySize = preset.partySize;
      payload.partyMax = preset.partyMax || 5;
    }
    return;
  }

  if (st.phase === 'range') {
    payload.details = /\bvalorant\b/i.test(payload.name || '') ? 'The Range' : 'Practice Mode';
    payload.state = 'Warming Up';
    return;
  }

  if (Array.isArray(preset.maps) && preset.maps.length && (preset.target || preset.killTarget || preset.stateCycle || preset.stateText)) {
    if (preset.soloKills) {
      payload.details = `${preset.mode} (${mapName}) ${st.myScore} / ${preset.killTarget || 40} Kills`;
      payload.state = 'In Match';
    } else if (preset.target || preset.teamKills) {
      payload.details = `${preset.mode} (${mapName}) ${st.myScore} - ${st.enemyScore}`;
      payload.state = st.myScore > st.enemyScore ? 'Winning Match' : (st.myScore < st.enemyScore ? 'In Match' : 'Tied Match');
    } else if (Array.isArray(preset.stateCycle) && preset.stateCycle.length) {
      payload.details = `${preset.mode} (${mapName})`;
      payload.state = preset.stateCycle[st.step % preset.stateCycle.length];
    } else {
      payload.details = `${preset.mode} (${mapName})`;
      payload.state = preset.stateText || 'In Match';
    }
    if (preset.partySize && !payload._userSetParty) {
      payload.partySize = preset.partySize;
      payload.partyMax = preset.partyMax || 5;
    }
    return;
  }
  if (Array.isArray(preset.steps) && preset.steps.length) {
    const cur = preset.steps[st.step % preset.steps.length];
    payload.details = cur.details;
    payload.state = cur.state;
    if (cur.partySize && !payload._userSetParty) {
      payload.partySize = cur.partySize;
      payload.partyMax = cur.partyMax || 5;
    }
    return;
  }
  if (preset.details !== undefined) payload.details = preset.details;
  if (preset.state !== undefined) payload.state = preset.state;
  if (preset.partySize && !payload._userSetParty) {
    payload.partySize = preset.partySize;
    payload.partyMax = preset.partyMax || 5;
  }
}

function initDynamicGamePayload(payload) {
  if (!payload || !payload.dynamicAbout) return null;
  const presets = getDynamicPresetsForGame(payload.name);
  const preset = presets.find(p => p.id === payload.dynamicPreset) || presets[0];
  payload.dynamicPreset = preset.id;
  if (!payload.dynamicOnEnd) payload.dynamicOnEnd = 'new_match';
  if (!payload.dynState || typeof payload.dynState !== 'object') {
    payload.dynState = {
      step: 0,
      myScore: 0,
      enemyScore: 0,
      mapIdx: Math.floor(Math.random() * (preset.maps ? preset.maps.length : 1)),
      phase: 'match'
    };
  }
  applyDynamicStepToPayload(payload, preset);
  return preset;
}

function advanceDynamicGameState(payload) {
  const presets = getDynamicPresetsForGame(payload.name);
  let preset = presets.find(p => p.id === payload.dynamicPreset) || presets[0];
  if (!preset || !preset.live) return { changed: false, stopLoop: true };
  const st = payload.dynState || (payload.dynState = { step: 0, myScore: 0, enemyScore: 0, mapIdx: 0, phase: 'match' });
  const onEnd = payload.dynamicOnEnd || 'new_match';
  const lockedMap = payload.dynamicMap && payload.dynamicMap !== 'auto' && Array.isArray(preset.maps) && preset.maps.includes(payload.dynamicMap);
  const isVal = /\bvalorant\b/i.test(payload.name || '');

  // Handle postmatch -> onEnd action
  if (st.phase === 'postmatch') {
    if (onEnd === 'stop_rpc') return { changed: false, stopRpc: true };
    if (onEnd === 'stay_lobby') {
      st.phase = 'lobby';
      st.lobbyText = 'In Menu';
      applyDynamicStepToPayload(payload, preset);
      return { changed: true, stopLoop: true };
    }
    if (onEnd === 'range') {
      st.phase = 'range';
      applyDynamicStepToPayload(payload, preset);
      return { changed: true, stopLoop: true };
    }
    if (onEnd === 'switch_mode') {
      const liveOthers = presets.filter(p => p.live && p.id !== preset.id);
      if (liveOthers.length) {
        preset = liveOthers[Math.floor(Math.random() * liveOthers.length)];
        payload.dynamicPreset = preset.id;
      }
      st.phase = 'queue';
      st.myScore = 0;
      st.enemyScore = 0;
      st.step = 0;
      if (!lockedMap && Array.isArray(preset.maps) && preset.maps.length) st.mapIdx = Math.floor(Math.random() * preset.maps.length);
      applyDynamicStepToPayload(payload, preset);
      return { changed: true };
    }
    // new_match or rematch
    if (onEnd === 'new_match' && !lockedMap && Array.isArray(preset.maps) && preset.maps.length) {
      st.mapIdx = (st.mapIdx + 1) % preset.maps.length;
    }
    st.phase = 'queue';
    st.myScore = 0;
    st.enemyScore = 0;
    st.step = 0;
    applyDynamicStepToPayload(payload, preset);
    return { changed: true };
  }

  if (st.phase === 'queue') {
    st.phase = (isVal && !preset.soloKills && !preset.teamKills) ? 'agent_select' : 'match';
    applyDynamicStepToPayload(payload, preset);
    return { changed: true };
  }

  if (st.phase === 'agent_select') {
    st.phase = 'match';
    applyDynamicStepToPayload(payload, preset);
    return { changed: true };
  }

  // Normal match progression
  if (Array.isArray(preset.maps) && preset.maps.length && (preset.target || preset.killTarget)) {
    if (preset.soloKills) {
      const kt = preset.killTarget || 40;
      st.myScore = Math.min(kt, st.myScore + (Math.random() < 0.35 ? 2 : 1));
      if (st.myScore >= kt) st.phase = 'postmatch';
    } else if (preset.teamKills) {
      const kt = preset.killTarget || 100;
      st.myScore = Math.min(kt, st.myScore + 1 + Math.floor(Math.random() * 3));
      st.enemyScore = Math.min(kt, st.enemyScore + 1 + Math.floor(Math.random() * 3));
      if (st.myScore >= kt || st.enemyScore >= kt) st.phase = 'postmatch';
    } else {
      const target = preset.target || 13;
      if (Math.random() < 0.54) st.myScore++;
      else st.enemyScore++;
      if (st.myScore >= target || st.enemyScore >= target) {
        st.phase = 'postmatch';
      }
    }
  } else if (Array.isArray(preset.stateCycle) && preset.stateCycle.length) {
    if (st.step + 1 >= preset.stateCycle.length) {
      st.phase = 'postmatch';
    } else {
      st.step++;
    }
  } else if (Array.isArray(preset.steps) && preset.steps.length) {
    if (st.step + 1 >= preset.steps.length) {
      st.phase = 'postmatch';
    } else {
      st.step++;
    }
  }
  applyDynamicStepToPayload(payload, preset);
  return { changed: true };
}
function stopDynamicGame(entry) {
  if (entry && entry.dynamicGameTimer) {
    clearTimeout(entry.dynamicGameTimer);
    entry.dynamicGameTimer = null;
  }
}

function startDynamicGameLoop(entry, payload) {
  stopDynamicGame(entry);
  if (!entry || !payload || !payload.dynamicAbout) return;
  const presets = getDynamicPresetsForGame(payload.name);
  const preset = presets.find(p => p.id === payload.dynamicPreset) || presets[0];
  if (!preset || !preset.live) return;

  const scheduleNext = () => {
    const waitMs = 35000 + Math.floor(Math.random() * 15000);
    entry.dynamicGameTimer = setTimeout(async () => {
      entry.dynamicGameTimer = null;
      if (entry.slots?.game !== payload || !payload.dynamicAbout) return;
      if (!entry.info?.connected || !entry.client || !entry.client.user) {
        // Reconnecting: keep loop alive and try again next tick
        if (entry.token || entry.mode === 'oauth') scheduleNext();
        return;
      }
      try {
        const res = advanceDynamicGameState(payload);
        if (res && res.stopRpc) {
          entry.slots.game = null;
          refreshPrimary(entry);
          await settleAfterRemoval(entry).catch(() => {});
          saveTokenStore();
          return;
        }
        if (res && res.changed) {
          refreshPrimary(entry);
          await syncFullDiscordPresence(entry, { focusSlot: 'game' }).catch(() => {});
          saveTokenStore();
        }
        if (res && res.stopLoop) return;
      } catch (e) {}
      if (entry.slots?.game === payload && payload.dynamicAbout) {
        scheduleNext();
      }
    }, waitMs);
    if (entry.dynamicGameTimer.unref) entry.dynamicGameTimer.unref();
  };
  scheduleNext();
}

/* --- Rotating presets: cycles the "game" activity through a list on a timer (one timer per session) --- */
function stopRotation(entry) {
  if (entry.rotationTimer) { clearInterval(entry.rotationTimer); entry.rotationTimer = null; }
  stopDynamicGame(entry);
  entry.rotation = null;
}

async function startRotation(entry, payloads, everyMs) {
  stopRotation(entry);
  const list = payloads
    .filter(p => p && typeof p === 'object' && typeof p.name === 'string' && p.name.trim())
    .slice(0, 10)
    .map(p => ({ ...p, slot: 'game' }));
  for (const p of list) { try { await resolveGameApp(p); } catch (e) {} }
  if (list.length < 2) throw new Error('Pick at least 2 presets to rotate.');
  entry.rotation = { count: list.length, everyMs, payloads: list, index: 0 };
  let i = 0;
  const step = async () => {
    if (!entry.rotation || !entry.client || !entry.info.connected) return;
    const p = { ...list[i % list.length] };
    i++;
    delete p._anchoredStart;
    delete p._anchoredEnd;
    entry.slots.game = p;
    entry.lastSlot = 'game';
    refreshPrimary(entry);
    try { await syncFullDiscordPresence(entry, { focusSlot: 'game' }); } catch (e) {}
  };
  await step();
  entry.rotationTimer = setInterval(step, everyMs);
  if (entry.rotationTimer.unref) entry.rotationTimer.unref();
}

// What happens when the progress bar ends: restart / stop / next episode / random / nothing
function scheduleMediaLoop(entry) {
  if (entry.loopTimer) { clearTimeout(entry.loopTimer); entry.loopTimer = null; }
  if (entry.prepTimer) { clearTimeout(entry.prepTimer); entry.prepTimer = null; }
  const p = entry.slots.media;
  if (!p || p.timestampMode !== 'progress' || !p._anchoredEnd || !entry.info.connected) return;
  const onEnd = p.onEnd || (p.loop ? 'restart' : 'none');
  if (onEnd === 'none') return;
  const msLeft = p._anchoredEnd - Date.now();
  entry.loopTimer = setTimeout(() => {
    entry.loopTimer = null;
    runMediaEnd(entry, p, onEnd, 0);
  }, Math.max(250, msLeft + 150));
  if (entry.loopTimer.unref) entry.loopTimer.unref();
  // the next item is prepared ~45s early (search, cover, Spotify match), so the switch itself is instant
  if (onEnd === 'random' || onEnd === 'next') {
    entry.prepTimer = setTimeout(() => {
      entry.prepTimer = null;
      prepareNextForEnd(entry, p, onEnd).catch(() => {});
    }, Math.max(0, msLeft - 45000));
    if (entry.prepTimer.unref) entry.prepTimer.unref();
  }
}

// runs the "when it ends" action; if the connection is down for a moment (or something fails) it tries again
function runMediaEnd(entry, p, onEnd, attempt) {
  const retry = () => {
    if (attempt >= 3 || entry.slots.media !== p) return;
    entry.loopTimer = setTimeout(() => { entry.loopTimer = null; runMediaEnd(entry, p, onEnd, attempt + 1); }, 5000);
    if (entry.loopTimer.unref) entry.loopTimer.unref();
  };
  handleMediaEnd(entry, p, onEnd).then(done => { if (done === false) retry(); }).catch(retry);
}

async function prepareNextForEnd(entry, p, onEnd) {
  if (entry.slots.media !== p || !entry.client) return;
  const spec = onEnd === 'next' ? await nextMediaSpec(p) : await randomMediaSpec(p);
  if (!spec || entry.slots.media !== p) return;
  const np = buildMediaPayload(spec);
  entry.prepared = { from: p, payload: np };
  // warm everything the new card needs, so nothing has to be fetched when the song/episode ends
  if (np.largeImage) resolveExternalImage(entry.client, np.appId, np.largeImage, entry.token).catch(() => {});
  if (np.smallImage) resolveExternalImage(entry.client, np.appId, np.smallImage, entry.token).catch(() => {});
  if (np.mediaKind === 'spotify') {
    lookupSpotifyTrack(np.spotifyLookupUrl, np.appleTrackId, { title: np.details, artist: np.state, durationSec: np.durationSec }).catch(() => {});
  }
}

async function settleAfterRemoval(entry) {
  if (liveSlots(entry).length > 0) { await syncFullDiscordPresence(entry); return; }
  entry.info.activeGame = null;
  entry.info.activeDetails = null;
  entry.info.activeSlots = { game: null, media: null };
  await forceClearActivityOnClient(entry);
}

async function handleMediaEnd(entry, p, onEnd) {
  if (entry.slots.media !== p) return true; // already changed by you: nothing to do
  if (!entry.client || !entry.info.connected) return false; // connection is down right now: try again shortly
  if (onEnd === 'restart') { await syncFullDiscordPresence(entry); return true; }
  if (onEnd === 'stop') {
    entry.slots.media = null;
    refreshPrimary(entry);
    await settleAfterRemoval(entry);
    return true;
  }
  // next episode / random: use the item that was prepared in advance, or build it now
  let np = null;
  const prep = entry.prepared;
  entry.prepared = null;
  if (prep && prep.from === p) np = prep.payload;
  if (!np) {
    let nextSpec = null;
    try { nextSpec = onEnd === 'next' ? await nextMediaSpec(p) : await randomMediaSpec(p); } catch (e) {}
    if (!nextSpec) {
      if (onEnd === 'next') { // last episode watched
        entry.slots.media = null;
        refreshPrimary(entry);
        await settleAfterRemoval(entry);
      } else {
        await syncFullDiscordPresence(entry); // random failed: just restart this one
      }
      return true;
    }
    np = buildMediaPayload(nextSpec);
  }
  entry.slots.media = np;
  entry.lastSlot = 'media';
  refreshPrimary(entry);
  await syncFullDiscordPresence(entry, { focusSlot: 'media' });
  return true;
}


/* ---------- Real Game Activity Session (POST /api/v9/activities -> saves to Recent Activity) ---------- */
const DISCORD_DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) discord/1.0.9178 Chrome/130.0.6723.137 Electron/33.0.0 Safari/537.36';
const DISCORD_SUPER_PROPS = Buffer.from(JSON.stringify({
  os: 'Windows',
  browser: 'Discord Client',
  release_channel: 'stable',
  client_version: '1.0.9178',
  os_version: '10.0.22631',
  os_arch: 'x64',
  app_arch: 'x64',
  system_locale: 'en-US',
  has_client_mods: false,
  browser_user_agent: DISCORD_DESKTOP_UA,
  browser_version: '33.0.0',
  os_sdk_version: '22631',
  client_build_number: 495000,
  native_build_number: 65000,
  client_event_source: null
})).toString('base64');

function getGatewaySessionId(client) {
  try {
    if (client?.sessionID) return String(client.sessionID);
    if (client?.sessionId) return String(client.sessionId);
    if (client?.ws?.sessionID) return String(client.ws.sessionID);
    if (client?.ws?.sessionId) return String(client.ws.sessionId);
    const shards = client?.ws?.shards;
    if (shards) {
      for (const shard of shards.values()) {
        if (shard?.sessionID) return String(shard.sessionID);
        if (shard?.sessionId) return String(shard.sessionId);
      }
    }
  } catch (e) {}
  return '';
}

async function getActivityAuthHeader(entry) {
  if (entry?.token) return entry.token;
  if (entry?.mode === 'oauth' && entry?.oauthUserId) {
    const user = oauthUsers.get(entry.oauthUserId);
    if (user) {
      try {
        const tok = await oauthAccessToken(user);
        if (tok) return `Bearer ${tok}`;
      } catch (e) {}
    }
  }
  return '';
}

function buildSuperProperties(entry) {
  try {
    return Buffer.from(JSON.stringify({
      os: 'Windows',
      browser: 'Discord Client',
      release_channel: 'stable',
      client_version: '1.0.9178',
      os_version: '10.0.22631',
      os_arch: 'x64',
      app_arch: 'x64',
      system_locale: 'en-US',
      has_client_mods: false,
      browser_user_agent: DISCORD_DESKTOP_UA,
      browser_version: '33.0.0',
      os_sdk_version: '22631',
      client_build_number: 495000,
      native_build_number: 65000,
      client_event_source: null,
      client_launch_id: entry?.clientLaunchId || crypto.randomUUID(),
      client_heartbeat_session_id: entry?.heartbeatSessionId || crypto.randomUUID(),
      client_app_state: 'focused',
      ...(entry?.installationId ? { installation_id: entry.installationId } : {})
    })).toString('base64');
  } catch (e) {
    return DISCORD_SUPER_PROPS;
  }
}

async function ensureInstallationId(entry) {
  if (!entry) return '';
  if (entry.installationId) return entry.installationId;
  if (entry._installationPromise) return entry._installationPromise;
  if (Date.now() - (entry.installationFetchedAt || 0) < 60 * 1000) return '';

  entry._installationPromise = (async () => {
    entry.installationFetchedAt = Date.now();
    const authHeader = await getActivityAuthHeader(entry);
    const headers = {
      ...(authHeader ? { Authorization: authHeader } : {}),
      'User-Agent': DISCORD_DESKTOP_UA,
      'X-Super-Properties': buildSuperProperties(entry),
      'X-Discord-Locale': 'en-US',
      'X-Discord-Timezone': 'UTC',
      Origin: 'https://discord.com',
      Referer: 'https://discord.com/channels/@me'
    };

    for (const url of [
      'https://discord.com/api/v9/experiments',
      'https://discord.com/api/v9/apex/experiments?surface=2'
    ]) {
      try {
        const r = await fetchWithTimeout(url, { headers }, 6000);
        const hdrId = r.headers.get('x-installation-id');
        if (hdrId && hdrId.trim()) {
          entry.installationId = hdrId.trim();
          saveTokenStore();
          return entry.installationId;
        }
        if (r.ok) {
          const j = await r.json().catch(() => null);
          if (j && typeof j.installation === 'string' && j.installation.trim()) {
            entry.installationId = j.installation.trim();
            saveTokenStore();
            return entry.installationId;
          }
        }
      } catch (e) {}
    }
    return '';
  })().finally(() => {
    entry._installationPromise = null;
  });

  return entry._installationPromise;
}

async function postDiscordActivity(entry, body) {
  const authHeader = await getActivityAuthHeader(entry);
  if (!authHeader) return { ok: false, status: 0, data: null };
  const installationId = await ensureInstallationId(entry);
  const superProps = buildSuperProperties(entry);
  const headerSets = [
    {
      Authorization: authHeader,
      'Content-Type': 'application/json',
      'User-Agent': DISCORD_DESKTOP_UA,
      'X-Super-Properties': superProps,
      'X-Discord-Locale': 'en-US',
      'X-Discord-Timezone': 'UTC',
      ...(installationId ? { 'X-Installation-ID': installationId } : {}),
      Origin: 'https://discord.com',
      Referer: 'https://discord.com/channels/@me'
    },
    {
      Authorization: authHeader,
      'Content-Type': 'application/json',
      'User-Agent': BROWSER_UA,
      ...(installationId ? { 'X-Installation-ID': installationId } : {}),
      Origin: 'https://discord.com',
      Referer: 'https://discord.com/channels/@me'
    }
  ];
  const endpoints = [
    'https://discord.com/api/v9/activities',
    'https://discord.com/api/v10/activities'
  ];

  let lastRes = { ok: false, status: 0, data: null };
  for (const endpoint of endpoints) {
    for (const headers of headerSets) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const r = await fetchWithTimeout(endpoint, {
            method: 'POST',
            headers,
            body: JSON.stringify(body)
          }, 8000);
          if (r.status === 429 && attempt === 0) {
            let wait = 1500;
            try {
              const j = await r.json();
              wait = Math.min(4000, Math.max(500, Number(j.retry_after) * 1000 || 1500));
            } catch (e) {}
            await sleep(wait);
            continue;
          }
          const respInstallId = r.headers.get('x-installation-id');
          if (respInstallId && respInstallId.trim() && entry) entry.installationId = respInstallId.trim();
          const data = await r.json().catch(() => null);
          lastRes = { ok: r.ok, status: r.status, data };
          if (r.ok) return lastRes;
          if (r.status === 401 || r.status === 403) return lastRes;
          break;
        } catch (e) {
          lastRes = { ok: false, status: 0, data: null };
          break;
        }
      }
    }
  }
  return lastRes;
}

async function sendGameActivityWithFallbacks(entry, base) {
  const variants = [];
  // Variant 1: exact Discord desktop client payload (camelCase exePath + session_id)
  variants.push({
    application_id: base.application_id,
    token: base.token || null,
    duration: base.duration,
    share_activity: true,
    closed: Boolean(base.closed),
    ...(base.session_id ? { session_id: base.session_id } : {}),
    ...(base.exe_path ? { exePath: base.exe_path } : {}),
    voice_channel_id: null,
    media_session_id: null
  });
  // Variant 2: both exePath & exe_path fallback
  if (base.exe_path) {
    variants.push({
      application_id: base.application_id,
      token: base.token || null,
      duration: base.duration,
      share_activity: true,
      closed: Boolean(base.closed),
      ...(base.session_id ? { session_id: base.session_id } : {}),
      exePath: base.exe_path,
      exe_path: base.exe_path,
      voice_channel_id: null,
      media_session_id: null
    });
    // Variant 2b: snake_case exe_path only
    variants.push({
      application_id: base.application_id,
      token: base.token || null,
      duration: base.duration,
      share_activity: true,
      closed: Boolean(base.closed),
      ...(base.session_id ? { session_id: base.session_id } : {}),
      exe_path: base.exe_path,
      voice_channel_id: null,
      media_session_id: null
    });
  }
  // Variant 3: minimal payload (no exe_path / no null fields)
  variants.push({
    application_id: base.application_id,
    ...(base.token ? { token: base.token } : {}),
    duration: base.duration,
    share_activity: true,
    ...(base.closed ? { closed: true } : {}),
    ...(base.session_id ? { session_id: base.session_id } : {})
  });
  // Variant 4: bare minimum (application_id + duration + share_activity)
  variants.push({
    application_id: base.application_id,
    ...(base.token ? { token: base.token } : {}),
    duration: base.duration,
    share_activity: true,
    ...(base.closed ? { closed: true } : {})
  });

  for (let i = 0; i < variants.length; i++) {
    const res = await postDiscordActivity(entry, variants[i]);
    if (res.ok && res.data && res.data.token) {
      entry.lastGameActivityStatus = { ok: true, status: res.status, variant: i + 1, installationIdSent: Boolean(entry.installationId), at: Date.now() };
      return res.data;
    }
    entry.lastGameActivityStatus = { ok: false, status: res.status, variant: i + 1, installationIdSent: Boolean(entry.installationId), error: res.data?.message || '', at: Date.now() };
    if (res.status === 401 || res.status === 403) break;
  }
  return null;
}

async function getAnalyticsToken(entry) {
  if (!entry || entry.mode === 'oauth' || !entry.token) return '';
  if (entry.analyticsToken) return entry.analyticsToken;
  if (entry._analyticsPromise) return entry._analyticsPromise;

  entry._analyticsPromise = (async () => {
    try {
      const installationId = await ensureInstallationId(entry);
      const r = await fetchWithTimeout('https://discord.com/api/v9/users/@me?with_analytics_token=true', {
        headers: {
          Authorization: entry.token,
          'User-Agent': DISCORD_DESKTOP_UA,
          'X-Super-Properties': buildSuperProperties(entry),
          'X-Discord-Locale': 'en-US',
          'X-Discord-Timezone': 'UTC',
          ...(installationId ? { 'X-Installation-ID': installationId } : {}),
          Origin: 'https://discord.com',
          Referer: 'https://discord.com/channels/@me'
        }
      }, 6000);
      if (r.ok) {
        const j = await r.json().catch(() => null);
        if (j && j.analytics_token) {
          entry.analyticsToken = String(j.analytics_token);
          return entry.analyticsToken;
        }
      }
    } catch (e) {}
    return '';
  })().finally(() => {
    entry._analyticsPromise = null;
  });

  return entry._analyticsPromise;
}

function getExecutableFingerprint(entry) {
  if (entry && entry._execFingerprint) return entry._execFingerprint;
  const uid = String(entry?.info?.userId || entry?.sid || 'discord');
  const sha = s => crypto.createHash('sha256').update(s).digest();
  const headerHash = sha('pe_header_' + uid);
  const machineHash = sha(crypto.randomUUID() + uid);
  const sectionHash = sha('pe_section_' + uid);
  const certHash = sha('pe_cert_' + uid);
  const buf = Buffer.alloc(146);
  buf[0] = 1;
  buf[1] = 1;
  buf.writeBigUInt64LE(65432100n, 2);
  buf.writeUInt32LE(1690000000, 10);
  buf.writeUInt32LE(0x02500000, 14);
  headerHash.copy(buf, 18);
  machineHash.copy(buf, 50);
  sectionHash.copy(buf, 82);
  certHash.copy(buf, 114);
  const key = sha(uid + 'https://discord.com/careers');
  for (let i = 1; i < buf.length; i++) buf[i] ^= key[(i - 1) & 31];
  const fp = buf.toString('base64');
  if (entry) entry._execFingerprint = fp;
  return fp;
}

async function sendGameScienceBatch(entry, eventList) {
  if (!entry || entry.mode === 'oauth' || !entry.token || !entry.info?.connected) return;
  if (!Array.isArray(eventList) || !eventList.length) return;
  try {
    const analyticsToken = await getAnalyticsToken(entry);
    if (!analyticsToken) return;
    const installationId = await ensureInstallationId(entry);
    const now = Date.now();
    const events = eventList.map(ev => {
      entry.scienceSeq = (entry.scienceSeq || 0) + 1;
      return {
        type: ev.type,
        properties: {
          client_track_timestamp: now,
          client_launch_id: entry.clientLaunchId || crypto.randomUUID(),
          client_heartbeat_session_id: entry.heartbeatSessionId || crypto.randomUUID(),
          event_sequence_number: entry.scienceSeq,
          client_app_state: 'focused',
          client_send_timestamp: now,
          rtc_connection_id: null,
          media_session_id: null,
          game_metadata: null,
          ...(ev.properties || {})
        }
      };
    });

    const headers = {
      Authorization: entry.token,
      'Content-Type': 'application/json',
      'User-Agent': DISCORD_DESKTOP_UA,
      'X-Super-Properties': buildSuperProperties(entry),
      'X-Discord-Locale': 'en-US',
      'X-Discord-Timezone': 'UTC',
      ...(installationId ? { 'X-Installation-ID': installationId } : {}),
      Origin: 'https://discord.com',
      Referer: 'https://discord.com/channels/@me'
    };
    const body = JSON.stringify({ token: analyticsToken, events });

    let r = await fetchWithTimeout('https://discord.com/api/v9/science', { method: 'POST', headers, body }, 6000);
    if (r.status === 429) {
      let wait = 1500;
      try { const j = await r.json(); wait = Math.min(4000, Math.max(500, Number(j.retry_after) * 1000 || 1500)); } catch (e) {}
      await sleep(wait);
      r = await fetchWithTimeout('https://discord.com/api/v9/science', { method: 'POST', headers, body }, 6000);
    }

    entry.lastScienceStatus = {
      ok: r.ok || r.status === 204,
      status: r.status,
      event: eventList.map(e => e.type).join(','),
      at: now
    };
  } catch (e) {
    entry.lastScienceStatus = { ok: false, status: 0, event: eventList[0]?.type || 'unknown', at: Date.now() };
  }
}

async function sendGameScienceEvent(entry, eventType, props = {}) {
  return sendGameScienceBatch(entry, [{ type: eventType, properties: props }]);
}

async function stopGameActivitySession(entry) {
  const gs = entry?.gameSession;
  if (!gs) return;
  entry.gameSession = null;
  if (gs.earlyTimer) clearTimeout(gs.earlyTimer);
  if (gs.timer) clearInterval(gs.timer);
  if (entry.gameRetryTimer) { clearTimeout(entry.gameRetryTimer); entry.gameRetryTimer = null; }
  const hasAuth = Boolean(entry.token || (entry.mode === 'oauth' && entry.oauthUserId));
  if (!hasAuth) return;

  const stopNow = Date.now();
  const finalTrackedMs = Math.max(1000, Math.min(30 * 60 * 1000, stopNow - (gs.lastScienceAt || gs.lastSentAt)));
  sendGameScienceEvent(entry, 'running_game_heartbeat', {
    game_id: gs.appId,
    game_name: gs.gameName,
    game_executable: gs.exePath,
    executable_name: gs.exePath,
    game_detection_enabled: true,
    initial_heartbeat: false,
    final_heartbeat: true,
    game_session_id: gs.gameSessionId,
    duration_tracked_ms: finalTrackedMs,
    launch_signature: gs.launchSignature
  }).catch(() => {});

  if (!gs.token) return;
  const sid = getGatewaySessionId(entry.client);
  const duration = Math.min(1800, Math.max(1, Math.round((stopNow - gs.lastSentAt) / 1000)));
  await sendGameActivityWithFallbacks(entry, {
    token: gs.token,
    application_id: gs.appId,
    duration,
    closed: true,
    session_id: sid,
    exe_path: gs.exePath
  });
}

async function startOrSyncGameActivitySession(entry, payload, retryAttempt = 0) {
  if (!entry || entry.mode === 'oauth' || !entry.token || !entry.client || !entry.info?.connected) {
    await stopGameActivitySession(entry);
    return;
  }
  if (entry.gameRetryTimer) { clearTimeout(entry.gameRetryTimer); entry.gameRetryTimer = null; }
  const actType = String(payload?.activityType || 'PLAYING').toUpperCase();
  const appId = String(payload?.appId || '').trim();
  const plat = resolveActivityPlatform(payload, entry.device);
  const isRealGame = Boolean(
    payload &&
    payload.slot !== 'media' &&
    actType === 'PLAYING' &&
    plat === 'desktop' &&
    isDiscordId(appId) &&
    appId !== '463151177836658699'
  );
  if (!isRealGame) {
    await stopGameActivitySession(entry);
    return;
  }
  if (entry.gameSession && entry.gameSession.appId === appId) return;
  await stopGameActivitySession(entry);

  // Ensure Data & Privacy consents + show_current_game are enabled so badges count 100%
  if (!entry.info?.activitySharing?.consentsEnabled) {
    ensureActivitySharing(entry).then(s => { if (entry.info) entry.info.activitySharing = s; }).catch(() => {});
  }

  const sid = getGatewaySessionId(entry.client);
  const gameName = String(payload.name || '').trim();
  const fallbackExe = (gameName.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'game') + '.exe';
  const exePath = String(payload._exePath || gameExeById.get(appId) || fallbackExe).slice(0, 128);
  const now = Date.now();
  const launchSignature = crypto.randomUUID();
  const gameSessionId = crypto.randomUUID();
  const fingerprint = getExecutableFingerprint(entry);
  const statusVal = String(payload.statusType || 'online');
  const gs = {
    appId,
    gameName,
    launchSignature,
    gameSessionId,
    token: null,
    startedAt: now,
    lastSentAt: now,
    lastScienceAt: now,
    exePath,
    timer: null,
    earlyTimer: null
  };
  entry.gameSession = gs;

  // Dispatch initial_heartbeat + launch_game in one immediate batch (exact Discord desktop format)
  sendGameScienceBatch(entry, [
    {
      type: 'running_game_heartbeat',
      properties: {
        game_id: appId,
        game_name: gameName,
        game_executable: exePath,
        game_detection_enabled: true,
        initial_heartbeat: true,
        final_heartbeat: false,
        game_session_id: gameSessionId,
        duration_tracked_ms: 0,
        launch_signature: launchSignature
      }
    },
    {
      type: 'launch_game',
      properties: {
        game: gameName,
        game_id: appId,
        verified: true,
        elevated: false,
        is_launcher: false,
        game_platform: 'desktop',
        detection_method: 'verified_game',
        is_overlay_enabled: false,
        is_overlay_game_enabled: true,
        is_overlay_game_source: 'OOP_DEFAULT_DATABASE',
        fullscreen_type: 'UNKNOWN',
        hardware_display_count: 1,
        overlay_method: 'Disabled',
        activity_status_enabled: true,
        activity_status_shared_guilds: [],
        current_user_status: statusVal,
        game_detection_enabled: true,
        executable_path: exePath,
        executable_name: exePath,
        executable_fingerprint: fingerprint,
        voice_channel_id: null,
        voice_channel_type: null,
        voice_channel_bitrate: null,
        voice_channel_guild_id: null,
        hidden_by_distributor: false,
        accessibility_features: 0,
        rendered_locale: 'en-US',
        launch_signature: launchSignature,
        client_rtc_state: null
      }
    }
  ]).catch(() => {});

  // Register live /api/v9/activities session immediately (with background retry if needed)
  const registerActivity = (attempt = 0) => {
    if (entry.gameSession !== gs || !entry.info?.connected) return;
    sendGameActivityWithFallbacks(entry, {
      token: null,
      application_id: appId,
      duration: 0,
      closed: false,
      session_id: getGatewaySessionId(entry.client) || sid,
      exe_path: exePath
    }).then(res => {
      if (entry.gameSession === gs && res && res.token) {
        gs.token = res.token;
      } else if (res && res.token && entry.gameSession !== gs) {
        sendGameActivityWithFallbacks(entry, {
          token: res.token,
          application_id: appId,
          duration: 1,
          closed: true,
          session_id: sid,
          exe_path: exePath
        }).catch(() => {});
      } else if (attempt < 3 && entry.gameSession === gs && entry.info?.connected) {
        entry.gameRetryTimer = setTimeout(() => {
          entry.gameRetryTimer = null;
          registerActivity(attempt + 1);
        }, (attempt + 1) * 6000);
        if (entry.gameRetryTimer.unref) entry.gameRetryTimer.unref();
      }
    }).catch(() => {});
  };
  registerActivity(0);

  const heartbeat = async () => {
    const hbAuth = Boolean(entry.token || (entry.mode === 'oauth' && entry.oauthUserId));
    if (entry.gameSession !== gs || !hbAuth || !entry.info?.connected) {
      if (gs.timer) clearInterval(gs.timer);
      return;
    }
    const hbNow = Date.now();
    const elapsed = Math.min(1800, Math.max(1, Math.round((hbNow - gs.lastSentAt) / 1000)));
    const trackedMs = Math.max(1000, Math.min(30 * 60 * 1000, hbNow - (gs.lastScienceAt || gs.lastSentAt)));
    gs.lastScienceAt = hbNow;

    sendGameScienceEvent(entry, 'running_game_heartbeat', {
      game_id: gs.appId,
      game_name: gs.gameName,
      game_executable: gs.exePath,
      executable_name: gs.exePath,
      game_detection_enabled: true,
      initial_heartbeat: false,
      final_heartbeat: false,
      game_session_id: gs.gameSessionId,
      duration_tracked_ms: trackedMs,
      launch_signature: gs.launchSignature
    }).catch(() => {});

    const curSid = getGatewaySessionId(entry.client);
    const upd = await sendGameActivityWithFallbacks(entry, {
      token: gs.token,
      application_id: gs.appId,
      duration: gs.token ? elapsed : 0,
      closed: false,
      session_id: curSid,
      exe_path: gs.exePath
    }).catch(() => null);
    if (upd && upd.token) {
      gs.token = upd.token;
      gs.lastSentAt = hbNow;
    }
  };

  // Fast 10s & 30s initial heartbeats, then every 60s so Game Variety & Game Time register immediately
  gs.earlyTimer = setTimeout(() => {
    gs.earlyTimer = null;
    heartbeat().catch(() => {});
    if (entry.gameSession === gs) {
      gs.earlyTimer = setTimeout(() => { gs.earlyTimer = null; heartbeat().catch(() => {}); }, 20 * 1000);
      if (gs.earlyTimer.unref) gs.earlyTimer.unref();
    }
  }, 10 * 1000);
  if (gs.earlyTimer.unref) gs.earlyTimer.unref();
  gs.timer = setInterval(() => { heartbeat().catch(() => {}); }, 60 * 1000);
  if (gs.timer.unref) gs.timer.unref();
}

async function syncFullDiscordPresence(entry, syncOpts = {}) {
  if (entry.mode === 'oauth') return syncOAuthPresence(entry, syncOpts);
  if (!entry.client || !entry.info.connected) return { imageWarnings: {}, bySlot: {} };

  const syncSeq = (entry.syncSeq = (entry.syncSeq || 0) + 1);
  const live = liveSlots(entry);
  const lastPayload = entry.slots[entry.lastSlot];
  const statusVal = (lastPayload && lastPayload.statusType)
    || (live.map(([, p]) => p.statusType).find(Boolean))
    || (entry.customStatus && entry.customStatus.statusType)
    || 'online';

  try {
    entry.client.user.setStatus(statusVal);
  } catch (e) {}

  const activities = [];

  if (entry.customStatus && (entry.customStatus.text || entry.customStatus.emoji)) {
    const customAct = {
      name: 'Custom Status',
      type: 4,
      state: (entry.customStatus.text || '').trim().slice(0, 128) || undefined
    };
    if (entry.customStatus.emojiId) {
      customAct.emoji = {
        id: entry.customStatus.emojiId,
        name: entry.customStatus.emoji || 'emoji',
        animated: Boolean(entry.customStatus.emojiAnimated)
      };
    } else if (entry.customStatus.emoji && entry.customStatus.emoji.trim()) {
      customAct.emoji = { name: entry.customStatus.emoji.trim() };
    }
    activities.push(customAct);
    entry.info.customStatus = entry.customStatus;
  } else {
    entry.info.customStatus = null;
  }

  // Build every live activity at the same time. Images that are slow to prepare don't hold up going live:
  // presence is sent right away and updated again as soon as they are ready.
  const results = await Promise.allSettled(live.map(([slot, payload]) =>
    buildRichPresence(entry.client, payload, entry.device, entry.token, {
      budgetMs: syncOpts.late ? 6000 : 0, // 0 = go live only once the image is loaded // 0 = wait until the image/GIF is fully ready before going live
      onLate: () => queueLateResync(entry, slot, payload)
    })
  ));

  // A newer update started while this one was preparing images: let the newer one be the only one that
  // is sent, so an old, slower update can never overwrite it with stale data.
  if (syncSeq !== entry.syncSeq) {
    const stale = {};
    results.forEach((r, i) => { if (r.status === 'fulfilled') stale[live[i][0]] = r.value; });
    const sf = stale[syncOpts.focusSlot] || {};
    return { imageWarnings: sf.imageWarnings || {}, spotifyNative: Boolean(sf.spotifyNative), imagePending: false, bySlot: stale, superseded: true };
  }

  const bySlot = {};
  entry.lastActivityBySlot = {};
  results.forEach((r, i) => {
    const slot = live[i][0];
    if (r.status === 'fulfilled') {
      bySlot[slot] = r.value;
      activities.push(r.value.rpc);
      try {
        entry.lastActivityBySlot[slot] = JSON.parse(JSON.stringify(typeof r.value.rpc.toJSON === 'function' ? r.value.rpc.toJSON() : r.value.rpc));
      } catch (e) {}
    } else if (slot === syncOpts.focusSlot) {
      throw r.reason; // the activity the user just set failed: tell them
    }
    // another slot failing must not take down the one that works
  });
  entry.lastActivity = entry.lastActivityBySlot[entry.slots.game ? 'game' : 'media'] || null;

  const primary = entry.slots.game || entry.slots.media;
  entry.info.activeGame = primary && primary.name ? primary.name.trim() : null;
  entry.info.activeDetails = primary && primary.details ? String(primary.details).trim() : null;
  entry.info.activeSlots = {
    game: entry.slots.game && entry.slots.game.name ? entry.slots.game.name.trim() : null,
    media: entry.slots.media && entry.slots.media.name ? entry.slots.media.name.trim() : null
  };

  try {
    if (!entry.client?.user) throw new Error('Discord client reconnecting');
    entry.client.user.setPresence({
      status: statusVal,
      activities
    });
    entry.lastPresenceAssertAt = Date.now();
  } catch (e) {
    try {
      if (entry.client?.user) {
        if (activities.length > 0) entry.client.user.setActivity(activities[activities.length - 1]);
        else entry.client.user.setActivity(null);
        entry.lastPresenceAssertAt = Date.now();
      } else if (entry.token) {
        entry.info.connected = false;
      }
    } catch (e2) {}
  }

  scheduleMediaLoop(entry);
  startOrSyncGameActivitySession(entry, entry.slots.game).catch(() => {});

  // image/GIF still missing after everything: quietly try again in 15s and 60s (host or Discord may recover)
  entry.imageRetryTimers = entry.imageRetryTimers || {};
  for (const [slot, built] of Object.entries(bySlot)) {
    const w = built.imageWarnings || {};
    if (entry.imageRetryTimers[slot]) { clearTimeout(entry.imageRetryTimers[slot]); entry.imageRetryTimers[slot] = null; }
    const attempt = (syncOpts.retryAttempt || 0) + 1;
    if ((w.largeFailed || w.smallFailed) && attempt <= 2) {
      const payload = entry.slots[slot];
      const t = setTimeout(() => {
        entry.imageRetryTimers[slot] = null;
        if (entry.slots[slot] !== payload || !entry.client || !entry.info.connected) return;
        syncFullDiscordPresence(entry, { retryAttempt: attempt }).catch(() => {});
      }, attempt === 1 ? 15000 : 60000);
      if (t.unref) t.unref();
      entry.imageRetryTimers[slot] = t;
    }
  }

  // a Spotify song that wasn't found yet: try again after 20s and 70s, then switch to the real Spotify card
  entry.spotifyRetryTimers = entry.spotifyRetryTimers || {};
  for (const [slot, built] of Object.entries(bySlot)) {
    const pl = entry.slots[slot];
    if (entry.spotifyRetryTimers[slot]) { clearTimeout(entry.spotifyRetryTimers[slot]); entry.spotifyRetryTimers[slot] = null; }
    const attempt = (syncOpts.spotifyAttempt || 0) + 1;
    if (pl && pl.mediaKind === 'spotify' && built.spotifyMatched === false && typeof SpotifyRPC === 'function' && attempt <= 2) {
      const t = setTimeout(() => {
        entry.spotifyRetryTimers[slot] = null;
        if (entry.slots[slot] !== pl || !entry.client || !entry.info.connected) return;
        pl._spotifyFresh = true;
        syncFullDiscordPresence(entry, { spotifyAttempt: attempt }).catch(() => {});
      }, attempt === 1 ? 20000 : 70000);
      if (t.unref) t.unref();
      entry.spotifyRetryTimers[slot] = t;
    }
  }

  saveTokenStore();
  const focus = bySlot[syncOpts.focusSlot] || bySlot[SLOT_NAMES.find(s => bySlot[s])] || {};
  return {
    imageWarnings: focus.imageWarnings || {},
    spotifyNative: Boolean(focus.spotifyNative),
    spotifyMatched: Boolean(focus.spotifyMatched),
    imagePending: Boolean(focus.imagePending),
    bySlot
  };
}

// If an account has "Display current activity as a status message" turned off, NO ONE can see its RPC.
// That is why it showed up on some accounts and not on others. Check it and switch it on.
async function ensureActivitySharing(entry) {
  const out = { checked: false, enabled: null, fixed: false, consentsChecked: false, consentsEnabled: null, consentsFixed: false };
  if (!entry.token) return out;
  const headers = {
    Authorization: entry.token,
    'Content-Type': 'application/json',
    'User-Agent': DISCORD_DESKTOP_UA,
    'X-Super-Properties': buildSuperProperties(entry),
    Origin: 'https://discord.com',
    Referer: 'https://discord.com/channels/@me'
  };
  try {
    const r = await fetchWithTimeout('https://discord.com/api/v9/users/@me/settings', { headers }, 6000);
    if (r.ok) {
      const s = await r.json();
      out.checked = true;
      out.enabled = s.show_current_game !== false;
      if (s.show_current_game === false) {
        const p = await fetchWithTimeout('https://discord.com/api/v9/users/@me/settings', {
          method: 'PATCH', headers, body: JSON.stringify({ show_current_game: true })
        }, 6000);
        if (p.ok) { out.enabled = true; out.fixed = true; }
      }
    }
  } catch (e) {}

  try {
    const cr = await fetchWithTimeout('https://discord.com/api/v9/users/@me/consents', { headers }, 6000);
    if (cr.ok) {
      const c = await cr.json();
      out.consentsChecked = true;
      const missing = [];
      if (!c?.usage_statistics?.consented) missing.push('usage_statistics');
      if (!c?.personalization?.consented) missing.push('personalization');
      out.consentsEnabled = missing.length === 0;
      if (missing.length > 0) {
        const gp = await fetchWithTimeout('https://discord.com/api/v9/users/@me/consents', {
          method: 'POST', headers, body: JSON.stringify({ grant: missing })
        }, 6000);
        if (gp.ok) { out.consentsEnabled = true; out.consentsFixed = true; }
      }
    }
  } catch (e) {}
  return out;
}

function start247KeepAlive(entry) {
  if (entry.keepAliveTimer) clearInterval(entry.keepAliveTimer);
  entry.reconnectFails = 0;
  entry.nextReconnectAt = 0;
  entry.lastPresenceAssertAt = Date.now();
  entry.keepAliveTimer = setInterval(async () => {
    if (!entry.token || entry.reconnecting) return;
    const wsStatus = entry.client?.ws?.status;
    const isAlive = Boolean(
      entry.client &&
      entry.info.connected &&
      entry.client.user &&
      (wsStatus === undefined || wsStatus === 0)
    );
    if (isAlive) {
      entry.reconnectFails = 0;
      const hasAnyPresence = Boolean(liveSlots(entry).length > 0 || entry.customStatus?.text || entry.customStatus?.emoji);
      if (hasAnyPresence && Date.now() - (entry.lastPresenceAssertAt || 0) >= 4 * 60 * 1000) {
        entry.lastPresenceAssertAt = Date.now();
        syncFullDiscordPresence(entry).catch(() => {});
      }
      return;
    }
    entry.info.connected = false;
    if (Date.now() < entry.nextReconnectAt) return;
    entry.reconnecting = true;
    try {
      await loginSessionWithToken(entry, entry.token, 1, entry.device);
      entry.reconnectFails = 0;
      entry.lastPresenceAssertAt = Date.now();
    } catch (e) {
      entry.reconnectFails = (entry.reconnectFails || 0) + 1;
      if (/invalid or expired/i.test(String(e && e.message))) {
        entry.token = null; // token is dead: stop retrying
        entry.info.connected = false;
      }
      // 30s, 1m, 2m ... max 10m between attempts (never hammer Discord)
      entry.nextReconnectAt = Date.now() + Math.min(10 * 60 * 1000, 30000 * 2 ** Math.min(entry.reconnectFails, 5));
    } finally {
      entry.reconnecting = false;
    }
  }, 30 * 1000);
  if (entry.keepAliveTimer.unref) entry.keepAliveTimer.unref();
}

function cleanToken(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/^(Bearer|Bot|mfa\.)\s+/i, (m, p1) => (p1.toLowerCase() === 'mfa.' ? 'mfa.' : ''))
    .replace(/^["'`\s\u200B-\u200D\uFEFF]+|["'`\s\u200B-\u200D\uFEFF]+$/g, '')
    .trim();
}

async function verifyDiscordTokenViaRest(token) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const resp = await fetchWithTimeout('https://discord.com/api/v9/users/@me', {
        headers: {
          Authorization: token,
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
        }
      }, 8000);
      if (resp.status === 401) {
        throw new Error('Invalid or expired Discord token. Copy a fresh token and try again.');
      }
      if (resp.status === 429 && attempt < 3) {
        await new Promise(r => setTimeout(r, 400 * attempt));
        continue;
      }
      if (resp.ok) {
        return await resp.json();
      }
      // If Discord REST temporarily blocks cloud IP (403/5xx), still allow Gateway login to proceed
      if (attempt === 3) {
        return { id: 'discord-user', username: 'Discord User', avatar: null };
      }
    } catch (e) {
      if (e.message && e.message.includes('Invalid or expired')) throw e;
      if (attempt === 3) {
        return { id: 'discord-user', username: 'Discord User', avatar: null };
      }
      await new Promise(r => setTimeout(r, 300 * attempt));
    }
  }
  return { id: 'discord-user', username: 'Discord User', avatar: null };
}

function loginWithDirectGateway(entry, token, activeDevice, wsProps) {
  let WebSocketImpl = globalThis.WebSocket;
  try { WebSocketImpl = require('ws'); } catch (e) {}
  if (!WebSocketImpl) return Promise.reject(new Error('WebSocket client unavailable.'));

  return new Promise((resolve, reject) => {
    let settled = false;
    let hbTimer = null;
    let seq = null;
    let sessionId = null;
    let statusVal = 'online';
    let lastActivities = [];
    let destroyed = false;

    const ws = new WebSocketImpl('wss://gateway.discord.gg/?v=9&encoding=json');
    const cleanup = () => {
      if (hbTimer) { clearInterval(hbTimer); hbTimer = null; }
    };

    const sendJson = (obj) => {
      try {
        if (ws.readyState === 1) ws.send(JSON.stringify(obj));
      } catch (e) {}
    };

    const sendPresence = (st, acts) => {
      if (st) statusVal = st;
      if (Array.isArray(acts)) {
        lastActivities = acts.map(a => (a && typeof a.toJSON === 'function') ? a.toJSON() : a).filter(Boolean);
      }
      sendJson({
        op: 3,
        d: {
          since: statusVal === 'idle' ? Date.now() : null,
          activities: lastActivities,
          status: statusVal || 'online',
          afk: statusVal === 'idle'
        }
      });
    };

    const shimClient = {
      _isDirectWs: true,
      token,
      ws: {
        status: 0,
        shards: new Map([[0, { sessionId: '' }]])
      },
      user: {
        id: 'discord-user',
        tag: 'Discord User',
        username: 'Discord User',
        displayAvatarURL: () => 'https://cdn.discordapp.com/embed/avatars/0.png',
        setStatus: (s) => sendPresence(s, lastActivities),
        setPresence: (p) => sendPresence(p?.status || statusVal, p?.activities || []),
        setActivity: (a) => sendPresence(statusVal, a ? [a] : [])
      },
      removeAllListeners: () => {},
      destroy: () => {
        destroyed = true;
        cleanup();
        shimClient.ws.status = 5;
        try { ws.close(1000); } catch (e) {}
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      shimClient.destroy();
      reject(new Error('Discord Gateway timed out. Click Connect again.'));
    }, 15000);

    const onOpen = () => {};
    const onMessage = (rawData) => {
      let pkt = null;
      try {
        const str = typeof rawData === 'string' ? rawData : (rawData?.data ? String(rawData.data) : Buffer.from(rawData).toString('utf8'));
        pkt = JSON.parse(str);
      } catch (e) { return; }
      if (!pkt) return;
      if (pkt.s !== null && pkt.s !== undefined) seq = pkt.s;

      if (pkt.op === 10 && pkt.d?.heartbeat_interval) {
        cleanup();
        const interval = Math.max(10000, Number(pkt.d.heartbeat_interval) || 41250);
        hbTimer = setInterval(() => {
          sendJson({ op: 1, d: seq });
        }, interval);
        if (hbTimer.unref) hbTimer.unref();

        // Send IDENTIFY immediately
        sendJson({
          op: 2,
          d: {
            token,
            capabilities: 16381,
            properties: {
              os: wsProps.os || 'Windows',
              browser: wsProps.browser || 'Discord Client',
              device: wsProps.device || '',
              system_locale: 'en-US',
              browser_user_agent: DISCORD_DESKTOP_UA,
              browser_version: '31.0.0',
              os_version: '10.0.22631',
              referrer: '',
              referring_domain: '',
              referrer_current: '',
              referring_domain_current: '',
              release_channel: 'stable',
              client_build_number: 332856,
              client_event_source: null
            },
            presence: {
              status: 'online',
              since: 0,
              activities: [],
              afk: false
            },
            compress: false,
            client_state: {
              guild_versions: {}
            }
          }
        });
      } else if (pkt.op === 1) {
        sendJson({ op: 1, d: seq });
      } else if (pkt.op === 7 || pkt.op === 9) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          shimClient.destroy();
          reject(new Error('Discord Gateway session rejected. Try again.'));
        } else if (!destroyed) {
          entry.info.connected = false;
        }
      } else if (pkt.t === 'READY' && pkt.d) {
        sessionId = pkt.d.session_id || '';
        shimClient.ws.shards.set(0, { sessionId });
        if (pkt.d.apex_experiments?.installation && !entry.installationId) {
          entry.installationId = String(pkt.d.apex_experiments.installation);
          entry.installationFetchedAt = Date.now();
        }
        const u = pkt.d.user || {};
        const avatarUrl = u.avatar
          ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.${String(u.avatar).startsWith('a_') ? 'gif' : 'png'}?size=128`
          : 'https://cdn.discordapp.com/embed/avatars/0.png';
        shimClient.user.id = u.id || 'discord-user';
        shimClient.user.username = u.username || 'Discord User';
        shimClient.user.tag = (u.discriminator && u.discriminator !== '0') ? `${u.username}#${u.discriminator}` : (u.global_name || u.username || 'Discord User');
        shimClient.user.displayAvatarURL = () => avatarUrl;

        if (!settled) {
          settled = true;
          clearTimeout(timer);
          entry.token = token;
          entry.client = shimClient;
          entry.device = activeDevice;
          entry.info = {
            connected: true,
            user: shimClient.user.tag,
            userId: shimClient.user.id,
            avatar: avatarUrl,
            activeGame: null,
            activeDetails: null,
            customStatus: entry.customStatus,
            afkResponder: { ...entry.afkConfig }
          };
          start247KeepAlive(entry);
          saveTokenStore();
          resolve(entry.info);
          syncFullDiscordPresence(entry).catch(() => {});
          ensureActivitySharing(entry).then(s => { if (entry.info) entry.info.activitySharing = s; }).catch(() => {});
        }
      }
    };

    const onClose = (codeOrEv) => {
      const code = typeof codeOrEv === 'number' ? codeOrEv : codeOrEv?.code;
      cleanup();
      shimClient.ws.status = 5;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (code === 4004) return reject(new Error('Invalid or expired Discord token. Copy a fresh token and try again.'));
        return reject(new Error(`Discord Gateway closed (${code || 'connection dropped'}).`));
      }
      if (!destroyed && entry.client === shimClient) {
        entry.info.connected = false;
      }
    };

    const onError = (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        cleanup();
        reject(new Error(err?.message || 'Discord Gateway connection error.'));
      }
    };

    if (typeof ws.on === 'function') {
      ws.on('open', onOpen);
      ws.on('message', onMessage);
      ws.on('close', onClose);
      ws.on('error', onError);
    } else {
      ws.onopen = onOpen;
      ws.onmessage = onMessage;
      ws.onclose = onClose;
      ws.onerror = onError;
    }
  });
}

async function loginSessionWithToken(entry, rawToken, attempt = 1, deviceOverride = null) {
  const token = cleanToken(rawToken);
  if (!token) throw new Error('Please paste your Discord token first.');

  if (entry.client) {
    try {
      entry.client.removeAllListeners();
      entry.client.destroy();
    } catch (e) {}
    entry.client = null;
  }

  const activeDevice = ['android', 'ios', 'browser', 'web'].includes(String(deviceOverride || entry.device || '').toLowerCase()) ? (deviceOverride || entry.device) : 'desktop';
  const { wsProps } = resolveDeviceProperties(activeDevice);

  // Try lightweight Direct Gateway v9 first if previous selfbot attempt failed or on Node >= 22, or race/fallback cleanly!
  // Actually: Direct Gateway connects in <1s on any Node version, and if we also support selfbot Client for DM AFK auto-reply:
  // Attempt 1: discord.js-selfbot-v13 (10s timeout), Attempt 2: Direct WebSocket Gateway v9 (instant, 15s timeout)
  if (attempt >= 2) {
    return loginWithDirectGateway(entry, token, activeDevice, wsProps);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const clientOpts = {
      checkUpdate: false,
      restRequestTimeout: 12000
    };
    if (activeDevice === 'android' || activeDevice === 'ios') {
      clientOpts.ws = { properties: wsProps };
    }
    if (selfbotLib.Options && typeof selfbotLib.Options.cacheWithLimits === 'function') {
      clientOpts.makeCache = selfbotLib.Options.cacheWithLimits({
        MessageManager: 0,
        ReactionManager: 0,
        GuildBanManager: 0,
        GuildInviteManager: 0,
        GuildStickerManager: 0,
        GuildScheduledEventManager: 0
      });
    }

    const client = new Client(clientOpts);

    client.on('raw', (packet) => {
      try {
        if (packet?.t === 'READY' && packet?.d?.apex_experiments?.installation && !entry.installationId) {
          entry.installationId = String(packet.d.apex_experiments.installation);
          entry.installationFetchedAt = Date.now();
        }
      } catch (e) {}
    });

    const finishSuccess = async () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);

      entry.token = token;
      entry.client = client;
      entry.device = activeDevice;

      entry.info = {
        connected: true,
        user: client.user?.tag || client.user?.username || 'Discord User',
        userId: client.user?.id || 'discord-user',
        avatar: client.user ? client.user.displayAvatarURL({ format: 'png', size: 128 }) : 'https://cdn.discordapp.com/embed/avatars/0.png',
        activeGame: null,
        activeDetails: null,
        customStatus: entry.customStatus,
        afkResponder: { ...entry.afkConfig }
      };

      start247KeepAlive(entry);
      saveTokenStore();
      resolve(entry.info);

      syncFullDiscordPresence(entry).catch(e => console.warn('Presence after login failed:', e && e.message));
      ensureActivitySharing(entry).then(s => { if (entry.info) entry.info.activitySharing = s; }).catch(() => {});
    };

    const fallbackToDirect = async (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { client.removeAllListeners(); client.destroy(); } catch (e) {}
      const rawMsg = String(reason || '');
      if (/TOKEN_INVALID|Incorrect login details|4004|Authentication failed/i.test(rawMsg)) {
        return reject(new Error('Invalid or expired Discord token. Copy a fresh token and try again.'));
      }
      console.warn('Selfbot login fallback -> Direct Gateway:', rawMsg);
      try {
        const directRes = await loginWithDirectGateway(entry, token, activeDevice, wsProps);
        return resolve(directRes);
      } catch (directErr) {
        return reject(directErr);
      }
    };

    const timeout = setTimeout(() => {
      fallbackToDirect('Selfbot Gateway timeout (10s)');
    }, 10000);

    client.once('ready', finishSuccess);
    client.once('shardReady', finishSuccess);

    client.on('messageCreate', async (msg) => {
      try {
        if (!entry.afkConfig?.enabled) return;
        if (!msg.author || msg.author.id === client.user?.id || msg.author.bot) return;
        if (msg.channel?.type !== 'DM') return;

        const now = Date.now();
        const lastReply = entry.afkCooldowns.get(msg.author.id) || 0;
        if (now - lastReply < 5 * 60 * 1000) return;

        entry.afkCooldowns.set(msg.author.id, now);
        const replyText = (entry.afkConfig.message || "I'm away right now, I'll reply soon!").trim();
        if (replyText) {
          await msg.channel.send(replyText);
        }
      } catch (e) {}
    });

    const onSocketDrop = (event) => {
      if (!settled) {
        const code = event?.code || '';
        return fallbackToDirect(code === 4004 ? '4004' : `Gateway closed (${code || 'dropped'})`);
      }
      if (entry.client !== client) return;
      entry.info.connected = false;
      if (entry.gameSession?.earlyTimer) clearTimeout(entry.gameSession.earlyTimer);
      if (entry.gameSession?.timer) clearInterval(entry.gameSession.timer);
      if (entry.gameRetryTimer) { clearTimeout(entry.gameRetryTimer); entry.gameRetryTimer = null; }
      entry.gameSession = null;
    };

    client.on('disconnect', onSocketDrop);
    client.on('shardDisconnect', onSocketDrop);
    client.on('invalidated', () => onSocketDrop({ code: 'invalidated' }));
    client.on('shardResume', () => {
      if (entry.client !== client) return;
      entry.info.connected = true;
      entry.lastPresenceAssertAt = Date.now();
      syncFullDiscordPresence(entry).catch(() => {});
    });
    client.on('shardReady', () => {
      if (!settled || entry.client !== client) return;
      entry.info.connected = true;
      entry.lastPresenceAssertAt = Date.now();
      syncFullDiscordPresence(entry).catch(() => {});
    });
    client.on('shardError', () => {});
    client.on('error', () => {});

    client.login(token).catch((err) => {
      fallbackToDirect(err?.message || 'Login failed');
    });
  });
}

/* ---------- Game Application IDs straight from Discord's API ---------- */
const appInfoCache = new Map();
async function fetchDiscordApp(appId) {
  const id = String(appId || '').trim();
  if (!isDiscordId(id)) return null;
  const hit = appInfoCache.get(id);
  if (hit && hit.exp > Date.now()) return hit.info;
  let info = null;
  try {
    const r = await fetchWithTimeout(`https://discord.com/api/v9/applications/${id}/rpc`, { headers: { 'User-Agent': BROWSER_UA } }, 5000);
    if (r.ok) {
      const j = await r.json();
      if (j && j.id) {
        const iconUrl = j.icon
          ? `https://cdn.discordapp.com/app-icons/${j.id}/${j.icon}.png?size=512`
          : (j.cover_image ? `https://cdn.discordapp.com/app-assets/${j.id}/${j.cover_image}.png?size=512` : '');
        info = { id: String(j.id), name: String(j.name || ''), icon: iconUrl, iconHash: j.icon || '', coverImage: j.cover_image || '' };
      }
    }
  } catch (e) {}
  if (!info) { // not reachable: the detectable list has the same data
    const g = cachedGames.find(x => x.id === id);
    if (g) info = { id: g.id, name: g.name, icon: g.iconHash ? `https://cdn.discordapp.com/app-icons/${g.id}/${g.iconHash}.png?size=512` : '' };
  }
  if (info && (info.id === '363445589247131668' || normGameName(info.name) === 'roblox')) info.name = 'ROBLOX';
  while (appInfoCache.size >= 250) appInfoCache.delete(appInfoCache.keys().next().value);
  appInfoCache.set(id, { info, exp: Date.now() + (info ? 6 * 3600 * 1000 : 60 * 1000) });
  return info;
}

const normGameName = n => String(n || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
async function findGameByName(name) {
  const key = normGameName(name);
  if (!key) return null;
  if (!cachedGames.length) await loadGamesCache();
  const g = cachedGames.find(x => normGameName(x.name) === key);
  return g ? { id: g.id, name: g.name, icon: g.iconHash ? `https://cdn.discordapp.com/app-icons/${g.id}/${g.iconHash}.png?size=512` : '' } : null;
}

// Fills in the real Application ID, name and icon of the game before it is sent to Discord
async function resolveGameApp(payload) {
  if (!payload || payload.slot === 'media') return;
  const id = String(payload.appId || '').replace(/\D/g, '');
  let app = null;
  if (isDiscordId(id) && id !== '463151177836658699') app = await fetchDiscordApp(id);
  if (!app && payload.name) app = await findGameByName(payload.name); // no / wrong ID: find the game by its name
  if (!app) return;
  payload.appId = app.id;
  const canonicalName = (app.id === '363445589247131668' || normGameName(app.name) === 'roblox') ? 'ROBLOX' : app.name;
  if (canonicalName) payload.name = canonicalName; // exact name, so Discord links it to the game
  const img = String(payload.largeImage || '').trim();
  const isValApp = app.id === VALORANT_APP_ID || /^valorant$/i.test(canonicalName || '');
  if (isValApp && (!img || img === '/assets/valorant-rpc.png' || img.startsWith('data:image/png;base64,') || /cdn\.discordapp\.com\/app-icons\//.test(img))) {
    payload.largeImage = await getValorantPublicUrl();
  } else if (app.icon && (!img || /cdn\.discordapp\.com\/app-icons\//.test(img))) {
    payload.largeImage = app.icon;
  }
  if (!String(payload.largeText || '').trim() || normGameName(payload.largeText) === 'roblox') payload.largeText = canonicalName;
  payload._exePath = gameExeById.get(app.id) || (app.id === '363445589247131668' ? 'RobloxPlayerBeta.exe' : '');
}

const FALLBACK_GAMES = [
  { id: '356875570916753438', name: 'Minecraft', iconHash: '166fbad351ecdd02d11a3b464748f66b' },
  { id: '700136079567675434', name: 'VALORANT', iconHash: '' },
  { id: '432980957394370572', name: 'Fortnite', iconHash: '' },
  { id: '363445589247131668', name: 'ROBLOX', iconHash: '' },
  { id: '356869127241072640', name: 'League of Legends', iconHash: '5a15a24a3931880801709a32accd0a1d' },
  { id: '356876176465199104', name: 'Grand Theft Auto V', iconHash: '' },
  { id: '356875057940791296', name: 'Counter-Strike 2', iconHash: '782a3bb612c6f1b3f7deed554935f361' },
  { id: '542075586886107149', name: 'Apex Legends', iconHash: '' },
  { id: '356877880938070016', name: 'Rocket League', iconHash: '' },
  { id: '356875221078245376', name: 'Overwatch', iconHash: '80776d5960a89d1d726e4dceaac7eee2' },
  { id: '356876590342340608', name: "Tom Clancy's Rainbow Six Siege", iconHash: '' },
  { id: '356873622985506820', name: "PLAYERUNKNOWN'S BATTLEGROUNDS", iconHash: '2f91a330f6845bf57bd8d271e911b5c4' },
  { id: '356875762940379136', name: 'World of Warcraft', iconHash: 'fc92f820c44e72085dc6205e5e746850' },
  { id: '356879032584896512', name: "Garry's Mod", iconHash: '' },
  { id: '356875447607853057', name: 'Dota 2', iconHash: '' },
  { id: '762434991303950386', name: 'Genshin Impact', iconHash: '' },
  { id: '477175586805252107', name: 'Among Us', iconHash: '' },
  { id: '363413134572879873', name: 'Terraria', iconHash: '' },
  { id: '356877293005488128', name: 'Rust', iconHash: '' },
  { id: '858017250865774632', name: 'ELDEN RING', iconHash: '' },
  { id: '646812260744757249', name: 'Red Dead Redemption 2', iconHash: '' },
  { id: '738477170878152704', name: 'Fall Guys', iconHash: '' },
  { id: '367827983903490050', name: 'osu!', iconHash: '' },
  { id: '356874299271053312', name: 'Team Fortress 2', iconHash: '' },
  { id: '358432391502266368', name: 'Destiny 2', iconHash: '' },
  { id: '356876152263868417', name: 'Warframe', iconHash: '' },
  { id: '519676531943211008', name: 'Dead by Daylight', iconHash: '' },
  { id: '757678792822865991', name: 'Phasmophobia', iconHash: '' },
  { id: '1166840033828290641', name: 'Lethal Company', iconHash: '' },
  { id: '1199180820346372186', name: 'Palworld', iconHash: '' },
  { id: '1205259937532444723', name: 'HELLDIVERS 2', iconHash: '' },
  { id: '1211781489931452447', name: 'Marvel Rivals', iconHash: '' },
  { id: '1086335602875965501', name: 'Honkai: Star Rail', iconHash: '' },
  { id: '1241697049708335135', name: 'Wuthering Waves', iconHash: '' },
  { id: '1256145683562958908', name: 'Zenless Zone Zero', iconHash: '' },
  { id: '766939541078671371', name: 'Cyberpunk 2077', iconHash: '' },
  { id: '1136776114420146207', name: "Baldur's Gate 3", iconHash: '' },
  { id: '438122941302046720', name: 'Sea of Thieves', iconHash: '' },
  { id: '503331999117475840', name: 'Hollow Knight', iconHash: '' },
  { id: '363413792990527488', name: 'Stardew Valley', iconHash: '' },
  { id: '358833291722850304', name: 'VRChat', iconHash: '' },
  { id: '383226320970055681', name: 'Visual Studio Code', iconHash: '' },
  { id: '356875702248833024', name: 'Geometry Dash', iconHash: '' },
  { id: '512676177542512640', name: 'Escape from Tarkov', iconHash: '' },
  { id: '1182424234383257630', name: 'THE FINALS', iconHash: '' }
];

function loadGamesFromDisk() {
  try {
    for (const dir of getWritableDataDirs()) {
      const p = path.join(dir, 'games-cache.json');
      if (fsNode.existsSync(p)) {
        const parsed = JSON.parse(fsNode.readFileSync(p, 'utf8'));
        if (Array.isArray(parsed) && parsed.length) return parsed;
      }
    }
  } catch (e) {}
  return null;
}

function saveGamesToDisk(list) {
  try {
    const slim = list.map(g => ({ id: g.id, name: g.name, iconHash: g.iconHash || '', coverImage: g.coverImage || '' }));
    const payload = JSON.stringify(slim);
    for (const dir of getWritableDataDirs()) {
      try {
        fsNode.mkdirSync(dir, { recursive: true });
        fsNode.writeFileSync(path.join(dir, 'games-cache.json'), payload);
      } catch (e) {}
    }
  } catch (e) {}
}

function seedFallbackGames() {
  if (cachedGames.length > 0) return;
  const fromDisk = loadGamesFromDisk();
  cachedGames = (fromDisk && fromDisk.length) ? fromDisk : FALLBACK_GAMES.map(g => ({ ...g }));
}
seedFallbackGames();

let gamesCachePromise = null;
let gamesCacheFullLoaded = false;
async function loadGamesCache() {
  if (gamesCachePromise) return gamesCachePromise;
  gamesCachePromise = (async () => {
    try {
      let data = null;
      const urls = [
        'https://discord.com/api/v10/applications/detectable',
        'https://discord.com/api/v9/applications/detectable',
        'https://discord.com/api/v9/games/detectable'
      ];
      for (const u of urls) {
        try {
          const r = await fetchWithTimeout(u, { headers: { 'User-Agent': BROWSER_UA, 'Accept': 'application/json' } }, 30000);
          if (r.ok) {
            const j = await r.json();
            if (Array.isArray(j) && j.length) { data = j; break; }
          } else {
            console.warn('[games] detectable fetch HTTP', r.status, u);
          }
        } catch (e) {
          console.warn('[games] detectable fetch err:', e && e.message ? e.message : e);
        }
      }
      if (!data) throw new Error('no game list');
      gameExeById.clear();
      const compact = [];
      const seenIds = new Set();
      for (let idx = 0; idx < data.length; idx++) {
        const g = data[idx];
        if (!g || !g.id || !g.name) continue;
        const gid = String(g.id);
        if (seenIds.has(gid)) continue;
        seenIds.add(gid);
        if (Array.isArray(g.executables) && g.executables.length) {
          const exe = g.executables.find(e => e && e.os === 'win32' && e.name) || g.executables.find(e => e && e.name);
          if (exe && exe.name) gameExeById.set(gid, String(exe.name).slice(0, 128));
        }
        const displayName = (gid === '363445589247131668' || String(g.name).trim().toLowerCase() === 'roblox') ? 'ROBLOX' : g.name;
        if (gid === '363445589247131668' && !gameExeById.has(gid)) gameExeById.set(gid, 'RobloxPlayerBeta.exe');
        compact.push({
          id: gid,
          name: displayName,
          iconHash: g.icon_hash || g.icon || '',
          coverImage: g.cover_image || ''
        });
      }
      for (const fg of FALLBACK_GAMES) {
        if (!seenIds.has(fg.id)) {
          seenIds.add(fg.id);
          compact.push({ ...fg });
        }
      }
      data = null;
      compact.sort((a, b) => (popularRank(a.name) - popularRank(b.name)) || a.name.localeCompare(b.name));
      cachedGames = compact;
      gamesCacheFullLoaded = true;
      saveGamesToDisk(compact);
    } catch (err) {
      console.warn('[games] loadGamesCache failed, using fallback:', err && err.message ? err.message : err);
      seedFallbackGames();
    }
    if (!gamesCacheFullLoaded) { const t = setTimeout(loadGamesCache, 60000); if (t.unref) t.unref(); }
  })().finally(() => { gamesCachePromise = null; });
  return gamesCachePromise;
}
loadGamesCache();
const gamesRefresh = setInterval(() => {
  const mu = process.memoryUsage();
  if (mu.heapUsed / 1048576 < 120 && mu.rss / 1048576 < 170) loadGamesCache();
}, 72 * 3600 * 1000);
if (gamesRefresh.unref) gamesRefresh.unref();

// look up a game by Application ID or name (used by the page)
app.get('/api/app-lookup', async (req, res) => {
  const id = String(req.query.id || '').replace(/\D/g, '');
  const name = String(req.query.name || '').slice(0, 128);
  const found = (isDiscordId(id) && await fetchDiscordApp(id)) || (name && await findGameByName(name)) || null;
  if (!found) return res.status(404).json({ error: 'No Discord application found.' });
  res.json(found);
});

const catalogCache = new Map();
function cacheGet(key) {
  const hit = catalogCache.get(key);
  return hit && Date.now() - hit.at < 10 * 60 * 1000 ? hit.results : null;
}
function cacheSet(key, results) {
  while (catalogCache.size >= 100) catalogCache.delete(catalogCache.keys().next().value);
  catalogCache.set(key, { at: Date.now(), results });
}
async function fetchJson(url, opts = {}, ms = 6000) {
  const r = await fetchWithTimeout(url, opts, ms);
  if (!r.ok) throw new Error(`http ${r.status}`);
  return r.json();
}

// Built-in lists: used only when every online source fails, so the tab is never empty
const FALLBACK_ANIME = ['Attack on Titan', 'Demon Slayer', 'Jujutsu Kaisen', 'One Piece', 'Naruto Shippuden', 'My Hero Academia', 'Death Note', 'Fullmetal Alchemist: Brotherhood', 'Chainsaw Man', 'Spy x Family', 'Solo Leveling', 'Bleach', 'Dragon Ball Z', 'Hunter x Hunter', 'Tokyo Ghoul', 'Vinland Saga', "Frieren: Beyond Journey's End", 'One Punch Man', 'Sword Art Online', 'Dr. Stone', 'Haikyu!!', 'Black Clover', 'Fire Force', 'Mob Psycho 100', 'Cowboy Bebop', 'Steins;Gate', 'Code Geass', 'Re:Zero', 'Kaguya-sama: Love is War', 'Blue Lock', 'Oshi no Ko', 'Dandadan', 'Bocchi the Rock!', 'Cyberpunk: Edgerunners', 'Neon Genesis Evangelion', 'Violet Evergarden'];
const FALLBACK_SHOWS = ['Stranger Things', 'Wednesday', 'Squid Game', 'Money Heist', 'Breaking Bad', 'Dark', 'The Witcher', 'Narcos', 'Peaky Blinders', 'Ozark', 'Bridgerton', 'The Crown', 'Lupin', 'You', 'Black Mirror', 'Arcane', 'Cobra Kai', 'Sex Education', 'Outer Banks', 'Better Call Saul', 'The Umbrella Academy', 'Love, Death & Robots', 'Mindhunter', 'Beef'];
const FALLBACK_SONGS = [['Blinding Lights', 'The Weeknd'], ['Shape of You', 'Ed Sheeran'], ['Starboy', 'The Weeknd'], ['Levitating', 'Dua Lipa'], ['As It Was', 'Harry Styles'], ['Believer', 'Imagine Dragons'], ['Bad Guy', 'Billie Eilish'], ['Stay', 'The Kid LAROI'], ['Heat Waves', 'Glass Animals'], ['Sunflower', 'Post Malone'], ['Cruel Summer', 'Taylor Swift'], ['Flowers', 'Miley Cyrus'], ['Die For You', 'The Weeknd'], ['Lose Yourself', 'Eminem'], ['Counting Stars', 'OneRepublic'], ['Industry Baby', 'Lil Nas X'], ['Save Your Tears', 'The Weeknd'], ['Peaches', 'Justin Bieber'], ['Montero', 'Lil Nas X'], ['Numb', 'Linkin Park']];

function makeAnimeItem({ title, romaji, episodes, durationMin, icon, episodeTitles }) {
  return {
    title,
    episodes: episodes || 24,
    subtitle: episodes ? `Episode 1 of ${episodes} • Crunchyroll` : 'Episode 1 • Crunchyroll',
    album: romaji || title,
    icon: icon || '', // no cover: Discord shows the app's own icon (no third-party image host involved)
    durationSec: durationMin ? Math.round(durationMin * 60) : 1440,
    episodeTitles: episodeTitles || {}
  };
}

// AniList lists Crunchyroll's own episode names as "Episode 5 - Title"
function parseEpisodeTitles(list) {
  const out = {};
  for (const ep of Array.isArray(list) ? list : []) {
    const m = ep && ep.title ? String(ep.title).match(/^Episode\s+(\d+)\s*[-–:]\s*(.+)$/i) : null;
    if (m && !out[Number(m[1])]) out[Number(m[1])] = m[2].trim();
  }
  return out;
}

function fallbackResults(platform, query) {
  const q = String(query || '').toLowerCase();
  const pick = list => {
    const matches = q ? list.filter(x => String(Array.isArray(x) ? x.join(' ') : x).toLowerCase().includes(q)) : shuffleArray(list).slice(0, 18);
    return matches;
  };
  let items = [];
  if (platform === 'crunchyroll') items = pick(FALLBACK_ANIME).map(t => makeAnimeItem({ title: t }));
  else if (platform === 'netflix') items = pick(FALLBACK_SHOWS).map(t => ({ title: t, subtitle: 'Netflix Series', album: t, icon: '', durationSec: 2700 }));
  else items = pick(FALLBACK_SONGS).map(([t, a]) => ({
    title: t, subtitle: platform === 'youtube' ? `YouTube • ${a}` : `by ${a}`, album: t, icon: '', durationSec: 210, appleUrl: ''
  }));
  if (items.length === 0 && query) {
    // nothing matched: let the user use exactly what they typed
    if (platform === 'crunchyroll') items = [makeAnimeItem({ title: query })];
    else if (platform === 'netflix') items = [{ title: query, subtitle: 'Netflix', album: query, icon: '', durationSec: 2700 }];
    else items = [{ title: query, subtitle: platform === 'youtube' ? 'YouTube' : 'by Unknown artist', album: query, icon: '', durationSec: 210, appleUrl: '' }];
  }
  return items.map(i => ({ ...i, _fallback: true }));
}

async function searchAnimeEverywhere(searchTerm) {
  const query = (searchTerm || '').trim();

  const fromAniList = async () => {
    const randomPage = Math.floor(Math.random() * 12) + 1;
    const fields = 'title { romaji english } episodes duration coverImage { extraLarge large } streamingEpisodes { title site }';
    const gql = query
      ? `query ($search: String) { Page(page: 1, perPage: 20) { media(search: $search, type: ANIME, sort: POPULARITY_DESC) { ${fields} } } }`
      : `query ($page: Int) { Page(page: $page, perPage: 20) { media(type: ANIME, sort: TRENDING_DESC) { ${fields} } } }`;
    const j = await fetchJson('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': BROWSER_UA },
      body: JSON.stringify({ query: gql, variables: query ? { search: query } : { page: randomPage } })
    });
    const list = j?.data?.Page?.media || [];
    if (!list.length) throw new Error('empty');
    return list.map(m => makeAnimeItem({
      title: m.title.english || m.title.romaji,
      romaji: m.title.romaji,
      episodes: m.episodes,
      durationMin: m.duration,
      icon: m.coverImage?.extraLarge || m.coverImage?.large,
      episodeTitles: parseEpisodeTitles(m.streamingEpisodes)
    }));
  };

  const fromJikan = async () => {
    const url = query
      ? `https://api.jikan.moe/v4/anime?q=${encodeURIComponent(query)}&limit=20`
      : `https://api.jikan.moe/v4/top/anime?page=${Math.floor(Math.random() * 8) + 1}&limit=20`;
    const j = await fetchJson(url, { headers: { 'User-Agent': BROWSER_UA } });
    if (!Array.isArray(j.data) || !j.data.length) throw new Error('empty');
    return j.data.map(a => makeAnimeItem({
      title: a.title_english || a.title,
      romaji: a.title,
      episodes: a.episodes,
      durationMin: parseInt(String(a.duration || '').match(/\d+/)?.[0] || '0', 10) || 0,
      icon: a.images?.jpg?.large_image_url || a.images?.jpg?.image_url
    }));
  };

  const fromKitsu = async () => {
    const url = query
      ? `https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(query)}&page[limit]=20`
      : `https://kitsu.io/api/edge/trending/anime?limit=20`;
    const j = await fetchJson(url, { headers: { Accept: 'application/vnd.api+json', 'User-Agent': BROWSER_UA } });
    if (!Array.isArray(j.data) || !j.data.length) throw new Error('empty');
    return j.data.map(d => {
      const a = d.attributes || {};
      return makeAnimeItem({
        title: a.titles?.en || a.titles?.en_jp || a.canonicalTitle,
        romaji: a.canonicalTitle,
        episodes: a.episodeCount,
        durationMin: a.episodeLength,
        icon: a.posterImage?.large || a.posterImage?.original
      });
    });
  };

  // all three at once: the first one that answers wins (fast, and one being down doesn't matter)
  try {
    return await Promise.any([fromAniList(), fromJikan(), fromKitsu()]);
  } catch (e) {
    return [];
  }
}

const RANDOM_MUSIC_SEEDS = ['pop', 'rock', 'lofi', 'synthwave', 'hip hop', 'electronic', 'indie', 'jazz', 'chill', 'night'];
const RANDOM_SHOW_SEEDS = ['star', 'night', 'dark', 'love', 'world', 'city', 'fire', 'shadow', 'king', 'time', 'game', 'war'];

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

app.get('/favicon.ico', (req, res) => {
  res.redirect(302, NEXUS_LOGO_URL);
});

app.get('/health', (req, res) => {
  let live = 0;
  for (const e of userSessions.values()) if (e.info.connected) live++;
  res.json({
    status: 'ok',
    uptime: Math.floor(process.uptime()),
    memoryMB: Math.round(process.memoryUsage().rss / 1048576),
    liveSessions: live
  });
});

/* --- UPLOAD IMAGE / GIF ENDPOINT --- */
app.get('/i/:file', (req, res) => {
  const fileKey = String(req.params.file || '').replace(/[^a-zA-Z0-9._-]/g, '');
  const item = hostedMemoryImages.get(fileKey);
  if (!item) {
    return res.status(404).send('Not found');
  }
  res.setHeader('Content-Type', item.mime);
  res.setHeader('Content-Length', item.buffer.length);
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.end(item.buffer);
});

app.post('/api/upload-image', async (req, res) => {
  try {
    const { dataUrl } = req.body || {};
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
      return res.status(400).json({ error: 'Select a valid PNG, JPG, WEBP, or GIF file.' });
    }

    const hostedUrl = await uploadDataUrlToPublicHost(dataUrl);
    if (!hostedUrl) {
      return res.status(502).json({ error: 'Could not upload image right now (max 8 MB). Try again or paste a direct URL.' });
    }
    try {
      const entry = getOrCreateSession(getSessionId(req));
      if (entry && entry.client && entry.info.connected && entry.mode !== 'oauth') {
        const appId = (entry.activeRPC && entry.activeRPC.appId) || '463151177836658699';
        resolveExternalImage(entry.client, appId, hostedUrl, entry.token).catch(() => {});
      }
    } catch (e) {}
    return res.json({ success: true, url: hostedUrl });
  } catch (e) {
    return res.status(500).json({ error: 'Upload failed. Try again.' });
  }
});

/* --- EXTRA TAB ENDPOINTS (Per-Session Isolated) --- */
app.post('/api/extra/custom-status', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  if (entry.mode === 'oauth') return res.status(400).json({ error: 'This needs a token login. It is not available with Discord login.' });

  if ((!entry.info.connected || !entry.client || !entry.client.user) && entry.token && entry.mode !== 'oauth') {
    try { await loginSessionWithToken(entry, entry.token, 1, entry.device); } catch (e) {}
  }
  if (!entry.info.connected || !entry.client) {
    return res.status(400).json({ error: 'Connect your account first.' });
  }

  const { text, emoji, statusType, clear } = req.body || {};
  if (clear) {
    entry.customStatus = null;
  } else {
    const parsedEmoji = parseDiscordEmojiInput(emoji);
    entry.customStatus = {
      text: String(text || '').trim().slice(0, 128),
      rawEmoji: parsedEmoji ? parsedEmoji.rawEmoji : '',
      emoji: parsedEmoji ? parsedEmoji.name : '',
      emojiId: parsedEmoji ? parsedEmoji.id : null,
      emojiAnimated: parsedEmoji ? parsedEmoji.animated : false,
      statusType: statusType || (entry.activeRPC && entry.activeRPC.statusType) || 'online'
    };
  }

  await syncFullDiscordPresence(entry).catch(() => {});
  return res.json({ success: true, session: entry.info });
});

app.post('/api/extra/afk', (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  if (entry.mode === 'oauth') return res.status(400).json({ error: 'This needs a token login. It is not available with Discord login.' });

  if (!entry.info.connected || !entry.client) {
    return res.status(400).json({ error: 'Connect your account first.' });
  }

  const { enabled, message } = req.body || {};
  entry.afkConfig = {
    enabled: Boolean(enabled),
    message: String(message || "I'm away right now, I'll reply soon!").trim().slice(0, 400)
  };
  entry.afkCooldowns.clear();
  entry.info.afkResponder = { ...entry.afkConfig };

  return res.json({ success: true, session: entry.info });
});

app.post('/api/extra/hypesquad', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  if (entry.mode === 'oauth') return res.status(400).json({ error: 'This needs a token login. It is not available with Discord login.' });

  if (!entry.info.connected || !entry.token) {
    return res.status(400).json({ error: 'Connect your account first.' });
  }

  const houseMap = { bravery: 1, brilliance: 2, balance: 3 };
  const houseKey = String(req.body?.house || '').toLowerCase();
  const installationId = await ensureInstallationId(entry).catch(() => '');
  const hsHeaders = {
    Authorization: entry.token,
    'Content-Type': 'application/json',
    'User-Agent': DISCORD_DESKTOP_UA,
    'X-Super-Properties': buildSuperProperties(entry),
    'X-Discord-Locale': 'en-US',
    'X-Discord-Timezone': 'UTC',
    ...(installationId ? { 'X-Installation-ID': installationId } : {}),
    Origin: 'https://discord.com',
    Referer: 'https://discord.com/channels/@me'
  };

  try {
    if (houseKey === 'none') {
      const resp = await fetchWithTimeout('https://discord.com/api/v9/hypesquad/online', {
        method: 'DELETE',
        headers: hsHeaders
      }, 8000);
      if (!resp.ok && resp.status !== 204) {
        const j = await resp.json().catch(() => ({}));
        return res.status(400).json({ error: `Could not leave HypeSquad (${resp.status}${j.message ? ': ' + j.message : ''}).` });
      }
      return res.json({ success: true, house: 'none' });
    }

    const houseId = houseMap[houseKey];
    if (!houseId) {
      return res.status(400).json({ error: 'Select a valid HypeSquad house.' });
    }

    let resp = await fetchWithTimeout('https://discord.com/api/v9/hypesquad/online', {
      method: 'POST',
      headers: hsHeaders,
      body: JSON.stringify({ house_id: houseId })
    }, 8000);

    // If already in a house (400/403), leave first then retry once
    if (resp.status === 400 || resp.status === 403) {
      const del = await fetchWithTimeout('https://discord.com/api/v9/hypesquad/online', {
        method: 'DELETE',
        headers: hsHeaders
      }, 8000).catch(() => null);
      if (del && (del.ok || del.status === 204)) {
        await sleep(300);
        resp = await fetchWithTimeout('https://discord.com/api/v9/hypesquad/online', {
          method: 'POST',
          headers: hsHeaders,
          body: JSON.stringify({ house_id: houseId })
        }, 8000);
      }
    }

    if (!resp.ok && resp.status !== 204) {
      const j = await resp.json().catch(() => ({}));
      if (resp.status === 405) {
        return res.status(400).json({
          error: 'Discord permanently disabled HypeSquad House changes (405 Method Not Allowed) because HypeSquad House is now a legacy badge.'
        });
      }
      return res.status(400).json({
        error: `Discord rejected the HypeSquad change (${resp.status}${j.message ? ': ' + j.message : ''}).`
      });
    }

    return res.json({ success: true, house: houseKey });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to update HypeSquad house.' });
  }
});

async function searchMusic(platform, query) {
  const term = query || RANDOM_MUSIC_SEEDS[Math.floor(Math.random() * RANDOM_MUSIC_SEEDS.length)];
  const subtitleOf = artist => (platform === 'youtube' ? `YouTube • ${artist}` : `by ${artist}`);
  try {
    const data = await fetchJson(`https://itunes.apple.com/search?term=${encodeURIComponent(term)}&media=music&limit=24`);
    const items = (data.results || []).map(item => ({
      title: item.trackName || item.collectionName,
      subtitle: subtitleOf(item.artistName),
      album: item.collectionName || item.trackName,
      icon: (item.artworkUrl100 || '').replace('100x100bb', '600x600bb'),
      iconAlt: item.artworkUrl100 || '',
      durationSec: item.trackTimeMillis ? Math.round(item.trackTimeMillis / 1000) : 0,
      appleUrl: item.trackViewUrl || '',
      appleTrackId: item.trackId || 0
    })).filter(i => i.title);
    if (items.length) return items;
  } catch (e) {}
  // iTunes unreachable or empty: Deezer (free, with big covers)
  const d = await fetchJson(`https://api.deezer.com/search?q=${encodeURIComponent(term)}&limit=24`);
  return (d.data || []).map(t => ({
    title: t.title,
    subtitle: subtitleOf(t.artist && t.artist.name || 'Unknown artist'),
    album: (t.album && t.album.title) || t.title,
    icon: (t.album && (t.album.cover_xl || t.album.cover_big)) || '',
    iconAlt: (t.album && (t.album.cover_medium || t.album.cover)) || '',
    durationSec: Number(t.duration) || 0,
    appleUrl: '',
    appleTrackId: 0
  })).filter(i => i.title);
}

async function searchShows(query) {
  let rawShows = [];
  if (query) {
    const data = await fetchJson(`https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`);
    rawShows = (data || []).map(entry => entry.show).filter(Boolean);
  } else {
    const pageData = await fetchJson(`https://api.tvmaze.com/shows?page=${Math.floor(Math.random() * 15)}`);
    rawShows = shuffleArray(pageData || []).slice(0, 20);
  }
  return rawShows.slice(0, 20).map(s => ({
    title: s.name,
    subtitle: s.genres && s.genres.length ? s.genres.join(' • ') : 'Netflix Series',
    album: s.name,
    icon: s.image ? (s.image.original || s.image.medium) : '',
    durationSec: (s.averageRuntime || s.runtime) ? Math.round((s.averageRuntime || s.runtime) * 60) : 0,
    showId: s.id || 0
  }));
}

const episodeCache = new Map();
app.get('/api/show-episodes', async (req, res) => {
  try {
    return res.json({ episodes: await fetchShowEpisodes(req.query.id) });
  } catch (e) {
    return res.json({ episodes: [] });
  }
});

app.get('/api/media-search', async (req, res) => {
  const platform = String(req.query.platform || 'spotify').toLowerCase();
  const query = String(req.query.q || '').trim().slice(0, 100);
  const key = query ? `${platform}:${query.toLowerCase()}` : '';

  if (key) {
    const hit = cacheGet(key);
    if (hit) return res.json({ results: hit });
  }

  let results = [];
  try {
    if (platform === 'spotify' || platform === 'youtube') results = await searchMusic(platform, query);
    else if (platform === 'netflix') results = await searchShows(query);
    else if (platform === 'crunchyroll') results = await searchAnimeEverywhere(query);
  } catch (err) {
    results = [];
  }

  // an online source being down must never leave the tab empty
  if (results.length === 0) results = fallbackResults(platform, query);
  if (!query) results = shuffleArray(results).slice(0, 20); // nothing typed = a fresh random mix every time
  if (key && results.length && !results[0]._fallback) cacheSet(key, results);
  return res.json({ results });
});

async function fetchYouTubeDuration(videoId) {
  try {
    const r = await fetchWithTimeout(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`, {
      headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'en-US,en;q=0.9', Cookie: 'CONSENT=YES+1' }
    }, 4500);
    if (!r.ok) return 0;
    const html = await r.text();
    const m = html.match(/"lengthSeconds":"(\d+)"/);
    const n = m ? Number(m[1]) : 0;
    return n > 0 && n < 24 * 3600 ? n : 0;
  } catch (e) {
    return 0;
  }
}

app.get('/api/youtube-info', async (req, res) => {
  const rawUrl = (req.query.url || '').trim();
  if (!rawUrl) return res.status(400).json({ error: 'Paste a YouTube video link first.' });

  let videoId = null;
  try {
    const u = new URL(rawUrl.startsWith('http') ? rawUrl : `https://${rawUrl}`);
    if (u.hostname.includes('youtu.be')) {
      videoId = u.pathname.replace('/', '').split('/')[0];
    } else if (u.searchParams.get('v')) {
      videoId = u.searchParams.get('v');
    } else if (u.pathname.includes('/shorts/')) {
      videoId = u.pathname.split('/shorts/')[1]?.split('/')[0];
    } else if (u.pathname.includes('/live/')) {
      videoId = u.pathname.split('/live/')[1]?.split('/')[0];
    }
  } catch (e) {}

  if (!videoId) {
    return res.status(400).json({ error: 'That does not look like a valid YouTube link.' });
  }

  const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const fallbackThumb = `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  const durationPromise = fetchYouTubeDuration(videoId); // real video length for the progress bar

  try {
    const oembedResp = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(canonicalUrl)}&format=json`);
    if (oembedResp.ok) {
      const data = await oembedResp.json();
      return res.json({
        videoId,
        url: canonicalUrl,
        title: data.title || 'YouTube Video',
        author: data.author_name || 'YouTube Creator',
        authorUrl: data.author_url || '',
        thumbnail: data.thumbnail_url || fallbackThumb,
        durationSec: await durationPromise
      });
    }
  } catch (e) {}

  try {
    const noembedResp = await fetch(`https://noembed.com/embed?url=${encodeURIComponent(canonicalUrl)}`);
    if (noembedResp.ok) {
      const data = await noembedResp.json();
      return res.json({
        videoId,
        url: canonicalUrl,
        title: data.title || 'YouTube Video',
        author: data.author_name || 'YouTube Creator',
        authorUrl: data.author_url || '',
        thumbnail: data.thumbnail_url || fallbackThumb,
        durationSec: await durationPromise
      });
    }
  } catch (e) {}

  return res.json({
    videoId,
    url: canonicalUrl,
    title: 'Watching YouTube Video',
    author: 'YouTube',
    thumbnail: fallbackThumb,
    durationSec: await durationPromise
  });
});

const APP_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5865f2"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient></defs><rect width="512" height="512" rx="112" fill="url(#g)"/><circle cx="256" cy="256" r="118" fill="none" stroke="#fff" stroke-width="30" stroke-dasharray="500 260" stroke-linecap="round"/><circle cx="256" cy="256" r="34" fill="#fff"/></svg>';
const iconCache = new Map();

app.get('/manifest.webmanifest', (req, res) => {
  res.type('application/manifest+json').json({
    name: 'Project RPC',
    short_name: 'Project RPC',
    start_url: '/',
    display: 'standalone',
    background_color: '#0b1220',
    theme_color: '#0b1220',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
    ]
  });
});

app.get('/icon.svg', (req, res) => {
  res.type('image/svg+xml').set('Cache-Control', 'public, max-age=86400').send(APP_ICON_SVG);
});

app.get(['/icon-192.png', '/icon-512.png'], async (req, res) => {
  const size = req.path.includes('512') ? 512 : 192;
  try {
    if (!sharpLib) return res.redirect('/icon.svg');
    return res.redirect('/icon.svg');
    return res.type('image/png').set('Cache-Control', 'public, max-age=86400').send(iconCache.get(size));
  } catch (e) {
    return res.redirect('/icon.svg');
  }
});

app.get('/sw.js', (req, res) => {
  res.type('application/javascript').set('Cache-Control', 'no-cache')
    .send("self.addEventListener('install', () => self.skipWaiting());\nself.addEventListener('activate', e => e.waitUntil(self.clients.claim()));\nself.addEventListener('fetch', () => {});\n");
});

app.get('/', (req, res) => res.redirect(oauthUserFromReq(req) ? '/dashboard' : '/login'));


const POPULAR_GAMES = ['minecraft', 'valorant', 'fortnite', 'roblox', 'league of legends', 'grand theft auto v', 'counter-strike 2', 'apex legends', 'call of duty', 'genshin impact', 'rocket league', 'overwatch', 'dota 2', "tom clancy's rainbow six siege", 'rainbow six siege', 'pubg: battlegrounds', 'marvel rivals', 'among us', 'terraria', 'rust', 'elden ring', 'red dead redemption 2', 'fall guys', 'world of warcraft', "garry's mod", 'geometry dash', 'osu!'];
function popularRank(name) {
  const i = POPULAR_GAMES.indexOf(String(name).toLowerCase());
  return i < 0 ? POPULAR_GAMES.length : i;
}

const GAME_SEARCH_ALIASES = {
  cs2: 'counter-strike',
  csgo: 'counter-strike',
  'cs:go': 'counter-strike',
  gta: 'grand theft auto',
  gtav: 'grand theft auto v',
  gta5: 'grand theft auto v',
  lol: 'league of legends',
  r6: 'rainbow six',
  pubg: 'battlegrounds',
  bgmi: 'battlegrounds',
  wow: 'world of warcraft',
  gmod: "garry's mod",
  val: 'valorant',
  mc: 'minecraft'
};

app.get('/games', async (req, res) => {
  seedFallbackGames();
  if (!gamesCacheFullLoaded) {
    if (!gamesCachePromise) loadGamesCache();
    if (gamesCachePromise && cachedGames.length <= FALLBACK_GAMES.length) {
      await Promise.race([gamesCachePromise, delayUnref(5000)]).catch(() => {});
    }
  }
  const qRaw = String(req.query.q || '').trim();
  const q = qRaw.toLowerCase();
  const qNorm = q.replace(/[^a-z0-9]+/g, ' ').trim();
  const qAlias = GAME_SEARCH_ALIASES[q] || GAME_SEARCH_ALIASES[qNorm] || '';
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = 36;

  let filtered = cachedGames;
  if (q) {
    filtered = cachedGames.filter(g => {
      const nl = g.name.toLowerCase();
      const nlNorm = nl.replace(/[^a-z0-9]+/g, ' ').trim();
      return nl.includes(q) || (qNorm && nlNorm.includes(qNorm)) || (qAlias && nl.includes(qAlias)) || g.id === qRaw;
    });
    filtered.sort((a, b) => {
      const al = a.name.toLowerCase();
      const bl = b.name.toLowerCase();
      const aExact = al === q || (qAlias && al === qAlias) ? 0 : (al.startsWith(q) ? 1 : 2);
      const bExact = bl === q || (qAlias && bl === qAlias) ? 0 : (bl.startsWith(q) ? 1 : 2);
      if (aExact !== bExact) return aExact - bExact;
      return (popularRank(a.name) - popularRank(b.name)) || al.localeCompare(bl);
    });
  }

  if (filtered.length === 0 && isDiscordId(qRaw)) {
    const appInfo = await fetchDiscordApp(qRaw);
    if (appInfo) {
      const m = String(appInfo.icon || '').match(/\/app-icons\/\d+\/([^.?/]+)/);
      filtered = [{ id: appInfo.id, name: appInfo.name, iconHash: m ? m[1] : '', _iconUrl: appInfo.icon || '' }];
    }
  }

  const start = (page - 1) * limit;
  const slice = filtered.slice(start, start + limit);

  // Hydrate missing icons for all visible items on the page (capped at 3.2s)
  const missingIconItems = slice.filter(g => !g.iconHash && !g.coverImage && !g._iconUrl && g.id !== VALORANT_APP_ID);
  if (missingIconItems.length > 0) {
    let updatedAny = false;
    await Promise.race([
      Promise.allSettled(missingIconItems.map(async g => {
        const info = await fetchDiscordApp(g.id);
        if (info) {
          if (info.iconHash) { g.iconHash = info.iconHash; updatedAny = true; }
          else if (info.coverImage) { g.coverImage = info.coverImage; updatedAny = true; }
          else if (info.icon) {
            const m = info.icon.match(/\/app-icons\/\d+\/([^.?/]+)/);
            if (m) { g.iconHash = m[1]; updatedAny = true; }
            else { g._iconUrl = info.icon; }
          }
        }
      })),
      new Promise(r => setTimeout(r, 3200))
    ]);
    if (updatedAny && cachedGames.length > FALLBACK_GAMES.length) {
      try { saveGamesToDisk(cachedGames); } catch (e) {}
    }
  }

  res.json({
    games: slice.map(g => ({
      id: g.id,
      name: g.name,
      icon: g.iconHash
        ? `https://cdn.discordapp.com/app-icons/${g.id}/${g.iconHash}.png?size=128`
        : (g.coverImage
          ? `https://cdn.discordapp.com/app-assets/${g.id}/${g.coverImage}.png?size=256`
          : (g._iconUrl || (g.id === VALORANT_APP_ID ? '/assets/valorant-rpc.png' : '')))
    })),
    hasMore: start + limit < filtered.length,
    total: filtered.length,
    cacheReady: gamesCacheFullLoaded || cachedGames.length > FALLBACK_GAMES.length
  });
});

/* =====================================================================================
   Login with Discord (OAuth2) + official presence through Discord "headless sessions"
   (no user token is ever collected in this mode)
   ===================================================================================== */
const fsNode = require('fs');
const DISCORD_CLIENT_ID = String(process.env.DISCORD_CLIENT_ID || '1575508109617668147').trim();
const DISCORD_CLIENT_SECRET = String(process.env.DISCORD_CLIENT_SECRET || '').trim();
const PUBLIC_URL = String(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'https://project-rpc.onrender.com').trim().replace(/\/+$/, '');
const OAUTH_REDIRECT_URI = `${PUBLIC_URL}/auth/discord/callback`;
const OAUTH_SCOPES = String(process.env.DISCORD_SCOPES || 'sdk.social_layer_presence identify openid').trim();
const DISCORD_API = 'https://discord.com/api/v10';
const OAUTH_UA = 'DiscordBot (https://project-rpc.onrender.com, 1.0) ProjectRPC';
const osNode = require('os');
const FALLBACK_DATA_DIR = path.join(osNode.tmpdir(), 'project-rpc-data');
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
function getWritableDataDirs() { return [...new Set([DATA_DIR, FALLBACK_DATA_DIR])]; }
function getOrCreateStableSecret() {
  if (process.env.SESSION_SECRET && String(process.env.SESSION_SECRET).trim()) {
    return String(process.env.SESSION_SECRET).trim();
  }
  for (const dir of getWritableDataDirs()) {
    try {
      const secFile = path.join(dir, '.secret');
      if (fsNode.existsSync(secFile)) {
        const existing = fsNode.readFileSync(secFile, 'utf8').trim();
        if (existing.length >= 32) return existing;
      }
    } catch (e) {}
  }
  const created = crypto.randomBytes(32).toString('hex');
  for (const dir of getWritableDataDirs()) {
    try {
      fsNode.mkdirSync(dir, { recursive: true });
      fsNode.writeFileSync(path.join(dir, '.secret'), created, { mode: 0o600 });
      return created;
    } catch (e) {}
  }
  return created;
}
const SESSION_SECRET = getOrCreateStableSecret();
const OAUTH_COOKIE = 'nx_session';
const OAUTH_STATE_COOKIE = 'nx_oauth_state';
const OAUTH_SESSION_DAYS = 365;
const COOKIE_SECURE = PUBLIC_URL.startsWith('https');

const oauthUsers = new Map();    // discord user id -> { id, name, tag, avatarUrl, accessToken, refreshToken, expiresAt, slots }
const oauthSessions = new Map(); // browser cookie id -> { userId, createdAt }

/* ---------- cookies ---------- */
function parseCookies(req) {
  const out = {};
  String((req.headers && req.headers.cookie) || '').split(';').forEach(part => {
    const i = part.indexOf('=');
    if (i <= 0) return;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    try { out[k] = decodeURIComponent(v); } catch (e) { out[k] = v; }
  });
  return out;
}

function setCookie(res, name, value, maxAgeSec) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (COOKIE_SECURE) parts.push('Secure');
  if (maxAgeSec !== undefined) parts.push(`Max-Age=${maxAgeSec}`);
  res.__cookies = (res.__cookies || []).filter(c => !c.startsWith(`${name}=`)).concat(parts.join('; '));
  res.setHeader('Set-Cookie', res.__cookies);
}

function oauthUserFromReq(req) {
  const sid = parseCookies(req)[OAUTH_COOKIE];
  if (!sid || !/^[a-f0-9]{64}$/.test(sid)) return null;
  const s = oauthSessions.get(sid);
  if (!s) return null;
  if (Date.now() - s.createdAt > OAUTH_SESSION_DAYS * 86400000) { oauthSessions.delete(sid); return null; }
  return oauthUsers.get(s.userId) || null;
}

/* ---------- saved logins (encrypted; survives restarts when the host keeps its disk) ---------- */
const OAUTH_FILE = path.join(DATA_DIR, 'oauth.enc');
const oauthKey = () => crypto.createHash('sha256').update(`nexus-oauth|${SESSION_SECRET}`).digest();

function saveOAuthStoreNow() {
  try {
    const plain = JSON.stringify({ users: [...oauthUsers.values()], sessions: [...oauthSessions.entries()] });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', oauthKey(), iv);
    const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    fsNode.mkdirSync(DATA_DIR, { recursive: true });
    fsNode.writeFileSync(OAUTH_FILE, Buffer.concat([iv, cipher.getAuthTag(), enc]), { mode: 0o600 });
  } catch (e) {}
}
let oauthSaveTimer = null;
function saveOAuthStore() {
  if (oauthSaveTimer) return;
  oauthSaveTimer = setTimeout(() => { oauthSaveTimer = null; saveOAuthStoreNow(); }, 1500);
  if (oauthSaveTimer.unref) oauthSaveTimer.unref();
}
function loadOAuthStore() {
  try {
    const buf = fsNode.readFileSync(OAUTH_FILE);
    const decipher = crypto.createDecipheriv('aes-256-gcm', oauthKey(), buf.slice(0, 12));
    decipher.setAuthTag(buf.slice(12, 28));
    const data = JSON.parse(Buffer.concat([decipher.update(buf.slice(28)), decipher.final()]).toString('utf8'));
    (data.users || []).forEach(u => { if (u && u.id) oauthUsers.set(u.id, u); });
    (data.sessions || []).forEach(([sid, s]) => { if (sid && s && oauthUsers.has(s.userId)) oauthSessions.set(sid, s); });
  } catch (e) {}
}
loadOAuthStore();

/* ---------- persistent 24/7 token sessions (survives server crash / restart from exact timestamp) ---------- */
const TOKENS_FILE = path.join(DATA_DIR, 'tokens.enc');
let tokenSaveTimer = null;
function serializeTokenSessions() {
  const out = [];
  for (const [sid, entry] of userSessions.entries()) {
    if (!entry || entry.mode === 'oauth' || !entry.token || !entry.info?.connected) continue;
    const hasLive = Boolean(entry.slots?.game || entry.slots?.media || entry.customStatus?.text || entry.customStatus?.emoji || entry.afkConfig?.enabled || entry.rotation || entry.schedule);
    if (!hasLive) continue;
    out.push({
      sid,
      token: entry.token,
      device: entry.device || 'desktop',
      installationId: entry.installationId || null,
      slots: {
        game: stripInternalFields(entry.slots?.game),
        media: stripInternalFields(entry.slots?.media)
      },
      customStatus: entry.customStatus || { statusType: 'online', text: '', emoji: '', emojiId: '', emojiAnimated: false },
      afkConfig: entry.afkConfig || { enabled: false, message: '' },
      rotation: entry.rotation ? {
        payloads: (entry.rotation.payloads || []).map(stripInternalFields),
        everyMs: entry.rotation.everyMs,
        index: entry.rotation.index || 0
      } : null,
      schedule: entry.schedule ? {
        daily: Boolean(entry.schedule.daily),
        start: entry.schedule.start || null,
        stop: entry.schedule.stop || null,
        slots: {
          game: stripInternalFields(entry.schedule.slots?.game),
          media: stripInternalFields(entry.schedule.slots?.media)
        }
      } : null
    });
  }
  return out;
}
function saveTokenStoreNow() {
  try {
    const plain = JSON.stringify({ sessions: serializeTokenSessions() });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', oauthKey(), iv);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), cipher.update(plain, 'utf8'), cipher.final()]);
    for (const dir of getWritableDataDirs()) {
      try {
        fsNode.mkdirSync(dir, { recursive: true });
        fsNode.writeFileSync(path.join(dir, 'tokens.enc'), payload, { mode: 0o600 });
        break;
      } catch (e) {}
    }
  } catch (e) {}
}
function saveTokenStore() {
  if (tokenSaveTimer) return;
  tokenSaveTimer = setTimeout(() => { tokenSaveTimer = null; saveTokenStoreNow(); }, 400);
  if (tokenSaveTimer.unref) tokenSaveTimer.unref();
}
function loadTokenStore() {
  for (const dir of getWritableDataDirs()) {
    try {
      const buf = fsNode.readFileSync(path.join(dir, 'tokens.enc'));
      const decipher = crypto.createDecipheriv('aes-256-gcm', oauthKey(), buf.slice(0, 12));
      decipher.setAuthTag(buf.slice(12, 28));
      const data = JSON.parse(Buffer.concat([decipher.update(buf.slice(28)), decipher.final()]).toString('utf8'));
      if (Array.isArray(data.sessions) && data.sessions.length) return data.sessions;
    } catch (e) {}
  }
  return [];
}
const tokenBackupTimer = setInterval(() => { saveTokenStoreNow(); }, 60 * 1000);
if (tokenBackupTimer.unref) tokenBackupTimer.unref();

/* ---------- stay logged in (encrypted cookie, so restarts don't sign people out) ---------- */
const REMEMBER_COOKIE = 'nx_remember';
const kickedUsers = new Set();
const rememberKey = () => crypto.createHash('sha256')
  .update(`nexus-remember|${process.env.SESSION_SECRET || DISCORD_CLIENT_SECRET || SESSION_SECRET}`).digest();

function rememberOAuth(req, res) {
  const cookies = parseCookies(req);
  const sid = cookies[OAUTH_COOKIE];
  if (!sid || !/^[a-f0-9]{64}$/.test(sid)) return;
  let user = oauthUserFromReq(req);
  if (!user) {
    const buf = Buffer.from(String(cookies[REMEMBER_COOKIE] || ''), 'base64url');
    if (buf.length < 29) return;
    const d = crypto.createDecipheriv('aes-256-gcm', rememberKey(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    const saved = JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'));
    if (saved.sid !== sid || !saved.user || !saved.user.id || kickedUsers.has(saved.user.id)) return;
    user = oauthUsers.get(saved.user.id) || saved.user;
    oauthUsers.set(user.id, user);
    oauthSessions.set(sid, { userId: user.id, createdAt: Date.now() });
    saveOAuthStore();
  }
  const { id, name, tag, avatarUrl, accessToken, refreshToken, expiresAt, scope } = user;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', rememberKey(), iv);
  const enc = Buffer.concat([c.update(JSON.stringify({ sid, user: { id, name, tag, avatarUrl, accessToken, refreshToken, expiresAt, scope } }), 'utf8'), c.final()]);
  const maxAge = OAUTH_SESSION_DAYS * 86400;
  setCookie(res, REMEMBER_COOKIE, Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64url'), maxAge);
  setCookie(res, OAUTH_COOKIE, sid, maxAge);
}

/* ---------- Discord tokens ---------- */
async function oauthTokenRequest(params, attempt = 0) {
  const r = await fetchWithTimeout(`${DISCORD_API}/oauth2/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': OAUTH_UA },
    body: new URLSearchParams({ client_id: DISCORD_CLIENT_ID, client_secret: DISCORD_CLIENT_SECRET, ...params })
  }, 10000);
  const j = await r.json().catch(() => ({}));
  if (r.status === 429 && attempt < 2) {
    const waitMs = Math.min(8000, Math.max(1000, (Number(j.retry_after) || Number(r.headers.get('retry-after')) || 2) * 1000));
    await sleep(waitMs);
    return oauthTokenRequest(params, attempt + 1);
  }
  if (!r.ok || !j.access_token) {
    const err = new Error(j.error_description || j.error || `token request failed (${r.status})`);
    if (r.status === 429) err.rateLimited = true;
    throw err;
  }
  return j;
}

const exchangeOAuthCode = code => oauthTokenRequest({ grant_type: 'authorization_code', code, redirect_uri: OAUTH_REDIRECT_URI });

async function refreshOAuthToken(user) {
  if (!user.refreshToken) throw Object.assign(new Error('Your Discord login expired. Please log in again.'), { authExpired: true });
  if (!user._refreshing) {
    user._refreshing = oauthTokenRequest({ grant_type: 'refresh_token', refresh_token: user.refreshToken })
      .then(j => {
        user.accessToken = j.access_token;
        user.refreshToken = j.refresh_token || user.refreshToken;
        user.expiresAt = Date.now() + (Number(j.expires_in) || 604800) * 1000;
        saveOAuthStore();
      })
      .catch(e => { throw Object.assign(new Error('Your Discord login expired. Please log in again.'), { authExpired: true, cause: e }); })
      .finally(() => { user._refreshing = null; });
  }
  return user._refreshing;
}

async function oauthAccessToken(user) {
  if (!user.expiresAt || user.expiresAt - Date.now() < 120000) await refreshOAuthToken(user);
  return user.accessToken;
}

/* ---------- headless sessions (one activity per session; they last 20 minutes) ---------- */
function headlessRequest(user, apiPath, body) {
  const run = () => headlessRequestNow(user, apiPath, body);
  const job = (user._queue || Promise.resolve()).then(run, run);
  user._queue = job.catch(() => {});
  return job;
}

async function headlessRequestNow(user, apiPath, body, attempt = 0, refreshed = false) {
  const wait = (user._coolUntil || 0) - Date.now();
  if (wait > 25000) throw new Error(`Discord asked us to slow down. Try again in ${Math.ceil(wait / 1000)} seconds.`);
  if (wait > 0) await sleep(wait);
  const token = await oauthAccessToken(user);
  const r = await fetchWithTimeout(`${DISCORD_API}${apiPath}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': OAUTH_UA },
    body: JSON.stringify(body)
  }, 10000);
  if (r.headers.get('x-ratelimit-remaining') === '0') {
    const resetAfter = Number(r.headers.get('x-ratelimit-reset-after')) || 1;
    user._coolUntil = Date.now() + Math.min(25000, Math.max(500, resetAfter * 1000));
  }
  if (r.status === 401 && !refreshed) {
    await refreshOAuthToken(user);
    return headlessRequestNow(user, apiPath, body, attempt, true);
  }
  if (r.status === 429) {
    const j = await r.json().catch(() => ({}));
    const seconds = Number(j.retry_after) || Number(r.headers.get('retry-after')) || 3;
    user._coolUntil = Date.now() + seconds * 1000;
    if (attempt < 2 && seconds <= 25) return headlessRequestNow(user, apiPath, body, attempt + 1, refreshed);
    throw new Error(`Discord asked us to slow down. Try again in ${Math.ceil(seconds)} seconds.`);
  }
  return r;
}

const HEADLESS_OPTIONAL_KEYS = [
  'sync_id', 'flags', 'party', 'status_display_type', 'details_url', 'state_url',
  'buttons', 'metadata', 'assets', 'timestamps', 'platform', 'url', 'details', 'state'
];

function extractRejectedHeadlessFields(errJson) {
  const rejected = new Set();
  const txt = JSON.stringify(errJson || {});
  for (const k of ['application_id', 'parent_application_id', 'type', ...HEADLESS_OPTIONAL_KEYS]) {
    if (new RegExp(`"${k}"`).test(txt)) rejected.add(k);
  }
  return rejected;
}

function applyOAuthCaps(activities, caps) {
  return activities.map(x => {
    const y = { ...x };
    if (caps.dropKeys) for (const k of caps.dropKeys) delete y[k];
    if (caps.forceTypeZero || (y.type === 1 && caps.dropKeys?.has('url'))) { y.type = 0; delete y.url; }
    if (y.application_id && y.application_id !== DISCORD_CLIENT_ID) {
      if (caps.thirdPartyApp === 'parent') {
        y.parent_application_id = y.application_id;
        y.application_id = DISCORD_CLIENT_ID;
      } else if (caps.thirdPartyApp === 'none') {
        delete y.parent_application_id;
        y.application_id = DISCORD_CLIENT_ID;
      }
    }
    return y;
  });
}

async function sendHeadless(entry, slot, activities, retried = false, attemptCount = 0) {
  const user = oauthUsers.get(entry.oauthUserId);
  if (!user) throw Object.assign(new Error('Your Discord login expired. Please log in again.'), { authExpired: true });
  if (!entry.oauthCaps) entry.oauthCaps = { thirdPartyApp: 'direct', dropKeys: new Set(), forceTypeZero: false };

  const prepared = attemptCount === 0 ? applyOAuthCaps(activities, entry.oauthCaps) : activities;
  const body = { activities: prepared };
  if (entry.headless[slot]) body.token = entry.headless[slot];
  const r = await headlessRequest(user, '/users/@me/headless-sessions', body);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401) throw Object.assign(new Error('Your Discord login expired. Please log in again.'), { authExpired: true });
    if (attemptCount >= 3) {
      throw new Error(`Discord said ${r.status}: ${String(j.message || '').slice(0, 80)} ${JSON.stringify(j.errors || '').slice(0, 300)}`);
    }
    // Expired headless session token: clear it once and retry
    if (entry.headless[slot] && !retried && (r.status === 400 || r.status === 404)) {
      entry.headless[slot] = null;
      await sleep(250);
      return sendHeadless(entry, slot, prepared, true, attemptCount + 1);
    }
    if (r.status === 400) {
      const rejected = extractRejectedHeadlessFields(j);
      let changed = false;
      const next = prepared.map(x => ({ ...x }));

      // Handle third-party application_id rejection in at most 1-2 steps (direct -> parent -> client)
      if (rejected.has('application_id') || rejected.has('parent_application_id') || /application/i.test(String(j.message || ''))) {
        if (next.some(x => x.application_id && x.application_id !== DISCORD_CLIENT_ID)) {
          entry.oauthCaps.thirdPartyApp = 'parent';
          changed = true;
        } else if (next.some(x => x.parent_application_id)) {
          entry.oauthCaps.thirdPartyApp = 'none';
          changed = true;
        }
      }

      // Strip all specifically rejected optional fields in a single shot
      for (const k of HEADLESS_OPTIONAL_KEYS) {
        if (rejected.has(k)) {
          entry.oauthCaps.dropKeys.add(k);
          changed = true;
        }
      }
      if (rejected.has('type') || (next.some(x => x.type === 1) && rejected.has('url'))) {
        entry.oauthCaps.forceTypeZero = true;
        changed = true;
      }

      // If Discord gave no specific field names, strip non-core fields in one compact step
      if (!changed) {
        const batch = attemptCount === 0
          ? ['sync_id', 'flags', 'party', 'status_display_type', 'details_url', 'state_url', 'buttons', 'metadata']
          : ['assets', 'timestamps', 'platform', 'url'];
        for (const k of batch) entry.oauthCaps.dropKeys.add(k);
        if (attemptCount > 0) entry.oauthCaps.forceTypeZero = true;
        if (next.some(x => x.application_id && x.application_id !== DISCORD_CLIENT_ID) && entry.oauthCaps.thirdPartyApp === 'direct') {
          entry.oauthCaps.thirdPartyApp = 'parent';
        } else if (next.some(x => x.parent_application_id)) {
          entry.oauthCaps.thirdPartyApp = 'none';
        }
      }

      await sleep(250);
      return sendHeadless(entry, slot, applyOAuthCaps(activities, entry.oauthCaps), true, attemptCount + 1);
    }
    throw new Error(`Discord said ${r.status}: ${String(j.message || '').slice(0, 80)} ${JSON.stringify(j.errors || '').slice(0, 300)}`);
  }
  if (j.token) entry.headless[slot] = j.token;
  return attemptCount;
}

async function deleteHeadless(entry, slot) {
  const token = entry.headless && entry.headless[slot];
  if (entry.headless) entry.headless[slot] = null;
  const user = oauthUsers.get(entry.oauthUserId);
  if (!token || !user) return;
  try { await headlessRequest(user, '/users/@me/headless-sessions/delete', { token }); } catch (e) {}
}

/* ---------- payload -> Discord activity ---------- */
function oauthTimestamps(payload) {
  const now = Date.now();
  const out = {};
  const durationMs = Math.round(Number(payload.durationSec) * 1000);
  const hasProgress = payload.timestampMode === 'progress' && durationMs > 0 && durationMs <= 24 * 3600 * 1000;
  if (hasProgress) {
    if (!payload._anchoredStart) {
      const elapsed = Math.max(0, Math.min(Number(payload.elapsedSec) || 0, Number(payload.durationSec)));
      payload._anchoredStart = now - elapsed * 1000;
    }
    if (payload.loop && now >= payload._anchoredStart + durationMs) {
      payload._anchoredStart += Math.floor((now - payload._anchoredStart) / durationMs) * durationMs;
    }
    payload._anchoredEnd = payload._anchoredStart + durationMs;
    out.start = payload._anchoredStart;
    if (payload.timeStyle !== 'elapsed') out.end = payload._anchoredEnd; // Netflix / YouTube: elapsed timer, no bar
    return out;
  }
  if (!payload._anchoredStart) {
    if (payload.timestampMode === 'now') payload._anchoredStart = now;
    else if (payload.timestampMode === 'elapsed_1h') payload._anchoredStart = now - 3600 * 1000;
    else if (payload.timestampMode === 'custom' && payload.customStartMins !== '' && !isNaN(payload.customStartMins)) {
      payload._anchoredStart = now - parseFloat(payload.customStartMins) * 60 * 1000;
    }
  }
  if (payload.timestampMode && payload.timestampMode !== 'none' && payload._anchoredStart) out.start = payload._anchoredStart;
  if (payload.timestampMode === 'custom' && payload.customEndMins !== '' && !isNaN(payload.customEndMins)) {
    if (!payload._anchoredEnd) payload._anchoredEnd = now + parseFloat(payload.customEndMins) * 60 * 1000;
    out.end = payload._anchoredEnd;
  }
  return out;
}

function cleanOAuthButtons(list) {
  const out = [];
  for (const b of Array.isArray(list) ? list : []) {
    if (!b || typeof b.label !== 'string' || typeof b.url !== 'string') continue;
    const label = b.label.trim().slice(0, 32);
    let url = b.url.trim();
    if (!label || !url) continue;
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    url = url.replace(/^http:\/\//i, 'https://');
    try { if (new URL(url).protocol !== 'https:' || url.length > 512) continue; } catch (e) { continue; }
    out.push({ label, url });
    if (out.length === 2) break;
  }
  return out;
}

function cleanOAuthLink(raw) {
  if (!raw || typeof raw !== 'string') return '';
  try { return new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`).href; } catch (e) { return ''; }
}

const oauthAssetFailCache = new Map();
async function oauthImage(userId, image) {
  const user = oauthUsers.get(userId);
  if (!user || !/^https?:\/\//i.test(image)) return image;
  const directMp = discordCdnToMp(image);
  if (directMp) return directMp;
  const cached = externalAssetCache.get(image);
  if (cached && Date.now() - cached.at < ASSET_CACHE_TTL) return cached.path;
  const failedAt = oauthAssetFailCache.get(image);
  if (failedAt && Date.now() - failedAt < 2 * 60 * 1000) return image;
  try {
    const r = await headlessRequest(user, `/applications/${DISCORD_CLIENT_ID}/external-assets`, { urls: [image] });
    const data = r.ok ? await r.json() : null;
    const p = Array.isArray(data) && data[0] && data[0].external_asset_path;
    if (p) {
      externalAssetCache.set(image, { path: `mp:${p}`, at: Date.now() });
      return `mp:${p}`;
    }
    oauthAssetFailCache.set(image, Date.now());
  } catch (e) {
    oauthAssetFailCache.set(image, Date.now());
  }
  return image;
}

async function buildOAuthActivity(payload, userId) {
  let song = null;
  const typeMap = { PLAYING: 0, STREAMING: 1, LISTENING: 2, WATCHING: 3, COMPETING: 5 };
  let type = typeMap[String(payload.activityType || 'PLAYING').toUpperCase()];
  if (type === undefined) type = 0;

  let large = isOwnAppIcon(payload) ? (discordCdnToMp(String(payload.largeImage)) || sanitizeImageInput(payload.largeImage)) : sanitizeImageInput(payload.largeImage);
  // Spotify: Spotify's own cover and the real song length, like the real card
  if (payload.mediaKind === 'spotify') {
    try {
      const found = await Promise.race([
        lookupSpotifyTrack(payload.spotifyLookupUrl, payload.appleTrackId, { title: payload.details, artist: payload.state, durationSec: payload.durationSec }, { fresh: Boolean(payload._spotifyFresh) }),
        delayUnref(6000).then(() => null)
      ]);
      payload._spotifyFresh = false;
      song = found;
      const cover = (found && found.imageId) || await Promise.race([findSpotifyAlbumCover(payload.largeText, payload.state), delayUnref(3000).then(() => '')]);
      if (cover) large = `spotify:${cover}`;
      if (found && found.durationSec > 0) payload.durationSec = found.durationSec;
    } catch (e) {}
  }

  const act = {
    name: clipText(payload.name, 128) || 'Project RPC',
    type,
    // games and custom RPC use their own Application ID, so Discord can show that app's profile
    application_id: payload.slot !== 'media' && isDiscordId(payload.appId) && String(payload.appId).trim() !== '463151177836658699'
      ? String(payload.appId).trim() : DISCORD_CLIENT_ID,
    platform: resolveActivityPlatform(payload)
  };
  if (payload.details && String(payload.details).trim()) act.details = clipText(String(payload.details).trim(), 128);
  if (payload.state && String(payload.state).trim()) act.state = clipText(String(payload.state).trim(), 128);

  for (const k of ['details', 'state']) if (act[k] && act[k].length < 2) act[k] += '\u2800';

  if (type === 1) {
    let u = '';
    try {
      const parsed = new URL(/^https?:\/\//i.test(String(payload.streamUrl || '').trim()) ? String(payload.streamUrl).trim() : `https://${String(payload.streamUrl || '').trim()}`);
      const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
      if (host === 'twitch.tv' || host.endsWith('.twitch.tv') || host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') u = parsed.href;
    } catch (e) {}
    if (u) act.url = u; else act.type = 0;
  }

  const ts = oauthTimestamps(payload);
  if (ts.start || ts.end) {
    act.timestamps = {};
    if (ts.start) act.timestamps.start = Math.round(ts.start);
    if (ts.end) act.timestamps.end = Math.round(ts.end);
  }

  const assets = {};
  if (large && !large.startsWith('data:')) assets.large_image = await oauthImage(userId, large);
  if (assets.large_image && payload.largeText && String(payload.largeText).trim()) assets.large_text = clipText(String(payload.largeText).trim(), 128);
  const small = sanitizeImageInput(payload.smallImage);
  if (small && !small.startsWith('data:')) assets.small_image = await oauthImage(userId, small);
  if (payload.smallText && String(payload.smallText).trim()) assets.small_text = clipText(String(payload.smallText).trim(), 128);
  if (Object.keys(assets).length) act.assets = assets;

  const buttons = cleanOAuthButtons(payload.buttons);
  if (buttons.length) {
    act.buttons = buttons.map(b => b.label);
    act.metadata = { button_urls: buttons.map(b => b.url) };
  }
  const sdt = { name: 0, state: 1, details: 2 }[String(payload.statusDisplayType || '')];
  if (sdt !== undefined) act.status_display_type = sdt;
  const detailsUrl = cleanOAuthLink(payload.detailsUrl);
  if (detailsUrl) act.details_url = detailsUrl;
  const stateUrl = cleanOAuthLink(payload.stateUrl);
  if (stateUrl) act.state_url = stateUrl;
  if (payload.mediaKind === 'spotify') {
    if (song && song.title) act.details = clipText(song.title, 128);
    if (song && song.artistNames && song.artistNames.length) act.state = clipText(song.artistNames.join(', '), 128);
    act.sync_id = (song && song.trackId) || fakeSpotifyId(`${payload.details}|${payload.state}`);
    act.flags = 48;
    act.party = { id: `spotify:${userId}` };
    if (song && song.albumId) act.metadata = { ...(act.metadata || {}), album_id: song.albumId, artist_ids: song.artistIds || [] };
  }
  return act;
}

/* ---------- the engine used for accounts that logged in with Discord ---------- */
const stripInternalFields = p => (p ? Object.fromEntries(Object.entries(p).filter(([k]) => k === '_anchoredStart' || k === '_anchoredEnd' || !k.startsWith('_'))) : null);

function manageOAuthTimer(entry) {
  if (!liveSlots(entry).length) {
    if (entry.oauthTimer) { clearInterval(entry.oauthTimer); entry.oauthTimer = null; }
    return;
  }
  if (entry.oauthTimer) return;
  // headless sessions end after 20 minutes: refresh them every 8
  entry.oauthTimer = setInterval(() => {
    if (!entry.info.connected || entry.mode !== 'oauth') return;
    syncOAuthPresence(entry).catch(() => {});
  }, 8 * 60 * 1000);
  if (entry.oauthTimer.unref) entry.oauthTimer.unref();
}

async function syncOAuthPresence(entry, syncOpts = {}) {
  const user = oauthUsers.get(entry.oauthUserId);
  if (!user) {
    entry.info.connected = false;
    throw Object.assign(new Error('Your Discord login expired. Please log in again.'), { authExpired: true });
  }
  const seq = (entry.syncSeq = (entry.syncSeq || 0) + 1);
  entry.headless = entry.headless || {};
  entry.lastActivityBySlot = entry.lastActivityBySlot || {};
  const live = liveSlots(entry);
  const liveSet = new Set(live.map(([s]) => s));

  const results = await Promise.allSettled(live.map(async ([slot, payload]) => {
    const act = await buildOAuthActivity(payload, user.id);
    entry.lastActivityBySlot[slot] = act;
    return act;
  }));
  const acts = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  if (seq === entry.syncSeq) {
    if (acts.length) {
      const signature = JSON.stringify(acts);
      const fresh = entry.lastSent && entry.lastSent.signature === signature && Date.now() - entry.lastSent.at < 60000;
      try {
        if (!fresh) {
          await sendHeadless(entry, 'main', acts);
          entry.lastSent = { signature, at: Date.now() };
        }
      }
      catch (e) {
        if (e.authExpired) entry.info.connected = false;
        else { scheduleMediaLoop(entry); manageOAuthTimer(entry); }
        throw e;
      }
    } else if (!live.length) {
      entry.lastSent = null;
      await deleteHeadless(entry, 'main');
    }
  }

  if (seq !== entry.syncSeq) { // a newer update started: it is the one that counts
    return { imageWarnings: {}, spotifyNative: false, spotifyMatched: true, imagePending: false, bySlot: {}, superseded: true };
  }
  const authFailure = results.find(r => r.status === 'rejected' && r.reason && r.reason.authExpired);
  if (authFailure) {
    entry.info.connected = false;
    throw authFailure.reason;
  }
  live.forEach(([slot], i) => {
    if (results[i].status === 'rejected' && slot === syncOpts.focusSlot) throw results[i].reason;
  });

  const primary = entry.slots.game || entry.slots.media;
  entry.info.activeGame = primary && primary.name ? primary.name.trim() : null;
  entry.info.activeDetails = primary && primary.details ? String(primary.details).trim() : null;
  entry.info.activeSlots = {
    game: entry.slots.game && entry.slots.game.name ? entry.slots.game.name.trim() : null,
    media: entry.slots.media && entry.slots.media.name ? entry.slots.media.name.trim() : null
  };
  entry.lastActivity = entry.lastActivityBySlot[entry.slots.game ? 'game' : 'media'] || null;

  user.slots = { game: stripInternalFields(entry.slots.game), media: stripInternalFields(entry.slots.media) };
  saveOAuthStore();
  scheduleMediaLoop(entry);
  manageOAuthTimer(entry);
  return { imageWarnings: {}, spotifyNative: false, spotifyMatched: true, imagePending: false, bySlot: {} };
}

async function oauthClearAll(entry) {
  entry.lastSent = null;
  entry.headless = entry.headless || {};
  await deleteHeadless(entry, 'main');
  if (entry.oauthTimer) { clearInterval(entry.oauthTimer); entry.oauthTimer = null; }
  const user = oauthUsers.get(entry.oauthUserId);
  if (user) { user.slots = null; saveOAuthStore(); }
}

function initOAuthEntry(entry, user) {
  entry.mode = 'oauth';
  entry.oauthUserId = user.id;
  entry.headless = entry.headless || {};
  entry.token = null;
  entry.client = entry.client || { oauth: true, user: { id: user.id }, ws: { shards: new Map() } };
  const prev = entry.info || {};
  entry.info = { ...defaultInfo(), ...prev, connected: true, user: user.name, userId: user.id, avatar: user.avatarUrl, mode: 'oauth' };
}

async function oauthLogout(entry, res) {
  try { stopRotation(entry); } catch (e) {}
  try { stopDynamicGame(entry); } catch (e) {}
  if (entry.loopTimer) { clearTimeout(entry.loopTimer); entry.loopTimer = null; }
  await stopGameActivitySession(entry).catch(() => {});
  if (entry.prepTimer) { clearTimeout(entry.prepTimer); entry.prepTimer = null; }
  entry.slots = { game: null, media: null };
  refreshPrimary(entry);
  try { await oauthClearAll(entry); } catch (e) {}
  const uid = entry.oauthUserId;
  const user = oauthUsers.get(uid);
  for (const [sid, s] of [...oauthSessions.entries()]) if (s.userId === uid) oauthSessions.delete(sid);
  if (user) {
    try {
      await fetchWithTimeout(`${DISCORD_API}/oauth2/token/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': OAUTH_UA },
        body: new URLSearchParams({ client_id: DISCORD_CLIENT_ID, client_secret: DISCORD_CLIENT_SECRET, token: user.accessToken || '' })
      }, 6000);
    } catch (e) {}
    oauthUsers.delete(uid);
  }
  if (res) {
    setCookie(res, OAUTH_COOKIE, '', 0);
    setCookie(res, REMEMBER_COOKIE, '', 0);
  }
  if (entry.sid) userSessions.delete(entry.sid);
  entry.info = defaultInfo();
  entry.mode = null;
  entry.client = null;
  saveOAuthStoreNow();
}

/* ---------- pages ---------- */
const LOGIN_ERRORS = {
  denied: 'You cancelled the Discord login.',
  state: 'The login link expired. Please try again.',
  exchange: 'Discord login failed. Please try again.',
  profile: 'Could not read your Discord profile. Please try again.',
  ratelimit: 'Discord rate limit reached. Wait a few seconds and try again.',
  config: 'Discord login is not set up on this site yet.'
};

const SITE_STYLE = (() => {
  try { return fsNode.readFileSync(path.join(__dirname, 'index.html'), 'utf8').match(/<style>[\s\S]*?<\/style>/)[0]; } catch (e) { return ''; }
})();

function loginPageHtml(errorKey) {
  const msg = Object.prototype.hasOwnProperty.call(LOGIN_ERRORS, errorKey) ? LOGIN_ERRORS[errorKey] : '';
  return `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Project RPC - Login</title>
<link rel="icon" href="${NEXUS_LOGO_URL}">
${SITE_STYLE}
</head>
<body><div class="bg-gif-layer"></div><div class="bg-gif-overlay"></div>
<div class="wrapper">
<header class="navbar">
  <div class="brand"><img class="brand-logo" src="${NEXUS_LOGO_URL}" alt="Project RPC"><div class="brand-name">Project <span>RPC</span></div></div>
  <div class="nav-right"><a href="/docs" class="nav-link-pill">Docs</a><a href="https://discord.gg/aTy4Y4ZCE3" target="_blank" rel="noopener noreferrer" class="nav-link-pill">Discord</a></div>
</header>
<section class="auth-card">
  <div class="auth-header" style="text-align:center"><img src="${NEXUS_LOGO_URL}" alt="Project RPC logo" style="width:104px;height:104px;border-radius:26px;margin-bottom:16px;box-shadow:0 14px 34px rgba(1,6,20,.6)"><h2>Connect your account</h2><p>Log in with Discord to start your Rich Presence. No token needed.</p></div>
  ${msg ? `<p style="color:#ff9fa1;margin-bottom:12px">${msg}</p>` : ''}
  <a class="btn-primary" href="/auth/discord" style="display:block;text-align:center;text-decoration:none;background:#5865f2"><img src="https://cdn.simpleicons.org/discord/ffffff" alt="" style="width:20px;height:20px;vertical-align:-4px;margin-right:9px">Login with Discord <span class="beta-badge" style="margin-left:8px;background:rgba(255,255,255,0.2);color:#fff;border-color:rgba(255,255,255,0.35);">BETA</span></a>
  <div style="text-align:center;margin-top:14px"><a href="/login/token" style="font-size:12.5px;color:var(--text-muted);text-decoration:none">Login with token <span class="beta-badge" style="margin-left:6px;color:#10b981;border-color:rgba(16,185,129,0.4);background:rgba(16,185,129,0.14);">RECOMMENDED</span></a></div>
</section>
<footer class="site-footer">&copy; 2026 <span>Project RPC</span>. All rights reserved.<br><a href="/docs" style="color:inherit">Read the docs</a></footer>
</div>
<script>try{var s=localStorage.getItem('nexus_rpc_sid');if(s&&!location.search&&localStorage.getItem('nexus_rpc_'+s+'_token'))location.replace('/dashboard');}catch(e){}</script>
</body></html>`;
}

app.get('/docs', (req, res) => sendPage(req, res));

// Free hosts such as Render sleep when nobody visits: ping ourselves to stay awake
if (process.env.RENDER_EXTERNAL_URL) {
  const ping = setInterval(() => { fetchWithTimeout(`${PUBLIC_URL}/health`).catch(() => {}); }, 10 * 60 * 1000);
  if (ping.unref) ping.unref();
}

/* ---------- schedule ---------- */
function clearSchedule(entry) {
  (entry.scheduleTimers || []).forEach(clearTimeout);
  entry.scheduleTimers = [];
  entry.schedule = null;
}

async function stopEntry(entry) {
  entry.slots = { game: null, media: null };
  stopRotation(entry);
  if (entry.loopTimer) { clearTimeout(entry.loopTimer); entry.loopTimer = null; }
  await stopGameActivitySession(entry).catch(() => {});
  refreshPrimary(entry);
  entry.info.activeGame = null;
  entry.info.activeDetails = null;
  entry.info.activeSlots = { game: null, media: null };
  if (entry.client) await forceClearActivityOnClient(entry);
  const user = oauthUsers.get(entry.oauthUserId);
  if (user) { user.slots = { game: null, media: null }; saveOAuthStore(); }
}

function armSchedule(entry, kind, at) {
  const timer = setTimeout(async () => {
    const plan = entry.schedule;
    if (!plan || !entry.info.connected || !entry.client) return;
    try {
      if (kind === 'stop') await stopEntry(entry);
      else {
        entry.slots = JSON.parse(JSON.stringify(plan.slots));
        refreshPrimary(entry);
        await syncFullDiscordPresence(entry);
      }
    } catch (e) { console.warn('Schedule failed:', e.message); }
    if (plan.daily && entry.schedule === plan) { plan[kind] = at + 86400000; armSchedule(entry, kind, plan[kind]); }
  }, Math.max(0, at - Date.now()));
  entry.scheduleTimers.push(timer);
}

app.get('/api/schedule', (req, res) => {
  const plan = getOrCreateSession(getSessionId(req)).schedule;
  res.json({ schedule: plan ? { start: plan.start, stop: plan.stop, daily: plan.daily } : null });
});

app.post('/api/schedule', (req, res) => {
  const entry = getOrCreateSession(getSessionId(req));
  if (!entry.info.connected || !entry.client) return res.status(400).json({ error: 'Connect your account first.' });
  const { start, stop, daily } = req.body || {};
  const valid = t => Number.isFinite(t) && t > Date.now() && t < Date.now() + 2 * 86400000;
  clearSchedule(entry);
  if (!valid(start) && !valid(stop)) return res.json({ success: true });
  if (valid(start) && !liveSlots(entry).length) return res.status(400).json({ error: 'Start an activity first, then schedule it.' });
  entry.schedule = { daily: !!daily, start: valid(start) ? start : null, stop: valid(stop) ? stop : null, slots: JSON.parse(JSON.stringify(entry.slots)) };
  if (entry.schedule.start) armSchedule(entry, 'start', start);
  if (entry.schedule.stop) armSchedule(entry, 'stop', stop);
  res.json({ success: true });
});


/* ---------- Website Password Gate (managed from Admin Panel, permanent: hello144) ---------- */
const SITE_MASTER_PASSWORD = String(process.env.SITE_PASSWORD || 'hello144');
const SITE_AUTH_COOKIE = 'nx_site_auth';
const siteAuthKey = () => crypto.createHash('sha256').update(`project-rpc-site-auth|${SESSION_SECRET}`).digest();
const siteAuthSign = (pwId, exp) => crypto.createHmac('sha256', siteAuthKey()).update(`${pwId}.${exp}`).digest('hex');
const sitePwFails = { count: 0, until: 0 };
let sitePasswords = [];

function loadPasswordStore() {
  for (const dir of getWritableDataDirs()) {
    try {
      const buf = fsNode.readFileSync(path.join(dir, 'passwords.enc'));
      const decipher = crypto.createDecipheriv('aes-256-gcm', oauthKey(), buf.slice(0, 12));
      decipher.setAuthTag(buf.slice(12, 28));
      const data = JSON.parse(Buffer.concat([decipher.update(buf.slice(28)), decipher.final()]).toString('utf8'));
      if (Array.isArray(data.passwords)) {
        sitePasswords = data.passwords;
        return;
      }
    } catch (e) {}
  }
}

function savePasswordStoreNow() {
  try {
    const plain = JSON.stringify({ passwords: sitePasswords });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', oauthKey(), iv);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), cipher.update(plain, 'utf8'), cipher.final()]);
    for (const dir of getWritableDataDirs()) {
      try {
        fsNode.mkdirSync(dir, { recursive: true });
        fsNode.writeFileSync(path.join(dir, 'passwords.enc'), payload, { mode: 0o600 });
        break;
      } catch (e) {}
    }
  } catch (e) {}
}
loadPasswordStore();

function isSiteAuthorized(req) {
  const raw = String(parseCookies(req)[SITE_AUTH_COOKIE] || '');
  const parts = raw.split('.');
  if (parts.length !== 3) return false;
  const [pwId, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!pwId || !exp || exp <= Date.now()) return false;
  if (sig !== siteAuthSign(pwId, expStr)) return false;
  if (pwId === 'master') return true;
  const found = sitePasswords.find(p => p.id === pwId && p.active);
  return Boolean(found);
}

const SITE_LOGIN_PAGE = () => `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Project RPC - Enter Password</title>
<link rel="icon" href="${NEXUS_LOGO_URL}">
${SITE_STYLE}
</head>
<body><div class="bg-gif-layer"></div><div class="bg-gif-overlay"></div>
<div class="wrapper">
<header class="navbar">
  <div class="brand"><img class="brand-logo" src="${NEXUS_LOGO_URL}" alt="Project RPC"><div class="brand-name">Project <span>RPC</span></div></div>
  <div class="nav-right"><a href="/admin" class="nav-link-pill">Admin</a></div>
</header>
<section class="auth-card">
  <div class="auth-header" style="text-align:center">
    <img src="${NEXUS_LOGO_URL}" alt="Project RPC logo" style="width:92px;height:92px;border-radius:24px;margin-bottom:14px;box-shadow:0 14px 34px rgba(1,6,20,.6)">
    <h2>Access Required</h2>
    <p>Enter your Project RPC access password to continue.</p>
  </div>
  <form id="sitePwForm" style="display:flex;flex-direction:column;gap:12px;">
    <input id="sitePwInput" type="password" placeholder="Enter website password..." required autocomplete="current-password" />
    <button type="submit" id="sitePwBtn" class="btn-primary" style="width:100%">Unlock Project RPC</button>
  </form>
  <div id="sitePwMsg" style="color:#ff9fa1;font-size:13px;margin-top:10px;text-align:center;"></div>
</section>
<footer class="site-footer">&copy; 2026 <span>Project RPC</span>. All rights reserved.</footer>
</div>
<script>
document.getElementById('sitePwForm').onsubmit = async (e) => {
  e.preventDefault();
  const btn = document.getElementById('sitePwBtn');
  const msg = document.getElementById('sitePwMsg');
  const pw = document.getElementById('sitePwInput').value;
  btn.disabled = true; btn.textContent = 'Checking...'; msg.textContent = '';
  try {
    const r = await fetch('/api/site-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: pw })
    });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Wrong password.');
    location.reload();
  } catch (err) {
    msg.textContent = err.message || 'Wrong password.';
    btn.disabled = false; btn.textContent = 'Unlock Project RPC';
  }
};
</script>
</body></html>`;

app.post('/api/site-login', (req, res) => {
  if (sitePwFails.until > Date.now()) {
    return res.status(429).json({ error: 'Too many failed attempts. Wait 5 minutes.' });
  }
  const inputPw = String((req.body || {}).password || '');
  const hash = v => crypto.createHash('sha256').update(String(v)).digest();
  let matchedId = '';
  if (crypto.timingSafeEqual(hash(inputPw), hash(SITE_MASTER_PASSWORD))) {
    matchedId = 'master';
  } else {
    const found = sitePasswords.find(p => p.active && p.password === inputPw);
    if (found) {
      found.uses = (found.uses || 0) + 1;
      savePasswordStoreNow();
      matchedId = found.id;
    }
  }
  if (!matchedId) {
    if (++sitePwFails.count >= 10) { sitePwFails.count = 0; sitePwFails.until = Date.now() + 5 * 60000; }
    return res.status(401).json({ error: 'Incorrect website password.' });
  }
  sitePwFails.count = 0;
  const exp = Date.now() + 30 * 24 * 3600 * 1000;
  setCookie(res, SITE_AUTH_COOKIE, `${matchedId}.${exp}.${siteAuthSign(matchedId, String(exp))}`, 30 * 24 * 3600);
  return res.json({ success: true });
});

app.use((req, res, next) => {
  const p = req.path || '';
  if (
    p === '/health' ||
    p === '/site.webmanifest' ||
    p === '/api/site-login' ||
    p.startsWith('/assets/') ||
    p.startsWith('/i/') ||
    p === '/admin' ||
    p.startsWith('/admin/')
  ) {
    return next();
  }
  if (isSiteAuthorized(req)) return next();
  const wantsJson = p.startsWith('/api/') || p === '/connect-token' || p === '/set-rpc' || p === '/stop-rpc' || p === '/status' || p === '/games' || req.method !== 'GET';
  if (wantsJson) {
    return res.status(401).json({ error: 'Website password required.', siteAuthRequired: true });
  }
  return res.type('html').send(SITE_LOGIN_PAGE());
});

/* ---------- admin ---------- */
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || 'hello144');
const ADMIN_KEY = crypto.randomBytes(32);
const adminFails = { count: 0, until: 0 };
const kickedSessions = new Map();
const adminSign = exp => crypto.createHmac('sha256', ADMIN_KEY).update(String(exp)).digest('hex');
const publicId = sid => crypto.createHmac('sha256', ADMIN_KEY).update(String(sid)).digest('hex').slice(0, 16);

function isAdmin(req) {
  const [exp, sig] = String(parseCookies(req).nx_admin || '').split('.');
  return Number(exp) > Date.now() && sig === adminSign(exp);
}

async function logoutEntry(sid, entry) {
  clearSchedule(entry);
  if (entry.mode === 'oauth') { kickedUsers.add(entry.oauthUserId); return oauthLogout(entry); }
  kickedSessions.set(sid, Date.now() + 10 * 60000);
  await stopEntry(entry).catch(() => {});
  if (entry.keepAliveTimer) clearInterval(entry.keepAliveTimer);
  if (entry.client) { try { entry.client.removeAllListeners(); entry.client.destroy(); } catch (e) {} }
  entry.client = null;
  entry.token = null;
  entry.activeRPC = null;
  entry.info = defaultInfo();
}

app.get('/admin', (req, res) => res.type('html').send(ADMIN_PAGE));

app.post('/admin/api/login', (req, res) => {
  if (adminFails.until > Date.now()) return res.status(429).json({ error: 'Too many tries. Wait 10 minutes.' });
  const hash = v => crypto.createHash('sha256').update(String(v)).digest();
  if (!crypto.timingSafeEqual(hash((req.body || {}).password), hash(ADMIN_PASSWORD))) {
    if (++adminFails.count >= 8) { adminFails.count = 0; adminFails.until = Date.now() + 10 * 60000; }
    return res.status(401).json({ error: 'Wrong password.' });
  }
  adminFails.count = 0;
  const exp = Date.now() + 2 * 3600000;
  setCookie(res, 'nx_admin', `${exp}.${adminSign(exp)}`, 7200);
  res.json({ success: true });
});

app.use('/admin/api', (req, res, next) => (isAdmin(req) ? next() : res.status(401).json({ error: 'Log in first.' })));

app.get('/admin/api/users', (req, res) => {
  const users = [...userSessions.entries()].filter(([, e]) => e.info && e.info.connected).map(([sid, e]) => ({
    id: publicId(sid),
    name: e.info.user,
    discordId: e.info.userId,
    avatar: e.info.avatar,
    login: e.mode === 'oauth' ? 'Discord' : 'Token',
    playing: [e.slots.game, e.slots.media].filter(Boolean).map(p => ({
      kind: p.slot === 'media' ? 'Streaming' : 'Game or custom',
      name: p.name,
      details: p.details || '',
      state: p.state || '',
      image: /^https:/i.test(p.largeImage || '') ? p.largeImage : ''
    }))
  }));
  res.json({ users });
});


app.get('/admin/api/passwords', (req, res) => {
  res.json({
    masterPassword: SITE_MASTER_PASSWORD,
    passwords: sitePasswords.map(p => ({
      id: p.id,
      password: p.password,
      label: p.label || '',
      active: Boolean(p.active),
      uses: p.uses || 0,
      createdAt: p.createdAt
    }))
  });
});

app.post('/admin/api/passwords', (req, res) => {
  const password = String((req.body || {}).password || '').trim();
  const label = String((req.body || {}).label || '').trim().slice(0, 60);
  if (!password || password.length < 3) return res.status(400).json({ error: 'Password must be at least 3 characters.' });
  if (password === SITE_MASTER_PASSWORD || sitePasswords.some(p => p.password === password)) {
    return res.status(400).json({ error: 'That password already exists.' });
  }
  const item = {
    id: crypto.randomBytes(6).toString('hex'),
    password,
    label,
    active: true,
    uses: 0,
    createdAt: Date.now()
  };
  sitePasswords.unshift(item);
  savePasswordStoreNow();
  res.json({ success: true, item });
});

app.post('/admin/api/passwords/action', (req, res) => {
  const { id, action } = req.body || {};
  const idx = sitePasswords.findIndex(p => p.id === id);
  if (idx === -1) return res.status(404).json({ error: 'Password not found.' });
  if (action === 'delete') {
    sitePasswords.splice(idx, 1);
  } else if (action === 'toggle') {
    sitePasswords[idx].active = !sitePasswords[idx].active;
  } else {
    return res.status(400).json({ error: 'Unknown action.' });
  }
  savePasswordStoreNow();
  res.json({ success: true });
});

app.post('/admin/api/action', async (req, res) => {
  const { id, action } = req.body || {};
  if (!['stop', 'logout', 'stopall'].includes(action)) return res.status(400).json({ error: 'Unknown action.' });
  for (const [sid, entry] of [...userSessions.entries()]) {
    if (!entry.info.connected || (action !== 'stopall' && publicId(sid) !== id)) continue;
    try {
      if (action === 'logout') await logoutEntry(sid, entry);
      else { clearSchedule(entry); await stopEntry(entry); }
    } catch (e) { console.warn('Admin action failed:', e.message); }
  }
  res.json({ success: true });
});

const ADMIN_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Project RPC - Admin</title>
<link rel="icon" href="${NEXUS_LOGO_URL}">
${SITE_STYLE}
<style>
.admin{width:100%;max-width:1000px;margin:0 auto}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:14px}
.box{background:var(--bg-surface);border:1px solid var(--border);border-radius:16px;padding:16px;box-shadow:0 14px 34px rgba(0,0,0,.4)}.box b{display:block;font-size:30px}.box small,.user small{color:var(--text-muted)}
.tools{display:flex;gap:10px;margin-bottom:14px;flex-wrap:wrap}.tools input{flex:1;min-width:180px;padding:12px}.tools button,.user button{padding:10px 16px}
#list{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:14px}.user{display:flex;flex-direction:column;gap:12px}
.who,.act{display:flex;gap:12px;align-items:center}.who img{width:46px;height:46px;border-radius:50%}.act{background:var(--bg-elevated);border-radius:12px;padding:10px}.act img{width:56px;height:56px;border-radius:10px;object-fit:cover}
.act div,.who div{min-width:0;overflow-wrap:anywhere}.act small{display:block}.row{display:flex;gap:10px;margin-top:auto}.row button{flex:1}
@media(max-width:600px){.stats{grid-template-columns:1fr}}
</style></head><body><div class="bg-gif-layer"></div><div class="bg-gif-overlay"></div>
<div class="wrapper">
<header class="navbar"><div class="brand"><img class="brand-logo" src="${NEXUS_LOGO_URL}" alt="Project RPC"><div class="brand-name">Project <span>RPC</span> Admin</div></div><div class="nav-right"><a class="nav-link-pill" href="/login">Back to site</a></div></header>
<form id="login" class="auth-card"><div class="auth-header"><h2>Admin login</h2></div><div class="tools"><input id="pw" type="password" placeholder="Password" required></div><button class="btn-primary" style="width:100%">Log in</button></form>
<div id="msg" style="color:#ff9fa1;margin:10px;text-align:center"></div>
<div id="panel" class="admin hidden">
<div class="box" style="margin-bottom:14px;">
  <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px;">
    <div><strong style="font-size:15px;">Website Access Passwords</strong><br><small>Permanent Master Password: <code style="color:#7dd3fc;">${ADMIN_PASSWORD}</code> (Always Active)</small></div>
  </div>
  <form id="addPwForm" class="tools" style="margin-bottom:12px;">
    <input id="newPwVal" type="text" placeholder="New password (min 3 chars)" required />
    <input id="newPwLabel" type="text" placeholder="Label (e.g. Friend / VIP)" />
    <button type="submit" class="btn-primary">Create Password</button>
  </form>
  <div id="pwList" style="display:flex;flex-direction:column;gap:8px;"></div>
</div>
<div class="stats"><div class="box"><b id="sOnline">0</b><small>Online</small></div><div class="box"><b id="sActive">0</b><small>With an activity</small></div><div class="box"><b id="sDiscord">0</b><small>Discord logins</small></div></div>
<div class="tools"><input id="find" type="search" placeholder="Search by name, ID or activity"><button id="stopall" class="btn-secondary">Stop everyone</button></div>
<div id="list"></div></div></div>
<script>
const $ = id => document.getElementById(id);
let users = [];
async function call(url, body) {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json();
  if (!r.ok) throw new Error(j.error);
  return j;
}
function el(tag, text, cls) { const e = document.createElement(tag); e.textContent = text || ''; if (cls) e.className = cls; return e; }
function draw() {
  const q = $('find').value.toLowerCase();
  $('sOnline').textContent = users.length;
  $('sActive').textContent = users.filter(u => u.playing.length).length;
  $('sDiscord').textContent = users.filter(u => u.login === 'Discord').length;
  const shown = users.filter(u => (u.name + ' ' + u.discordId + ' ' + u.playing.map(p => p.name).join(' ')).toLowerCase().includes(q));
  $('list').replaceChildren(...shown.map(u => {
    const card = el('div', '', 'box user'), who = el('div', '', 'who'), img = el('img'), info = el('div'), row = el('div', '', 'row');
    const stop = el('button', 'Stop RPC', 'btn-secondary'), out = el('button', 'Log out', 'btn-primary');
    img.src = u.avatar; img.alt = '';
    info.append(el('b', u.name), el('br'), el('small', u.login + ' login, ID ' + u.discordId));
    who.append(img, info);
    card.append(who);
    u.playing.forEach(p => {
      const box = el('div', '', 'act'), text = el('div');
      if (p.image) { const art = el('img'); art.src = p.image; art.alt = ''; box.append(art); }
      text.append(el('small', p.kind), el('b', p.name), el('small', p.details), el('small', p.state));
      box.append(text);
      card.append(box);
    });
    if (!u.playing.length) card.append(el('small', 'No activity running'));
    stop.onclick = () => act(u.id, 'stop');
    out.onclick = () => act(u.id, 'logout');
    row.append(stop, out);
    card.append(row);
    return card;
  }));
}
let sitePws = [];
function drawPasswords() {
  if (!sitePws.length) {
    $('pwList').replaceChildren(el('small', 'No extra passwords created yet. Only permanent password is active.'));
    return;
  }
  $('pwList').replaceChildren(...sitePws.map(p => {
    const row = el('div', '', 'act');
    row.style.justifyContent = 'space-between';
    row.style.flexWrap = 'wrap';
    const left = el('div');
    left.append(el('b', p.password + (p.label ? ' — ' + p.label : '')), el('small', (p.active ? 'Active' : 'Disabled') + ' • Uses: ' + (p.uses || 0)));
    const btns = el('div');
    btns.style.display = 'flex'; btns.style.gap = '8px';
    const tog = el('button', p.active ? 'Disable' : 'Enable', 'btn-secondary');
    const del = el('button', 'Delete', 'btn-primary');
    tog.onclick = () => pwAct(p.id, 'toggle');
    del.onclick = () => pwAct(p.id, 'delete');
    btns.append(tog, del);
    row.append(left, btns);
    return row;
  }));
}
async function pwAct(id, action) { try { await call('/admin/api/passwords/action', { id, action }); } catch (e) { $('msg').textContent = e.message; } load(); }
$('addPwForm').onsubmit = async e => {
  e.preventDefault();
  try {
    await call('/admin/api/passwords', { password: $('newPwVal').value, label: $('newPwLabel').value });
    $('newPwVal').value = ''; $('newPwLabel').value = ''; $('msg').textContent = '';
    load();
  } catch (err) { $('msg').textContent = err.message; }
};
async function load() {
  try {
    const [uRes, pRes] = await Promise.all([call('/admin/api/users'), call('/admin/api/passwords')]);
    users = uRes.users; sitePws = pRes.passwords || [];
    $('login').classList.add('hidden'); $('panel').classList.remove('hidden');
    draw(); drawPasswords();
  } catch (e) { $('login').classList.remove('hidden'); $('panel').classList.add('hidden'); }
}
async function act(id, action) { try { await call('/admin/api/action', { id, action }); } catch (e) { $('msg').textContent = e.message; } load(); }
$('login').onsubmit = async e => { e.preventDefault(); try { await call('/admin/api/login', { password: $('pw').value }); $('msg').textContent = ''; $('pw').value = ''; load(); } catch (err) { $('msg').textContent = err.message; } };
$('stopall').onclick = () => { if ($('stopall').dataset.sure) { delete $('stopall').dataset.sure; $('stopall').textContent = 'Stop everyone'; act('', 'stopall'); } else { $('stopall').dataset.sure = 1; $('stopall').textContent = 'Tap again to confirm'; } };
$('find').oninput = draw;
load();
setInterval(() => { if (!$('panel').classList.contains('hidden')) load(); }, 10000);
</script></body></html>`;

/* ---------- routes ---------- */
app.get('/login', (req, res) => {
  if (oauthUserFromReq(req)) return res.redirect('/dashboard');
  return res.type('html').send(loginPageHtml(String(req.query.error || '')));
});
app.get('/login/token', (req, res) => sendPage(req, res));
app.get('/dashboard', (req, res) => sendPage(req, res));

app.get('/auth/discord', (req, res) => {
  if (!DISCORD_CLIENT_SECRET) {
    return res.redirect('/login?error=config');
  }
  const state = crypto.randomBytes(16).toString('hex');
  setCookie(res, OAUTH_STATE_COOKIE, state, 600);
  const url = `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(DISCORD_CLIENT_ID)}&response_type=code&redirect_uri=${encodeURIComponent(OAUTH_REDIRECT_URI)}&scope=${encodeURIComponent(OAUTH_SCOPES)}&state=${state}`;
  return res.redirect(url);
});

app.get('/auth/discord/callback', async (req, res) => {
  const fail = key => res.redirect(`/login?error=${key}`);
  try {
    if (req.query.error) return fail('denied');
    const code = String(req.query.code || '');
    const state = String(req.query.state || '');
    if (!code || !state || parseCookies(req)[OAUTH_STATE_COOKIE] !== state) return fail('state');
    setCookie(res, OAUTH_STATE_COOKIE, '', 0);
    if (!DISCORD_CLIENT_SECRET) return fail('config');

    const tok = await exchangeOAuthCode(code);
    let meRes = await fetchWithTimeout(`${DISCORD_API}/users/@me`, { headers: { Authorization: `Bearer ${tok.access_token}`, 'User-Agent': OAUTH_UA } }, 10000);
    if (meRes.status === 429) {
      const mj = await meRes.json().catch(() => ({}));
      const waitMs = Math.min(8000, Math.max(1000, (Number(mj.retry_after) || Number(meRes.headers.get('retry-after')) || 2) * 1000));
      await sleep(waitMs);
      meRes = await fetchWithTimeout(`${DISCORD_API}/users/@me`, { headers: { Authorization: `Bearer ${tok.access_token}`, 'User-Agent': OAUTH_UA } }, 10000);
    }
    const me = await meRes.json().catch(() => ({}));
    if (meRes.status === 429) return fail('ratelimit');
    if (!meRes.ok || !me.id) return fail('profile');

    const avatarUrl = me.avatar
      ? `https://cdn.discordapp.com/avatars/${me.id}/${me.avatar}.${String(me.avatar).startsWith('a_') ? 'gif' : 'png'}?size=128`
      : `https://cdn.discordapp.com/embed/avatars/${/^\d+$/.test(String(me.id)) ? Number((BigInt(me.id) >> 22n) % 6n) : 0}.png`;
    const prev = oauthUsers.get(me.id) || {};
    const user = {
      ...prev,
      id: me.id,
      name: me.global_name || me.username || 'Discord user',
      tag: me.username || '',
      avatarUrl,
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token || prev.refreshToken || '',
      expiresAt: Date.now() + (Number(tok.expires_in) || 604800) * 1000,
      scope: tok.scope || OAUTH_SCOPES
    };
    oauthUsers.set(me.id, user);
    const sid = crypto.randomBytes(32).toString('hex');
    oauthSessions.set(sid, { userId: me.id, createdAt: Date.now() });
    setCookie(res, OAUTH_COOKIE, sid, OAUTH_SESSION_DAYS * 86400);
    for (const [uid] of oauthUsers) if (oauthSessions.get(sid)?.userId === uid) kickedUsers.delete(uid);
    req.headers.cookie = `${OAUTH_COOKIE}=${sid}`;
    rememberOAuth(req, res);

    const entry = getOrCreateSession(`oauth:${me.id}`);
    initOAuthEntry(entry, user);
    saveOAuthStore();
    return res.redirect('/dashboard');
  } catch (e) {
    return fail(e && e.rateLimited ? 'ratelimit' : 'exchange');
  }
});

app.get('/logout', async (req, res) => {
  const user = oauthUserFromReq(req);
  if (user) {
    const entry = getOrCreateSession(`oauth:${user.id}`);
    await oauthLogout(entry, res);
  } else {
    setCookie(res, OAUTH_COOKIE, '', 0);
  }
  return res.redirect('/login');
});

let startupRestorePromise = Promise.resolve();

app.get('/status', async (req, res) => {
  await Promise.race([startupRestorePromise, delayUnref(5000)]).catch(() => {});
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);

  res.json({
    sessionId: sid,
    session: entry.info,
    activeRPC: entry.activeRPC,
    activeSlots: entry.slots,
    rotation: entry.rotation || null
  });
});

app.post('/connect-token', async (req, res) => {
  await Promise.race([startupRestorePromise, delayUnref(500)]).catch(() => {});
  if ((kickedSessions.get(getSessionId(req)) || 0) > Date.now()) {
    return res.status(403).json({ error: 'An admin logged you out. Try again in 10 minutes.' });
  }
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  if (entry.mode === 'oauth') return res.status(400).json({ error: 'You are logged in with Discord. Log out first if you want to use a token.' });
  const token = cleanToken(req.body?.token);

  if (!token) {
    return res.status(400).json({ error: 'Please paste your Discord token first.' });
  }

  // Fallback: if this session is already live (e.g. restored from tokens.enc at boot), don't destroy/restart the running RPC
  if (entry.info?.connected && entry.client && entry.token === token) {
    setCookie(res, 'nx_token_sid', sid, OAUTH_SESSION_DAYS * 86400);
    return res.json({
      success: true,
      sessionId: sid,
      session: entry.info,
      activeRPC: entry.activeRPC,
      activeSlots: entry.slots
    });
  }

  try {
    const info = await loginSessionWithToken(entry, token);
    setCookie(res, 'nx_token_sid', sid, OAUTH_SESSION_DAYS * 86400);
    res.json({
      success: true,
      sessionId: sid,
      session: info,
      activeRPC: entry.activeRPC,
      activeSlots: entry.slots
    });
  } catch (err) {
    const msg = String(err?.message || 'Could not connect with that token.');
    const isInvalid = /invalid or expired|token/i.test(msg) && !/gateway|timed out/i.test(msg);
    res.status(isInvalid ? 401 : 502).json({ error: msg });
  }
});

app.post('/disconnect', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  if (entry.mode === 'oauth') { await oauthLogout(entry, res); return res.json({ success: true, session: defaultInfo() }); }

  if (entry.keepAliveTimer) clearInterval(entry.keepAliveTimer);
  if (entry.loopTimer) { clearTimeout(entry.loopTimer); entry.loopTimer = null; }
  await stopGameActivitySession(entry).catch(() => {});
  if (entry.client) {
    try {
      entry.client.removeAllListeners();
      entry.client.destroy();
    } catch (e) {}
    entry.client = null;
  }

  stopRotation(entry);
  entry.token = null;
  entry.activeRPC = null;
  entry.slots = { game: null, media: null };
  entry.info = defaultInfo();
  setCookie(res, 'nx_token_sid', '', 0);
  saveTokenStoreNow();
  res.json({ success: true });
});

app.post('/api/rotation/start', async (req, res) => {
  const entry = getOrCreateSession(getSessionId(req));
  if (!entry.info.connected || !entry.client) {
    return res.status(400).json({ error: 'Connect your account first.' });
  }
  const payloads = Array.isArray(req.body?.payloads) ? req.body.payloads : [];
  const minutes = Number(req.body?.everyMinutes);
  const everyMs = Math.min(6 * 3600 * 1000, Math.max(30 * 1000, (isFinite(minutes) ? minutes : 2) * 60 * 1000));
  try {
    await startRotation(entry, payloads, everyMs);
    return res.json({ success: true, session: entry.info, activeSlots: entry.slots, rotation: entry.rotation });
  } catch (err) {
    return res.status(400).json({ error: err.message || 'Could not start rotation.' });
  }
});

app.post('/api/rotation/stop', (req, res) => {
  const entry = getOrCreateSession(getSessionId(req));
  stopRotation(entry);
  res.json({ success: true });
});

// Fire-and-forget: the page calls this when an image/song is picked so the later Start/Broadcast is instant
app.post('/api/prewarm-image', (req, res) => {
  res.json({ ok: true });
  (async () => {
    try {
      const entry = getOrCreateSession(getSessionId(req));
      if (!entry.client || !entry.info.connected) return;
      const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
      const appleUrl = typeof req.body?.appleUrl === 'string' ? req.body.appleUrl.trim() : '';
      const appleTrackId = String(req.body?.appleTrackId || '').replace(/\D/g, '').slice(0, 14);
      if (/^https?:\/\//i.test(url) && url.length < 2000 && entry.mode !== 'oauth') {
        const appId = (entry.activeRPC && entry.activeRPC.appId) || '463151177836658699';
        await resolveExternalImage(entry.client, appId, url, entry.token);
      }
      const hint = req.body?.hint && typeof req.body.hint === 'object'
        ? { title: clipText(req.body.hint.title, 150), artist: clipText(req.body.hint.artist, 150), durationSec: Number(req.body.hint.durationSec) || 0 }
        : {};
      if ((appleUrl && appleUrl.length < 2000) || appleTrackId || hint.title) await lookupSpotifyTrack(appleUrl, appleTrackId, hint);
    } catch (e) {}
  })();
});

// Quick health check for "my RPC isn't visible": is activity sharing on, what status is sent
app.get('/api/diagnose', async (req, res) => {
  const entry = getOrCreateSession(getSessionId(req));
  if (!entry.info.connected) return res.status(400).json({ error: 'Connect your account first.' });
  const sharing = await ensureActivitySharing(entry);
  entry.info.activitySharing = sharing;
  res.json({
    connected: true,
    activitySharing: sharing,
    liveActivities: liveSlots(entry).map(([slot, p]) => ({ slot, name: p.name, type: p.activityType })),
    status: (entry.slots[entry.lastSlot] && entry.slots[entry.lastSlot].statusType) || 'online',
    lastImageProblem: assetDiag.last || '',
    installationIdReady: Boolean(entry.installationId),
    gameSessionActive: Boolean(entry.gameSession),
    gameSessionAppId: entry.gameSession?.appId || null,
    lastGameActivityStatus: entry.lastGameActivityStatus || null,
    lastScienceStatus: entry.lastScienceStatus || null
  });
});

// Shows the exact activity object last built for this session (to check buttons/images are included)
app.get('/api/debug-activity', (req, res) => {
  const entry = getOrCreateSession(getSessionId(req));
  res.json({ activity: entry.lastActivity || null, activities: entry.lastActivityBySlot || {} });
});


app.get('/assets/valorant-rpc.png', (req, res) => {
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(VALORANT_RPC_LOGO_BUF);
});

app.get('/api/dynamic-game-presets', (req, res) => {
  const name = String(req.query.name || '').trim();
  const presets = getDynamicPresetsForGame(name).map(p => {
    const sample = { name, dynamicAbout: true, dynamicPreset: p.id };
    initDynamicGamePayload(sample);
    return {
      id: p.id,
      label: p.label,
      live: Boolean(p.live),
      maps: Array.isArray(p.maps) ? p.maps : [],
      details: sample.details || '',
      state: sample.state || '',
      partySize: sample.partySize || '',
      partyMax: sample.partyMax || ''
    };
  });
  res.json({ presets });
});

app.post('/set-rpc', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);

  if (!entry.info.connected || !entry.client) {
    return res.status(400).json({ error: 'Connect your account first.' });
  }

  let payload = req.body && typeof req.body === 'object' ? req.body : {};
  if (payload.media && payload.media.kind) payload = buildMediaPayload(payload); // streaming apps: built here
  if (!payload.name || !String(payload.name).trim()) {
    return res.status(400).json({ error: 'Give your activity a name first.' });
  }

  try {
    const prevDevice = entry.device || 'desktop';
    // older page (no Activity Platform field): the Device picked is used as the platform the game shows on
    if (!payload.platform && payload.device && payload.device !== 'auto') payload.platform = payload.device === 'vr' ? 'meta_quest' : payload.device;
    payload.device = prevDevice; // the connection stays as it is; the game's device is the Activity Platform
    const nextDevice = payload.device;
    const slot = payload.slot === 'media' ? 'media' : 'game';
    payload.slot = slot;
    if (slot === 'game') { try { await resolveGameApp(payload); } catch (e) {} }
    if (slot === 'game' && payload.dynamicAbout) {
      if (String(payload.partySize || '').trim()) payload._userSetParty = true;
      initDynamicGamePayload(payload);
    }
    if (slot === 'game' && !payload._fromRotation) stopRotation(entry); // a manual choice overrides rotation
    const prevRpc = entry.slots[slot];
    const sameActivity = prevRpc && prevRpc.name && payload.name &&
      prevRpc.name.trim().toLowerCase() === payload.name.trim().toLowerCase() &&
      prevRpc.timestampMode === payload.timestampMode &&
      (payload.timestampMode !== 'progress' || (
        String(prevRpc.details || '') === String(payload.details || '') &&
        Number(prevRpc.durationSec) === Number(payload.durationSec) &&
        Number(prevRpc.elapsedSec || 0) === Number(payload.elapsedSec || 0)
      ));
    if (sameActivity && !payload.restart && prevRpc._anchoredStart && !payload._anchoredStart) {
      payload._anchoredStart = prevRpc._anchoredStart;
    }
    delete payload.restart;
    delete payload._anchoredEnd;
    entry.device = nextDevice;
    if (entry.mode === 'oauth') { // Discord login: one activity at a time
      if (slot === 'media') stopRotation(entry);
      entry.slots[slot === 'game' ? 'media' : 'game'] = null;
    }
    entry.slots[slot] = payload;
    entry.lastSlot = slot;
    refreshPrimary(entry);

    let syncResult = { imageWarnings: {} };
    if (nextDevice !== prevDevice && entry.token) {
      await loginSessionWithToken(entry, entry.token, 1, nextDevice);
    } else {
      syncResult = await syncFullDiscordPresence(entry, { focusSlot: slot });
    }
    if (slot === 'game' && payload.dynamicAbout) {
      startDynamicGameLoop(entry, entry.slots.game);
    }

    saveTokenStoreNow();
    return res.json({
      success: true,
      session: entry.info,
      activeRPC: entry.activeRPC,
      activeSlots: entry.slots,
      imageWarnings: syncResult.imageWarnings || {},
      spotifyNative: Boolean(syncResult.spotifyNative),
      spotifyMatched: Boolean(syncResult.spotifyMatched),
      imagePending: Boolean(syncResult.imagePending)
    });
  } catch (err) {
    if (err && err.authExpired) return res.status(401).json({ error: err.message, authExpired: true });
    return res.status(500).json({ error: err.message || 'Could not update your status. Try again.' });
  }
});

async function forceClearActivityOnClient(entry) {
  if (entry.mode === 'oauth') return oauthClearAll(entry);
  if (!entry?.slots?.game) stopGameActivitySession(entry).catch(() => {});
  if (!entry || !entry.client) return;
  const statusVal = (entry.customStatus && entry.customStatus.statusType) || 'online';
  const activities = [];
  if (entry.customStatus && (entry.customStatus.text || entry.customStatus.emoji)) {
    const customAct = {
      name: 'Custom Status',
      type: 4,
      state: (entry.customStatus.text || '').trim().slice(0, 128) || undefined
    };
    if (entry.customStatus.emojiId) {
      customAct.emoji = {
        id: entry.customStatus.emojiId,
        name: entry.customStatus.emoji || 'emoji',
        animated: Boolean(entry.customStatus.emojiAnimated)
      };
    } else if (entry.customStatus.emoji && entry.customStatus.emoji.trim()) {
      customAct.emoji = { name: entry.customStatus.emoji.trim() };
    }
    activities.push(customAct);
  }
  try { entry.client.user.setActivity(null); } catch (e) {}
  try {
    entry.client.user.setPresence({ status: statusVal, activities });
  } catch (e) {}
  try {
    if (entry.client.ws && entry.client.ws.shards) {
      entry.client.ws.shards.forEach(shard => {
        try {
          if (shard && typeof shard.send === 'function') {
            shard.send({
              op: 3,
              d: {
                since: statusVal === 'idle' ? Date.now() : null,
                activities,
                status: statusVal,
                afk: statusVal === 'idle'
              }
            });
          }
        } catch (e) {}
      });
    }
  } catch (e) {}
}

app.post('/clear-rpc', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);

  // Optional { slot: 'game' | 'media' } stops just one activity; no slot stops everything
  const only = req.body && (req.body.slot === 'game' || req.body.slot === 'media') ? req.body.slot : null;
  if (only) entry.slots[only] = null;
  else entry.slots = { game: null, media: null };
  if (!only || only === 'game') { stopRotation(entry); stopDynamicGame(entry); }
  if (!only || only === 'media') {
    if (entry.loopTimer) { clearTimeout(entry.loopTimer); entry.loopTimer = null; }
  }
  refreshPrimary(entry);

  if (entry.info.connected && entry.client) {
    if (liveSlots(entry).length > 0) {
      await syncFullDiscordPresence(entry).catch(() => {}); // the other activity stays live
    } else {
      entry.info.activeGame = null;
      entry.info.activeDetails = null;
      entry.info.activeSlots = { game: null, media: null };
      await forceClearActivityOnClient(entry);
      await new Promise(r => setTimeout(r, 120));
      await forceClearActivityOnClient(entry);
    }
  } else {
    entry.info.activeGame = null;
    entry.info.activeDetails = null;
  }

  saveTokenStore();
  res.json({
    success: true,
    session: entry.info,
    activeSlots: entry.slots
  });
});

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Image file is too large. Keep it under 12 MB.' });
  }
  if (!res.headersSent) {
    return res.status(500).json({ error: 'Something went wrong on the server.' });
  }
  return next();
});

process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection:', err?.message || err);
});
process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err?.message || err);
});

const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => console.log(`Project RPC running 24/7 on port ${PORT}`));
server.keepAliveTimeout = 65 * 1000; // longer than most proxies' idle timeout (avoids random 502s)
server.headersTimeout = 66 * 1000;
server.requestTimeout = 60 * 1000;

// Bring both Token and Discord OAuth presences back after a crash/restart from the exact timestamp they stopped
startupRestorePromise = new Promise(resolve => setTimeout(resolve, 300)).then(async () => {
  const savedTokens = loadTokenStore();
  for (const saved of savedTokens) {
    try {
      if (!saved || !saved.sid || !saved.token) continue;
      const entry = getOrCreateSession(saved.sid);
      if (entry.info?.connected) continue;
      if (saved.installationId) entry.installationId = saved.installationId;
      entry.slots = { game: saved.slots?.game || null, media: saved.slots?.media || null };
      if (saved.customStatus) entry.customStatus = saved.customStatus;
      if (saved.afkConfig) entry.afkConfig = saved.afkConfig;
      refreshPrimary(entry);
      await loginSessionWithToken(entry, saved.token, 1, saved.device || 'desktop');
      if (entry.slots?.game?.dynamicAbout) {
        initDynamicGamePayload(entry.slots.game);
        startDynamicGameLoop(entry, entry.slots.game);
      }
      if (saved.rotation && Array.isArray(saved.rotation.payloads) && saved.rotation.payloads.length >= 2) {
        await startRotation(entry, saved.rotation.payloads, saved.rotation.everyMs || 120000).catch(() => {});
      }
      if (saved.schedule && (saved.schedule.start || saved.schedule.stop)) {
        entry.schedule = saved.schedule;
        const now = Date.now();
        if (entry.schedule.start && entry.schedule.start > now) armSchedule(entry, 'start', entry.schedule.start);
        if (entry.schedule.stop && entry.schedule.stop > now) armSchedule(entry, 'stop', entry.schedule.stop);
      }
      await sleep(1200);
    } catch (e) {}
  }
  for (const user of oauthUsers.values()) {
    try {
      if (!user.slots || !(user.slots.game || user.slots.media)) continue;
      const entry = getOrCreateSession(`oauth:${user.id}`);
      initOAuthEntry(entry, user);
      entry.slots = { game: user.slots.game || null, media: user.slots.media || null };
      refreshPrimary(entry);
      await syncOAuthPresence(entry);
      await sleep(400);
    } catch (e) {}
  }
});

// Clean shutdown on redeploy/restart
function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  saveOAuthStoreNow();
  saveTokenStoreNow();
  for (const entry of userSessions.values()) {
    try { stopGameActivitySession(entry).catch(() => {}); } catch (e) {}
    try { if (entry.client) entry.client.destroy(); } catch (e) {}
  }
  server.close(() => process.exit(0));
  const t = setTimeout(() => process.exit(0), 4000);
  if (t.unref) t.unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Memory guard: monitor both V8 heapUsed and RSS every 15s to prevent exit code 134 (heap OOM)
const MEMORY_SOFT_LIMIT_MB = parseInt(process.env.MEMORY_SOFT_LIMIT_MB || '185', 10);
const HEAP_SOFT_LIMIT_MB = parseInt(process.env.HEAP_SOFT_LIMIT_MB || '150', 10);
const memGuard = setInterval(() => {
  const mu = process.memoryUsage();
  const rssMb = mu.rss / 1048576;
  const heapMb = mu.heapUsed / 1048576;
  if (rssMb < MEMORY_SOFT_LIMIT_MB && heapMb < HEAP_SOFT_LIMIT_MB) return;
  console.warn(`Memory high (RSS ${Math.round(rssMb)} MB, Heap ${Math.round(heapMb)} MB): trimming caches`);
  hostedMemoryImages.clear();
  spotifyTrackCache.clear();
  externalAssetCache.clear();
  catalogCache.clear();
  appInfoCache.clear();
  showEpisodeCache.clear();
  albumCoverCache.clear();
  oauthAssetFailCache.clear();
  const now = Date.now();
  for (const [sid, entry] of userSessions.entries()) {
    if (entry.afkCooldowns && entry.afkCooldowns.size > 50) entry.afkCooldowns.clear();
    if (!entry.info?.connected && !entry.token && now - entry.lastSeen > 15 * 60 * 1000) {
      userSessions.delete(sid);
    }
  }
  if (typeof global.gc === 'function') { try { global.gc(); } catch (e) {} }
}, 15 * 1000);
if (memGuard.unref) memGuard.unref();
