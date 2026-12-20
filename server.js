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
const gameDistributorById = new Map();
const NATIVE_GAME_META_BY_ID = {
  '700136079562375210': { exe: 'VALORANT-Win64-Shipping.exe', path: 'valorant/live/shootergame/binaries/win64/valorant-win64-shipping.exe', distributor: 'riot' },
  '700136079567675434': { exe: 'VALORANT-Win64-Shipping.exe', path: 'valorant/live/shootergame/binaries/win64/valorant-win64-shipping.exe', distributor: 'riot' },
  '363445589247131668': { exe: 'RobloxPlayerBeta.exe', path: 'roblox/robloxplayerbeta.exe', distributor: 'roblox' },
  '1402418696150917221': { exe: 'javaw.exe', path: 'minecraft/runtime/java-runtime-delta/windows-x64/java-runtime-delta/bin/javaw.exe', distributor: null },
  '356875570916753438': { exe: 'javaw.exe', path: 'minecraft/javaw.exe', distributor: null },
  '432980957394370572': { exe: 'FortniteClient-Win64-Shipping.exe', path: 'fortnite/fortnitegame/binaries/win64/fortniteclient-win64-shipping.exe', distributor: 'epic' },
  '356869127241072640': { exe: 'League of Legends.exe', path: 'league of legends/game/league of legends.exe', distributor: 'riot' },
  '356875221078245376': { exe: 'cs2.exe', path: 'counter-strike global offensive/game/bin/win64/cs2.exe', distributor: 'steam' },
  '382624125287399424': { exe: 'GTA5.exe', path: 'grand theft auto v/gta5.exe', distributor: 'rockstar' },
  '543554275856580628': { exe: 'r5apex.exe', path: 'apex legends/r5apex.exe', distributor: 'steam' },
  '379286085710381056': { exe: 'RocketLeague.exe', path: 'rocketleague/binaries/win64/rocketleague.exe', distributor: 'epic' },
  '356877880938070016': { exe: 'Overwatch.exe', path: 'overwatch/_retail_/overwatch.exe', distributor: 'battlenet' },
  '762434991303950386': { exe: 'GenshinImpact.exe', path: 'genshin impact/genshin impact game/genshinimpact.exe', distributor: null },
  '356868127080464385': { exe: 'RainbowSix.exe', path: "tom clancy's rainbow six siege/rainbowsix.exe", distributor: 'uplay' },
  '473539850735812609': { exe: 'RustClient.exe', path: 'rust/rustclient.exe', distributor: 'steam' },
  '401518684763586560': { exe: 'DeadByDaylight-Win64-Shipping.exe', path: 'dead by daylight/deadbydaylight/binaries/win64/deadbydaylight-win64-shipping.exe', distributor: 'steam' },
  '940797845929492480': { exe: 'eldenring.exe', path: 'elden ring/game/eldenring.exe', distributor: 'steam' },
  '356877576536326144': { exe: 'cod.exe', path: 'call of duty/_retail_/cod.exe', distributor: 'battlenet' },
  '406635847812284416': { exe: 'TslGame.exe', path: 'pubg/tslgame/binaries/win64/tslgame.exe', distributor: 'steam' },
  '1252931523011346432': { exe: 'Marvel-Win64-Shipping.exe', path: 'marvelrivals/marvelgame/binaries/win64/marvel-win64-shipping.exe', distributor: 'steam' },
  '477175586805252107': { exe: 'Among Us.exe', path: 'among us/among us.exe', distributor: 'steam' },
  '758405626142818345': { exe: 'Phasmophobia.exe', path: 'phasmophobia/phasmophobia.exe', distributor: 'steam' },
  '1165359985319432222': { exe: 'Lethal Company.exe', path: 'lethal company/lethal company.exe', distributor: 'steam' },
  '356876176465297409': { exe: 'EscapeFromTarkov.exe', path: 'eft/escapefromtarkov.exe', distributor: null },
  '1065772933262598224': { exe: 'Discovery.exe', path: 'the finals/discovery/binaries/win64/discovery.exe', distributor: 'steam' },
  '356875597211074561': { exe: 'tf_win64.exe', path: 'team fortress 2/tf_win64.exe', distributor: 'steam' },
  '356875595655053312': { exe: 'gmod.exe', path: 'garrysmod/bin/win64/gmod.exe', distributor: 'steam' },
  '1085051672585658368': { exe: 'StarRail.exe', path: 'star rail/games/starrail.exe', distributor: null },
  '1223202635609968640': { exe: 'Client-Win64-Shipping.exe', path: 'wuthering waves/wuthering waves game/client/binaries/win64/client-win64-shipping.exe', distributor: null },
  '1243832866134790174': { exe: 'ZenlessZoneZero.exe', path: 'zenlesszonezero game/zenlesszonezero.exe', distributor: null },
  '356875570916753408': { exe: 'dota2.exe', path: 'dota 2 beta/game/bin/win64/dota2.exe', distributor: 'steam' },
  '510924889962250250': { exe: 'RDR2.exe', path: 'red dead redemption 2/rdr2.exe', distributor: 'rockstar' },
  '356876600409718784': { exe: 'Terraria.exe', path: 'terraria/terraria.exe', distributor: 'steam' },
  '367827983903490050': { exe: 'osu!.exe', path: 'osu!/osu!.exe', distributor: null },
  '735948270778679307': { exe: 'FallGuys_client_game.exe', path: 'fall guys/fallguys_client_game.exe', distributor: 'epic' },
  '356877333262663681': { exe: 'GeometryDash.exe', path: 'geometry dash/geometrydash.exe', distributor: 'steam' },
  '356875225675218944': { exe: 'Wow.exe', path: 'world of warcraft/_retail_/wow.exe', distributor: 'battlenet' },
  '1197082940933345290': { exe: 'Palworld-Win64-Shipping.exe', path: 'palworld/pal/binaries/win64/palworld-win64-shipping.exe', distributor: 'steam' },
  '1205131482047189022': { exe: 'helldivers2.exe', path: 'helldivers 2/bin/helldivers2.exe', distributor: 'steam' },
  '597101906502860810': { exe: 'Cyberpunk2077.exe', path: 'cyberpunk 2077/bin/x64/cyberpunk2077.exe', distributor: 'steam' },
  '613726925224816640': { exe: 'bg3_dx11.exe', path: 'baldurs gate 3/bin/bg3_dx11.exe', distributor: 'steam' },
  '429380259676422144': { exe: 'SoTGame.exe', path: 'sea of thieves/athena/binaries/win64/sotgame.exe', distributor: 'steam' },
  '401518684763586561': { exe: 'hollow_knight.exe', path: 'hollow knight/hollow_knight.exe', distributor: 'steam' },
  '356876246707339264': { exe: 'Stardew Valley.exe', path: 'stardew valley/stardew valley.exe', distributor: 'steam' },
  '356876870215761920': { exe: 'Warframe.x64.exe', path: 'warframe/warframe.x64.exe', distributor: 'steam' },
  '530196305138450442': { exe: 'destiny2.exe', path: 'destiny 2/destiny2.exe', distributor: 'steam' },
  '884502057253654528': { exe: 'HaloInfinite.exe', path: 'halo infinite/haloinfinite.exe', distributor: 'steam' },
  '356875596246450177': { exe: 'left4dead2.exe', path: 'left 4 dead 2/left4dead2.exe', distributor: 'steam' },
  '356875942901481472': { exe: 'payday2_win32_release.exe', path: 'payday 2/payday2_win32_release.exe', distributor: 'steam' },
  '427180403755253760': { exe: 'FSD-Win64-Shipping.exe', path: 'deep rock galactic/fsd/binaries/win64/fsd-win64-shipping.exe', distributor: 'steam' },
  '1154166451633725440': { exe: 'FC26.exe', path: 'ea sports fc 26/fc26.exe', distributor: 'ea' },
  '1076258367709225020': { exe: 'StreetFighter6.exe', path: 'street fighter 6/streetfighter6.exe', distributor: 'steam' },
  '1145764733071528006': { exe: 'Polaris-Win64-Shipping.exe', path: 'tekken 8/polaris/binaries/win64/polaris-win64-shipping.exe', distributor: 'steam' },
  '400083721862348800': { exe: 'VRChat.exe', path: 'vrchat/vrchat.exe', distributor: 'steam' },
  '463151177836658699': { exe: 'Spotify.exe', path: 'spotify/spotify.exe', distributor: null },
  '926541425682829352': { exe: 'Netflix.exe', path: 'netflix/netflix.exe', distributor: null },
  '765315211329994762': { exe: 'Crunchyroll.exe', path: 'crunchyroll/crunchyroll.exe', distributor: null },
  '802958789555781663': { exe: 'Crunchyroll.exe', path: 'crunchyroll/crunchyroll.exe', distributor: null },
  '463097721130188830': { exe: 'YouTube.exe', path: 'youtube/youtube.exe', distributor: null }
};
function resolveNativeGameMeta(appId, gameName, payload) {
  const id = String(appId || '').trim();
  const known = NATIVE_GAME_META_BY_ID[id];
  const fallbackExe = (String(gameName || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'game') + '.exe';
  const detectedPath = gameExeById.get(id) || (payload && payload._exePath) || '';
  const exePath = String(detectedPath || (known && (known.path || known.exe)) || fallbackExe).slice(0, 128);
  const exeName = String((known && known.exe) || exePath.split(/[\/]/).pop() || fallbackExe).slice(0, 128);
  const distributor = (known && known.distributor) || gameDistributorById.get(id) || null;
  return { exePath, exeName, distributor };
}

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
      slots: { game: null, media: null, slot3: null, slot4: null, slot5: null },
      lastSlot: 'game',
      gameSession: null,
      customStatus: null,
      customStatusRotator: null,
      afkConfig: { enabled: false, message: "I'm away right now, I'll reply soon!" },
      afkCooldowns: new Map(),
      device: 'desktop',
      installationId: null,
      installationFetchedAt: 0,
      analyticsToken: null,
      scienceSeq: 0,
      clientLaunchId: crypto.randomUUID(),
      launchSignature: crypto.randomUUID(),
      heartbeatSessionId: crypto.randomUUID(),
      badgeFarmer: null,
      questCompleter: null,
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
        entry.slots = {
          game: user.slots.game || null,
          media: user.slots.media || null,
          slot3: user.slots.slot3 || null,
          slot4: user.slots.slot4 || null,
          slot5: user.slots.slot5 || null
        };
        refreshPrimary(entry);
        if (entry.slots.game && entry.slots.game.dynamicAbout) {
          startDynamicGameLoop(entry, entry.slots.game);
        }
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
  if (typeof sharp.concurrency === 'function') sharp.concurrency(1);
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
    const child = spawnChild(process.execPath, ['--max-old-space-size=96', '--optimize-for-size', '-e', SHARP_WORKER_CODE, op, JSON.stringify(opts)], {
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
  const base = publicBaseUrl || (typeof PUBLIC_URL === 'string' ? PUBLIC_URL : '');
  if (!base || buffer.length > MAX_IMAGE_BYTES) return '';
  const usedBytes = () => { let n = 0; for (const v of hostedMemoryImages.values()) n += v.buffer.length; return n; };
  while (hostedMemoryImages.size >= MAX_HOSTED_IMAGES ||
         (hostedMemoryImages.size > 0 && usedBytes() + buffer.length > MAX_HOSTED_BYTES)) {
    const oldest = hostedMemoryImages.keys().next().value;
    hostedMemoryImages.delete(oldest);
  }
  const key = `${crypto.randomBytes(8).toString('hex')}.${extFromMime(mime)}`;
  hostedMemoryImages.set(key, { buffer, mime, createdAt: Date.now() });
  return `${base}/i/${key}`;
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
    uguu: async () => {
      const r = await fetchWithTimeout('https://uguu.se/upload', {
        method: 'POST',
        headers: { 'User-Agent': BROWSER_UA },
        body: makeForm({}, buffer, mime, filename, 'files[]')
      }, 5000);
      const j = await r.json().catch(() => null);
      const u = j && j.success && Array.isArray(j.files) && j.files[0]?.url ? String(j.files[0].url).trim() : '';
      if (!r.ok || !u || !okUrl(u)) throw new Error('uguu');
      return u;
    },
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
    tmpfiles: async () => {
      const r = await fetchWithTimeout('https://tmpfiles.org/api/v1/upload', {
        method: 'POST',
        headers: { 'User-Agent': BROWSER_UA },
        body: makeForm({}, buffer, mime, filename, 'file')
      }, 5000);
      const j = await r.json().catch(() => null);
      const raw = j && j.status === 'success' && j.data?.url ? String(j.data.url).trim() : '';
      if (!r.ok || !raw || !okUrl(raw)) throw new Error('tmpfiles');
      return raw.replace(/^https?:\/\/tmpfiles\.org\/(?!dl\/)/i, 'https://tmpfiles.org/dl/');
    },
    pomf2: async () => {
      const r = await fetchWithTimeout('https://pomf2.lain.la/upload.php', {
        method: 'POST',
        headers: { 'User-Agent': BROWSER_UA },
        body: makeForm({}, buffer, mime, filename, 'files[]')
      }, 5000);
      const j = await r.json().catch(() => null);
      const u = j && j.success && Array.isArray(j.files) && j.files[0]?.url ? String(j.files[0].url).trim() : '';
      if (!r.ok || !u || !okUrl(u)) throw new Error('pomf2');
      return u;
    },
    freeimage: async () => {
      const body = new URLSearchParams({
        key: '6d207e02198a847aa98d0a2a901485a5', action: 'upload', source: b64(), format: 'json'
      });
      const r = await fetchWithTimeout('https://freeimage.host/api/1/upload', { method: 'POST', body }, 5000);
      const j = await r.json().catch(() => null);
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
        headers: { 'User-Agent': 'ProjectNexus/2.7 (image host client)' },
        body: makeForm({}, buffer, mime, filename, 'file')
      }, 5000);
      const t = (await r.text()).trim();
      if (!r.ok || !okUrl(t)) throw new Error('0x0');
      return t;
    }
  };

  // Race the hosts; fast permanent/reliable hosts start immediately, backups stagger in quickly if needed.
  const order = (Array.isArray(names) && names.length ? names : ['catbox', 'freeimage', 'uguu', 'litterbox', 'x0']).filter(n => hosts[n]);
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

/* ---------- Optional Discord Bot Storage-Channel Uploader + Auto-Renew ---------- */
function getDiscordUploadChannelId() {
  const raw = String(process.env.DISCORD_UPLOAD_CHANNEL_ID || '1584219016183025735').trim();
  const ids = raw.match(/\d{15,22}/g);
  return ids ? ids[ids.length - 1] : '';
}
const DISCORD_UPLOAD_CHANNEL_ID = getDiscordUploadChannelId();
let lastDiscordUploadError = '';
const discordAttachmentMeta = new Map(); // normalizedKey (channelId/attachmentId or url) -> { messageId, channelId, url, expiresAt }

function parseDiscordExpiryMs(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const ex = u.searchParams.get('ex');
    if (ex && /^[0-9a-f]+$/i.test(ex)) return parseInt(ex, 16) * 1000;
  } catch (e) {}
  return Date.now() + 20 * 3600 * 1000;
}

function discordAttachmentKey(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.hostname === 'cdn.discordapp.com' || u.hostname === 'media.discordapp.net') {
      const p = u.pathname.replace(/^\/+/, '');
      if (/^(ephemeral-)?attachments\//.test(p)) return p;
    }
  } catch (e) {}
  return String(rawUrl || '');
}

async function uploadBufferToDiscordChannel(buffer, mime) {
  const botToken = String(process.env.DISCORD_BOT_TOKEN || '').trim().replace(/^Bot\s+/i, '');
  const chanId = getDiscordUploadChannelId();
  if (!botToken) { lastDiscordUploadError = 'Missing DISCORD_BOT_TOKEN env var'; return ''; }
  if (!chanId) { lastDiscordUploadError = 'Missing or invalid DISCORD_UPLOAD_CHANNEL_ID env var'; return ''; }
  if (!buffer || !buffer.length) { lastDiscordUploadError = 'Empty image buffer'; return ''; }
  if (buffer.length > MAX_IMAGE_BYTES) { lastDiscordUploadError = 'File exceeds 8 MB limit'; return ''; }
  try {
    const filename = `nexus_${Date.now()}.${extFromMime(mime)}`;
    const form = new FormData();
    form.append('payload_json', JSON.stringify({ attachments: [{ id: 0, filename }] }));
    form.append('files[0]', new Blob([buffer], { type: mime }), filename);
    const r = await fetchWithTimeout(`https://discord.com/api/v10/channels/${chanId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bot ${botToken}`,
        'User-Agent': OAUTH_UA || 'DiscordBot (https://discord.com, 1.0)'
      },
      body: form
    }, 12000);
    if (!r.ok) {
      const txt = await r.text().catch(() => '');
      lastDiscordUploadError = `Discord HTTP ${r.status}: ${txt.slice(0, 140)}`;
      console.warn('[Discord Upload]', lastDiscordUploadError);
      return '';
    }
    const msg = await r.json().catch(() => null);
    const attUrl = msg && Array.isArray(msg.attachments) && msg.attachments[0]?.url ? String(msg.attachments[0].url).trim() : '';
    if (!attUrl || !msg?.id) {
      lastDiscordUploadError = 'Discord returned no attachment URL';
      console.warn('[Discord Upload]', lastDiscordUploadError);
      return '';
    }
    lastDiscordUploadError = '';
    const key = discordAttachmentKey(attUrl);
    const meta = { messageId: String(msg.id), channelId: chanId, url: attUrl, expiresAt: parseDiscordExpiryMs(attUrl) };
    if (discordAttachmentMeta.size >= 500) discordAttachmentMeta.delete(discordAttachmentMeta.keys().next().value);
    discordAttachmentMeta.set(key, meta);
    console.log('[Discord Upload] OK:', msg.id, filename);
    return attUrl;
  } catch (e) {
    lastDiscordUploadError = String(e && e.message || 'Network error').slice(0, 140);
    console.warn('[Discord Upload]', lastDiscordUploadError);
    return '';
  }
}

async function refreshDiscordAttachmentUrl(meta) {
  const botToken = String(process.env.DISCORD_BOT_TOKEN || '').trim();
  if (!botToken || !meta || !meta.channelId || !meta.messageId) return '';
  try {
    const r = await fetchWithTimeout(`https://discord.com/api/v10/channels/${meta.channelId}/messages/${meta.messageId}`, {
      headers: { Authorization: `Bot ${botToken}` }
    }, 8000);
    if (!r.ok) return '';
    const msg = await r.json().catch(() => null);
    const freshUrl = msg && Array.isArray(msg.attachments) && msg.attachments[0]?.url ? String(msg.attachments[0].url).trim() : '';
    if (!freshUrl) return '';
    meta.url = freshUrl;
    meta.expiresAt = parseDiscordExpiryMs(freshUrl);
    return freshUrl;
  } catch (e) {
    return '';
  }
}

// Periodically renew Discord attachment links that expire within 2 hours and update any running RPC using them
const _discordRenewTimer = setInterval(async () => {
  if (!String(process.env.DISCORD_BOT_TOKEN || '').trim() || !discordAttachmentMeta.size) return;
  const now = Date.now();
  const RENEW_WINDOW = 2 * 3600 * 1000;
  for (const [key, meta] of discordAttachmentMeta.entries()) {
    if (!meta || meta.expiresAt - now > RENEW_WINDOW) continue;
    const oldUrl = meta.url;
    const freshUrl = await refreshDiscordAttachmentUrl(meta);
    if (!freshUrl || freshUrl === oldUrl) continue;
    // Swap old -> fresh URL in every active user session and re-sync live RPCs
    for (const entry of userSessions.values()) {
      if (!entry || !entry.info?.connected || !entry.slots) continue;
      let changed = false;
      for (const sName of SLOT_NAMES) {
        const p = entry.slots[sName];
        if (!p) continue;
        if (p.largeImage && discordAttachmentKey(p.largeImage) === key) { p.largeImage = freshUrl; changed = true; }
        if (p.smallImage && discordAttachmentKey(p.smallImage) === key) { p.smallImage = freshUrl; changed = true; }
      }
      if (changed) {
        syncFullDiscordPresence(entry).catch(() => {});
      }
    }
  }
}, 30 * 60 * 1000);
if (_discordRenewTimer.unref) _discordRenewTimer.unref();

async function uploadDataUrlToPublicHost(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([a-zA-Z0-9.+\/-]*);base64,(.+)$/);
  if (!m) return '';
  const rawBuffer = Buffer.from(m[2], 'base64');
  if (!rawBuffer.length || rawBuffer.length > MAX_UPLOAD_BYTES) return '';
  // Trust the real file bytes, not the declared mime (fixes GIFs mislabeled as png/jpg); odd formats become PNG
  let original = rawBuffer;
  let mime = sniffImageMime(rawBuffer) || (m[1] && m[1].startsWith('image/') ? m[1] : 'image/png');
  try {
    const supported = await toSupportedImage(rawBuffer);
    if (supported && supported.buffer) {
      original = supported.buffer;
      mime = supported.mime || mime;
    }
  } catch (e) {}
  // Big / oversized GIFs are shrunk automatically so Discord can always load them
  let buffer = original;
  try {
    const opt = mime === 'image/gif' ? await optimizeGif(original) : await optimizeStatic(original, mime);
    if (opt && opt.length) buffer = opt;
  } catch (e) {}
  if (buffer.length > MAX_IMAGE_BYTES) {
    if (original.length <= MAX_IMAGE_BYTES) buffer = original;
    else return '';
  }

  // If DISCORD_BOT_TOKEN + DISCORD_UPLOAD_CHANNEL_ID are set, upload directly to Discord CDN (auto-renewed before expiry)
  if (getDiscordUploadChannelId() && String(process.env.DISCORD_BOT_TOKEN || '').trim()) {
    const discordUrl = await uploadBufferToDiscordChannel(buffer, mime);
    if (discordUrl) {
      try { if (typeof global.gc === 'function') global.gc(); } catch (e) {}
      return discordUrl;
    }
  }
  const hosted = await Promise.race([
    uploadBufferToPublicHost(buffer, mime),
    sleep(2500).then(() => '')
  ]);
  const out = hosted || selfHostBuffer(buffer, mime);
  try { if (typeof global.gc === 'function') global.gc(); } catch (e) {}
  return out;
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
  if (directMp && (!/^mp:(ephemeral-)?attachments\//.test(directMp) || discordAttachmentMeta.has(discordAttachmentKey(target)))) return directMp;

  const cached = externalAssetCache.get(target);
  if (cached && Date.now() - cached.at < ASSET_CACHE_TTL) return cached.path;

  const remember = path => {
    while (externalAssetCache.size >= 400) externalAssetCache.delete(externalAssetCache.keys().next().value);
    externalAssetCache.set(target, { path, at: Date.now() });
    return path;
  };

  // 1) Page links (tenor/giphy/any site) -> real image URL
  let direct = normalizeDiscordCdnUrl(target);
  let directHost = '';
  try { directHost = new URL(direct).hostname; } catch (e) {}
  const isTenorPage = /(^|\.)tenor\.com$/i.test(directHost) && !/\.(gif|png|jpe?g|webp)(\?|$)/i.test(direct);
  const isGiphyPage = /(^|\.)giphy\.com$/i.test(directHost) && /\/gifs?\//i.test(direct);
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
      wsProps: { os: 'Android', browser: 'Discord VR', device: 'Meta Quest' },
      platform: 'meta_quest'
    };
  }
  if (d === 'android' || d === 'mobile') {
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
  if (d === 'embedded' || d === 'console') {
    return {
      wsProps: { os: 'Xbox', browser: 'Discord Embedded', device: 'Xbox' },
      platform: 'embedded'
    };
  }
  if (d === 'ps4' || d === 'ps5' || d === 'playstation') {
    return {
      wsProps: { os: 'PlayStation', browser: 'Discord Embedded', device: d === 'ps4' ? 'PS4' : 'PS5' },
      platform: d === 'ps4' ? 'ps4' : 'ps5'
    };
  }
  if (d === 'xbox') {
    return {
      wsProps: { os: 'Xbox', browser: 'Discord Embedded', device: 'Xbox' },
      platform: 'xbox'
    };
  }
  return {
    wsProps: { os: 'Windows', browser: 'Discord Client', device: '' },
    platform: 'desktop'
  };
}

// a game's own icon: leave it out and let Discord draw the game itself, so its profile can open
const isOwnAppIcon = p => { const img = String(p.largeImage || ''); const aid = String(p.appId || '').trim(); return Boolean(img && (img.includes(`cdn.discordapp.com/app-icons/${aid}/`) || (p.slot !== 'media' && isDiscordId(aid) && aid !== '463151177836658699' && img.includes('cdn.discordapp.com/app-icons/')))); };

async function buildRichPresence(client, payload, fallbackDevice, token = '', opts = {}) {
  const isStreamingReq = String(payload.activityType || '').toUpperCase() === 'STREAMING';
  const defaultAppId = payload.slot === 'media' ? '463151177836658699' : '';
  const rawPayloadAppId = isDiscordId(payload.appId) ? String(payload.appId).trim() : '';
  const cleanPayloadAppId = (rawPayloadAppId === '1575508109617668147') ? '' : rawPayloadAppId;
  const resolvedAppId = cleanPayloadAppId || defaultAppId;
  const imageProxyAppId = resolvedAppId || '1575508109617668147';
  const platform = resolveActivityPlatform(payload, fallbackDevice);
  // a real game (its own Application ID): Discord links the activity to that game's profile
  const isGameApp = payload.slot !== 'media' && isDiscordId(resolvedAppId) && resolvedAppId !== '463151177836658699' && resolvedAppId !== '1575508109617668147';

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
  // Parse native Twitch / YouTube stream URL for STREAMING activity
  let streamUrl = '';
  let streamPlatform = '';
  let streamAssetKey = '';
  if (String(payload.activityType || '').toUpperCase() === 'STREAMING' && payload.streamUrl) {
    try {
      const raw = String(payload.streamUrl).trim();
      const u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
      const host = u.hostname.replace(/^www\./, '').toLowerCase();
      if (host === 'twitch.tv' || host.endsWith('.twitch.tv')) {
        streamUrl = u.href;
        streamPlatform = 'twitch';
        const seg = u.pathname.split('/').filter(Boolean)[0] || '';
        if (seg && /^[a-zA-Z0-9_]{2,32}$/.test(seg)) streamAssetKey = `twitch:${seg.toLowerCase()}`;
      } else if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') {
        streamUrl = u.href;
        streamPlatform = 'youtube';
        let vid = '';
        if (host === 'youtu.be') vid = u.pathname.split('/').filter(Boolean)[0] || '';
        else vid = u.searchParams.get('v') || (u.pathname.match(/\/(?:live|shorts|embed)\/([A-Za-z0-9_-]{6,20})/) || [])[1] || '';
        if (vid && /^[A-Za-z0-9_-]{6,20}$/.test(vid)) streamAssetKey = `youtube:${vid}`;
      }
    } catch (e) {}
  }

  const resolvedActivityName = (String(payload.name || '').trim())
    || (streamPlatform === 'twitch' ? 'Twitch' : streamPlatform === 'youtube' ? 'YouTube' : 'Project Nexus');

  let rpc = null;
  if (spotifyInfo) {
    try { rpc = new SpotifyRPC(client); } catch (e) { rpc = null; spotifyInfo = null; }
  }
  if (!rpc) {
    rpc = new RichPresence(client)
      .setType(payload.activityType || 'PLAYING')
      .setName(resolvedActivityName);
    if ((!streamUrl && isDiscordId(resolvedAppId)) || isGameApp) {
      rpc.setApplicationId(resolvedAppId);
    }
  }

  if (typeof rpc.setPlatform === 'function' && (platform !== 'desktop' || isGameApp)) {
    try { rpc.setPlatform(platform || 'desktop'); } catch (e) {}
  }

  // Native Spotify card: exact Spotify title and "Artist 1, Artist 2" like the real one
  const detailsText = (spotifyInfo && spotifyInfo.title) ? spotifyInfo.title : payload.details;
  const stateText = (spotifyInfo && spotifyInfo.artistNames && spotifyInfo.artistNames.length)
    ? spotifyInfo.artistNames.join(', ')
    : payload.state;
  if (detailsText && String(detailsText).trim()) {
    rpc.setDetails(String(detailsText).trim().slice(0, 128));
  }
  if (stateText && String(stateText).trim()) {
    rpc.setState(String(stateText).trim().slice(0, 128));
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
  const ownIcon = isOwnAppIcon(payload);
  // Send each game's real Discord API app icon via mp:app-icons/... (keeps Valorant's custom logo untouched)
  const rawLarge = ownIcon
    ? (discordCdnToMp(String(payload.largeImage)) || sanitizeImageInput(payload.largeImage))
    : sanitizeImageInput(payload.largeImage);
  const largeInvalid = Boolean(!ownIcon && String(payload.largeImage || '').trim() && !rawLarge);
  const rawSmall = sanitizeImageInput(payload.smallImage);

  const traceLarge = [];
  const traceSmall = [];
  let resolvedLarge = '';
  let resolvedSmall = '';
  let imagePending = false;
  let spotifyCoverId = spotifyInfo ? spotifyInfo.imageId : '';
  if (spotifyInfo && !spotifyCoverId) spotifyCoverId = await findSpotifyAlbumCover(payload.largeText, payload.state);
  if (spotifyInfo && spotifyCoverId) {
    resolvedLarge = `spotify:${spotifyCoverId}`; // real Spotify cover: the Spotify card only shows these
  } else if (streamUrl && streamAssetKey && !rawLarge) {
    resolvedLarge = streamAssetKey;
    if (rawSmall) {
      resolvedSmall = await Promise.race([
        resolveExternalImage(client, imageProxyAppId, rawSmall, token, traceSmall),
        delayUnref(budget || 3500).then(() => '')
      ]).catch(() => '');
    }
  } else {
    const wantSmall = Boolean(rawSmall && !spotifyInfo);
    const pLarge = rawLarge ? resolveExternalImage(client, imageProxyAppId, rawLarge, token, traceLarge) : Promise.resolve('');
    const pSmall = wantSmall ? resolveExternalImage(client, imageProxyAppId, rawSmall, token, traceSmall) : Promise.resolve('');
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
  if (streamUrl) {
    try {
      if (typeof rpc.setURL === 'function') rpc.setURL(streamUrl);
      else rpc.url = streamUrl;
    } catch (e) {}
  }

  // Newer Discord fields (what the member list shows + clickable lines). Best-effort: added to the
  // outgoing activity only if the library lets us extend it, otherwise silently ignored.
  const extra = {};
  if (!spotifyInfo && payload.mediaKind !== 'crunchyroll') extra.id = `nexus_${String(opts.slot || payload.slot || 'game')}`;
  if (platform && ACTIVITY_PLATFORMS.includes(platform)) extra.platform = platform;
  if ((isGameApp || (payload.slot === 'media' && isDiscordId(resolvedAppId))) && !spotifyInfo) {
    extra.application_id = resolvedAppId; // native game / streaming app profile opens when clicked
    const tMap = { PLAYING: 0, STREAMING: 1, LISTENING: 2, WATCHING: 3, COMPETING: 5 };
    extra.type = tMap[String(payload.activityType || 'PLAYING').toUpperCase()] ?? 0;
    extra.name = String(payload.name).trim();
    if (!extra.platform) extra.platform = platform || 'desktop';
    const gwSid = getGatewaySessionId(client);
    if (gwSid) extra.session_id = gwSid;
    if (isGameApp && (hasValidPartySize || cleanPartySecret || payload.dynamicAbout)) {
      extra.flags = (hasValidPartySize || payload.dynamicAbout ? 1 : 0) | (cleanPartySecret ? 2 : 0);
    }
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
  const isCrunchyrollNative = payload.mediaKind === 'crunchyroll';
  if ((Object.keys(extra).length || (streamUrl && !isGameApp) || spotifyInfo || isCrunchyrollNative) && typeof rpc.toJSON === 'function') {
    const baseToJSON = rpc.toJSON.bind(rpc);
    rpc.toJSON = (...args) => {
      const out = { ...baseToJSON(...args), ...extra };
      if (streamUrl && !isGameApp && !activeButtons.length) delete out.application_id;
      if (spotifyInfo) {
        // Enforce complete official Discord Spotify presence payload
        const spUserId = String(client?.user?.id || '').trim() || (out.party && out.party.id ? String(out.party.id).replace(/^spotify:/, '') : '1');
        const spTrackId = spotifyInfo.trackId || out.sync_id || fakeSpotifyId(`${payload.details}|${payload.state}`);
        const gwSid = getGatewaySessionId(client);
        out.id = 'spotify:1';
        out.name = 'Spotify';
        out.type = 2;
        out.flags = 48; // SYNC (16) | PLAY (32)
        out.status_display_type = 1; // state
        out.party = { id: `spotify:${spUserId}` };
        if (spTrackId) out.sync_id = spTrackId;
        if (gwSid) out.session_id = gwSid;
        const spMeta = { ...(out.metadata || {}) };
        if (spotifyInfo.albumId) {
          spMeta.album_id = spotifyInfo.albumId;
          spMeta.context_uri = `spotify:album:${spotifyInfo.albumId}`;
        } else if (spTrackId && !spMeta.context_uri) {
          spMeta.context_uri = `spotify:track:${spTrackId}`;
        }
        if (spotifyInfo.artistIds && spotifyInfo.artistIds.length) {
          spMeta.artist_ids = spotifyInfo.artistIds;
        }
        if (Object.keys(spMeta).length) out.metadata = spMeta;
        if (out.assets) {
          delete out.assets.small_image;
          delete out.assets.small_text;
          if (!out.assets.large_text && payload.largeText && payload.largeText.trim()) {
            out.assets.large_text = payload.largeText.trim().slice(0, 128);
          }
        }
        delete out.buttons;
        delete out.details_url;
        delete out.state_url;
      } else if (isCrunchyrollNative) {
        // Enforce complete official Discord Crunchyroll presence payload
        delete out.id;
        out.name = 'Crunchyroll';
        out.type = 3; // WATCHING
        out.status_display_type = 0; // name ("Watching Crunchyroll")
        if (isDiscordId(resolvedAppId)) out.application_id = resolvedAppId;
        if (payload.largeText && payload.largeText.trim()) {
          out.assets = { ...(out.assets || {}), large_text: payload.largeText.trim().slice(0, 128) };
        }
        if (out.assets) {
          delete out.assets.small_image;
          delete out.assets.small_text;
        }
        delete out.buttons;
      }
      return out;
    };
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
  const headers = { 'User-Agent': 'ProjectNexus/1.0 (discord rpc website)', Accept: 'application/json' };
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
  crunchyroll: { name: 'Crunchyroll', type: 'WATCHING', appId: process.env.APP_ID_CRUNCHYROLL || '765315211329994762', button: 'Watch on Crunchyroll', defaultEnd: 'next' },
  youtube: { name: 'YouTube', type: 'WATCHING', appId: process.env.APP_ID_YOUTUBE || '463097721130188830', button: 'Watch Video', defaultEnd: 'restart' }
};
const NETFLIX_LOGO_URL = 'https://www.google.com/s2/favicons?domain=netflix.com&sz=128';
const CRUNCHYROLL_LOGO_URL = 'https://www.crunchyroll.com/build/assets/img/favicons/apple-touch-icon.png';
const YOUTUBE_LOGO_URL = 'https://www.google.com/s2/favicons?domain=youtube.com&sz=128';
function getCachedDiscordIcon(appId, fallbackUrl) {
  try {
    const hit = typeof appInfoCache !== 'undefined' && appInfoCache.get(String(appId || '').trim());
    if (hit && hit.info && hit.info.icon) return hit.info.icon;
  } catch (e) {}
  return fallbackUrl;
}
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
    const epSeason = Math.max(1, Math.min(parseInt(ep.season, 10) || 1, 200));
    state = item.episodeTitles[epNumber] || `Episode ${epNumber}`;
    hover = `Season ${epSeason}, Episode ${epNumber}`; // this wording is what makes Discord draw the visible "S1E5" line
    duration = item.durationSec || 1440;
    buttons = [];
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
    smallImage: kind === 'netflix' ? getCachedDiscordIcon(MEDIA_CONFIG.netflix.appId, NETFLIX_LOGO_URL) : kind === 'youtube' ? getCachedDiscordIcon(MEDIA_CONFIG.youtube.appId, YOUTUBE_LOGO_URL) : '',
    smallText: kind === 'netflix' ? 'Netflix' : kind === 'youtube' ? 'YouTube' : '',
    timestampMode: duration > 0 ? 'progress' : 'now',
    // Spotify + Crunchyroll show a progress bar (start + end). Netflix + YouTube send only the start time, so
    // Discord shows an elapsed timer (no bar); the end time is still tracked here for "when it ends".
    timeStyle: kind === 'youtube' ? 'elapsed' : 'bar',
    durationSec: duration,
    elapsedSec: 0,
    loop: onEnd === 'restart' && duration > 0,
    onEnd,
    restart: Boolean(spec.restart),
    statusDisplayType: (kind === 'netflix' || kind === 'crunchyroll') ? 'name' : (kind === 'spotify' ? 'state' : 'details'),
    detailsUrl: (buttons[0] && buttons[0].url) ? buttons[0].url : '',
    stateUrl: (kind === 'youtube' && item.authorUrl) ? item.authorUrl : '',
    buttons,
    spotifyLookupUrl: kind === 'spotify' ? item.appleUrl : '',
    appleTrackId: kind === 'spotify' ? item.appleTrackId : 0,
    media: { kind, item, episode: { season: kind === 'crunchyroll' ? epSeason : null, number: epNumber, index: Number.isInteger(ep.index) ? ep.index : null, netflix: nf } }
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
    const sNum = Math.max(1, Math.min(parseInt(m.episode.season, 10) || 1, 200));
    if (total && n > total) return null;
    return { ...base, media: { kind: m.kind, item: m.item, episode: { season: sNum, number: n } } };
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
const SLOT_NAMES = ['game', 'media', 'slot3', 'slot4', 'slot5'];
function liveSlots(entry) {
  return SLOT_NAMES
    .map(s => [s, entry.slots[s]])
    .filter(([, p]) => p && p.name && String(p.name).trim());
}
function refreshPrimary(entry) {
  entry.activeRPC = SLOT_NAMES.map(s => entry.slots[s]).find(Boolean) || null; // kept for older code paths / responses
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
          { details: 'In Main Menu', state: 'Minecraft: Java Edition' },
          { details: 'Singleplayer', state: 'Loading World...' },
          { details: 'Singleplayer', state: 'Survival • Overworld' },
          { details: 'Singleplayer', state: 'Mining in Caves (Y: -54)' },
          { details: 'Singleplayer', state: 'Exploring the Nether' },
          { details: 'Singleplayer', state: 'Building at Base' },
          { details: 'Multiplayer', state: 'mc.hypixel.net • BedWars' }
        ]
      },
      {
        id: 'live_hypixel',
        label: 'Live Hypixel Network (Pick Game)',
        live: true,
        matchEnds: true,
        maps: ['BedWars', 'SkyWars', 'SkyBlock', 'Murder Mystery', 'Duels', 'The Bridge', 'Build Battle', 'The Pit'],
        steps: [
          { details: 'Playing on mc.hypixel.net', state: '{map} • In Lobby' },
          { details: 'Playing on mc.hypixel.net', state: '{map} • Queuing' },
          { details: 'Playing on mc.hypixel.net', state: '{map} • In Game' },
          { details: 'Playing on mc.hypixel.net', state: '{map} • Sudden Death' }
        ]
      },
      { id: 'menu_26_2', label: 'Minecraft: Java Edition — Main Menu', live: false, details: 'In Main Menu', state: 'Minecraft: Java Edition' },
      { id: 'survival', label: 'Singleplayer — Survival', live: false, details: 'Singleplayer', state: 'Survival • Overworld' },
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
      { id: 'live_premier', label: 'Live Premier Match', live: true, mode: 'Premier', target: 13, maps: ['Mirage', 'Dust II', 'Inferno', 'Nuke', 'Ancient', 'Anubis', 'Overpass', 'Train'], partySize: 1, partyMax: 5 },
      { id: 'live_comp', label: 'Live Competitive Match', live: true, mode: 'Competitive', target: 13, maps: ['Dust II', 'Mirage', 'Inferno', 'Overpass', 'Nuke', 'Ancient', 'Anubis', 'Train', 'Vertigo'], partySize: 2, partyMax: 5 },
      { id: 'live_wingman', label: 'Live Wingman 2v2', live: true, mode: 'Wingman', target: 9, maps: ['Inferno', 'Nuke', 'Vertigo', 'Overpass', 'Brewery', 'Whistle', 'Palais'], partySize: 2, partyMax: 2 },
      { id: 'live_faceit', label: 'Live FACEIT Match', live: true, mode: 'FACEIT', target: 13, maps: ['Mirage', 'Ancient', 'Anubis', 'Nuke', 'Inferno', 'Dust II', 'Overpass'], partySize: 5, partyMax: 5 },
      { id: 'live_dm', label: 'Live Deathmatch', live: true, mode: 'Deathmatch', killTarget: 40, soloKills: true, maps: ['Mirage', 'Dust II', 'Inferno', 'Nuke', 'Ancient', 'Anubis'] },
      { id: 'arms_race', label: 'Arms Race', live: false, mode: 'Arms Race', stateText: 'Gun Game • Level 12 / 26', maps: ['Baggage', 'Shoots', 'Pool Day'] },
      { id: 'casual', label: 'Casual', live: false, mode: 'Casual', stateText: 'Warmup', maps: ['Mirage', 'Dust II', 'Inferno', 'Nuke', 'Office', 'Italy'] },
      { id: 'menu', label: 'Main Menu', live: false, details: 'Main Menu', state: 'In Lobby' }
    ]
  },
  {
    match: /\broblox\b/i,
    presets: [
      {
        id: 'live_hopper',
        label: 'Live Experience Hopper',
        live: true,
        steps: [
          { details: 'Home', state: 'Browsing Experiences' },
          { details: 'Playing Blox Fruits', state: 'by Gamer Robot Inc' },
          { details: 'Playing DOORS', state: 'by LSPLASH' },
          { details: 'Playing BedWars', state: 'by Easy.gg' },
          { details: 'Playing Brookhaven RP', state: 'by Wolfpaq' },
          { details: 'Playing Rivals', state: 'by Nosniy Games' },
          { details: 'Playing Fisch', state: 'by Fisching' },
          { details: 'Playing Dress To Impress', state: 'by Gigi' }
        ]
      },
      {
        id: 'live_bloxfruits',
        label: 'Live Blox Fruits Grind (Pick Sea)',
        live: true,
        maps: ['First Sea', 'Second Sea', 'Third Sea'],
        steps: [
          { details: 'Playing Blox Fruits', state: '{map} • Grinding Levels' },
          { details: 'Playing Blox Fruits', state: '{map} • Fighting Raid Boss' },
          { details: 'Playing Blox Fruits', state: '{map} • Hunting Sea Beasts' },
          { details: 'Playing Blox Fruits', state: '{map} • Trading Fruits' }
        ]
      },
      { id: 'home', label: 'Roblox Home', live: false, details: 'Home', state: 'Browsing Experiences' },
      { id: 'blox_fruits', label: 'Playing Blox Fruits', live: false, details: 'Playing Blox Fruits', state: 'by Gamer Robot Inc' },
      { id: 'doors', label: 'Playing DOORS', live: false, details: 'Playing DOORS', state: 'by LSPLASH' },
      { id: 'bedwars', label: 'Playing BedWars', live: false, details: 'Playing BedWars', state: 'by Easy.gg' },
      { id: 'rivals', label: 'Playing Rivals', live: false, details: 'Playing Rivals', state: 'by Nosniy Games' },
      { id: 'fisch', label: 'Playing Fisch', live: false, details: 'Playing Fisch', state: 'by Fisching' },
      { id: 'dti', label: 'Playing Dress To Impress', live: false, details: 'Playing Dress To Impress', state: 'by Gigi' },
      { id: 'mm2', label: 'Playing Murder Mystery 2', live: false, details: 'Playing Murder Mystery 2', state: 'by Nikilis' },
      { id: 'brookhaven', label: 'Playing Brookhaven RP', live: false, details: 'Playing Brookhaven RP', state: 'by Wolfpaq' }
    ]
  },
  {
    match: /\bfortnite\b/i,
    presets: [
      {
        id: 'live_br',
        label: 'Live Battle Royale (Pick Map)',
        live: true,
        br: { mode: 'Battle Royale - Squads', startCount: 96, unit: 'Players', elimLabel: 'Elims', endThreshold: 2 },
        maps: ['Chapter 6 Island', 'Reload Island', 'OG Island'],
        partySize: 4,
        partyMax: 4
      },
      {
        id: 'live_reload',
        label: 'Live Reload (Pick Map)',
        live: true,
        br: { mode: 'Reload - Duos', startCount: 40, unit: 'Players', elimLabel: 'Elims', endThreshold: 2 },
        maps: ['Venture', 'Oasis', 'Slurp Rush', 'Squid Grounds'],
        partySize: 2,
        partyMax: 2
      },
      { id: 'ranked_zb', label: 'Ranked Zero Build — Duos', live: false, details: 'Ranked Zero Build - Duos', state: 'In Match', partySize: 2, partyMax: 2 },
      { id: 'zero_build', label: 'Zero Build — Squads', live: false, details: 'Zero Build - Squads', state: 'In Match', partySize: 4, partyMax: 4 },
      { id: 'festival', label: 'Fortnite Festival', live: false, details: 'Fortnite Festival', state: 'Main Stage' },
      { id: 'lego', label: 'LEGO Fortnite', live: false, details: 'LEGO Fortnite', state: 'Exploring Survival World' },
      { id: 'creative', label: 'Creative — Box Fights', live: false, details: 'Creative', state: 'Playing Box Fights' },
      { id: 'lobby', label: 'In Lobby', live: false, details: 'Battle Royale Lobby', state: 'In Lobby', partySize: 1, partyMax: 4 }
    ]
  },
  {
    match: /\bleague of legends\b/i,
    presets: [
      {
        id: 'live_rift',
        label: "Live Summoner's Rift (Pick Queue)",
        live: true,
        maps: ['Ranked Solo/Duo', 'Ranked Flex', 'Normal Draft Pick', 'Normal Blind Pick', 'Quickplay'],
        steps: [
          { details: 'In Lobby', state: "Summoner's Rift ({map})", partySize: 1, partyMax: 5 },
          { details: 'In Queue', state: "Summoner's Rift ({map})", partySize: 1, partyMax: 5 },
          { details: 'In Champion Select', state: "Summoner's Rift ({map})", partySize: 1, partyMax: 5 },
          { details: "Summoner's Rift ({map})", state: 'In Game', partySize: 1, partyMax: 5 }
        ]
      },
      { id: 'ranked', label: 'Ranked Solo/Duo', live: false, details: "Summoner's Rift (Ranked Solo/Duo)", state: 'In Game' },
      { id: 'flex', label: 'Ranked Flex', live: false, details: "Summoner's Rift (Ranked Flex)", state: 'In Game', partySize: 3, partyMax: 5 },
      { id: 'aram', label: 'ARAM — Howling Abyss', live: false, details: 'Howling Abyss (ARAM)', state: 'In Game' },
      { id: 'arena', label: 'Arena', live: false, details: 'Arena', state: 'In Game', partySize: 2, partyMax: 2 },
      { id: 'tft', label: 'Teamfight Tactics', live: false, details: 'Convergence (Ranked TFT)', state: 'In Game' },
      { id: 'lobby', label: 'In Lobby', live: false, details: 'In Lobby', state: "Summoner's Rift (Draft Pick)" }
    ]
  },
  {
    match: /\b(grand theft auto|gta v|gta 5|gta online)\b/i,
    presets: [
      {
        id: 'live_online',
        label: 'Live GTA Online Session (Pick Activity)',
        live: true,
        maps: ['Los Santos', 'Blaine County', 'Cayo Perico', 'Diamond Casino & Resort', 'Fort Zancudo'],
        steps: [
          { details: 'Playing GTA Online', state: 'Freemode • {map}' },
          { details: 'Playing GTA Online', state: 'Doing Contact Missions • {map}' },
          { details: 'Playing GTA Online', state: 'Selling Special Cargo • {map}' },
          { details: 'Playing GTA Online', state: 'In a Heist • {map}' }
        ]
      },
      { id: 'fivem', label: 'FiveM Roleplay', live: false, details: 'Los Santos RP', state: 'Cruising Downtown' },
      { id: 'story', label: 'Story Mode', live: false, details: 'Playing Story Mode', state: 'Los Santos' },
      { id: 'freemode', label: 'GTA Online — Freemode', live: false, details: 'Playing GTA Online', state: 'Freemode • Los Santos' }
    ]
  },
  {
    match: /\bapex legends\b/i,
    presets: [
      {
        id: 'live_trios',
        label: 'Live Trios',
        live: true,
        br: { mode: 'Trios', startCount: 20, unit: 'Squads', elimLabel: 'Kills', endThreshold: 1 },
        maps: ["World's Edge", 'Storm Point', 'Kings Canyon', 'Olympus', 'Broken Moon', 'E-District'],
        partySize: 3,
        partyMax: 3
      },
      {
        id: 'live_ranked',
        label: 'Live Ranked Leagues',
        live: true,
        br: { mode: 'Ranked Leagues', startCount: 20, unit: 'Squads', elimLabel: 'Kills', endThreshold: 1 },
        maps: ['Storm Point', "World's Edge", 'Broken Moon', 'E-District', 'Olympus'],
        partySize: 3,
        partyMax: 3
      },
      { id: 'live_duos', label: 'Live Duos', live: true, br: { mode: 'Duos', startCount: 30, unit: 'Squads', elimLabel: 'Kills', endThreshold: 1 }, maps: ['Storm Point', "World's Edge", 'Broken Moon', 'E-District'], partySize: 2, partyMax: 2 },
      { id: 'mixtape', label: 'Mixtape — Team Deathmatch', live: false, mode: 'Mixtape TDM', stateText: 'In Match', maps: ['Habitat 4', 'Phase Runner', 'Skull Town', 'Zeus Station'], partySize: 3, partyMax: 3 },
      { id: 'range', label: 'Firing Range', live: false, details: 'Firing Range', state: 'Warming Up' }
    ]
  },
  {
    match: /\brocket league\b/i,
    presets: [
      { id: 'live_2v2', label: 'Live Competitive 2v2', live: true, mode: 'Competitive 2v2', target: 4, maps: ['DFH Stadium', 'Mannfield', 'Champions Field', 'Utopia Coliseum', 'Urban Central', 'Beckwith Park', 'Neo Tokyo', 'Aquadome', 'Forbidden Temple'], partySize: 2, partyMax: 2 },
      { id: 'live_3v3', label: 'Live Competitive 3v3', live: true, mode: 'Competitive 3v3', target: 4, maps: ['Mannfield', 'DFH Stadium', 'Champions Field', 'Neo Tokyo', 'Aquadome', 'Utopia Coliseum'], partySize: 3, partyMax: 3 },
      { id: 'live_1v1', label: 'Live 1v1 Duel', live: true, mode: 'Competitive 1v1', target: 5, maps: ['Mannfield', 'DFH Stadium', 'Urban Central', 'Utopia Coliseum', 'Champions Field'] },
      { id: 'casual_3v3', label: 'Casual 3v3', live: false, mode: 'Casual 3v3', stateText: 'In Match', maps: ['Mannfield', 'DFH Stadium', 'Champions Field', 'Neo Tokyo', 'Aquadome'], partySize: 3, partyMax: 3 },
      { id: 'tournaments', label: 'Tournaments — Quarterfinals', live: false, details: 'Tournaments', state: 'Quarterfinals', partySize: 3, partyMax: 3 },
      { id: 'training', label: 'In Main Menu — Free Play', live: false, details: 'In Main Menu', state: 'Free Play' }
    ]
  },
  {
    match: /\boverwatch\b/i,
    presets: [
      {
        id: 'live_qp',
        label: 'Live Quick Play',
        live: true,
        mode: 'Quick Play',
        maps: ["King's Row", 'Ilios', 'Colosseo', 'Eichenwalde', 'Lijiang Tower', 'Route 66', 'Numbani', 'Busan', 'Nepal', 'Oasis', 'Hollywood', 'Dorado', 'Esperança', 'Suravasa', 'Samoa', 'Runasapi'],
        stateCycle: ['Attacking • Point A', 'Round 2 • Contested', 'Escorting Payload', 'Overtime!'],
        partySize: 5,
        partyMax: 5
      },
      {
        id: 'live_comp',
        label: 'Live Competitive Play',
        live: true,
        mode: 'Competitive',
        maps: ["King's Row", 'Colosseo', 'Eichenwalde', 'Lijiang Tower', 'Route 66', 'Busan', 'Nepal', 'Hollywood', 'Suravasa', 'Runasapi'],
        stateCycle: ['Round 1 • Attacking', 'Round 2 • Defending', 'Overtime!'],
        partySize: 5,
        partyMax: 5
      },
      { id: 'live_stadium', label: 'Live Stadium', live: true, mode: 'Stadium', maps: ['Junkertown', 'Dorado', 'Hanamura', 'Midtown'], stateCycle: ['Round 2 • Shopping', 'Round 4 • In Combat', 'Round 6 • Match Point'], partySize: 5, partyMax: 5 },
      { id: 'practice', label: 'Practice Range', live: false, details: 'Practice Range', state: 'Warming Up' }
    ]
  },
  {
    match: /\b(pubg|battlegrounds|bgmi)\b/i,
    presets: [
      {
        id: 'live_br',
        label: 'Live Battle Royale Squads',
        live: true,
        br: { mode: 'Squads • TPP', startCount: 96, unit: 'Alive', elimLabel: 'Kills', endThreshold: 2 },
        maps: ['Erangel', 'Miramar', 'Sanhok', 'Vikendi', 'Taego', 'Deston', 'Rondo', 'Karakin'],
        partySize: 4,
        partyMax: 4
      },
      {
        id: 'live_ranked',
        label: 'Live Ranked Squads',
        live: true,
        br: { mode: 'Ranked Squads', startCount: 64, unit: 'Alive', elimLabel: 'Kills', endThreshold: 2 },
        maps: ['Erangel', 'Miramar', 'Taego', 'Vikendi', 'Rondo'],
        partySize: 4,
        partyMax: 4
      },
      { id: 'live_duo', label: 'Live Duos', live: true, br: { mode: 'Duo • TPP', startCount: 94, unit: 'Alive', elimLabel: 'Kills', endThreshold: 2 }, maps: ['Erangel', 'Miramar', 'Sanhok', 'Taego'], partySize: 2, partyMax: 2 },
      { id: 'tdm', label: 'Team Deathmatch', live: false, mode: 'TDM', stateText: 'In Match', maps: ['Warehouse', 'Podvosto', 'Pillar Compound', 'Boardwalk'] }
    ]
  },
  {
    match: /\b(call of duty|warzone|modern warfare|black ops)\b/i,
    presets: [
      {
        id: 'live_wz',
        label: 'Live Warzone',
        live: true,
        br: { mode: 'Warzone • Battle Royale', startCount: 120, unit: 'Alive', elimLabel: 'Elims', endThreshold: 2 },
        maps: ['Urzikstan', 'Rebirth Island', 'Area 99', "Fortune's Keep", 'Vondel', 'Verdansk'],
        partySize: 4,
        partyMax: 4
      },
      {
        id: 'live_mp',
        label: 'Live Multiplayer Hardpoint',
        live: true,
        mode: 'Hardpoint',
        teamKills: true,
        killTarget: 250,
        maps: ['Nuketown', 'Shipment', 'Rust', 'Babylon', 'Skyline', 'Subsonic', 'Payback', 'Vault'],
        partySize: 1,
        partyMax: 6
      },
      { id: 'live_search', label: 'Live Search & Destroy', live: true, mode: 'Search & Destroy', target: 6, maps: ['Nuketown', 'Rust', 'Skyline', 'Babylon', 'Vault'], partySize: 4, partyMax: 6 },
      { id: 'zombies', label: 'Zombies', live: false, mode: 'Zombies', stateText: 'Round 18', maps: ['Liberty Falls', 'Terminus', 'Citadelle des Morts'] }
    ]
  },
  {
    match: /\brainbow six|r6\b/i,
    presets: [
      { id: 'live_ranked', label: 'Live Ranked Bomb', live: true, mode: 'Ranked', target: 4, maps: ['Oregon', 'Clubhouse', 'Kafe Dostoyevsky', 'Chalet', 'Bank', 'Border', 'Villa', 'Consulate', 'Coastline', 'Nighthaven Labs', 'Lair', 'Emerald Plains'], partySize: 2, partyMax: 5 },
      { id: 'live_standard', label: 'Live Standard Match', live: true, mode: 'Standard', target: 4, maps: ['Border', 'Oregon', 'Coastline', 'Theme Park', 'Skyscraper', 'Villa'], partySize: 1, partyMax: 5 },
      { id: 'live_unranked', label: 'Live Unranked', live: true, mode: 'Unranked', target: 4, maps: ['Clubhouse', 'Bank', 'Consulate', 'Chalet', 'Kafe Dostoyevsky'], partySize: 3, partyMax: 5 },
      { id: 'menu', label: 'In Main Menu', live: false, details: 'Main Menu', state: 'In Squad' }
    ]
  },
  {
    match: /\bmarvel rivals\b/i,
    presets: [
      {
        id: 'live_comp',
        label: 'Live Competitive',
        live: true,
        mode: 'Competitive',
        maps: ['Tokyo 2099: Shin-Shibuya', 'Yggsgard: Royal Palace', 'Wakanda: Birnin T’Challa', 'Klyntar: Symbiotic Surface', 'Midtown: Oscorp Tower', 'Central Park', 'Hell’s Heaven', 'Intergalactic Empire of Wakanda'],
        stateCycle: ['Round 1 • Attacking', 'Round 2 • Defending', 'Overtime!'],
        partySize: 6,
        partyMax: 6
      },
      { id: 'live_quick', label: 'Live Quick Match', live: true, mode: 'Quick Match', maps: ['Tokyo 2099', 'Yggsgard', 'Wakanda', 'Midtown', 'Klyntar'], stateCycle: ['Attacking', 'Defending', 'Overtime!'], partySize: 1, partyMax: 6 },
      { id: 'practice', label: 'Practice Range', live: false, details: 'Practice Range', state: 'Testing Heroes' }
    ]
  },
  {
    match: /\bamong us\b/i,
    presets: [
      {
        id: 'live_game',
        label: 'Live Match',
        live: true,
        mode: 'In Game',
        maps: ['The Skeld', 'MIRA HQ', 'Polus', 'The Airship', 'The Fungle'],
        stateCycle: ['Doing Tasks', 'Body Reported!', 'Emergency Meeting • Voting...', 'Sabotage Active!'],
        partySize: 8,
        partyMax: 15
      },
      { id: 'skeld', label: 'Playing on Map', live: false, mode: 'Playing', stateText: 'In Game', maps: ['The Skeld', 'MIRA HQ', 'Polus', 'The Airship', 'The Fungle'], partySize: 8, partyMax: 15 },
      { id: 'lobby', label: 'In Lobby', live: false, details: 'In Lobby', state: 'Waiting for Players', partySize: 7, partyMax: 10 }
    ]
  },
  {
    match: /\bdead by daylight\b/i,
    presets: [
      {
        id: 'live_trial',
        label: 'Live Trial',
        live: true,
        mode: 'In a Trial',
        maps: ['MacMillan Estate', 'Autohaven Wreckers', 'Coldwind Farm', 'Crotus Prenn Asylum', 'Haddonfield', 'Backwater Swamp', 'Léry’s Memorial Institute', 'Red Forest', 'Springwood', 'Gideon Meat Plant', 'Yamaoka Estate', 'Ormond', 'Raccoon City', 'Eyrie of Crows', 'Garden of Joy'],
        stateCycle: ['Repairing Generators (5 Left)', 'Repairing Generators (3 Left)', '1 Generator Left!', 'Exit Gates Powered!'],
        partySize: 1,
        partyMax: 4
      },
      { id: 'survivor', label: 'Playing Survivor', live: false, mode: 'Survivor', stateText: 'In a Trial', maps: ['MacMillan Estate', 'Coldwind Farm', 'Ormond', 'Raccoon City', 'Haddonfield'] },
      { id: 'killer', label: 'Playing Killer', live: false, mode: 'Killer', stateText: 'Hunting Survivors', maps: ['MacMillan Estate', 'Autohaven Wreckers', 'Haddonfield', 'Eyrie of Crows', 'Springwood'] },
      { id: 'lobby', label: 'In the Campfire', live: false, details: 'In the Campfire', state: 'Waiting for Match' }
    ]
  },
  {
    match: /\bphasmophobia\b/i,
    presets: [
      {
        id: 'live_phas',
        label: 'Live Investigation',
        live: true,
        mode: 'Investigation',
        maps: ['6 Tanglewood Drive', '10 Ridgeview Court', '13 Willow Street', '42 Edgefield Road', 'Bleasdale Farmhouse', 'Camp Woodwind', 'Sunny Meadows', 'Point Hope', 'Grafton Farmhouse', 'Maple Lodge Campsite', 'Brownstone High School'],
        stateCycle: ['Setting Up Gear', 'Checking EMF & Spirit Box', 'Ghost Hunt! Hiding!', 'Packing Up Van'],
        partySize: 4,
        partyMax: 4
      },
      { id: 'lobby', label: 'In Lobby', live: false, details: 'In Lobby', state: 'Buying Equipment', partySize: 1, partyMax: 4 }
    ]
  },
  {
    match: /\blethal company\b/i,
    presets: [
      {
        id: 'live_lc',
        label: 'Live Quota Run',
        live: true,
        mode: 'Quota Run',
        maps: ['Experimentation', 'Assurance', 'Vow', 'Offense', 'March', 'Adamance', 'Rend', 'Dine', 'Titan', 'Artifice', 'Embrion'],
        stateCycle: ['Landing Ship', 'Collecting Scrap Inside', 'Hauling Loot to Ship', 'Taking Off • Quota Check'],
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
        label: 'Live Raid',
        live: true,
        mode: 'In Raid',
        maps: ['Customs', 'Woods', 'Shoreline', 'Interchange', 'Reserve', 'Lighthouse', 'Streets of Tarkov', 'Factory', 'The Lab', 'Ground Zero'],
        stateCycle: ['Deploying...', 'Looting High-Value Area', 'Gunfight!', 'Heading to Extract'],
        partySize: 1,
        partyMax: 5
      },
      { id: 'stash', label: 'In Stash', live: false, details: 'In Hideout', state: 'Modding Weapon' }
    ]
  },
  {
    match: /\bthe finals\b/i,
    presets: [
      {
        id: 'live_finals',
        label: 'Live Cashout',
        live: true,
        mode: 'World Tour',
        maps: ['Monaco', 'Seoul', 'Skyway Stadium', 'Las Vegas', 'SYS$HORIZON', 'Kyoto', 'Fortune Stadium', 'Bernal', 'Fangwai City', 'Nozomi'],
        stateCycle: ['Round 1 • Vault Open', 'Stealing Cashout!', 'Final Round'],
        partySize: 3,
        partyMax: 3
      },
      { id: 'ranked', label: 'Ranked Tournament', live: false, mode: 'Ranked Tournament', stateText: 'In Match', maps: ['Monaco', 'Seoul', 'Kyoto', 'Las Vegas', 'Skyway Stadium'], partySize: 3, partyMax: 3 }
    ]
  },
  {
    match: /\bteam fortress 2\b/i,
    presets: [
      {
        id: 'live_tf2',
        label: 'Live Casual Match',
        live: true,
        mode: 'Casual',
        maps: ['ctf_2fort', 'pl_upward', 'pl_badwater', 'cp_dustbowl', 'koth_harvest_final', 'plr_hightower', 'cp_process_final', 'pl_barnblitz'],
        stateCycle: ['In Match', 'Pushing Objective', 'Overtime!'],
        partySize: 1,
        partyMax: 6
      },
      { id: 'mvm', label: 'Mann vs. Machine', live: false, mode: 'Mann vs. Machine', stateText: 'Wave 4 / 6', maps: ['mvm_mannhattan', 'mvm_rottenburg', 'mvm_decoy', 'mvm_bigrock'], partySize: 4, partyMax: 6 }
    ]
  },
  {
    match: /\bgarry's mod\b/i,
    presets: [
      {
        id: 'live_gmod',
        label: 'Live Server Hop',
        live: true,
        mode: 'In Server',
        maps: ['gm_construct', 'gm_flatgrass', 'gm_bigcity', 'rp_downtown_v4c_v2', 'ttt_minecraft_b5', 'rp_rockford_v2b'],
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
        label: 'Live Teyvat Session (Pick Region)',
        live: true,
        maps: ['Mondstadt', 'Liyue', 'Inazuma', 'Sumeru', 'Fontaine', 'Natlan', 'Nod-Krai'],
        steps: [
          { details: 'Exploring {map}', state: 'World Level 8 • Daily Commissions' },
          { details: 'Exploring {map}', state: 'World Level 8 • Archon Quest' },
          { details: 'Challenging Domain', state: 'Artifact Farming • {map}' },
          { details: 'Spiral Abyss', state: 'Floor 12 • Chamber 3' }
        ]
      },
      { id: 'explore', label: 'Exploring Teyvat', live: false, maps: ['Mondstadt', 'Liyue', 'Inazuma', 'Sumeru', 'Fontaine', 'Natlan', 'Nod-Krai'], details: 'Exploring {map}', state: 'World Level 8' },
      { id: 'abyss', label: 'Spiral Abyss', live: false, details: 'Spiral Abyss', state: 'Floor 12 • Chamber 3' },
      { id: 'coop', label: 'Co-Op Mode', live: false, details: 'Co-Op Mode', state: 'Exploring with Friends', partySize: 3, partyMax: 4 }
    ]
  },
  {
    match: /\bhonkai: star rail\b/i,
    presets: [
      {
        id: 'live_hsr',
        label: 'Live Trailblaze Session (Pick World)',
        live: true,
        maps: ['Herta Space Station', 'Jarilo-VI', 'The Xianzhou Luofu', 'Penacony', 'Amphoreus'],
        steps: [
          { details: 'Exploring {map}', state: 'Trailblaze Level 70 • Trailblaze Mission' },
          { details: 'Exploring {map}', state: 'Trailblaze Level 70 • Daily Training' },
          { details: 'Simulated Universe', state: 'Divergent Universe' },
          { details: 'Memory of Chaos', state: 'Stage 12' }
        ]
      },
      { id: 'moc', label: 'Memory of Chaos', live: false, details: 'Memory of Chaos', state: 'Stage 12' },
      { id: 'su', label: 'Simulated Universe', live: false, details: 'Simulated Universe', state: 'In Run' },
      { id: 'express', label: 'Astral Express', live: false, details: 'Astral Express', state: 'Parlor Car' }
    ]
  },
  {
    match: /\bwuthering waves\b/i,
    presets: [
      {
        id: 'live_wuwa',
        label: 'Live Solaris-3 Session (Pick Region)',
        live: true,
        maps: ['Jinzhou', 'Huanglong', 'Black Shores', 'Rinascita', 'Septimont'],
        steps: [
          { details: 'Exploring {map}', state: 'Union Level 80 • Sonoro Hunting' },
          { details: 'Tacet Field', state: 'Echo Farming • {map}' },
          { details: 'Tower of Adversity', state: 'Hazard Zone' }
        ]
      },
      { id: 'explore', label: 'Exploring Solaris-3', live: false, maps: ['Jinzhou', 'Huanglong', 'Black Shores', 'Rinascita', 'Septimont'], details: 'Exploring {map}', state: 'Union Level 80' },
      { id: 'toa', label: 'Tower of Adversity', live: false, details: 'Tower of Adversity', state: 'In Challenge' }
    ]
  },
  {
    match: /\bzenless zone zero\b/i,
    presets: [
      {
        id: 'live_zzz',
        label: 'Live New Eridu Session (Pick District)',
        live: true,
        maps: ['Sixth Street', 'Lumina Square', 'Outer Ring', 'Brant Heights'],
        steps: [
          { details: 'New Eridu', state: '{map} • Random Play' },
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
        label: 'Live Ranked All Pick',
        live: true,
        steps: [
          { details: 'Main Menu', state: 'Finding Match' },
          { details: 'Hero Selection', state: 'Ranked All Pick' },
          { details: 'Ranked All Pick', state: 'Laning Stage', partySize: 1, partyMax: 5 },
          { details: 'Ranked All Pick', state: 'Mid Game', partySize: 1, partyMax: 5 },
          { details: 'Ranked All Pick', state: 'Contesting Roshan', partySize: 1, partyMax: 5 },
          { details: 'Ranked All Pick', state: 'Late Game • Pushing High Ground', partySize: 1, partyMax: 5 }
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
        label: 'Live Lands Between Journey (Pick Region)',
        live: true,
        maps: ['Limgrave', 'Liurnia of the Lakes', 'Caelid', 'Altus Plateau', 'Mt. Gelmir', 'Leyndell, Royal Capital', 'Mountaintops of the Giants', 'Gravesite Plain', 'Scadu Altus'],
        steps: [
          { details: '{map}', state: 'Exploring' },
          { details: '{map}', state: 'Resting at Site of Grace' },
          { details: '{map}', state: 'Fighting a Boss' }
        ]
      },
      { id: 'boss', label: 'Boss Fight', live: false, details: 'Elphael, Brace of the Haligtree', state: 'Challenging Malenia' },
      { id: 'coop', label: 'Co-Op Summon', live: false, details: 'Stormveil Castle', state: 'Co-Op • Summoned' , partySize: 2, partyMax: 4 },
      { id: 'menu', label: 'Main Menu', live: false, details: 'Title Screen', state: 'In Menu' }
    ]
  },
  {
    match: /\bred dead redemption\b/i,
    presets: [
      {
        id: 'live_session',
        label: 'Live Frontier Session (Pick Region)',
        live: true,
        maps: ['New Hanover', 'Lemoyne', 'West Elizabeth', 'Ambarino', 'New Austin'],
        steps: [
          { details: '{map}', state: 'Riding the Frontier' },
          { details: '{map}', state: 'Hunting Legendary Animals' },
          { details: 'Red Dead Online', state: 'Bounty Hunter • {map}' }
        ]
      },
      { id: 'story', label: 'Story Mode', live: false, details: 'New Hanover', state: 'Playing Story Mode' },
      { id: 'online', label: 'Red Dead Online', live: false, details: 'Red Dead Online', state: 'Posse Up', partySize: 3, partyMax: 7 }
    ]
  },
  {
    match: /\brust\b/i,
    presets: [
      {
        id: 'live_wipe',
        label: 'Live Wipe Day',
        live: true,
        steps: [
          { details: 'Wipe Day', state: 'Farming Wood & Stone' },
          { details: 'Roaming', state: 'Running Launch Site' },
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
        label: 'Live World Session (Pick Biome)',
        live: true,
        maps: ['Forest', 'Underground', 'Cavern', 'Jungle', 'Snow', 'Desert', 'Hallow', 'Corruption', 'Underworld'],
        steps: [
          { details: '{map} Biome', state: 'Exploring' },
          { details: '{map} Biome', state: 'Mining Ores' },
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
        label: 'Live Beatmaps',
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
        label: 'Live Show (Rounds)',
        live: true,
        steps: [
          { details: 'Main Show', state: 'Round 1 • Door Dash' },
          { details: 'Main Show', state: 'Round 3 • Hex-A-Gone' },
          { details: 'Final Round!', state: 'Chasing the Crown' }
        ]
      },
      { id: 'squads', label: 'Squads Show', live: false, details: 'Squads Show', state: 'Qualifying', partySize: 4, partyMax: 4 },
      { id: 'lobby', label: 'In Lobby', live: false, details: 'In Lobby', state: 'Ready' }
    ]
  },
  {
    match: /\bgeometry dash\b/i,
    presets: [
      {
        id: 'live_levels',
        label: 'Live Grinding Levels',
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
        label: 'Live Azeroth Session (Pick Zone)',
        live: true,
        maps: ['Stormwind City', 'Orgrimmar', 'Isle of Dorn', 'The Ringing Deeps', 'Hallowfall', 'Azj-Kahet', 'Undermine', 'Eversong Woods'],
        steps: [
          { details: '{map}', state: 'Questing' },
          { details: '{map}', state: 'Checking Auction House' },
          { details: 'Mythic+ Dungeon', state: '+12 Key • Boss Pull' },
          { details: 'Heroic Raid', state: 'Clearing Trash' }
        ]
      },
      { id: 'questing', label: 'Questing', live: false, details: 'Khaz Algar', state: 'Questing' },
      { id: 'select', label: 'Character Select', live: false, details: 'Character Select', state: 'In Menu' }
    ]
  },
  {
    match: /\bfree fire\b/i,
    presets: [
      {
        id: 'live_ff_br',
        label: 'Live Battle Royale (Pick Map)',
        live: true,
        br: { mode: 'BR-Ranked • Squad', startCount: 50, unit: 'Alive', elimLabel: 'Kills', endThreshold: 2 },
        maps: ['Bermuda', 'Purgatory', 'Kalahari', 'Alpine', 'NeXTerra'],
        partySize: 4,
        partyMax: 4
      },
      {
        id: 'live_ff_cs',
        label: 'Live Clash Squad Ranked',
        live: true,
        mode: 'CS-Ranked',
        target: 4,
        maps: ['Bermuda', 'Kalahari', 'Purgatory', 'Alpine', 'NeXTerra'],
        partySize: 4,
        partyMax: 4
      },
      { id: 'ff_lone_wolf', label: 'Live Lone Wolf 1v1', live: true, mode: 'Lone Wolf', target: 5, maps: ['Iron Cage'] },
      { id: 'ff_lobby', label: 'In Lobby', live: false, details: 'In Lobby', state: 'Squad Ready', partySize: 4, partyMax: 4 }
    ]
  },
  {
    match: /\b(brawl stars|clash royale|clash of clans)\b/i,
    presets: [
      {
        id: 'live_match',
        label: 'Live Ranked / Ladder',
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
        label: 'Live Palpagos Session (Pick Area)',
        live: true,
        maps: ['Windswept Hills', 'Grassland', 'Sakurajima', 'Feybreak', 'Bamboo Groves', 'Volcano', 'Snow Mountain'],
        steps: [
          { details: 'Palpagos Islands', state: 'Building Base' },
          { details: '{map}', state: 'Catching Pals' },
          { details: '{map}', state: 'Boss Battle' }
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
        label: 'Live Galactic War',
        live: true,
        steps: [
          { details: 'Super Destroyer', state: 'Selecting Operation', partySize: 1, partyMax: 4 },
          { details: 'Automaton Front', state: 'Difficulty 9 • Helldive', partySize: 4, partyMax: 4 },
          { details: 'Terminid Front', state: 'Difficulty 7 • Impossible', partySize: 4, partyMax: 4 },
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
        label: 'Live Night City (Pick District)',
        live: true,
        maps: ['Watson', 'Westbrook', 'City Center', 'Heywood', 'Pacifica', 'Santo Domingo', 'Dogtown', 'Badlands'],
        steps: [
          { details: 'Night City', state: 'Cruising in {map}' },
          { details: 'Night City', state: 'Doing a Gig in {map}' },
          { details: 'Night City', state: 'In Combat • {map}' }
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
        label: 'Live Campaign',
        live: true,
        steps: [
          { details: 'Act 1', state: 'Emerald Grove' },
          { details: 'Long Rest', state: 'At Camp' },
          { details: 'Act 2', state: 'Moonrise Towers' },
          { details: 'Act 3', state: "Baldur's Gate • Lower City" }
        ]
      },
      { id: 'camp', label: 'At Camp', live: false, details: 'Camp', state: 'Talking to Companions' },
      { id: 'coop', label: 'Co-Op Campaign', live: false, details: 'Act 1', state: 'Co-Op • Exploring Together', partySize: 2, partyMax: 4 }
    ]
  },
  {
    match: /\bsea of thieves\b/i,
    presets: [
      {
        id: 'live_sot',
        label: 'Live High Seas (Pick Region)',
        live: true,
        maps: ['The Shores of Plenty', 'The Ancient Isles', 'The Wilds', 'The Devil’s Roar'],
        steps: [
          { details: 'Outpost', state: 'Stocking Supplies', partySize: 4, partyMax: 4 },
          { details: 'High Seas', state: 'Sailing • {map}', partySize: 4, partyMax: 4 },
          { details: 'High Seas', state: 'Fort of the Damned • {map}', partySize: 4, partyMax: 4 },
          { details: 'Naval Battle', state: 'Sinking a Galleon!', partySize: 4, partyMax: 4 }
        ]
      },
      { id: 'sail', label: 'Sailing the High Seas', live: false, details: 'High Seas', state: 'On a Voyage', partySize: 4, partyMax: 4 }
    ]
  },
  {
    match: /\bsilksong\b/i,
    presets: [
      {
        id: 'live_silksong',
        label: 'Live Pharloom Journey',
        live: true,
        maps: ['Moss Grotto', 'Deep Docks', 'Greymoor', 'Bellhart', 'Citadel', 'Mount Fay'],
        steps: [
          { details: '{map}', state: 'Exploring Pharloom' },
          { details: '{map}', state: 'Hunting Tools & Silk Skills' },
          { details: '{map}', state: 'Boss Battle in Progress' },
          { details: '{map}', state: 'Resting at Bench' }
        ]
      }
    ]
  },
  {
    match: /\bhollow knight\b/i,
    presets: [
      {
        id: 'live_hk',
        label: 'Live Hallownest (Pick Area)',
        live: true,
        maps: ['Dirtmouth', 'Forgotten Crossroads', 'Greenpath', 'City of Tears', 'Deepnest', 'Kingdom’s Edge', 'Resting Grounds', 'The Hive'],
        steps: [
          { details: '{map}', state: 'Exploring' },
          { details: '{map}', state: 'Resting at Bench' },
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
        label: 'Live Farm Session (Pick Place)',
        live: true,
        maps: ['Pelican Town', 'The Farm', 'The Mines', 'Skull Cavern', 'Ginger Island', 'Calico Desert'],
        steps: [
          { details: '{map}', state: 'Spring • Day 14' },
          { details: '{map}', state: 'Summer • Day 9' },
          { details: '{map}', state: 'Fall • Day 21' },
          { details: '{map}', state: 'Winter • Day 5' }
        ]
      },
      { id: 'farm', label: 'Tending the Farm', live: false, details: 'Farm', state: 'Spring • Year 2' },
      { id: 'coop', label: 'Co-Op Farm', live: false, details: 'Farm', state: 'Spring • Year 2 • Co-Op', partySize: 2, partyMax: 4 }
    ]
  },
  {
    match: /\bwarframe\b/i,
    presets: [
      {
        id: 'live_wf',
        label: 'Live Origin System (Pick Planet)',
        live: true,
        maps: ['Earth', 'Venus', 'Mars', 'Saturn', 'Void', 'Plains of Eidolon', 'Orb Vallis', 'Cambion Drift', 'Duviri'],
        steps: [
          { details: 'Orbiter', state: 'In Arsenal' },
          { details: '{map}', state: 'Survival • 25m', partySize: 4, partyMax: 4 },
          { details: '{map}', state: 'Steel Path • Exterminate', partySize: 4, partyMax: 4 }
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
        label: 'Live Guardian Session (Pick Crucible Map)',
        live: true,
        maps: ['Javelin-4', 'Midtown', 'Wormhaven', 'Endless Vale', 'Burnout', 'Distant Shore'],
        steps: [
          { details: 'The Tower', state: 'Decrypting Engrams', partySize: 1, partyMax: 3 },
          { details: 'Crucible', state: 'Control • {map}', partySize: 3, partyMax: 3 },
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
        label: 'Live Ranked Arena',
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
        label: 'Live Campaign',
        live: true,
        mode: 'Campaign',
        maps: ['Dead Center', 'Dark Carnival', 'Swamp Fever', 'Hard Rain', 'The Parish', 'The Passing', 'No Mercy', 'Cold Stream'],
        stateCycle: ['Chapter 1 • Safe Room', 'Fighting Horde!', 'Rescue Finale'],
        partySize: 4,
        partyMax: 4
      },
      { id: 'versus', label: 'Versus Mode', live: false, mode: 'Versus', stateText: 'In Match', maps: ['No Mercy', 'Dead Center', 'Dark Carnival'], partySize: 8, partyMax: 8 }
    ]
  },
  {
    match: /\bpayday\b/i,
    presets: [
      {
        id: 'live_pd',
        label: 'Live Heist',
        live: true,
        mode: 'Heist',
        maps: ['First World Bank', 'Shadow Raid', 'Cook Off', 'No Rest for the Wicked', 'Gold & Sharke', 'Road Rage', 'Hoxton Breakout'],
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
        label: 'Live Mission (Pick Biome)',
        live: true,
        mode: 'Hazard 5',
        maps: ['Crystalline Caverns', 'Salt Pits', 'Magma Core', 'Hollow Bough', 'Glacial Strata', 'Radioactive Exclusion Zone', 'Fungus Bogs', 'Dense Biozone', 'Azure Weald'],
        stateCycle: ['Mining Morkite', 'Swarm Incoming!', 'Running to Drop Pod!'],
        partySize: 4,
        partyMax: 4
      },
      { id: 'rig', label: 'Space Rig 17', live: false, details: 'Space Rig 17', state: 'At the Abyss Bar', partySize: 1, partyMax: 4 }
    ]
  },
  {
    match: /\b(ea sports fc|fifa)\b/i,
    presets: [
      {
        id: 'live_fc',
        label: 'Live Ultimate Team',
        live: true,
        mode: 'Ultimate Team',
        target: 5,
        maps: ['Division Rivals', 'FC Champions', 'Squad Battles'],
        partySize: 1,
        partyMax: 1
      },
      { id: 'clubs', label: 'Clubs Match', live: false, details: 'Clubs', state: 'In Match', partySize: 5, partyMax: 11 }
    ]
  },
  {
    match: /\b(street fighter 6|tekken 8|mortal kombat)\b/i,
    presets: [
      {
        id: 'live_fg',
        label: 'Live Ranked Set',
        live: true,
        mode: 'Ranked Match',
        target: 3,
        maps: ['Ranked Set', 'Online Match'],
        partySize: 1,
        partyMax: 2
      },
      { id: 'training', label: 'Training Mode', live: false, details: 'Training Mode', state: 'Practicing Combos' },
      { id: 'battle_hub', label: 'Battle Hub', live: false, details: 'Battle Hub', state: 'Waiting for a Match' }
    ]
  },
  {
    match: /\bvrchat\b/i,
    presets: [
      {
        id: 'live_vrc',
        label: 'Live World Hop (Pick World)',
        live: true,
        mode: 'In World',
        maps: ['The Black Cat', 'Murder 4', 'Prison Escape', 'Just B Club 3.0', 'Sunset Bar', 'Midnight Rooftop'],
        stateCycle: ['Hanging Out', 'Playing with Friends', 'World Hopping'],
        partySize: 1,
        partyMax: 40
      }
    ]
  },
  {
    match: /\bvisual studio code\b/i,
    presets: [
      {
        id: 'live_vsc',
        label: 'Live Coding Session',
        live: true,
        steps: [
          { details: 'Editing server.js', state: 'Workspace: project-nexus' },
          { details: 'Editing index.html', state: 'Workspace: project-nexus' },
          { details: 'Debugging Node.js', state: 'Workspace: project-nexus' }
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
        label: 'Live Chess Session',
        live: true,
        steps: [
          { details: 'Main Menu', state: 'Searching for Opponent' },
          { details: 'Rapid 10+0', state: 'In Game • Move 18' },
          { details: 'Puzzles', state: 'Solving Tactics' }
        ]
      },
      { id: 'rapid', label: 'Playing Rapid 10+0', live: false, details: 'Rapid 10+0', state: 'In Game' }
    ]
  },
  {
    match: /\bdeadlock\b/i,
    presets: [
      {
        id: 'live_deadlock',
        label: 'Live 6v6 Match',
        live: true,
        steps: [
          { details: 'Hideout', state: 'In Queue', partySize: 1, partyMax: 6 },
          { details: '6v6 Match', state: 'Laning Phase', partySize: 6, partyMax: 6 },
          { details: '6v6 Match', state: 'Mid Game • Urn Run', partySize: 6, partyMax: 6 },
          { details: '6v6 Match', state: 'Mid Boss Fight', partySize: 6, partyMax: 6 },
          { details: '6v6 Match', state: 'Sieging the Patron', partySize: 6, partyMax: 6 }
        ]
      },
      { id: 'sandbox', label: 'Hero Sandbox', live: false, details: 'Hero Sandbox', state: 'Testing Builds' }
    ]
  },
  {
    match: /\bmonster hunter\b/i,
    presets: [
      {
        id: 'live_mhw',
        label: 'Live Hunt (Pick Locale)',
        live: true,
        maps: ['Windward Plains', 'Scarlet Forest', 'Oilwell Basin', 'Iceshard Cliffs', 'Ruins of Wyveria', 'Ancient Forest', 'Wildspire Waste', 'Coral Highlands'],
        steps: [
          { details: 'Base Camp • {map}', state: 'Preparing Gear', partySize: 1, partyMax: 4 },
          { details: 'Hunting • {map}', state: 'Tracking Monster', partySize: 4, partyMax: 4 },
          { details: 'Hunting • {map}', state: 'In Combat', partySize: 4, partyMax: 4 },
          { details: 'Hunting • {map}', state: 'Final Phase • Skull Icon', partySize: 4, partyMax: 4 }
        ]
      },
      { id: 'hub', label: 'Gathering Hub', live: false, details: 'Gathering Hub', state: 'Eating at Canteen', partySize: 1, partyMax: 4 }
    ]
  },
  {
    match: /\bpath of exile\b/i,
    presets: [
      {
        id: 'live_poe',
        label: 'Live Atlas Mapping',
        live: true,
        maps: ['Dunes', 'Crimson Temple', 'Cemetery', 'Jungle Valley', 'Strand', 'Desert Spring', 'City Square', 'Toxic Sewer'],
        steps: [
          { details: 'Hideout', state: 'Rolling Maps & Stash' },
          { details: 'Atlas • {map}', state: 'Clearing Map', partySize: 1, partyMax: 6 },
          { details: 'Atlas • {map}', state: 'Map Boss Fight', partySize: 1, partyMax: 6 },
          { details: 'Endgame', state: 'Pinnacle Boss Attempt' }
        ]
      },
      { id: 'hideout', label: 'In Hideout', live: false, details: 'In Hideout', state: 'Trading & Crafting' }
    ]
  },
  {
    match: /\bblack myth:?\s*wukong\b/i,
    presets: [
      {
        id: 'live_bmw',
        label: 'Live Journey (Pick Chapter)',
        live: true,
        maps: ['Black Wind Mountain', 'Yellow Wind Ridge', 'The New West', 'The Webbed Hollow', 'Flaming Mountains', 'Mount Huaguo'],
        steps: [
          { details: '{map}', state: 'Exploring Shrine Route' },
          { details: '{map}', state: 'Fighting Yaoguai Chief' },
          { details: '{map}', state: 'Boss Battle in Progress' },
          { details: '{map}', state: 'Upgrading Stances at Shrine' }
        ]
      }
    ]
  },
  {
    match: /\bforza horizon\b/i,
    presets: [
      {
        id: 'live_fh5',
        label: 'Live Horizon Session',
        live: true,
        maps: ['Guanajuato', 'Baja California', 'Sierra Nueva', 'Hot Wheels Park', 'Horizon Festival Mexico'],
        steps: [
          { details: 'Freeroam • {map}', state: 'Cruising with Convoy', partySize: 3, partyMax: 12 },
          { details: 'Horizon Open • {map}', state: 'Road Racing • Lobby', partySize: 12, partyMax: 12 },
          { details: 'Horizon Open • {map}', state: 'Street Race in Progress', partySize: 12, partyMax: 12 },
          { details: 'Drift Zone • {map}', state: 'Chasing Personal Best' }
        ]
      },
      { id: 'garage', label: 'Horizon Garage', live: false, details: 'Festival Garage', state: 'Tuning & Liveries' }
    ]
  },
  {
    match: /\b(euro truck simulator|american truck simulator|ets2|ats)\b/i,
    presets: [
      {
        id: 'live_truck',
        label: 'Live Cargo Delivery',
        live: true,
        maps: ['Berlin → Prague', 'London → Paris', 'Munich → Milan', 'Los Angeles → Las Vegas', 'Seattle → Portland', 'Dallas → Houston'],
        steps: [
          { details: 'Loading Bay', state: 'Accepting Job • {map}' },
          { details: 'On the Highway', state: 'Delivering Cargo • {map}' },
          { details: 'Rest Stop', state: 'Refueling & Inspection' },
          { details: 'Arriving', state: 'Parking Trailer • {map}' }
        ]
      },
      { id: 'convoy', label: 'TruckersMP Convoy', live: false, details: 'TruckersMP', state: 'Driving in Convoy' }
    ]
  },
  {
    match: /\b(assetto corsa|f1\s*2[345])\b/i,
    presets: [
      {
        id: 'live_f1',
        label: 'Live Race Weekend (Pick Circuit)',
        live: true,
        maps: ['Monza', 'Spa-Francorchamps', 'Silverstone', 'Suzuka', 'Monaco', 'Interlagos', 'Red Bull Ring', 'COTA'],
        steps: [
          { details: '{map}', state: 'Free Practice • Out Lap' },
          { details: '{map}', state: 'Qualifying • Flying Lap' },
          { details: '{map}', state: 'Race • In Stint' },
          { details: '{map}', state: 'Final Lap • Push Mode' }
        ]
      },
      { id: 'hotlap', label: 'Hotlap Session', live: false, mode: 'Hotlap', stateText: 'Setting Lap Times', maps: ['Monza', 'Spa-Francorchamps', 'Silverstone', 'Suzuka'] }
    ]
  },
  {
    match: /\bbeamng\.?drive\b/i,
    presets: [
      {
        id: 'live_beamng',
        label: 'Live Freeroam (Pick Map)',
        live: true,
        maps: ['West Coast USA', 'East Coast USA', 'Italy', 'Utah', 'Jungle Rock Island', 'Gridmap v2'],
        steps: [
          { details: 'Freeroam • {map}', state: 'Cruising' },
          { details: 'Time Trial • {map}', state: 'Racing Against Clock' },
          { details: 'Scenario • {map}', state: 'In Pursuit' },
          { details: 'Garage • {map}', state: 'Swapping Parts' }
        ]
      }
    ]
  },
  {
    match: /\b(brawlhalla|super smash bros)\b/i,
    presets: [
      { id: 'live_smash_1v1', label: 'Live Ranked 1v1', live: true, mode: 'Ranked 1v1', target: 3, maps: ['Small Battlefield', 'Battlefield', 'Final Destination', 'Smashville', 'Demon Island', 'Miami Dome'] },
      { id: 'live_smash_2v2', label: 'Live Ranked 2v2', live: true, mode: 'Ranked 2v2', target: 3, maps: ['Small Battlefield', 'Battlefield', 'Hollow Bastion', 'Enigma'], partySize: 2, partyMax: 2 },
      { id: 'lobby', label: 'Training Room', live: false, details: 'Training Room', state: 'Practicing Combos' }
    ]
  },
  {
    match: /\bstumble guys\b/i,
    presets: [
      {
        id: 'live_stumble',
        label: 'Live Party Match',
        live: true,
        steps: [
          { details: 'In Lobby', state: 'Searching for Match', partySize: 1, partyMax: 4 },
          { details: 'Round 1', state: 'Qualifying • 32 Players', partySize: 32, partyMax: 32 },
          { details: 'Round 2', state: 'Survival • 16 Players', partySize: 16, partyMax: 32 },
          { details: 'Final Round', state: 'Crown Clash • 8 Players', partySize: 8, partyMax: 32 }
        ]
      }
    ]
  },
  {
    match: /\bark:?\s*survival\b/i,
    presets: [
      {
        id: 'live_ark',
        label: 'Live Survival (Pick Map)',
        live: true,
        maps: ['The Island', 'Scorched Earth', 'Aberration', 'Extinction', 'Ragnarok', 'The Center'],
        steps: [
          { details: '{map}', state: 'Gathering Resources' },
          { details: '{map}', state: 'Taming Creatures' },
          { details: '{map}', state: 'Building & Breeding at Base' },
          { details: '{map}', state: 'Exploring Cave • Boss Prep' }
        ]
      }
    ]
  },
  {
    match: /\bsubnautica\b/i,
    presets: [
      {
        id: 'live_subnautica',
        label: 'Live Diving Session',
        live: true,
        maps: ['Safe Shallows', 'Kelp Forest', 'Grassy Plateaus', 'Blood Kelp Zone', 'Lost River', 'Lava Zone'],
        steps: [
          { details: '{map}', state: 'Exploring with Seamoth' },
          { details: '{map}', state: 'Scanning Fragments' },
          { details: '{map}', state: 'Expanding Habitat Base' },
          { details: '{map}', state: 'Deep Dive • Prawn Suit' }
        ]
      }
    ]
  },
  {
    match: /\b(factorio|satisfactory)\b/i,
    presets: [
      {
        id: 'live_factory',
        label: 'Live Factory Build',
        live: true,
        steps: [
          { details: 'Factory Floor', state: 'Optimizing Conveyor Lines' },
          { details: 'Power Grid', state: 'Expanding Generators' },
          { details: 'Automation', state: 'Building Next Production Tier' },
          { details: 'Logistics', state: 'Setting Up Train Network' }
        ]
      }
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
  const idx = Math.abs(Math.floor(Number(st && st.mapIdx) || 0));
  return preset.maps[idx % preset.maps.length];
}

// Fills {map} / {mode} in preset text (used by map-aware presets); always returns a safe, length-capped string
function dynFmt(tpl, preset, mapName) {
  if (tpl === undefined || tpl === null) return '';
  return String(tpl)
    .replace(/\{map\}/g, mapName || '')
    .replace(/\{mode\}/g, (preset && preset.mode) || '')
    .slice(0, 128);
}

// Step-based presets that are a single match (they end with a result, then queue again); the rest just loop
const DYNAMIC_MATCH_STEP_PRESETS = new Set(['live_deadlock', 'live_mhw', 'live_f1', 'live_stumble', 'live_br', 'live_reload', 'live_rift', 'live_match', 'live_fc', 'live_fg', 'live_hypixel', 'live_bloxfruits', 'live_wz', 'live_mp', 'live_search', 'live_qp', 'live_comp', 'live_stadium', 'live_quick', 'live_trial', 'live_phas', 'live_lc', 'live_eft', 'live_finals', 'live_tf2', 'live_show', 'live_hd2', 'live_halo', 'live_l4d2', 'live_pd', 'live_drg']);

function applyDynamicStepToPayloadRaw(payload, preset) {
  if (!preset) return;
  const st = payload.dynState || (payload.dynState = { step: 0, myScore: 0, enemyScore: 0, mapIdx: 0, phase: 'match' });
  const mapName = resolveDynamicMapName(payload, preset, st);
  const isVal = /\bvalorant\b/i.test(payload.name || '');
  const modeMap = isVal ? `${preset.mode} — ${mapName}` : `${preset.mode} (${mapName})`;

  if (st.phase === 'postmatch') {
    const won = st.myScore >= st.enemyScore;
    if (preset.br) {
      const brMode = preset.br.mode || preset.mode || payload.name;
      payload.details = mapName ? `${brMode} • ${mapName}` : brMode;
      payload.state = st.brWon
        ? `Victory! • ${st.myScore} ${preset.br.elimLabel || 'Elims'}`
        : `Placed #${st.brPlace || 3} • ${st.myScore} ${preset.br.elimLabel || 'Elims'}`;
    } else if (preset.soloKills) {
      payload.details = isVal ? `${preset.mode} (${mapName}) ${st.myScore} / ${preset.killTarget || 40} Kills` : modeMap;
      payload.state = isVal ? 'Match Complete' : `Match Complete • ${st.myScore} / ${preset.killTarget || 40} Kills`;
    } else if (preset.target || preset.teamKills) {
      payload.details = isVal ? `${preset.mode} (${mapName}) ${st.myScore} - ${st.enemyScore}` : modeMap;
      payload.state = isVal ? 'Match Complete' : `${won ? 'Victory' : 'Defeat'} • ${st.myScore} - ${st.enemyScore}`;
    } else if (Array.isArray(preset.steps) && preset.steps.length) {
      const lastStep = preset.steps[preset.steps.length - 1];
      payload.details = dynFmt(lastStep.details, preset, mapName);
      payload.state = 'Match Complete';
    } else {
      payload.details = `${preset.mode || payload.name} • Match Complete`;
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
    payload.state = st.lobbyText || (isVal ? 'Open Party' : 'In Menu');
    if (preset.partySize && !payload._userSetParty) {
      payload.partySize = preset.partySize;
      payload.partyMax = preset.partyMax || 5;
    }
    return;
  }

  if (st.phase === 'queue') {
    payload.details = 'In Queue';
    payload.state = preset.mode || 'Matchmaking';
    if (preset.partySize && !payload._userSetParty) {
      payload.partySize = preset.partySize;
      payload.partyMax = preset.partyMax || 5;
    }
    return;
  }

  if (st.phase === 'agent_select') {
    payload.details = isVal ? `Agent Select — ${mapName || 'Random'}` : `Agent Select (${mapName || 'Random'})`;
    payload.state = 'Picking Agents';
    if (preset.partySize && !payload._userSetParty) {
      payload.partySize = preset.partySize;
      payload.partyMax = preset.partyMax || 5;
    }
    return;
  }

  if (st.phase === 'range') {
    payload.details = isVal ? 'The Range' : 'Practice Mode';
    payload.state = 'Warming Up';
    return;
  }

  if (preset.br) {
    const brMode = preset.br.mode || preset.mode || payload.name;
    payload.details = mapName ? `${brMode} • ${mapName}` : brMode;
    const rem = st.brRemaining != null ? st.brRemaining : (preset.br.startCount || 100);
    const unit = preset.br.unit || 'Players';
    const killsTxt = st.myScore > 0 ? ` • ${st.myScore} ${preset.br.elimLabel || 'Elims'}` : '';
    payload.state = `${rem} ${unit} Left${killsTxt}`;
    if (preset.partySize && !payload._userSetParty) {
      payload.partySize = Math.max(1, Math.min(preset.partySize, st.brPartyAlive || preset.partySize));
      payload.partyMax = preset.partyMax || preset.partySize;
    }
    return;
  }

  if (Array.isArray(preset.maps) && preset.maps.length && (preset.target || preset.killTarget || preset.stateCycle || preset.stateText)) {
    if (preset.soloKills) {
      if (isVal) {
        payload.details = `${preset.mode} (${mapName}) ${st.myScore} / ${preset.killTarget || 40} Kills`;
        payload.state = '';
      } else {
        payload.details = modeMap;
        payload.state = `${st.myScore} / ${preset.killTarget || 40} Kills`;
      }
    } else if (preset.target || preset.teamKills) {
      if (isVal) {
        payload.details = `${preset.mode} (${mapName}) ${st.myScore} - ${st.enemyScore}`;
        payload.state = '';
      } else {
        const target = preset.target || 13;
        const inOT = !preset.teamKills && st.myScore >= target - 1 && st.enemyScore >= target - 1;
        payload.details = modeMap;
        payload.state = inOT ? `Overtime • ${st.myScore} - ${st.enemyScore}` : `${st.myScore} - ${st.enemyScore}`;
      }
    } else if (Array.isArray(preset.stateCycle) && preset.stateCycle.length) {
      payload.details = modeMap;
      payload.state = preset.stateCycle[st.step % preset.stateCycle.length];
    } else {
      payload.details = modeMap;
      payload.state = preset.stateText || 'In Match';
    }
    if (preset.partySize && !payload._userSetParty) {
      payload.partySize = preset.partySize;
      payload.partyMax = preset.partyMax || 5;
    }
    return;
  }
  if (Array.isArray(preset.steps) && preset.steps.length) {
    const cur = preset.steps[(Math.abs(Math.floor(Number(st.step) || 0))) % preset.steps.length];
    payload.details = dynFmt(cur.details, preset, mapName);
    payload.state = dynFmt(cur.state, preset, mapName);
    if (cur.partySize && !payload._userSetParty) {
      payload.partySize = cur.partySize;
      payload.partyMax = cur.partyMax || 5;
    }
    return;
  }
  if (preset.details !== undefined) payload.details = dynFmt(preset.details, preset, mapName);
  if (preset.state !== undefined) payload.state = dynFmt(preset.state, preset, mapName);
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

function advanceDynamicGameStateRaw(payload) {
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
    // new_match or rematch (pick a random different map)
    if (onEnd === 'new_match' && !lockedMap && Array.isArray(preset.maps) && preset.maps.length > 1) {
      let nextIdx = Math.floor(Math.random() * preset.maps.length);
      if (nextIdx === st.mapIdx) nextIdx = (nextIdx + 1) % preset.maps.length;
      st.mapIdx = nextIdx;
    }
    st.phase = 'queue';
    st.myScore = 0;
    st.enemyScore = 0;
    st.step = 0;
    st.brRemaining = null;
    st.brPartyAlive = null;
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

  // Normal match progression (realistic random pacing)
  if (preset.br) {
    const startCnt = preset.br.startCount || 100;
    if (st.brRemaining == null) {
      st.brRemaining = startCnt - Math.floor(Math.random() * Math.max(2, Math.round(startCnt * 0.08)));
      st.myScore = 0;
      st.brPartyAlive = preset.partySize || 1;
      st.brWon = false;
      st.brPlace = 0;
    } else {
      const frac = st.brRemaining / startCnt;
      const dropMax = frac > 0.6 ? Math.max(4, Math.round(startCnt * 0.14))
        : (frac > 0.25 ? Math.max(2, Math.round(startCnt * 0.08)) : Math.max(1, Math.round(startCnt * 0.04)));
      const drop = 1 + Math.floor(Math.random() * dropMax);
      st.brRemaining = Math.max(preset.br.endThreshold || 1, st.brRemaining - drop);
      const kr = Math.random();
      const kInc = kr < 0.55 ? 0 : (kr < 0.90 ? 1 : 2);
      st.myScore = Math.min(25, (st.myScore || 0) + kInc);
      if (st.brPartyAlive > 1 && frac < 0.35 && Math.random() < 0.18) st.brPartyAlive--;
      if (st.brRemaining <= (preset.br.endThreshold || 1)) {
        st.brWon = Math.random() < 0.38;
        st.brPlace = st.brWon ? 1 : (2 + Math.floor(Math.random() * 3));
        st.phase = 'postmatch';
      }
    }
    applyDynamicStepToPayload(payload, preset);
    return { changed: true };
  }

  if (Array.isArray(preset.maps) && preset.maps.length && (preset.target || preset.killTarget)) {
    if (preset.soloKills) {
      const kt = preset.killTarget || 40;
      const r = Math.random();
      const inc = isVal
        ? (r < 0.20 ? 0 : (r < 0.75 ? 1 : (r < 0.95 ? 2 : 3)))
        : (r < 0.30 ? 0 : (r < 0.80 ? 1 : (r < 0.96 ? 2 : 3)));
      if (inc === 0 && st.myScore > 0) return { changed: false };
      st.myScore = Math.min(kt, st.myScore + (inc || 1));
      if (st.myScore >= kt) st.phase = 'postmatch';
    } else if (preset.teamKills) {
      const kt = preset.killTarget || 100;
      const myInc = isVal ? (1 + Math.floor(Math.random() * 4)) : (Math.random() < 0.25 ? 0 : (Math.random() < 0.8 ? 1 : 2));
      const enInc = isVal ? (1 + Math.floor(Math.random() * 4)) : (Math.random() < 0.25 ? 0 : (Math.random() < 0.8 ? 1 : 2));
      if (!isVal && myInc === 0 && enInc === 0 && st.myScore > 0) return { changed: false };
      st.myScore = Math.min(kt, st.myScore + (myInc || (st.myScore === 0 ? 1 : 0)));
      st.enemyScore = Math.min(kt, st.enemyScore + enInc);
      if (st.myScore >= kt || st.enemyScore >= kt) st.phase = 'postmatch';
    } else {
      const target = preset.target || 13;
      if (Math.random() < 0.52) st.myScore++;
      else st.enemyScore++;
      const isComp = /competitive|premier/i.test(preset.mode || '');
      if (isComp && st.myScore >= target - 1 && st.enemyScore >= target - 1) {
        if (Math.abs(st.myScore - st.enemyScore) >= 2 && (st.myScore >= target || st.enemyScore >= target)) {
          st.phase = 'postmatch';
        }
      } else if (st.myScore >= target || st.enemyScore >= target) {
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
    const isMatchSteps = Boolean(preset.matchEnds) || DYNAMIC_MATCH_STEP_PRESETS.has(preset.id);
    if (!isMatchSteps && preset.steps.length > 2 && Math.random() < 0.35) {
      let randStep = Math.floor(Math.random() * preset.steps.length);
      if (randStep === st.step) randStep = (randStep + 1) % preset.steps.length;
      st.step = randStep;
    } else if (st.step + 1 >= preset.steps.length) {
      if (isMatchSteps) st.phase = 'postmatch';
      else st.step = 0;
    } else {
      st.step++;
    }
  }
  applyDynamicStepToPayload(payload, preset);
  return { changed: true };
}
function applyDynamicStepToPayload(payload, preset) {
  try { applyDynamicStepToPayloadRaw(payload, preset); } catch (e) { console.error('Dynamic About step error:', e && e.message ? e.message : e); }
}
function advanceDynamicGameState(payload) {
  try { return advanceDynamicGameStateRaw(payload); } catch (e) {
    console.error('Dynamic About advance error:', e && e.message ? e.message : e);
    return { changed: false };
  }
}
function stopDynamicGame(entry) {
  if (!entry) return;
  entry.dynamicGameRunId = (entry.dynamicGameRunId || 0) + 1;
  entry.dynamicGameRunning = false;
  if (entry.dynamicGameTimer) {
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

  const myRunId = (entry.dynamicGameRunId = (entry.dynamicGameRunId || 0) + 1);
  entry.dynamicGameRunning = true;

  const scheduleNext = () => {
    if (entry.dynamicGameRunId !== myRunId || entry.slots?.game !== payload || !payload.dynamicAbout) {
      if (entry.dynamicGameRunId === myRunId) entry.dynamicGameRunning = false;
      return;
    }
    const isMatchLive = Boolean(preset.br || preset.soloKills || preset.teamKills || preset.target);
    const roll = Math.random();
    let waitMs;
    if (isMatchLive) {
      // Unpredictable real-match pacing: quick skirmish / normal round / longer clutch or rotation
      if (roll < 0.18) waitMs = 26000 + Math.floor(Math.random() * 14000);       // 26–40s
      else if (roll < 0.78) waitMs = 42000 + Math.floor(Math.random() * 26000);  // 42–68s
      else waitMs = 70000 + Math.floor(Math.random() * 35000);                   // 70–105s
    } else {
      // Step / exploration pacing: varied natural intervals
      if (roll < 0.20) waitMs = 38000 + Math.floor(Math.random() * 17000);       // 38–55s
      else if (roll < 0.80) waitMs = 58000 + Math.floor(Math.random() * 32000);  // 58–90s
      else waitMs = 92000 + Math.floor(Math.random() * 38000);                   // 92–130s
    }
    entry.dynamicGameTimer = setTimeout(async () => {
      entry.dynamicGameTimer = null;
      if (entry.dynamicGameRunId !== myRunId || entry.slots?.game !== payload || !payload.dynamicAbout) {
        if (entry.dynamicGameRunId === myRunId) entry.dynamicGameRunning = false;
        return;
      }
      const isReady = entry.mode === 'oauth'
        ? Boolean(entry.info?.connected && entry.oauthUserId)
        : Boolean(entry.info?.connected && entry.client && entry.client.user);
      if (!isReady) {
        // Reconnecting: keep loop alive and try again next tick
        if (entry.token || entry.mode === 'oauth') scheduleNext();
        return;
      }
      try {
        const res = advanceDynamicGameState(payload);
        if (res && res.stopRpc) {
          entry.slots.game = null;
          refreshPrimary(entry);
          if (liveSlots(entry).length > 0) {
            await syncFullDiscordPresence(entry).catch(() => {});
          } else {
            entry.info.activeGame = null;
            entry.info.activeDetails = null;
            entry.info.activeSlots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
            await forceClearActivityOnClient(entry).catch(() => {});
          }
          saveTokenStoreNow();
          return;
        }
        if (res && res.changed) {
          refreshPrimary(entry);
          if (entry.mode === 'oauth') entry.lastSent = null;
          await syncFullDiscordPresence(entry, { focusSlot: 'game' }).catch(() => {});
          if (entry.mode === 'oauth') saveOAuthStore();
          else saveTokenStore();
        }
        if (res && res.stopLoop) return;
      } catch (e) {}
      if (entry.dynamicGameRunId === myRunId && entry.slots?.game === payload && payload.dynamicAbout) {
        scheduleNext();
      } else if (entry.dynamicGameRunId === myRunId) {
        entry.dynamicGameRunning = false;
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
  stopCustomStatusRotator(entry);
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
  entry.info.activeSlots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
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
const DISCORD_DESKTOP_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) discord/1.0.9253 Chrome/148.0.7778.280 Electron/42.7.1 Safari/537.36';
const DISCORD_SUPER_PROPS = Buffer.from(JSON.stringify({
  os: 'Windows',
  browser: 'Discord Client',
  release_channel: 'stable',
  client_version: '1.0.9253',
  os_version: '10.0.26200',
  os_arch: 'x64',
  app_arch: 'x64',
  system_locale: 'en-US',
  has_client_mods: false,
  browser_user_agent: DISCORD_DESKTOP_UA,
  browser_version: '42.7.1',
  os_sdk_version: '26200',
  client_build_number: 594031,
  native_build_number: 88414,
  client_event_source: null
})).toString('base64');

function getGatewaySessionId(client, entry = null) {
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
    if (entry?.gatewaySessionId) return String(entry.gatewaySessionId);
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
      client_version: '1.0.9253',
      os_version: '10.0.26200',
      os_arch: 'x64',
      app_arch: 'x64',
      system_locale: 'en-US',
      has_client_mods: false,
      browser_user_agent: DISCORD_DESKTOP_UA,
      browser_version: '42.7.1',
      os_sdk_version: '26200',
      client_build_number: 594031,
      native_build_number: 88414,
      client_event_source: null,
      client_launch_id: entry?.clientLaunchId || crypto.randomUUID(),
      launch_signature: entry?.launchSignature || entry?.clientLaunchId || crypto.randomUUID(),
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
      'X-Discord-Locale': entry?.accountLocale || 'en-US',
      'X-Discord-Timezone': entry?.accountTimezone || 'UTC',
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
      'X-Discord-Locale': entry?.accountLocale || 'en-US',
      'X-Discord-Timezone': entry?.accountTimezone || 'UTC',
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
    if (res.ok) {
      entry.lastGameActivityStatus = { ok: true, status: res.status, variant: i + 1, installationIdSent: Boolean(entry.installationId), at: Date.now() };
      return (res.data && res.data.token) ? res.data : { ...(res.data || {}), token: base.token || null };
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
          'X-Discord-Locale': entry?.accountLocale || 'en-US',
          'X-Discord-Timezone': entry?.accountTimezone || 'UTC',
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

function getExecutableFingerprint(entry, game = null) {
  const uid = String(entry?.info?.userId || entry?.sid || 'discord');
  if (game && game.id) {
    if (!entry._gameFingerprints) entry._gameFingerprints = new Map();
    const cacheKey = `${uid}:${game.id}`;
    if (entry._gameFingerprints.has(cacheKey)) return entry._gameFingerprints.get(cacheKey);
    if (entry._gameFingerprints.size > 250) entry._gameFingerprints.clear();
    const sha = s => crypto.createHash('sha256').update(s).digest();
    const exeName = String(game.exeName || gameExeById.get(game.id) || 'game.exe').toLowerCase();
    const seed = `${game.id}:${exeName}:${uid}`;
    const hHeader = sha(`pe_header_${seed}`);
    const hUuid = sha(`pe_guid_${seed}`);
    const hSection = sha(`pe_section_${seed}`);
    const hCert = sha(`pe_cert_${seed}`);
    const key = sha(`${uid}https://discord.com/careers`);
    const buf = Buffer.alloc(146);
    const sizeSeed = ((hHeader[0] << 16) | (hHeader[1] << 8) | hHeader[2]) + 8388608;
    const buildEpoch = 1735689600 + ((hUuid[0] << 16) | (hUuid[1] << 8) | hUuid[2]);
    buf[0] = 1;
    buf[1] = 3;
    buf.writeBigUInt64LE(BigInt(sizeSeed), 2);
    buf.writeUInt32LE(buildEpoch >>> 0, 10);
    buf.writeUInt32LE(sizeSeed >>> 0, 14);
    hHeader.copy(buf, 18);
    hUuid.copy(buf, 50);
    hSection.copy(buf, 82);
    hCert.copy(buf, 114);
    for (let i = 1; i < buf.length; i++) buf[i] ^= key[(i - 1) & 31];
    const fp = buf.toString('base64');
    entry._gameFingerprints.set(cacheKey, fp);
    return fp;
  }
  if (entry && entry._execFingerprint) return entry._execFingerprint;
  const sha = s => crypto.createHash('sha256').update(s).digest();
  const headerHash = sha('pe_header_' + uid);
  const machineHash = sha(crypto.randomUUID() + uid);
  const sectionHash = sha('pe_section_' + uid);
  const certHash = sha('pe_cert_' + uid);
  const buf = Buffer.alloc(146);
  buf[0] = 1;
  buf[1] = 3;
  buf.writeBigUInt64LE(65432100n, 2);
  buf.writeUInt32LE(1735689600, 10);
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
    const activeStatus = entry.statusType || entry.slots?.[entry.lastSlot]?.statusType || entry.customStatus?.statusType || 'online';
    const appState = activeStatus === 'idle' ? 'unfocused' : 'focused';
    const accLocale = entry.accountLocale || 'en-US';
    const accTz = entry.accountTimezone || 'UTC';
    const events = eventList.map(ev => {
      entry.scienceSeq = (entry.scienceSeq || 0) + 1;
      return {
        type: ev.type,
        properties: {
          client_track_timestamp: now,
          client_launch_id: entry.clientLaunchId || crypto.randomUUID(),
          client_heartbeat_session_id: entry.heartbeatSessionId || crypto.randomUUID(),
          event_sequence_number: entry.scienceSeq,
          client_app_state: appState,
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
      'X-Discord-Locale': accLocale,
      'X-Discord-Timezone': accTz,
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
    if (r.status === 400 || r.status === 401) {
      entry.analyticsToken = '';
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
  gs.stopped = true;
  entry.gameSession = null;
  if (gs.earlyTimer) { clearTimeout(gs.earlyTimer); gs.earlyTimer = null; }
  if (gs.earlyTimer2) { clearTimeout(gs.earlyTimer2); gs.earlyTimer2 = null; }
  if (gs.focusTimer) { clearTimeout(gs.focusTimer); gs.focusTimer = null; }
  if (gs.timer) { clearTimeout(gs.timer); clearInterval(gs.timer); gs.timer = null; }
  if (entry.gameRetryTimer) { clearTimeout(entry.gameRetryTimer); entry.gameRetryTimer = null; }
  const hasAuth = Boolean(entry.token || (entry.mode === 'oauth' && entry.oauthUserId));
  if (!hasAuth) return;
  const stopNow = Date.now();
  const finalTrackedMs = Math.max(1000, Math.min(30 * 60 * 1000, stopNow - (gs.lastScienceAt || gs.lastSentAt)));
  await Promise.race([sendGameScienceBatch(entry, [
    {
      type: 'running_game_heartbeat',
      properties: {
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
      }
    },
    {
      type: 'close_game',
      properties: {
        game: gs.gameName,
        game_id: gs.appId,
        executable_name: gs.exePath,
        executable_path: gs.exePath,
        duration_ms: Math.max(1000, stopNow - gs.startedAt),
        game_session_id: gs.gameSessionId,
        launch_signature: gs.launchSignature,
        verified: true,
        detection_method: 'verified_game'
      }
    }
  ]).catch(() => {}), sleep(1800)]);

  if (!gs.token) return;
  const sid = getGatewaySessionId(entry.client, entry);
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
  const isMediaNative = Boolean(payload && payload.slot === 'media' && payload.mediaKind !== 'crunchyroll' && isDiscordId(appId) && appId !== DISCORD_CLIENT_ID && appId !== '463151177836658699');
  const isRealGame = Boolean(
    payload &&
    isDiscordId(appId) &&
    appId !== DISCORD_CLIENT_ID &&
    (isMediaNative || (actType === 'PLAYING' && appId !== '463151177836658699'))
  );
  if (!isRealGame) {
    await stopGameActivitySession(entry);
    return;
  }
  if (entry.gameSession && entry.gameSession.appId === appId && !entry.gameSession.stopped) {
    const curGs = entry.gameSession;
    curGs.reconnecting = false;
    const nowSync = Date.now();
    const newName = String(payload.name || curGs.gameName || '').trim();
    if (newName) curGs.gameName = newName;
    if (payload._exePath) {
      curGs.exePath = String(payload._exePath).slice(0, 128);
      curGs.exeName = curGs.exePath.split(/[\/]/).pop() || curGs.exeName;
    }
    if (!curGs.lastActivitySyncAt || (nowSync - curGs.lastActivitySyncAt) >= 8000) {
      curGs.lastActivitySyncAt = nowSync;
      sendGameScienceEvent(entry, 'activity_updated', {
        activity_type: ({ PLAYING: 0, STREAMING: 1, LISTENING: 2, WATCHING: 3, COMPETING: 5 }[actType] ?? 0),
        application_id: appId,
        game_id: appId,
        game_name: curGs.gameName,
        executable_name: curGs.exePath,
        game_session_id: curGs.gameSessionId,
        has_details: Boolean(payload.details),
        has_state: Boolean(payload.state),
        has_images: Boolean(payload.largeImage || payload.smallImage),
        has_timestamps: Boolean(payload.timestampMode && payload.timestampMode !== 'none'),
        has_buttons: Boolean(Array.isArray(payload.buttons) && payload.buttons.length),
        party_id: payload.partyId || null,
        activity_status_enabled: true,
        launch_signature: curGs.launchSignature
      }).catch(() => {});
    }
    return;
  }
  await stopGameActivitySession(entry);

  // Ensure Data & Privacy consents + show_current_game are enabled BEFORE firing initial game signals (max 2s wait)
  if (!entry.info?.activitySharing?.enabled || !entry.info?.activitySharing?.consentsEnabled) {
    await Promise.race([
      ensureActivitySharing(entry).then(s => { if (entry.info) entry.info.activitySharing = s; }).catch(() => {}),
      delayUnref(2000)
    ]);
  }
  if (!entry.installationId) {
    await Promise.race([ensureInstallationId(entry).catch(() => ''), delayUnref(1500)]);
  }

  const sid = getGatewaySessionId(entry.client, entry);
  const gameName = String(payload.name || '').trim();
  const nativeMeta = resolveNativeGameMeta(appId, gameName, payload);
  const exePath = nativeMeta.exePath;
  const exeName = nativeMeta.exeName;
  const distributor = nativeMeta.distributor;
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
    lastActivitySyncAt: now,
    exePath,
    exeName,
    stopped: false,
    heartbeatInFlight: false,
    timer: null,
    earlyTimer: null,
    earlyTimer2: null,
    focusTimer: null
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
        executable_name: exeName,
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
        game_platform: plat || 'desktop',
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
        executable_name: exeName,
        executable_fingerprint: fingerprint,
        voice_channel_id: null,
        voice_channel_type: null,
        voice_channel_bitrate: null,
        voice_channel_guild_id: null,
        distributor: distributor,
        hidden_by_distributor: false,
        accessibility_features: 0,
        rendered_locale: entry.accountLocale || 'en-US',
        game_session_id: gameSessionId,
        launch_signature: launchSignature,
        client_rtc_state: null
      }
    },
    {
      type: 'running_game_added',
      properties: {
        game: gameName,
        game_id: appId,
        executable_name: exeName,
        executable_path: exePath,
        distributor: distributor,
        verified: true,
        detection_method: 'verified_game',
        game_detection_enabled: true,
        game_session_id: gameSessionId,
        launch_signature: launchSignature
      }
    },
    {
      type: 'activity_updated',
      properties: {
        activity_type: ({ PLAYING: 0, STREAMING: 1, LISTENING: 2, WATCHING: 3, COMPETING: 5 }[actType] ?? 0),
        application_id: appId,
        game_id: appId,
        game_name: gameName,
        has_details: Boolean(payload.details),
        has_state: Boolean(payload.state),
        has_images: Boolean(payload.largeImage || payload.smallImage),
        has_timestamps: Boolean(payload.timestampMode && payload.timestampMode !== 'none'),
        has_buttons: Boolean(Array.isArray(payload.buttons) && payload.buttons.length),
        executable_name: exePath,
        game_session_id: gameSessionId,
        party_id: payload.partyId || null,
        activity_status_enabled: true,
        launch_signature: launchSignature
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
      session_id: getGatewaySessionId(entry.client, entry) || sid,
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
    if (gs.stopped || entry.gameSession !== gs || !hbAuth || !entry.info?.connected) {
      if (gs.timer) { clearInterval(gs.timer); gs.timer = null; }
      return;
    }
    if (gs.heartbeatInFlight) return;
    gs.heartbeatInFlight = true;
    try {
    const hbNow = Date.now();
    const elapsed = Math.min(1800, Math.max(1, Math.round((hbNow - gs.lastSentAt) / 1000)));
    const trackedMs = Math.max(1000, Math.min(30 * 60 * 1000, hbNow - (gs.lastScienceAt || gs.lastSentAt)));
    gs.lastScienceAt = hbNow;

    sendGameScienceEvent(entry, 'running_game_heartbeat', {
      game_id: gs.appId,
      game_name: gs.gameName,
      game_executable: gs.exePath,
      executable_name: gs.exeName || gs.exePath,
      game_detection_enabled: true,
      initial_heartbeat: false,
      final_heartbeat: false,
      game_session_id: gs.gameSessionId,
      duration_tracked_ms: trackedMs,
      launch_signature: gs.launchSignature
    }).catch(() => {});

    const curSid = getGatewaySessionId(entry.client, entry);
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
    } finally {
      gs.heartbeatInFlight = false;
    }
  };

  // Send game_focused + overlay_initialized 3s after launch, just like real Discord Desktop
  gs.focusTimer = setTimeout(() => {
    gs.focusTimer = null;
    if (entry.gameSession !== gs || !entry.info?.connected) return;
    sendGameScienceBatch(entry, [
      {
        type: 'game_focused',
        properties: {
          game: gs.gameName,
          game_id: gs.appId,
          executable_name: gs.exePath,
          game_session_id: gs.gameSessionId,
          launch_signature: gs.launchSignature
        }
      },
      {
        type: 'overlay_initialized',
        properties: {
          game_id: gs.appId,
          game_name: gs.gameName,
          executable_name: gs.exePath,
          game_session_id: gs.gameSessionId,
          overlay_method: 'Disabled',
          is_overlay_enabled: false,
          is_overlay_game_enabled: true,
          launch_signature: gs.launchSignature
        }
      }
    ]).catch(() => {});
  }, 3000);
  if (gs.focusTimer.unref) gs.focusTimer.unref();

  // Fast 5s, 15s & 35s initial heartbeats, then every 60s so Game Variety & Game Time register immediately
  gs.earlyTimer = setTimeout(() => {
    gs.earlyTimer = null;
    heartbeat().catch(() => {});
    if (entry.gameSession === gs) {
      gs.earlyTimer = setTimeout(() => {
        gs.earlyTimer = null;
        heartbeat().catch(() => {});
        if (entry.gameSession === gs) {
          gs.earlyTimer2 = setTimeout(() => { gs.earlyTimer2 = null; heartbeat().catch(() => {}); }, 20 * 1000);
          if (gs.earlyTimer2.unref) gs.earlyTimer2.unref();
        }
      }, 10 * 1000);
      if (gs.earlyTimer.unref) gs.earlyTimer.unref();
    }
  }, 5 * 1000);
  if (gs.earlyTimer.unref) gs.earlyTimer.unref();
  const scheduleNextHb = () => {
    if (gs.stopped || entry.gameSession !== gs) return;
    const jitterMs = 56000 + Math.floor(Math.random() * 8000);
    gs.timer = setTimeout(() => {
      gs.timer = null;
      heartbeat().catch(() => {}).finally(() => scheduleNextHb());
    }, jitterMs);
    if (gs.timer.unref) gs.timer.unref();
  };
  scheduleNextHb();
}

async function syncFullDiscordPresence(entry, syncOpts = {}) {
  if (entry.mode === 'oauth') return syncOAuthPresence(entry, syncOpts);
  if (!entry.client || !entry.info.connected) return { imageWarnings: {}, bySlot: {} };

  const syncSeq = (entry.syncSeq = (entry.syncSeq || 0) + 1);
  const live = liveSlots(entry);
  const lastPayload = entry.slots[entry.lastSlot];
  const statusVal = entry.statusType
    || (entry.customStatus && entry.customStatus.statusType)
    || (lastPayload && lastPayload.statusType)
    || (live.map(([, p]) => p.statusType).find(Boolean))
    || 'online';
  entry.info.statusType = statusVal;
  entry.info.device = entry.device || 'desktop';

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
      slot,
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

  const primary = SLOT_NAMES.map(k => entry.slots[k]).find(Boolean) || null;
  entry.info.activeGame = primary && primary.name ? primary.name.trim() : null;
  entry.info.activeDetails = primary && primary.details ? String(primary.details).trim() : null;
  entry.info.activeSlots = Object.fromEntries(SLOT_NAMES.map(k => [k, entry.slots[k] && entry.slots[k].name ? entry.slots[k].name.trim() : null]));

  const wsReady = entry.client?.ws?.status === undefined || entry.client.ws.status === 0;
  try {
    if (!entry.client?.user) throw new Error('Discord client reconnecting');
    entry.client.user.setPresence({
      status: statusVal,
      afk: statusVal === 'idle',
      activities
    });
    if (wsReady) entry.lastPresenceAssertAt = Date.now();
    if (syncOpts.focusSlot && activities.length > 0) {
      const t = setTimeout(() => {
        try {
          if (entry.syncSeq === syncSeq && entry.client?.user && entry.info?.connected) {
            entry.client.user.setPresence({ status: statusVal, afk: statusVal === 'idle', activities });
          }
        } catch (e) {}
      }, 1200);
      if (t.unref) t.unref();
    }
  } catch (e) {
    try {
      if (entry.client?.user) {
        if (activities.length > 0) entry.client.user.setActivity(activities[activities.length - 1]);
        else entry.client.user.setActivity(null);
        if (wsReady) entry.lastPresenceAssertAt = Date.now();
      } else if (entry.token) {
        entry.info.connected = false;
      }
    } catch (e2) {}
  }

  scheduleMediaLoop(entry);
  startOrSyncGameActivitySession(entry, entry.slots.game || entry.slots.media).catch(() => {});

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
      if (s.locale && typeof s.locale === 'string') entry.accountLocale = s.locale.trim();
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

let serverShuttingDown = false;

function start247KeepAlive(entry) {
  if (entry.keepAliveTimer) clearInterval(entry.keepAliveTimer);
  entry.reconnectFails = 0;
  entry.nextReconnectAt = 0;
  entry.lastPresenceAssertAt = Date.now();
  entry.keepAliveTimer = setInterval(async () => {
    if (serverShuttingDown || entry._shuttingDown || !entry.token || entry.reconnecting) return;
    const wsStatus = entry.client?.ws?.status;
    const isAlive = Boolean(
      entry.client &&
      entry.info.connected &&
      entry.client.user &&
      (wsStatus === undefined || wsStatus === 0)
    );
    if (isAlive) {
      entry.reconnectFails = 0;
      // Do not periodically re-sync/restart active RPCs on a timer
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
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const resp = await fetchWithTimeout('https://discord.com/api/v9/users/@me', {
        headers: {
          Authorization: token,
          'User-Agent': DISCORD_DESKTOP_UA
        }
      }, 3500);
      if (resp.status === 401) {
        throw new Error('Invalid or expired Discord token. Copy a fresh token and try again.');
      }
      if (resp.status === 429 && attempt < 2) {
        await new Promise(r => setTimeout(r, 300));
        continue;
      }
      if (resp.ok) {
        return await resp.json();
      }
      if (attempt === 2) return null;
    } catch (e) {
      if (e.message && e.message.includes('Invalid or expired')) throw e;
      if (attempt === 2) return null;
    }
  }
  return null;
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

  const VALID_LOGIN_DEVICES = ['android', 'mobile', 'ios', 'browser', 'web', 'embedded', 'console', 'xbox', 'ps5', 'ps4', 'vr', 'quest', 'meta_quest'];
  const rawDev = String(deviceOverride || entry.device || '').toLowerCase();
  const activeDevice = VALID_LOGIN_DEVICES.includes(rawDev) ? rawDev : 'desktop';
  const { wsProps } = resolveDeviceProperties(activeDevice);
  const useMinimalFallback = attempt >= 2;

  return new Promise((resolve, reject) => {
    let settled = false;
    const clientOpts = {
      checkUpdate: false,
      restRequestTimeout: 10000
    };
    if (!useMinimalFallback && activeDevice !== 'desktop') {
      clientOpts.ws = { properties: wsProps };
    }
    if (selfbotLib.Options && typeof selfbotLib.Options.cacheWithLimits === 'function') {
      clientOpts.makeCache = selfbotLib.Options.cacheWithLimits({
        MessageManager: 0,
        ReactionManager: 0,
        GuildBanManager: 0,
        GuildInviteManager: 0,
        GuildStickerManager: 0,
        GuildScheduledEventManager: 0,
        GuildMemberManager: 0,
        UserManager: 0,
        PresenceManager: 0,
        ThreadManager: 0,
        ThreadMemberManager: 0,
        VoiceStateManager: 0,
        StageInstanceManager: 0,
        GuildEmojiManager: 0,
        BaseGuildEmojiManager: 0,
        ApplicationCommandManager: 0
      });
    }

    const client = new Client(clientOpts);

    client.on('raw', (packet) => {
      try {
        if (packet?.t === 'READY' && packet?.d) {
          if (packet.d.session_id) entry.gatewaySessionId = String(packet.d.session_id);
          if (packet.d.apex_experiments?.installation && !entry.installationId) {
            entry.installationId = String(packet.d.apex_experiments.installation);
            entry.installationFetchedAt = Date.now();
          }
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
        device: activeDevice,
        statusType: entry.statusType || entry.customStatus?.statusType || 'online',
        customStatus: entry.customStatus,
        afkResponder: { ...entry.afkConfig }
      };

      start247KeepAlive(entry);
      saveTokenStore();
      trimClientCaches(client);
      resolve(entry.info); // Return immediately without blocking on REST!

      // Sync presence, ensure Activity Sharing & send app_opened telemetry in background right after connecting
      syncFullDiscordPresence(entry).catch(e => console.warn('Presence after login failed:', e && e.message));
      ensureActivitySharing(entry).then(s => { if (entry.info) entry.info.activitySharing = s; }).catch(() => {});
      sendGameScienceEvent(entry, 'app_opened', {
        accessibility_features: 0,
        rendered_locale: 'en-US'
      }).catch(() => {});
    };

    const failAndMaybeRetry = async (reason) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try { client.removeAllListeners(); client.destroy(); } catch (e) {}
      const rawMsg = String(reason || '');
      if (/TOKEN_INVALID|Incorrect login details|4004|Authentication failed/i.test(rawMsg)) {
        return reject(new Error('Invalid or expired Discord token. Copy a fresh token and try again.'));
      }
      if (attempt < 2) {
        try {
          await new Promise(r => setTimeout(r, 100));
          const retryRes = await loginSessionWithToken(entry, token, attempt + 1, activeDevice);
          return resolve(retryRes);
        } catch (retryErr) {
          return reject(retryErr);
        }
      }
      return reject(new Error(rawMsg ? `Discord Gateway error: ${rawMsg}` : 'Discord Gateway timed out. Click Connect again.'));
    };

    const timeout = setTimeout(() => {
      failAndMaybeRetry('Discord Gateway timed out.');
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
        return failAndMaybeRetry(code === 4004 ? '4004' : `Gateway closed (${code || 'dropped'})`);
      }
      if (entry.client !== client) return;
      const willAutoReconnect = Boolean(!serverShuttingDown && !entry._shuttingDown && event?.code !== 4004 && event?.code !== 'invalidated' && entry.token);
      if (!willAutoReconnect) entry.info.connected = false;
      const keepGs = Boolean(event?.code !== 4004 && event?.code !== 'invalidated' && entry.token && entry.gameSession && (entry.slots?.game || entry.slots?.media));
      if (entry.gameSession && !keepGs) {
        entry.gameSession.stopped = true;
        if (entry.gameSession.earlyTimer) { clearTimeout(entry.gameSession.earlyTimer); entry.gameSession.earlyTimer = null; }
        if (entry.gameSession.earlyTimer2) { clearTimeout(entry.gameSession.earlyTimer2); entry.gameSession.earlyTimer2 = null; }
        if (entry.gameSession.focusTimer) { clearTimeout(entry.gameSession.focusTimer); entry.gameSession.focusTimer = null; }
        if (entry.gameSession.timer) { clearInterval(entry.gameSession.timer); entry.gameSession.timer = null; }
        entry.gameSession = null;
      } else if (entry.gameSession) {
        entry.gameSession.reconnecting = true;
      }
      if (entry.gameRetryTimer) { clearTimeout(entry.gameRetryTimer); entry.gameRetryTimer = null; }
      if (!serverShuttingDown && !entry._shuttingDown && event?.code !== 4004 && entry.token && !entry.reconnecting && !entry._fastReconnectTimer) {
        entry._fastReconnectTimer = setTimeout(async () => {
          entry._fastReconnectTimer = null;
          if (serverShuttingDown || entry._shuttingDown || !entry.token || entry.reconnecting || entry.info?.connected) return;
          if (Date.now() < (entry.nextReconnectAt || 0)) return;
          entry.reconnecting = true;
          try {
            await loginSessionWithToken(entry, entry.token, 1, entry.device);
            entry.reconnectFails = 0;
            entry.lastPresenceAssertAt = Date.now();
          } catch (e) {
            entry.reconnectFails = (entry.reconnectFails || 0) + 1;
            if (/invalid or expired/i.test(String(e && e.message))) {
              entry.token = null;
              entry.info.connected = false;
            }
            entry.nextReconnectAt = Date.now() + Math.min(10 * 60 * 1000, 30000 * 2 ** Math.min(entry.reconnectFails, 5));
          } finally {
            entry.reconnecting = false;
          }
        }, 3000);
        if (entry._fastReconnectTimer.unref) entry._fastReconnectTimer.unref();
      }
    };

    client.on('disconnect', onSocketDrop);
    client.on('shardDisconnect', onSocketDrop);
    client.on('invalidated', () => onSocketDrop({ code: 'invalidated' }));
    client.on('shardResume', () => {
      if (serverShuttingDown || entry._shuttingDown || entry.client !== client) return;
      entry.info.connected = true;
      entry.lastPresenceAssertAt = Date.now();
    });
    client.on('shardReady', () => {
      if (serverShuttingDown || entry._shuttingDown || !settled || entry.client !== client) return;
      entry.info.connected = true;
      entry.lastPresenceAssertAt = Date.now();
    });
    client.on('shardError', (err) => {
      if (!settled) failAndMaybeRetry(err?.message || 'Shard error');
    });
    client.on('error', (err) => {
      if (!settled) failAndMaybeRetry(err?.message || 'Client error');
    });

    client.login(token).catch((err) => {
      failAndMaybeRetry(err?.message || 'Login failed');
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
    const r = await fetchWithTimeout(`https://discord.com/api/v9/applications/${id}/rpc`, { headers: { 'User-Agent': BROWSER_UA } }, 6000);
    if (r.ok) {
      const j = await r.json();
      if (j && j.id) {
        const iconHash = j.icon || '';
        if (iconHash) {
          const cached = cachedGames.find(x => x.id === String(j.id));
          if (cached && cached.iconHash !== iconHash) cached.iconHash = iconHash;
        }
        info = { id: String(j.id), name: String(j.name || ''), iconHash, icon: iconHash ? `https://cdn.discordapp.com/app-icons/${j.id}/${iconHash}.png?size=512` : '' };
      }
    }
  } catch (e) {}
  const g = cachedGames.find(x => x.id === id);
  if (!info) { // not reachable: the detectable list has the same data
    if (g) info = { id: g.id, name: g.name, iconHash: g.iconHash || '', icon: g.iconHash ? `https://cdn.discordapp.com/app-icons/${g.id}/${g.iconHash}.png?size=512` : '' };
  } else if (!info.icon && g && g.iconHash) {
    info.iconHash = g.iconHash;
    info.icon = `https://cdn.discordapp.com/app-icons/${g.id}/${g.iconHash}.png?size=512`;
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
  const canonicalId = key === 'roblox' ? '363445589247131668'
    : (key === 'minecraft' ? '1402418696150917221' : '');
  const g = (canonicalId && cachedGames.find(x => x.id === canonicalId))
    || cachedGames.find(x => normGameName(x.name) === key && x.iconHash)
    || cachedGames.find(x => normGameName(x.name) === key);
  if (!g) return null;
  const live = await fetchDiscordApp(g.id).catch(() => null);
  if (live && live.icon) return live;
  return { id: g.id, name: g.name, iconHash: g.iconHash || '', icon: g.iconHash ? `https://cdn.discordapp.com/app-icons/${g.id}/${g.iconHash}.png?size=512` : '' };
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
  const isReplaceableImg = !img || /cdn\.discordapp\.com\/app-icons\//.test(img) || /cdn\.simpleicons\.org\//.test(img) || /\/api\/app-icon\//.test(img) || /google\.com\/s2\/favicons/.test(img);
  const isVsCodeApp = app.id === '383226320970055681' || /^visual\s*studio\s*code$/i.test(canonicalName || '');
  if (isValApp && (isReplaceableImg || img === '/assets/valorant-rpc.png' || img.startsWith('data:image/png;base64,'))) {
    payload.largeImage = await getValorantPublicUrl();
  } else if (isVsCodeApp && isReplaceableImg) {
    payload.largeImage = 'https://www.google.com/s2/favicons?domain=code.visualstudio.com&sz=128';
  } else if (app.icon && isReplaceableImg) {
    payload.largeImage = app.icon;
  }
  if (!String(payload.largeText || '').trim() || normGameName(payload.largeText) === 'roblox') payload.largeText = canonicalName;
  payload._exePath = gameExeById.get(app.id) || (app.id === '363445589247131668' ? 'RobloxPlayerBeta.exe' : '');
}

let gamesCachePromise = null;
async function loadGamesCache() {
  if (gamesCachePromise) return gamesCachePromise;
  gamesCachePromise = (async () => {
    try {
      let data = null;
      for (const u of ['https://discord.com/api/v9/applications/detectable', 'https://discord.com/api/v9/games/detectable']) {
        try {
          const r = await fetchWithTimeout(u, { headers: { 'User-Agent': BROWSER_UA } }, 15000);
          if (r.ok) { const j = await r.json(); if (Array.isArray(j) && j.length) { data = j; break; } }
        } catch (e) {}
      }
      if (!data) throw new Error('no game list');
      gameExeById.clear();
      const compact = [];
      for (let idx = 0; idx < data.length; idx++) {
        const g = data[idx];
        if (!g || !g.id || !g.name) continue;
        if (Array.isArray(g.executables) && g.executables.length) {
          const exe = g.executables.find(e => e && e.os === 'win32' && e.name) || g.executables.find(e => e && e.name);
          if (exe && exe.name) gameExeById.set(g.id, String(exe.name).slice(0, 128));
        }
        const displayName = (g.id === '363445589247131668' || String(g.name).trim().toLowerCase() === 'roblox') ? 'ROBLOX' : g.name;
        if (g.id === '363445589247131668' && !gameExeById.has(g.id)) gameExeById.set(g.id, 'RobloxPlayerBeta.exe');
        compact.push({
          id: g.id,
          name: displayName,
          iconHash: g.icon_hash || g.icon || ''
        });
      }
      data = null;
      compact.sort((a, b) => popularRank(a.name) - popularRank(b.name));
      cachedGames = compact;
      Object.values(MEDIA_CONFIG).forEach(cfg => { if (cfg && cfg.appId) fetchDiscordApp(cfg.appId).catch(() => {}); });
      if (typeof global.gc === 'function') { try { global.gc(); } catch (e) {} }
    } catch (err) {}
    if (!cachedGames.length) { const t = setTimeout(loadGamesCache, 60000); if (t.unref) t.unref(); }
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

// Redirect directly to a Discord application's live RPC icon (keeps Valorant logo untouched)
app.get('/api/app-icon/:id', async (req, res) => {
  const id = String(req.params.id || '').replace(/\D/g, '');
  if (!isDiscordId(id)) return res.status(400).end();
  if (id === VALORANT_APP_ID) {
    res.set('Cache-Control', 'public, max-age=86400');
    return res.redirect(302, '/assets/valorant-rpc.png');
  }
  const reqSize = parseInt(req.query.size, 10);
  const size = [64, 128, 256, 512, 1024].includes(reqSize) ? reqSize : 256;
  const info = await fetchDiscordApp(id);
  if (!info || !info.icon) return res.status(404).end();
  const iconUrl = info.icon.replace(/\?size=\d+$/, '') + `?size=${size}`;
  res.set('Cache-Control', 'public, max-age=3600');
  return res.redirect(302, iconUrl);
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

app.get('/api/upload-status', (req, res) => {
  const hasBotToken = Boolean(String(process.env.DISCORD_BOT_TOKEN || '').trim());
  const chanId = getDiscordUploadChannelId();
  res.json({
    discordConfigured: Boolean(hasBotToken && chanId),
    hasBotToken,
    hasChannelId: Boolean(chanId),
    lastDiscordUploadError: lastDiscordUploadError || null
  });
});

app.post('/api/upload-image', async (req, res) => {
  try {
    if (!publicBaseUrl) {
      const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
      const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
      if (host) publicBaseUrl = `${proto}://${host}`;
    }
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
      if (entry && entry.info.connected) {
        if (entry.mode === 'oauth' && entry.oauthUserId) {
          oauthImage(entry.oauthUserId, hostedUrl, (entry.activeRPC && entry.activeRPC.appId) || '').catch(() => {});
        } else if (entry.client) {
          const appId = (entry.activeRPC && entry.activeRPC.appId) || '463151177836658699';
          resolveExternalImage(entry.client, appId, hostedUrl, entry.token).catch(() => {});
        }
      }
    } catch (e) {}
    const isDiscordCdn = /^https?:\/\/(cdn|media)\.discordapp\.(com|net)\//i.test(hostedUrl);
    return res.json({
      success: true,
      url: hostedUrl,
      host: isDiscordCdn ? 'discord' : 'fallback',
      ...(isDiscordCdn || !lastDiscordUploadError ? {} : { discordError: lastDiscordUploadError })
    });
  } catch (e) {
    return res.status(500).json({ error: 'Upload failed. Try again.' });
  }
});

/* --- EXTRA TAB ENDPOINTS (Per-Session Isolated) --- */
app.post('/api/extra/custom-status', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);

  if ((!entry.info.connected || !entry.client || !entry.client.user) && entry.token && entry.mode !== 'oauth') {
    try { await loginSessionWithToken(entry, entry.token, 1, entry.device); } catch (e) {}
  }
  if (!entry.info.connected || (entry.mode !== 'oauth' && !entry.client)) {
    return res.status(400).json({ error: 'Connect your account first.' });
  }

  const { text, emoji, statusType, device, clear } = req.body || {};
  const VALID_STATUSES = ['online', 'idle', 'dnd', 'invisible'];
  const VALID_DEVICES = ['desktop', 'mobile', 'android', 'ios', 'browser', 'web', 'embedded', 'console', 'xbox', 'ps5', 'ps4', 'vr', 'meta_quest'];

  const nextStatus = VALID_STATUSES.includes(String(statusType || '').toLowerCase())
    ? String(statusType).toLowerCase()
    : (entry.statusType || entry.customStatus?.statusType || 'online');
  entry.statusType = nextStatus;

  const prevDevice = String(entry.device || 'desktop').toLowerCase();
  const nextDevice = VALID_DEVICES.includes(String(device || '').toLowerCase())
    ? String(device).toLowerCase()
    : prevDevice;
  entry.device = nextDevice;

  const appliedStatus = clear ? 'online' : nextStatus;
  entry.statusType = appliedStatus;

  if (clear) {
    stopCustomStatusRotator(entry);
    entry.customStatus = null;
  } else if (text !== undefined || emoji !== undefined) {
    const parsedEmoji = parseDiscordEmojiInput(emoji);
    entry.customStatus = {
      text: String(text || '').trim().slice(0, 128),
      rawEmoji: parsedEmoji ? parsedEmoji.rawEmoji : '',
      emoji: parsedEmoji ? parsedEmoji.name : '',
      emojiId: parsedEmoji ? parsedEmoji.id : null,
      emojiAnimated: parsedEmoji ? parsedEmoji.animated : false,
      statusType: appliedStatus,
      enabled: true
    };
  } else {
    entry.customStatus = {
      ...(entry.customStatus || { text: '', rawEmoji: '', emoji: '', emojiId: null, emojiAnimated: false }),
      statusType: appliedStatus,
      enabled: true
    };
  }

  entry.info.statusType = appliedStatus;
  entry.info.device = nextDevice;

  if (entry.mode !== 'oauth' && entry.token) {
    fetchWithTimeout('https://discord.com/api/v9/users/@me/settings', {
      method: 'PATCH',
      headers: {
        Authorization: entry.token,
        'Content-Type': 'application/json',
        'User-Agent': DISCORD_DESKTOP_UA,
        'X-Super-Properties': buildSuperProperties(entry)
      },
      body: JSON.stringify({ status: appliedStatus })
    }, 4000).catch(() => {});
  }

  try {
    if (nextDevice !== prevDevice) {
      if (entry.mode === 'oauth') {
        closeOAuthGateway(entry);
        await syncOAuthPresence(entry);
      } else if (entry.token) {
        await loginSessionWithToken(entry, entry.token, 1, nextDevice);
      }
    } else {
      await syncFullDiscordPresence(entry);
    }
  } catch (e) {
    if (e && e.authExpired) return res.status(401).json({ error: e.message || 'Login expired.', authExpired: true });
    console.warn('Custom status sync warning:', e?.message || e);
  }
  if (entry.mode === 'oauth') saveOAuthStore();
  else saveTokenStoreNow();
  return res.json({ success: true, session: entry.info });
});

function stopCustomStatusRotator(entry) {
  const rot = entry?.customStatusRotator;
  if (!rot) return;
  if (rot.timer) { clearInterval(rot.timer); rot.timer = null; }
  rot.running = false;
  if (entry.info) {
    entry.info.statusRotator = {
      running: false,
      intervalSec: rot.intervalSec || 30,
      itemsText: rot.itemsText || '',
      count: rot.items?.length || 0
    };
  }
}

function parseRotatorLines(raw) {
  return String(raw || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .slice(0, 25)
    .map(line => {
      const pipe = line.indexOf('|');
      let emojiRaw = '';
      let text = line;
      if (pipe !== -1) {
        emojiRaw = line.slice(0, pipe).trim().slice(0, 64);
        text = line.slice(pipe + 1).trim();
      }
      const parsedEmoji = parseDiscordEmojiInput(emojiRaw);
      return {
        text: text.slice(0, 128),
        rawEmoji: parsedEmoji ? parsedEmoji.rawEmoji : '',
        emoji: parsedEmoji ? parsedEmoji.name : '',
        emojiId: parsedEmoji ? parsedEmoji.id : null,
        emojiAnimated: parsedEmoji ? parsedEmoji.animated : false
      };
    })
    .filter(x => x.text || x.emoji || x.emojiId);
}

async function startCustomStatusRotatorHelper(entry, opts = {}) {
  const items = opts.items || parseRotatorLines(opts.itemsText);
  if (!items.length) return false;
  const sec = Math.max(10, Math.min(300, Math.round(Number(opts.intervalSec) || 30)));
  stopCustomStatusRotator(entry);

  const applyStep = async (idx) => {
    const item = items[idx % items.length];
    if (!item) return;
    entry.customStatus = {
      ...item,
      statusType: opts.statusType || (entry.activeRPC && entry.activeRPC.statusType) || 'online'
    };
    await syncFullDiscordPresence(entry).catch(() => {});
  };

  const startIdx = Math.max(0, Number(opts.index) || 0) % items.length;
  const rot = {
    running: true,
    items,
    itemsText: String(opts.itemsText || '').slice(0, 3500),
    intervalSec: sec,
    index: startIdx,
    timer: null
  };
  entry.customStatusRotator = rot;
  entry.info.statusRotator = {
    running: true,
    intervalSec: sec,
    itemsText: rot.itemsText,
    count: items.length
  };

  await applyStep(startIdx);
  rot.timer = setInterval(() => {
    if (!entry.info?.connected || !entry.customStatusRotator?.running) {
      stopCustomStatusRotator(entry);
      return;
    }
    rot.index = (rot.index + 1) % items.length;
    applyStep(rot.index).catch(() => {});
  }, sec * 1000);
  if (rot.timer.unref) rot.timer.unref();
  return true;
}

app.post('/api/extra/status-rotator', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);

  if ((!entry.info.connected || !entry.client || !entry.client.user) && entry.token && entry.mode !== 'oauth') {
    try { await loginSessionWithToken(entry, entry.token, 1, entry.device); } catch (e) {}
  }
  if (!entry.info.connected || (entry.mode !== 'oauth' && !entry.client)) {
    return res.status(400).json({ error: 'Connect your account first.' });
  }

  const { enabled, itemsText, intervalSec, statusType } = req.body || {};
  if (!enabled) {
    stopCustomStatusRotator(entry);
    entry.customStatus = null;
    await syncFullDiscordPresence(entry).catch(() => {});
    return res.json({ success: true, session: entry.info });
  }

  const items = parseRotatorLines(itemsText);
  if (!items.length) {
    return res.status(400).json({ error: 'Add at least one status line first.' });
  }

  await startCustomStatusRotatorHelper(entry, { itemsText, intervalSec, statusType, items });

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

/* ---------- Discord Badge Farmer Engine (Customizable & Fast) ---------- */
const BADGE_TRACK_TIERS = {
  time: [
    { level: 1, name: 'Casual', at: 1, hash: 'b75fcc4dd1c65dfd4169a203e21023453fd6fe853c9b5c1fd839781fda98e80d' },
    { level: 2, name: 'Recreational', at: 5, hash: 'f0f32cb2a0003475e443b76a7a2baf454356953ecb84195c7a08c3ce2fd95b70' },
    { level: 3, name: 'Dedicated', at: 20, hash: 'e0c82f41bcad94a2a52713800fbef7687d0d2c6a6066b09d5e5876156d086e1a' },
    { level: 4, name: 'Committed', at: 75, hash: '16f2aeb7465c99efce4d67d9333e3ddcf7435d6e60d2f5f93dc0c07bc7c5a69b' },
    { level: 5, name: 'Serious', at: 150, hash: 'ba26e83fa68189b41837184e38706f41c288dd29ffba266035d1a5ad9adbae22' },
    { level: 6, name: 'Devoted', at: 300, hash: '851b194288f1913ece6c8d99976519e48210580d6f42d994f21e37801611ad54' },
    { level: 7, name: 'Seasoned', at: 500, hash: '8b10f5c0c30abbd521be5afc2e0dd4ec6da18bfbc689f06d93a51d06577cd84a' },
    { level: 8, name: 'Ironclad', at: 1000, hash: 'd705628490898f2cc22d669cf8b415bc03fed1ddaf98a2a8cbd97442a509293c' },
    { level: 9, name: 'Unshakeable', at: 2000, hash: '2bddcbc9f9959dab805eb7196c8112ce9dc68b09766c8193ab499b1870e44ac7' },
    { level: 10, name: 'Eternal', at: 5000, hash: '457ce4e657f0ced23197891cc3d75b7de29cafa065cdb8cbb81060ac0e63b07f' }
  ],
  variety: [
    { level: 1, name: 'Sampler', at: 2, hash: 'ed18d5976c01a4ea19f5a13af08f0547582405cbe48b098b0822e352b8e0a822' },
    { level: 2, name: 'Dabbler', at: 5, hash: 'e450d5279537db06ee47a104af520b884adaa7ffc3ef2627157526bf1c58e840' },
    { level: 3, name: 'Enthusiast', at: 10, hash: '158a9d91b8ca9e96d4afeee38cd640fc51483a8196edb9af0c26e44727acafae' },
    { level: 4, name: 'Ranger', at: 15, hash: '9e491942070007f64011ae4fc478926b96433698c07621fc43bafdd5efe83912' },
    { level: 5, name: 'Explorer', at: 20, hash: 'e25fc55814262150e154ddb1a2b55fc5ed8ed5ba2ff1a22a33d4a41e651e370a' },
    { level: 6, name: 'Adventurer', at: 30, hash: '542d5277e0001ea738d5eb57b247dcab9ce6e0c29493d5892203f6258fde55b9' },
    { level: 7, name: 'Voyager', at: 40, hash: '082e693cb9ce98b81af618978d449409efc6522b061bc0eac6e88a949fd888c6' },
    { level: 8, name: 'Maverick', at: 60, hash: '6fc242e9e8259c471a5e4599cd09af5476e622a572ff235883173913bf506103' },
    { level: 9, name: 'Polymath', at: 80, hash: 'be9a4d119b8e0d7fc1df7e5a12081332637cb9c978a90377cb9c930500b2fbe6' },
    { level: 10, name: 'Universalist', at: 100, hash: 'fcc34d343451505c642f3397cec2669a2de3a4a410fb968f794b3a1a0dcd1728' }
  ],
  stream: [
    { level: 1, name: 'Newcomer', at: 1, hash: 'c56b451e3bf04181182c2529e9bd3659e569ea80f582858090007f0752401b38' },
    { level: 2, name: 'Fledgling', at: 5, hash: '2e25ba794f6f371ea0f52eb2d3c8fb2b04094a56f388515e13a9bd6d7949a018' },
    { level: 3, name: 'Breakout', at: 20, hash: '4e847b4dca20fbf1c56d3a47cac3c9204f02113c9d5a270ebebdf12909c75848' },
    { level: 4, name: 'Standout', at: 75, hash: '27d0e6939f13dcf113243fc9eac642b15e9764ad891e06c5ed78d45a17678582' },
    { level: 5, name: 'Trendsetter', at: 150, hash: 'af681483be2035f14b0f2bfe2e25a8944c97149172938888ca1008edbe037aad' },
    { level: 6, name: 'Headliner', at: 300, hash: 'e69a0c86a476c9782ea1d3e7b5ba308eec3d9d6a3eae6ab8af3180f67d16b468' },
    { level: 7, name: 'Star', at: 500, hash: '06b6206db966635cf626651bdb94eacce5a23ab05dc7f600f7d31aa482b2058c' },
    { level: 8, name: 'Sensation', at: 1000, hash: '1a3b9120ecd64c342083c37980b225d29ebf4544da6ab546c9268f87904c9dfe' },
    { level: 9, name: 'Visionary', at: 2000, hash: '85f714b90ed3ceb1e00e1f2069bf3ebd564962fa940c92540061537a045e54ab' },
    { level: 10, name: 'Phenomenon', at: 5000, hash: '61331d04b7a9542b38bfa59583360c0b9b93c6496a04f99c0ab37fa1d83ec58a' }
  ]
};

function todayUtcKey() {
  return new Date().toISOString().slice(0, 10);
}

function ensureBadgeFarmerState(entry) {
  const today = todayUtcKey();
  if (!entry.badgeFarmer) {
    entry.badgeFarmer = {
      running: false,
      mode: 'idle',
      runId: 0,
      startedAt: 0,
      lastTickAt: 0,
      lastRotateAt: 0,
      stopRequested: false,
      timer: null,
      usedPresence: false,
      voiceGuildId: null,
      voiceChannelId: null,
      streamKey: null,
      activeViewers: [],
      config: {
        mode: 'variety',
        targetGames: 25,
        hoursPerGame: 1,
        targetHours: 20,
        concurrentGames: 5,
        heartbeatIntervalSec: 300,
        rotateHours: 12,
        showOnProfile: true,
        batchSize: 20,
        batchDelayMs: 120,
        sliceMinutes: 120,
        guildId: '',
        channelId: '',
        streamRole: 'streamer',
        customGames: []
      },
      stats: {
        gamesClaimed: 0,
        hoursCredited: 0,
        streamHours: 0,
        heartbeatsSent: 0,
        batchesSent: 0,
        errors: 0,
        lastError: null,
        finishedMessage: null
      },
      dailyQuota: {
        date: today,
        hoursUsed: 0,
        runs: 0,
        titlesUsed: 0
      },
      profileBadges: null,
      activeGames: [],
      claimedGameIds: new Set(),
      logs: []
    };
  }
  if (entry.badgeFarmer.dailyQuota.date !== today) {
    entry.badgeFarmer.dailyQuota = { date: today, hoursUsed: 0, runs: 0, titlesUsed: 0 };
  }
  return entry.badgeFarmer;
}

function bfLog(bf, msg, level = 'info') {
  if (!bf) return;
  bf.logs.push({ ts: Date.now(), level, msg: String(msg).slice(0, 260) });
  if (bf.logs.length > 60) bf.logs.splice(0, bf.logs.length - 60);
}

function buildFarmerLaunchEvent(entry, game, fingerprint, ts) {
  const status = entry?.client?.user?.presence?.status || entry?.activeRPC?.statusType || 'online';
  const visibleStatus = status === 'invisible' ? 'online' : status;
  return {
    type: 'launch_game',
    properties: {
      client_track_timestamp: ts,
      client_heartbeat_session_id: entry.heartbeatSessionId || crypto.randomUUID(),
      game: game.name,
      game_id: game.id,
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
      current_user_status: visibleStatus,
      game_detection_enabled: true,
      executable_path: game.exeName,
      voice_channel_id: null,
      voice_channel_type: null,
      voice_channel_bitrate: null,
      voice_channel_guild_id: null,
      hidden_by_distributor: false,
      game_metadata: null,
      client_performance_cpu: null,
      client_performance_memory: null,
      cpu_core_count: null,
      accessibility_features: 0,
      rendered_locale: 'en-US',
      launch_signature: entry.launchSignature || entry.clientLaunchId || crypto.randomUUID(),
      client_rtc_state: null,
      client_app_state: 'focused',
      client_send_timestamp: ts,
      ...(fingerprint ? { executable_fingerprint: fingerprint } : {})
    }
  };
}

function buildFarmerHeartbeatEvent(entry, game, durationMs, gameSessionId, initial, final, ts) {
  return {
    type: 'running_game_heartbeat',
    properties: {
      client_track_timestamp: ts,
      client_heartbeat_session_id: entry.heartbeatSessionId || crypto.randomUUID(),
      game_id: game.id,
      game_name: game.name,
      game_metadata: null,
      game_executable: game.exeName,
      game_detection_enabled: true,
      initial_heartbeat: Boolean(initial),
      final_heartbeat: Boolean(final),
      game_session_id: gameSessionId,
      duration_tracked_ms: Math.max(0, Math.round(durationMs)),
      rtc_connection_id: null,
      media_session_id: null,
      launch_signature: entry.launchSignature || entry.clientLaunchId || crypto.randomUUID(),
      client_app_state: 'focused',
      client_send_timestamp: ts
    }
  };
}

async function postFarmerScienceEvents(entry, events) {
  await sendGameScienceBatch(entry, events);
  const st = entry.lastScienceStatus;
  if (!st || !st.ok) {
    throw new Error(`Science API returned HTTP ${st?.status ?? 0}`);
  }
}

async function pickFarmerGames(count, excludeSet, customGames = []) {
  if (!cachedGames.length) await loadGamesCache();
  const picked = [];
  const used = new Set(excludeSet || []);

  if (Array.isArray(customGames)) {
    for (const cg of customGames) {
      if (picked.length >= count) break;
      const id = String(cg?.id || '').replace(/\D/g, '');
      if (!id || used.has(id)) continue;
      const cached = cachedGames.find(g => g.id === id);
      const name = String(cg?.name || cached?.name || '').trim();
      const exeName = String(cg?.exeName || gameExeById.get(id) || `${name.replace(/[^a-zA-Z0-9]/g, '') || 'game'}.exe`);
      if (!name) continue;
      used.add(id);
      picked.push({ id, name, exeName });
    }
  }

  for (const g of cachedGames) {
    if (picked.length >= count) break;
    if (!g?.id || !g?.name || used.has(g.id)) continue;
    const exeName = gameExeById.get(g.id);
    if (!exeName) continue;
    used.add(g.id);
    picked.push({ id: g.id, name: g.name, exeName });
  }
  return picked;
}

function parseTrackFromBadges(badges) {
  const result = {};
  for (const track of ['time', 'variety', 'stream']) {
    const tiers = BADGE_TRACK_TIERS[track];
    let matchedTierIdx = -1;
    let matchedBadge = null;
    let parsedValue = null;

    if (Array.isArray(badges)) {
      for (const b of badges) {
        const icon = String(b?.icon || '').toLowerCase();
        const desc = String(b?.description || '').toLowerCase();
        const id = String(b?.id || '').toLowerCase();

        for (let idx = tiers.length - 1; idx >= 0; idx--) {
          const t = tiers[idx];
          if (icon.includes(t.hash) || desc.includes(t.name.toLowerCase()) || id.includes(t.name.toLowerCase())) {
            if (idx > matchedTierIdx) {
              matchedTierIdx = idx;
              matchedBadge = b;
            }
          }
        }
      }
    }

    if (matchedBadge?.description) {
      const m = String(matchedBadge.description).match(/(\d[\d,.]*)/);
      if (m) parsedValue = Number(m[1].replace(/,/g, ''));
    }

    const curTier = matchedTierIdx >= 0 ? tiers[matchedTierIdx] : null;
    const nextTier = matchedTierIdx + 1 < tiers.length ? tiers[matchedTierIdx + 1] : null;
    const floorVal = parsedValue != null && Number.isFinite(parsedValue)
      ? parsedValue
      : (curTier ? curTier.at : 0);

    result[track] = {
      level: curTier ? curTier.level : 0,
      maxLevel: tiers.length,
      tierName: curTier ? curTier.name : 'Not Earned',
      nextTierName: nextTier ? nextTier.name : 'Maxed',
      nextAt: nextTier ? nextTier.at : (curTier ? curTier.at : tiers[0].at),
      currentValue: floorVal,
      iconUrl: curTier
        ? `https://cdn.discordapp.com/assets/content/${curTier.hash}.svg`
        : `https://cdn.discordapp.com/assets/content/${tiers[0].hash}.svg`
    };
  }
  return result;
}

async function fetchDiscordBadgeProgress(entry) {
  const bf = ensureBadgeFarmerState(entry);
  if (!entry?.info?.connected || !entry?.token || !entry?.info?.userId) return bf.profileBadges;
  const headers = {
    Authorization: entry.token,
    'User-Agent': DISCORD_DESKTOP_UA,
    'X-Super-Properties': buildSuperProperties(entry),
    Origin: 'https://discord.com',
    Referer: 'https://discord.com/channels/@me'
  };
  try {
    const r = await fetchWithTimeout(
      `https://discord.com/api/v9/users/${entry.info.userId}/profile?with_mutual_guilds=false&with_mutual_friends=false&with_mutual_friends_count=false`,
      { headers },
      6000
    );
    if (r.ok) {
      const data = await r.json();
      const tracks = parseTrackFromBadges(data?.badges || []);
      // Merge locally farmed session increments as floor hints
      if (bf.stats.gamesClaimed > tracks.variety.currentValue) {
        tracks.variety.localClaimed = bf.stats.gamesClaimed;
      }
      if (bf.stats.hoursCredited > 0) {
        tracks.time.localHours = Number(bf.stats.hoursCredited.toFixed(2));
      }
      bf.profileBadges = {
        syncedAt: Date.now(),
        tracks,
        rawCount: Array.isArray(data?.badges) ? data.badges.length : 0
      };
    }
  } catch (e) {}
  return bf.profileBadges;
}

async function getBadgeFarmerReadiness(entry) {
  const out = {
    connected: Boolean(entry?.info?.connected && entry?.token && entry?.mode !== 'oauth'),
    showCurrentGame: null,
    usageStatistics: null,
    personalization: null,
    status: entry?.client?.user?.presence?.status || 'online',
    isInvisible: false,
    ready: false
  };
  if (!out.connected) return out;
  out.isInvisible = out.status === 'invisible';
  const headers = {
    Authorization: entry.token,
    'Content-Type': 'application/json',
    'User-Agent': DISCORD_DESKTOP_UA,
    'X-Super-Properties': buildSuperProperties(entry),
    Origin: 'https://discord.com',
    Referer: 'https://discord.com/channels/@me'
  };
  try {
    const r = await fetchWithTimeout('https://discord.com/api/v9/users/@me/settings', { headers }, 5000);
    if (r.ok) {
      const s = await r.json();
      out.showCurrentGame = s.show_current_game !== false;
      if (typeof s.status === 'string') {
        out.status = s.status;
        out.isInvisible = s.status === 'invisible';
      }
    }
  } catch (e) {}
  try {
    const cr = await fetchWithTimeout('https://discord.com/api/v9/users/@me/consents', { headers }, 5000);
    if (cr.ok) {
      const c = await cr.json();
      out.usageStatistics = Boolean(c?.usage_statistics?.consented);
      out.personalization = Boolean(c?.personalization?.consented);
    }
  } catch (e) {}
  out.ready = Boolean(
    out.connected &&
    out.showCurrentGame !== false &&
    out.usageStatistics !== false &&
    out.personalization !== false &&
    !out.isInvisible
  );
  return out;
}

function sendGatewayOp(entry, op, d) {
  try {
    const ws = entry?.client?.ws;
    if (!ws) return false;
    if (typeof ws.broadcast === 'function') {
      ws.broadcast({ op, d });
      return true;
    }
    if (ws.shards) {
      for (const shard of ws.shards.values()) {
        if (typeof shard.send === 'function') {
          shard.send({ op, d });
          return true;
        }
      }
    }
  } catch (e) {}
  return false;
}

async function syncFarmerGatewayPresence(entry, activeGames) {
  const bf = ensureBadgeFarmerState(entry);
  if (!entry?.client?.user || !bf.config.showOnProfile) return;
  if (!activeGames.length) return;
  try {
    bf.usedPresence = true;
    const activities = activeGames.slice(0, 5).map(g => ({
      name: g.name,
      type: 0,
      application_id: g.id,
      timestamps: { start: g.startedAt || Date.now() },
      metadata: { executable_path: g.exeName, platform: 'desktop' }
    }));
    const status = entry.activeRPC?.statusType && entry.activeRPC.statusType !== 'invisible'
      ? entry.activeRPC.statusType
      : 'online';
    await entry.client.user.setPresence({ status, activities });
  } catch (e) {}
}

async function stopBadgeFarmer(entry, silent = false) {
  if (!entry || !entry.badgeFarmer) return;
  const bf = entry.badgeFarmer;
  const wasRunning = bf.running;
  bf.stopRequested = true;
  bf.running = false;
  bf.runId += 1;
  if (bf.timer) {
    clearInterval(bf.timer);
    clearTimeout(bf.timer);
    bf.timer = null;
  }
  if (bf.rejoinTimer) {
    clearTimeout(bf.rejoinTimer);
    bf.rejoinTimer = null;
  }
  if (bf._voiceRawListener && entry.client?.off) {
    try { entry.client.off('raw', bf._voiceRawListener); } catch (e) {}
    bf._voiceRawListener = null;
  }

  // Leave voice/stream cleanly for any alt viewers first
  if (Array.isArray(bf.activeViewers) && bf.activeViewers.length) {
    for (const v of bf.activeViewers) {
      try {
        if (bf.streamKey && v.entry) sendGatewayOp(v.entry, 19, { stream_key: bf.streamKey });
        if (bf.voiceGuildId && v.entry) {
          sendGatewayOp(v.entry, 4, {
            guild_id: bf.voiceGuildId,
            channel_id: null,
            self_mute: false,
            self_deaf: false,
            self_video: false,
            self_stream: false
          });
        }
      } catch (e) {}
    }
    bf.activeViewers = [];
  }

  // Leave voice/stream cleanly if active
  if (bf.streamKey) {
    sendGatewayOp(entry, 19, { stream_key: bf.streamKey });
    bf.streamKey = null;
  }
  if (bf.voiceGuildId) {
    sendGatewayOp(entry, 4, {
      guild_id: bf.voiceGuildId,
      channel_id: null,
      self_mute: false,
      self_deaf: false,
      self_video: false,
      self_stream: false
    });
    bf.voiceGuildId = null;
    bf.voiceChannelId = null;
  }

  const active = Array.isArray(bf.activeGames) ? [...bf.activeGames] : [];
  bf.activeGames = [];

  if (active.length && entry.token && entry.info?.connected) {
    const now = Date.now();
    const delta = Math.max(1000, Math.min(30 * 60 * 1000, now - (bf.lastTickAt || bf.startedAt || now)));
    const events = active.map(g => buildFarmerHeartbeatEvent(entry, g, delta, g.sessionId, false, true, now));
    postFarmerScienceEvents(entry, events).catch(() => {});
  }

  if (bf.usedPresence && entry.client?.user) {
    bf.usedPresence = false;
    try {
      await syncFullDiscordPresence(entry);
    } catch (e) {}
  }

  if (!silent && wasRunning) {
    bfLog(bf, 'Stopped badge farmer.', 'warn');
  }
  bf.mode = 'idle';
}

function sanitizeFarmerConfig(raw = {}) {
  const allowedModes = new Set(['variety', 'daily_batch', 'live_time', 'burst_spread', 'burst_single', 'stream_live']);
  const mode = allowedModes.has(String(raw.mode)) ? String(raw.mode) : 'variety';
  const clamp = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const customGames = Array.isArray(raw.customGames)
    ? raw.customGames.slice(0, 100).map(g => ({
        id: String(g?.id || '').replace(/\D/g, ''),
        name: String(g?.name || '').trim().slice(0, 120),
        exeName: String(g?.exeName || '').trim().slice(0, 120)
      })).filter(g => g.id && g.name)
    : [];
  return {
    mode,
    targetGames: Math.round(clamp(raw.targetGames, 1, 500, 25)),
    hoursPerGame: clamp(raw.hoursPerGame, 0.1, 24, 1),
    targetHours: clamp(raw.targetHours, 0, 5000, mode === 'live_time' ? 20 : mode === 'burst_single' ? 24 : 2),
    concurrentGames: Math.round(clamp(raw.concurrentGames, 1, 5, 5)),
    heartbeatIntervalSec: Math.round(clamp(raw.heartbeatIntervalSec, 60, 300, 300)),
    rotateHours: clamp(raw.rotateHours, 0, 24, 12),
    showOnProfile: raw.showOnProfile !== false,
    batchSize: Math.round(clamp(raw.batchSize, 1, 20, 20)),
    batchDelayMs: Math.round(clamp(raw.batchDelayMs, 80, 5000, 120)),
    sliceMinutes: Math.round(clamp(raw.sliceMinutes, 5, 1440, 120)),
    guildId: String(raw.guildId || '').replace(/\D/g, ''),
    channelId: String(raw.channelId || '').replace(/\D/g, ''),
    streamRole: raw.streamRole === 'viewer' ? 'viewer' : 'streamer',
    viewerAccounts: Array.isArray(raw.viewerAccounts)
      ? raw.viewerAccounts.slice(0, 5).map(v => ({
          sid: String(v?.sid || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
          userId: String(v?.userId || '').replace(/\D/g, ''),
          user: String(v?.user || '').trim().slice(0, 64),
          token: cleanToken(v?.token || '')
        })).filter(v => v.token)
      : [],
    customGames
  };
}

async function runVarietyFarmerLoop(entry, bf, myRunId) {
  const cfg = bf.config;
  const exclude = new Set(bf.claimedGameIds);
  const games = await pickFarmerGames(cfg.targetGames, exclude, cfg.customGames);
  if (bf.runId !== myRunId || bf.stopRequested) return;
  if (!games.length) {
    bf.stats.lastError = 'No eligible verified Windows games found.';
    bfLog(bf, bf.stats.lastError, 'err');
    await stopBadgeFarmer(entry, true);
    return;
  }

  const durationMs = Math.max(60000, Math.round(cfg.hoursPerGame * 3600 * 1000));
  bfLog(bf, `Fast Variety farm: ${games.length} games (${cfg.hoursPerGame}h/game, batch ${cfg.batchSize}, ${cfg.batchDelayMs}ms delay)...`);
  let cursorTime = Date.now();

  for (let i = 0; i < games.length; i += cfg.batchSize) {
    if (bf.runId !== myRunId || bf.stopRequested) return;
    const chunk = games.slice(i, i + cfg.batchSize);
    const events = [];
    for (const g of chunk) {
      const end = cursorTime - Math.floor(Math.random() * 2000);
      const start = end - durationMs;
      cursorTime = start - (5000 + Math.floor(Math.random() * 10000));
      const fp = getExecutableFingerprint(entry, g);
      const sessId = crypto.randomUUID();
      events.push(
        buildFarmerLaunchEvent(entry, g, fp, start),
        buildFarmerHeartbeatEvent(entry, g, 0, sessId, true, false, start),
        buildFarmerHeartbeatEvent(entry, g, durationMs, sessId, false, true, end)
      );
    }

    try {
      await postFarmerScienceEvents(entry, events);
      bf.stats.batchesSent += 1;
      for (const g of chunk) {
        if (bf.claimedGameIds.size < 600) bf.claimedGameIds.add(g.id);
      }
      bf.stats.gamesClaimed += chunk.length;
      bfLog(bf, `Claimed ${chunk.length} games (${bf.stats.gamesClaimed}/${games.length}): ${chunk.slice(0, 3).map(x => x.name).join(', ')}${chunk.length > 3 ? '...' : ''}`, 'ok');
    } catch (e) {
      bf.stats.errors += 1;
      bf.stats.lastError = e.message || 'Science request failed';
      bfLog(bf, `Batch error: ${bf.stats.lastError}`, 'err');
      if (bf.stats.errors >= 5) {
        bfLog(bf, 'Too many errors; stopping Variety farm.', 'err');
        await stopBadgeFarmer(entry, true);
        return;
      }
      await sleep(1800);
    }

    if (i + cfg.batchSize < games.length && bf.runId === myRunId && !bf.stopRequested) {
      await sleep(cfg.batchDelayMs);
    }
  }

  if (bf.runId === myRunId && !bf.stopRequested) {
    bf.stats.finishedMessage = `Variety complete: claimed ${bf.stats.gamesClaimed} games.`;
    bfLog(bf, bf.stats.finishedMessage, 'ok');
    await stopBadgeFarmer(entry, true);
  }
}

async function runDailyBatchLoop(entry, bf, myRunId) {
  const cfg = bf.config;
  const remainingQuota = Math.max(0, 24 - bf.dailyQuota.hoursUsed);
  if (remainingQuota <= 0.1) {
    bf.stats.finishedMessage = 'Daily 24h cap already reached for today.';
    bfLog(bf, bf.stats.finishedMessage, 'warn');
    await stopBadgeFarmer(entry, true);
    return;
  }

  const hoursPerTitle = 2;
  const titlesNeeded = Math.max(1, Math.ceil(remainingQuota / hoursPerTitle));
  const games = await pickFarmerGames(titlesNeeded, bf.claimedGameIds, cfg.customGames);
  if (bf.runId !== myRunId || bf.stopRequested) return;
  if (!games.length) {
    bf.stats.lastError = 'No eligible games found for Daily Batch.';
    bfLog(bf, bf.stats.lastError, 'err');
    await stopBadgeFarmer(entry, true);
    return;
  }

  bfLog(bf, `Running Daily Batch: ${remainingQuota.toFixed(1)}h across ${games.length} titles...`);
  let remHours = remainingQuota;
  let cursorTime = Date.now();
  const events = [];
  let batchHours = 0;

  for (const g of games) {
    if (remHours <= 0) break;
    const h = Math.min(hoursPerTitle, remHours);
    remHours -= h;
    batchHours += h;
    const durMs = Math.round(h * 3600 * 1000);
    const end = cursorTime - Math.floor(Math.random() * 2000);
    const start = end - durMs;
    cursorTime = start - 10000;
    const fp = getExecutableFingerprint(entry, g);
    const sessId = crypto.randomUUID();
    events.push(
      buildFarmerLaunchEvent(entry, g, fp, start),
      buildFarmerHeartbeatEvent(entry, g, 0, sessId, true, false, start),
      buildFarmerHeartbeatEvent(entry, g, durMs, sessId, false, true, end)
    );
    if (bf.claimedGameIds.size < 600) bf.claimedGameIds.add(g.id);
  }

  try {
    // Post in chunks of 20 games (60 events)
    for (let i = 0; i < events.length; i += 60) {
      if (bf.runId !== myRunId || bf.stopRequested) return;
      await postFarmerScienceEvents(entry, events.slice(i, i + 60));
      bf.stats.batchesSent += 1;
      if (i + 60 < events.length) await sleep(cfg.batchDelayMs);
    }
    bf.dailyQuota.hoursUsed = Number((bf.dailyQuota.hoursUsed + batchHours).toFixed(2));
    bf.dailyQuota.runs += 1;
    bf.dailyQuota.titlesUsed += games.length;
    bf.stats.hoursCredited = Number((bf.stats.hoursCredited + batchHours).toFixed(2));
    bf.stats.gamesClaimed += games.length;
    bf.stats.finishedMessage = `Daily Batch complete (+${batchHours.toFixed(1)}h across ${games.length} titles).`;
    bfLog(bf, bf.stats.finishedMessage, 'ok');
  } catch (e) {
    bf.stats.errors += 1;
    bf.stats.lastError = e.message || 'Daily Batch failed';
    bfLog(bf, `Daily Batch error: ${bf.stats.lastError}`, 'err');
  }
  await stopBadgeFarmer(entry, true);
}

async function runBurstFarmerLoop(entry, bf, myRunId) {
  const cfg = bf.config;
  const isSingle = cfg.mode === 'burst_single';
  const totalMinutes = Math.max(5, Math.round((cfg.targetHours || (isSingle ? 24 : 2)) * 60));
  const sliceMin = Math.max(5, Math.min(1440, cfg.sliceMinutes || 120));
  const sessionsNeeded = Math.max(1, Math.ceil(totalMinutes / sliceMin));

  const gamesPool = isSingle
    ? await pickFarmerGames(1, null, cfg.customGames)
    : await pickFarmerGames(Math.min(sessionsNeeded, 100), bf.claimedGameIds, cfg.customGames);

  if (bf.runId !== myRunId || bf.stopRequested) return;
  if (!gamesPool.length) {
    bf.stats.lastError = 'No eligible games found for Science Burst.';
    bfLog(bf, bf.stats.lastError, 'err');
    await stopBadgeFarmer(entry, true);
    return;
  }

  bfLog(bf, `Starting ${isSingle ? 'Single-Game' : 'Spread'} Science Burst (${cfg.targetHours}h total, ${sliceMin}m slices)...`);
  let remainingMin = totalMinutes;
  let cursorTime = Date.now();
  let idx = 0;

  while (remainingMin > 0 && bf.runId === myRunId && !bf.stopRequested) {
    const batchCount = Math.min(cfg.batchSize, Math.ceil(remainingMin / sliceMin));
    const events = [];
    let batchMinutes = 0;

    for (let b = 0; b < batchCount && remainingMin > 0; b++) {
      const g = gamesPool[idx % gamesPool.length];
      idx += 1;
      const curMin = Math.min(sliceMin, remainingMin);
      remainingMin -= curMin;
      batchMinutes += curMin;
      const durMs = curMin * 60 * 1000;
      const end = cursorTime - Math.floor(Math.random() * 2000);
      const start = end - durMs;
      cursorTime = start - 10000;
      const fp = getExecutableFingerprint(entry, g);
      const sessId = crypto.randomUUID();
      events.push(
        buildFarmerLaunchEvent(entry, g, fp, start),
        buildFarmerHeartbeatEvent(entry, g, 0, sessId, true, false, start),
        buildFarmerHeartbeatEvent(entry, g, durMs, sessId, false, true, end)
      );
      if (bf.claimedGameIds.size < 600) bf.claimedGameIds.add(g.id);
    }

    try {
      await postFarmerScienceEvents(entry, events);
      bf.stats.batchesSent += 1;
      bf.stats.hoursCredited = Number((bf.stats.hoursCredited + batchMinutes / 60).toFixed(2));
      bf.stats.gamesClaimed = bf.claimedGameIds.size;
      bfLog(bf, `Sent ${batchCount} session(s) (+${(batchMinutes / 60).toFixed(2)}h, total ${bf.stats.hoursCredited}h)`, 'ok');
    } catch (e) {
      bf.stats.errors += 1;
      bf.stats.lastError = e.message || 'Science request failed';
      bfLog(bf, `Burst error: ${bf.stats.lastError}`, 'err');
      if (bf.stats.errors >= 5) {
        await stopBadgeFarmer(entry, true);
        return;
      }
      await sleep(1800);
    }

    if (remainingMin > 0 && bf.runId === myRunId && !bf.stopRequested) {
      await sleep(cfg.batchDelayMs);
    }
  }

  if (bf.runId === myRunId && !bf.stopRequested) {
    bf.stats.finishedMessage = `Burst complete: sent ${bf.stats.hoursCredited}h across ${bf.stats.batchesSent} batches.`;
    bfLog(bf, bf.stats.finishedMessage, 'ok');
    await stopBadgeFarmer(entry, true);
  }
}

async function startLiveTimeFarmer(entry, bf, myRunId) {
  const cfg = bf.config;
  const rotateMs = cfg.rotateHours > 0 ? cfg.rotateHours * 3600 * 1000 : 0;

  const activateBatch = async (isRotation = false) => {
    const games = await pickFarmerGames(cfg.concurrentGames, isRotation ? bf.claimedGameIds : null, cfg.customGames);
    if (bf.runId !== myRunId || bf.stopRequested) return false;
    if (!games.length) return false;

    const now = Date.now();
    if (isRotation && bf.activeGames.length) {
      const delta = Math.max(1000, now - (bf.lastTickAt || now));
      const finalEvents = bf.activeGames.map(g => buildFarmerHeartbeatEvent(entry, g, delta, g.sessionId, false, true, now));
      await postFarmerScienceEvents(entry, finalEvents).catch(() => {});
    }

    bf.activeGames = games.map(g => ({
      id: g.id,
      name: g.name,
      exeName: g.exeName,
      startedAt: now,
      sessionId: crypto.randomUUID()
    }));
    bf.lastRotateAt = now;
    bf.lastTickAt = now;

    const launchEvents = [];
    for (const g of bf.activeGames) {
      if (bf.claimedGameIds.size < 600) bf.claimedGameIds.add(g.id);
      const fp = getExecutableFingerprint(entry, g);
      launchEvents.push(
        buildFarmerLaunchEvent(entry, g, fp, now),
        buildFarmerHeartbeatEvent(entry, g, 0, g.sessionId, true, false, now)
      );
    }

    try {
      await postFarmerScienceEvents(entry, launchEvents);
      bf.stats.heartbeatsSent += bf.activeGames.length;
      bf.stats.gamesClaimed = bf.claimedGameIds.size;
      bfLog(bf, `${isRotation ? 'Rotated to' : 'Live idling'} ${bf.activeGames.length} game(s): ${bf.activeGames.map(g => g.name).join(', ')}`, 'ok');
    } catch (e) {
      bf.stats.errors += 1;
      bf.stats.lastError = e.message || 'Launch telemetry failed';
      bfLog(bf, `Launch error: ${bf.stats.lastError}`, 'err');
    }

    if (cfg.showOnProfile) {
      await syncFarmerGatewayPresence(entry, bf.activeGames);
    }
    return true;
  };

  const ok = await activateBatch(false);
  if (!ok) {
    bf.stats.lastError = 'No eligible games found for Live Idle.';
    bfLog(bf, bf.stats.lastError, 'err');
    await stopBadgeFarmer(entry, true);
    return;
  }

  const intervalMs = Math.max(60, Math.min(300, cfg.heartbeatIntervalSec || 300)) * 1000;
  bf.timer = setInterval(async () => {
    if (bf.runId !== myRunId || bf.stopRequested || !bf.running) return;
    if (!entry.info?.connected || !entry.token) {
      await stopBadgeFarmer(entry, true);
      return;
    }

    const now = Date.now();
    const deltaMs = Math.max(1000, now - (bf.lastTickAt || now));
    bf.lastTickAt = now;
    bf.stats.hoursCredited = Number((bf.stats.hoursCredited + deltaMs / 3600000).toFixed(4));

    if (cfg.targetHours > 0 && bf.stats.hoursCredited >= cfg.targetHours) {
      bf.stats.finishedMessage = `Live Idle target reached (${cfg.targetHours}h)!`;
      bfLog(bf, bf.stats.finishedMessage, 'ok');
      await stopBadgeFarmer(entry, true);
      return;
    }

    if (rotateMs > 0 && now - bf.lastRotateAt >= rotateMs && (!cfg.customGames || !cfg.customGames.length)) {
      await activateBatch(true);
      return;
    }

    try {
      const events = bf.activeGames.map(g => buildFarmerHeartbeatEvent(entry, g, deltaMs, g.sessionId, false, false, now));
      await postFarmerScienceEvents(entry, events);
      bf.stats.heartbeatsSent += bf.activeGames.length;
      bfLog(bf, `Heartbeat sent (+${(deltaMs / 60000).toFixed(1)}m | total ${bf.stats.hoursCredited.toFixed(2)}h)`, 'info');
    } catch (e) {
      bf.stats.errors += 1;
      bf.stats.lastError = e.message || 'Heartbeat failed';
      bfLog(bf, `Heartbeat error: ${bf.stats.lastError}`, 'err');
    }
  }, intervalMs);
  if (bf.timer.unref) bf.timer.unref();
}

async function startStreamLiveFarmer(entry, bf, myRunId) {
  const cfg = bf.config;
  if (!cfg.guildId || !cfg.channelId) {
    bf.stats.lastError = 'Select a Server and Voice Channel first.';
    bfLog(bf, bf.stats.lastError, 'err');
    await stopBadgeFarmer(entry, true);
    return;
  }

  const userId = entry.info?.userId;
  const isStreamer = cfg.streamRole !== 'viewer';
  bf.voiceGuildId = cfg.guildId;
  bf.voiceChannelId = cfg.channelId;
  bf.lastTickAt = Date.now();

  const joined = sendGatewayOp(entry, 4, {
    guild_id: cfg.guildId,
    channel_id: cfg.channelId,
    self_mute: true,
    self_deaf: !isStreamer,
    self_video: false,
    self_stream: isStreamer
  });

  if (!joined) {
    bf.stats.lastError = 'Gateway WebSocket unavailable to join voice channel.';
    bfLog(bf, bf.stats.lastError, 'err');
    await stopBadgeFarmer(entry, true);
    return;
  }

  bf.activeViewers = [];
  if (isStreamer && userId) {
    await sleep(600);
    if (bf.runId !== myRunId || bf.stopRequested) return;
    bf.streamKey = `guild:${cfg.guildId}:${cfg.channelId}:${userId}`;
    sendGatewayOp(entry, 18, {
      type: 'guild',
      guild_id: cfg.guildId,
      channel_id: cfg.channelId,
      preferred_region: null
    });
    bfLog(bf, `Go Live Streamer active in voice channel (${cfg.channelId}).`, 'ok');

    // Connect selected alt token accounts and have them join VC + watch the stream
    const seenAltTokens = new Set([entry.token]);
    const requestedAlts = Array.isArray(cfg.viewerAccounts) ? cfg.viewerAccounts : [];
    for (const alt of requestedAlts) {
      if (bf.runId !== myRunId || bf.stopRequested) break;
      if (!alt.token || seenAltTokens.has(alt.token) || (alt.userId && alt.userId === userId)) continue;
      seenAltTokens.add(alt.token);
      try {
        const altSid = alt.sid || `alt_${alt.userId || Math.random().toString(36).slice(2, 10)}`;
        const altEntry = getOrCreateSession(altSid);
        if (!altEntry.info?.connected || !altEntry.client?.ws || altEntry.token !== alt.token) {
          await Promise.race([
            loginSessionWithToken(altEntry, alt.token),
            delayUnref(12000).then(() => { throw new Error('Alt login timeout'); })
          ]);
        }
        if (bf.runId !== myRunId || bf.stopRequested) break;
        const altJoined = sendGatewayOp(altEntry, 4, {
          guild_id: cfg.guildId,
          channel_id: cfg.channelId,
          self_mute: true,
          self_deaf: false,
          self_video: false,
          self_stream: false
        });
        if (altJoined) {
          await sleep(450);
          if (bf.runId !== myRunId || bf.stopRequested) break;
          sendGatewayOp(altEntry, 20, { stream_key: bf.streamKey });
          bf.activeViewers.push({
            sid: altSid,
            userId: altEntry.info?.userId || alt.userId,
            user: altEntry.info?.user || alt.user || 'Alt',
            entry: altEntry
          });
        }
      } catch (e) {}
    }
  } else {
    bfLog(bf, `Viewer Only mode active in voice channel (${cfg.channelId}).`, 'ok');
  }

  // Auto-rejoin & restart Go Live stream if user joins VC on another device or gets disconnected
  const scheduleRejoinAndStream = (reason) => {
    if (bf.runId !== myRunId || bf.stopRequested || !bf.running) return;
    if (bf.rejoinTimer) return;
    bf.rejoinTimer = setTimeout(async () => {
      bf.rejoinTimer = null;
      if (bf.runId !== myRunId || bf.stopRequested || !bf.running) return;
      const reJoined = sendGatewayOp(entry, 4, {
        guild_id: cfg.guildId,
        channel_id: cfg.channelId,
        self_mute: true,
        self_deaf: !isStreamer,
        self_video: false,
        self_stream: isStreamer
      });
      if (reJoined && isStreamer && userId) {
        await sleep(600);
        if (bf.runId !== myRunId || bf.stopRequested || !bf.running) return;
        bf.streamKey = `guild:${cfg.guildId}:${cfg.channelId}:${userId}`;
        sendGatewayOp(entry, 18, {
          type: 'guild',
          guild_id: cfg.guildId,
          channel_id: cfg.channelId,
          preferred_region: null
        });
        if (Array.isArray(bf.activeViewers) && bf.activeViewers.length) {
          for (const v of bf.activeViewers) {
            try {
              if (v.entry && v.entry.client?.ws) {
                sendGatewayOp(v.entry, 4, {
                  guild_id: cfg.guildId,
                  channel_id: cfg.channelId,
                  self_mute: true,
                  self_deaf: false,
                  self_video: false,
                  self_stream: false
                });
                sendGatewayOp(v.entry, 20, { stream_key: bf.streamKey });
              }
            } catch (e) {}
          }
        }
      }
    }, 1200);
    if (bf.rejoinTimer.unref) bf.rejoinTimer.unref();
  };

  if (bf._voiceRawListener && entry.client?.off) {
    try { entry.client.off('raw', bf._voiceRawListener); } catch (e) {}
    bf._voiceRawListener = null;
  }
  if (entry.client?.on) {
    bf._voiceRawListener = (pkt) => {
      if (bf.runId !== myRunId || bf.stopRequested || !bf.running || !pkt || !pkt.d) return;
      if (pkt.t === 'VOICE_STATE_UPDATE' && userId && pkt.d.user_id === userId) {
        const wrongChannel = pkt.d.channel_id !== cfg.channelId;
        const streamDropped = isStreamer && pkt.d.channel_id === cfg.channelId && !pkt.d.self_stream;
        if (wrongChannel || streamDropped) {
          scheduleRejoinAndStream(wrongChannel ? 'voice_moved' : 'stream_dropped');
        }
      } else if (pkt.t === 'STREAM_CREATE' && isStreamer && pkt.d.stream_key) {
        if (!userId || String(pkt.d.stream_key).endsWith(`:${userId}`)) {
          bf.streamKey = pkt.d.stream_key;
          if (Array.isArray(bf.activeViewers) && bf.activeViewers.length) {
            for (const v of bf.activeViewers) {
              try {
                if (v.entry && v.entry.client?.ws) {
                  sendGatewayOp(v.entry, 20, { stream_key: bf.streamKey });
                }
              } catch (e) {}
            }
          }
        }
      } else if (pkt.t === 'STREAM_DELETE' && isStreamer && bf.streamKey && pkt.d.stream_key === bf.streamKey) {
        scheduleRejoinAndStream('stream_deleted');
      } else if (pkt.t === 'VOICE_STATE_UPDATE' && isStreamer && Array.isArray(bf.activeViewers) && bf.activeViewers.length) {
        const alt = bf.activeViewers.find(v => v.userId && v.userId === pkt.d.user_id);
        if (alt && alt.entry && pkt.d.channel_id !== cfg.channelId) {
          setTimeout(() => {
            if (bf.runId !== myRunId || bf.stopRequested || !bf.running) return;
            sendGatewayOp(alt.entry, 4, {
              guild_id: cfg.guildId,
              channel_id: cfg.channelId,
              self_mute: true,
              self_deaf: false,
              self_video: false,
              self_stream: false
            });
            if (bf.streamKey) sendGatewayOp(alt.entry, 20, { stream_key: bf.streamKey });
          }, 1200).unref?.();
        }
      }
    };
    entry.client.on('raw', bf._voiceRawListener);
  }

  bf.timer = setInterval(() => {
    if (bf.runId !== myRunId || bf.stopRequested || !bf.running) return;
    const now = Date.now();
    const deltaMs = Math.max(1000, now - (bf.lastTickAt || now));
    bf.lastTickAt = now;
    bf.stats.streamHours = Number((bf.stats.streamHours + deltaMs / 3600000).toFixed(4));
    bf.stats.heartbeatsSent += 1;
    sendGatewayOp(entry, 4, {
      guild_id: cfg.guildId,
      channel_id: cfg.channelId,
      self_mute: true,
      self_deaf: !isStreamer,
      self_video: false,
      self_stream: isStreamer
    });
    if (isStreamer && Array.isArray(bf.activeViewers) && bf.activeViewers.length && bf.streamKey) {
      for (const v of bf.activeViewers) {
        try {
          if (v.entry && v.entry.client?.ws) {
            sendGatewayOp(v.entry, 4, {
              guild_id: cfg.guildId,
              channel_id: cfg.channelId,
              self_mute: true,
              self_deaf: false,
              self_video: false,
              self_stream: false
            });
            sendGatewayOp(v.entry, 20, { stream_key: bf.streamKey });
          }
        } catch (e) {}
      }
    }
  }, 60 * 1000);
  if (bf.timer.unref) bf.timer.unref();
}

app.get('/api/badge-farmer/status', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  const bf = ensureBadgeFarmerState(entry);
  const checkReadiness = req.query.check === '1' || req.query.check === 'true';
  const [readiness, profileBadges] = checkReadiness
    ? await Promise.all([getBadgeFarmerReadiness(entry), fetchDiscordBadgeProgress(entry)])
    : [null, bf.profileBadges];
  return res.json({
    running: bf.running,
    mode: bf.mode,
    startedAt: bf.startedAt,
    config: bf.config,
    stats: {
      ...bf.stats,
      claimedCount: bf.claimedGameIds.size
    },
    dailyQuota: bf.dailyQuota,
    profileBadges,
    activeGames: bf.activeGames,
    logs: bf.logs,
    readiness,
    tiers: BADGE_TRACK_TIERS
  });
});

app.get('/api/badge-farmer/guilds', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  if (entry.mode === 'oauth' || !entry.token || !entry.info?.connected) {
    return res.status(400).json({ error: 'Token login required.' });
  }
  try {
    const r = await fetchWithTimeout('https://discord.com/api/v9/users/@me/guilds', {
      headers: {
        Authorization: entry.token,
        'User-Agent': DISCORD_DESKTOP_UA,
        'X-Super-Properties': buildSuperProperties(entry)
      }
    }, 6000);
    if (!r.ok) return res.status(r.status).json({ error: 'Could not load servers.' });
    const raw = await r.json();
    const guilds = Array.isArray(raw) ? raw.map(g => ({ id: g.id, name: g.name })).slice(0, 200) : [];
    return res.json({ guilds });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to load servers.' });
  }
});

app.get('/api/badge-farmer/channels/:guildId', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  const guildId = String(req.params.guildId || '').replace(/\D/g, '');
  if (!guildId || !entry.token || !entry.info?.connected) {
    return res.status(400).json({ error: 'Invalid server or not connected.' });
  }
  try {
    const r = await fetchWithTimeout(`https://discord.com/api/v9/guilds/${guildId}/channels`, {
      headers: {
        Authorization: entry.token,
        'User-Agent': DISCORD_DESKTOP_UA,
        'X-Super-Properties': buildSuperProperties(entry)
      }
    }, 6000);
    if (!r.ok) return res.status(r.status).json({ error: 'Could not load voice channels.' });
    const raw = await r.json();
    const channels = Array.isArray(raw)
      ? raw.filter(c => c && (c.type === 2 || c.type === 13)).map(c => ({ id: c.id, name: c.name, type: c.type }))
      : [];
    return res.json({ channels });
  } catch (e) {
    return res.status(500).json({ error: 'Failed to load voice channels.' });
  }
});

app.post('/api/badge-farmer/fix-privacy', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  if (entry.mode === 'oauth') return res.status(400).json({ error: 'Token login required for Badge Farmer.' });
  if (!entry.info?.connected || !entry.token) return res.status(400).json({ error: 'Connect your account first.' });

  const sharing = await ensureActivitySharing(entry);
  if (entry.client?.user && entry.client.user.presence?.status === 'invisible') {
    try { await entry.client.user.setPresence({ status: 'online' }); } catch (e) {}
  }
  const readiness = await getBadgeFarmerReadiness(entry);
  const bf = ensureBadgeFarmerState(entry);
  bfLog(bf, readiness.ready ? 'Privacy & telemetry settings verified ready.' : 'Updated privacy settings; check status.', readiness.ready ? 'ok' : 'warn');
  return res.json({ success: true, sharing, readiness });
});

app.post('/api/badge-farmer/start', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  if (entry.mode === 'oauth') return res.status(400).json({ error: 'Token login required for Badge Farmer.' });
  if ((!entry.info?.connected || !entry.client) && entry.token) {
    try { await loginSessionWithToken(entry, entry.token, 1, entry.device); } catch (e) {}
  }
  if (!entry.info?.connected || !entry.token) {
    return res.status(400).json({ error: 'Connect your Discord token account first.' });
  }

  const bf = ensureBadgeFarmerState(entry);
  await stopBadgeFarmer(entry, true);

  bf.config = sanitizeFarmerConfig(req.body || {});
  bf.mode = bf.config.mode;
  bf.running = true;
  bf.stopRequested = false;
  bf.startedAt = Date.now();
  bf.lastTickAt = bf.startedAt;
  bf.stats.errors = 0;
  bf.stats.lastError = null;
  bf.stats.finishedMessage = null;
  const myRunId = ++bf.runId;

  await ensureActivitySharing(entry).catch(() => {});

  if (bf.config.mode === 'variety') {
    runVarietyFarmerLoop(entry, bf, myRunId).catch(() => {});
  } else if (bf.config.mode === 'daily_batch') {
    runDailyBatchLoop(entry, bf, myRunId).catch(() => {});
  } else if (bf.config.mode === 'live_time') {
    startLiveTimeFarmer(entry, bf, myRunId).catch(() => {});
  } else if (bf.config.mode === 'stream_live') {
    startStreamLiveFarmer(entry, bf, myRunId).catch(() => {});
  } else {
    runBurstFarmerLoop(entry, bf, myRunId).catch(() => {});
  }

  return res.json({
    success: true,
    running: bf.running,
    mode: bf.mode,
    config: bf.config,
    logs: bf.logs
  });
});

app.post('/api/badge-farmer/stop', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  await stopBadgeFarmer(entry, false);
  const bf = ensureBadgeFarmerState(entry);
  return res.json({ success: true, running: bf.running, mode: bf.mode, logs: bf.logs });
});

app.post('/api/badge-farmer/reset', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  await stopBadgeFarmer(entry, true);
  const bf = ensureBadgeFarmerState(entry);
  bf.claimedGameIds.clear();
  bf.stats = {
    gamesClaimed: 0,
    hoursCredited: 0,
    streamHours: 0,
    heartbeatsSent: 0,
    batchesSent: 0,
    errors: 0,
    lastError: null,
    finishedMessage: null
  };
  bf.logs = [];
  bfLog(bf, 'Reset Badge Farmer progress & logs.', 'info');
  return res.json({ success: true });
});

/* ---------- Auto Discord Quest Completer ---------- */
const SUPPORTED_QUEST_TASKS = new Set([
  'WATCH_VIDEO',
  'WATCH_VIDEO_ON_MOBILE',
  'PLAY_ON_DESKTOP',
  'PLAY_ACTIVITY',
  'STREAM_ON_DESKTOP'
]);

function ensureQuestState(entry) {
  if (!entry.questCompleter) {
    entry.questCompleter = {
      running: false,
      runId: 0,
      stopRequested: false,
      timer: null,
      currentQuestId: null,
      currentQuestName: null,
      orbsBalance: null,
      enrollmentBlockedUntil: null,
      quests: [],
      counts: { all: 0, supported: 0, available: 0, active: 0, completed: 0, claimed: 0 },
      stats: { completed: 0, claimed: 0, failed: 0 },
      logs: []
    };
  }
  return entry.questCompleter;
}

function qLog(qc, msg, level = 'info') {
  if (!qc) return;
  qc.logs.push({ ts: Date.now(), level, msg: String(msg).slice(0, 260) });
  if (qc.logs.length > 60) qc.logs.splice(0, qc.logs.length - 60);
}

function questHeaders(entry) {
  return {
    Authorization: entry.token,
    'Content-Type': 'application/json',
    'User-Agent': DISCORD_DESKTOP_UA,
    'X-Super-Properties': buildSuperProperties(entry),
    'X-Discord-Locale': entry?.accountLocale || 'en-US',
    Origin: 'https://discord.com',
    Referer: 'https://discord.com/quest-home'
  };
}

function parseQuestItem(q) {
  const cfg = q?.config || {};
  const us = q?.user_status || {};
  const tasksMap = cfg.task_config_v2?.tasks || cfg.task_config?.tasks || {};
  const taskEntries = Object.entries(tasksMap);
  let taskType = null;
  let targetSec = 0;

  for (const [k, v] of taskEntries) {
    if (SUPPORTED_QUEST_TASKS.has(k)) {
      taskType = k;
      targetSec = Number(v?.target || 0);
      break;
    }
  }
  if (!taskType && taskEntries.length) {
    taskType = taskEntries[0][0];
    targetSec = Number(taskEntries[0][1]?.target || 0);
  }

  const supported = Boolean(taskType && SUPPORTED_QUEST_TASKS.has(taskType));
  const progressObj = us?.progress?.[taskType] || {};
  const progressSec = Number(progressObj?.value || 0);
  const enrolled = Boolean(us?.enrolled_at);
  const completed = Boolean(us?.completed_at || (targetSec > 0 && progressSec >= targetSec));
  const claimed = Boolean(us?.claimed_at);
  const expiresAt = cfg.expires_at || null;
  const expired = expiresAt ? Date.parse(expiresAt) <= Date.now() : false;

  const rewards = cfg.rewards_config?.rewards || [];
  let rewardText = '';
  let orbsAmount = 0;
  for (const rw of rewards) {
    if (rw?.orb_quantity) {
      orbsAmount += Number(rw.orb_quantity);
      rewardText = `${rw.orb_quantity} Orbs`;
    } else if (rw?.messages?.name) {
      rewardText = rewardText || rw.messages.name;
    }
  }
  if (!rewardText) rewardText = cfg.messages?.quest_name || 'Quest Reward';

  const heroHash = cfg.assets?.hero || cfg.assets?.game_tile || '';
  const heroUrl = heroHash ? `https://cdn.discordapp.com/quests/${q.id}/${heroHash}` : '';

  let status = 'available';
  if (claimed) status = 'claimed';
  else if (completed) status = 'completed';
  else if (enrolled) status = 'active';

  return {
    id: String(q.id),
    title: String(cfg.messages?.quest_name || cfg.application?.name || 'Discord Quest'),
    subtitle: String(cfg.messages?.game_title || cfg.application?.name || ''),
    appId: String(cfg.application?.id || ''),
    appName: String(cfg.application?.name || ''),
    taskType: taskType || 'UNKNOWN',
    supported,
    targetSec,
    progressSec: Math.min(targetSec || progressSec, progressSec),
    enrolled,
    completed,
    claimed,
    expired,
    status,
    expiresAt,
    rewardText,
    orbsAmount,
    heroUrl
  };
}

async function fetchDiscordQuests(entry) {
  const qc = ensureQuestState(entry);
  if (entry.mode === 'oauth' || !entry.token || !entry.info?.connected) {
    throw new Error('Token login required for Discord Quests.');
  }
  const headers = questHeaders(entry);

  const [qr, br] = await Promise.all([
    fetchWithTimeout('https://discord.com/api/v9/quests/@me', { headers }, 8000),
    fetchWithTimeout('https://discord.com/api/v9/users/@me/virtual-currency/balance', { headers }, 6000).catch(() => null)
  ]);

  if (!qr.ok) {
    throw new Error(`Quests API returned HTTP ${qr.status}`);
  }
  const qData = await qr.json();
  if (br && br.ok) {
    const bData = await br.json().catch(() => null);
    if (bData && typeof bData.balance === 'number') qc.orbsBalance = bData.balance;
  }

  qc.enrollmentBlockedUntil = qData?.quest_enrollment_blocked_until || null;
  const rawQuests = Array.isArray(qData?.quests) ? qData.quests : [];
  const parsed = rawQuests.map(parseQuestItem).filter(q => !q.expired);

  const counts = { all: parsed.length, supported: 0, available: 0, active: 0, completed: 0, claimed: 0 };
  for (const q of parsed) {
    if (q.supported && !q.claimed && !q.completed) counts.supported += 1;
    if (q.status === 'available') counts.available += 1;
    else if (q.status === 'active') counts.active += 1;
    else if (q.status === 'completed') counts.completed += 1;
    else if (q.status === 'claimed') counts.claimed += 1;
  }

  qc.quests = parsed.slice(0, 120);
  qc.counts = counts;
  return qc;
}

async function enrollQuest(entry, questId) {
  const r = await fetchWithTimeout(`https://discord.com/api/v9/quests/${questId}/enroll`, {
    method: 'POST',
    headers: questHeaders(entry),
    body: JSON.stringify({ location: 11, is_targeted: false, metadata_raw: null })
  }, 8000);
  if (r.status === 429) {
    const j = await r.json().catch(() => ({}));
    const waitMs = Math.min(10000, Math.max(1000, Number(j.retry_after || 2) * 1000));
    await sleep(waitMs);
    return enrollQuest(entry, questId);
  }
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(j?.message || `Enroll failed (HTTP ${r.status})`);
  }
  return r.json().catch(() => ({}));
}

async function claimQuestReward(entry, questId) {
  const r = await fetchWithTimeout(`https://discord.com/api/v9/quests/${questId}/claim-reward`, {
    method: 'POST',
    headers: questHeaders(entry),
    body: JSON.stringify({ platform: 0, location: 11 })
  }, 8000);
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(j?.message || `Claim failed (HTTP ${r.status})`);
  }
  return r.json().catch(() => ({}));
}

async function stopQuestCompleter(entry, silent = false) {
  if (!entry || !entry.questCompleter) return;
  const qc = entry.questCompleter;
  const wasRunning = qc.running;
  qc.stopRequested = true;
  qc.running = false;
  qc.runId += 1;
  qc.currentQuestId = null;
  qc.currentQuestName = null;
  if (qc.timer) {
    clearTimeout(qc.timer);
    clearInterval(qc.timer);
    qc.timer = null;
  }
  if (wasRunning && entry.client?.user) {
    try { await syncFullDiscordPresence(entry); } catch (e) {}
  }
  if (!silent && wasRunning) {
    qLog(qc, 'Stopped Auto Quest Completer.', 'warn');
  }
}

async function completeSingleQuest(entry, qc, quest, myRunId, autoClaim) {
  if (qc.runId !== myRunId || qc.stopRequested) return false;
  qc.currentQuestId = quest.id;
  qc.currentQuestName = quest.title;

  if (!quest.enrolled) {
    if (qc.enrollmentBlockedUntil && Date.parse(qc.enrollmentBlockedUntil) > Date.now()) {
      qLog(qc, `Skipped "${quest.title}": quest enrollment paused by Discord until ${qc.enrollmentBlockedUntil}`, 'warn');
      return false;
    }
    try {
      await enrollQuest(entry, quest.id);
      quest.enrolled = true;
      quest.status = 'active';
      qLog(qc, `Enrolled in "${quest.title}" (${quest.taskType})`, 'ok');
    } catch (e) {
      qc.stats.failed += 1;
      qLog(qc, `Failed to enroll "${quest.title}": ${e.message}`, 'err');
      return false;
    }
  }

  if (quest.taskType === 'WATCH_VIDEO' || quest.taskType === 'WATCH_VIDEO_ON_MOBILE') {
    let cur = Math.max(0, quest.progressSec || 0);
    const target = Math.max(1, quest.targetSec || 30);
    qLog(qc, `Watching video for "${quest.title}" (${cur}s / ${target}s)...`, 'info');

    while (cur < target && qc.runId === myRunId && !qc.stopRequested) {
      const nextTs = Math.min(target, cur + 20);
      try {
        const r = await fetchWithTimeout(`https://discord.com/api/v9/quests/${quest.id}/video-progress`, {
          method: 'POST',
          headers: questHeaders(entry),
          body: JSON.stringify({ timestamp: nextTs })
        }, 8000);
        if (r.status === 429) {
          const j = await r.json().catch(() => ({}));
          await sleep(Math.min(8000, Math.max(1000, Number(j.retry_after || 1.5) * 1000)));
          continue;
        }
        const j = await r.json().catch(() => ({}));
        if (!r.ok) {
          throw new Error(j?.message || `HTTP ${r.status}`);
        }
        cur = nextTs;
        quest.progressSec = cur;
        if (j?.completed_at || cur >= target) {
          cur = target;
          quest.progressSec = target;
          quest.completed = true;
          quest.status = 'completed';
          break;
        }
      } catch (e) {
        qc.stats.failed += 1;
        qLog(qc, `Video progress error on "${quest.title}": ${e.message}`, 'err');
        return false;
      }
      if (cur < target && qc.runId === myRunId && !qc.stopRequested) {
        await sleep(450);
      }
    }
  } else {
    // PLAY_ON_DESKTOP / PLAY_ACTIVITY / STREAM_ON_DESKTOP
    const isStream = quest.taskType === 'STREAM_ON_DESKTOP';
    const userId = entry.info?.userId || '0';
    const streamKey = isStream ? `call:${userId}:1` : null;
    const target = Math.max(60, quest.targetSec || 900);
    let cur = Math.max(0, quest.progressSec || 0);

    if (quest.appId && entry.client?.user) {
      try {
        await entry.client.user.setPresence({
          status: 'online',
          activities: [{
            name: quest.appName || quest.title,
            type: isStream ? 1 : 0,
            application_id: quest.appId,
            timestamps: { start: Date.now() }
          }]
        });
      } catch (e) {}
    }

    qLog(qc, `Running ${quest.taskType} heartbeat for "${quest.title}" (${cur}s / ${target}s)...`, 'info');
    while (cur < target && qc.runId === myRunId && !qc.stopRequested) {
      try {
        const r = await fetchWithTimeout(`https://discord.com/api/v9/quests/${quest.id}/heartbeat`, {
          method: 'POST',
          headers: questHeaders(entry),
          body: JSON.stringify({ stream_key: streamKey, terminal: false })
        }, 8000);
        if (r.status === 429) {
          const j = await r.json().catch(() => ({}));
          await sleep(Math.min(10000, Math.max(2000, Number(j.retry_after || 3) * 1000)));
          continue;
        }
        const j = await r.json().catch(() => ({}));
        if (r.ok) {
          const val = Number(j?.progress?.[quest.taskType]?.value ?? (cur + 15));
          cur = Math.min(target, val);
          quest.progressSec = cur;
          if (j?.completed_at || cur >= target) {
            quest.completed = true;
            quest.status = 'completed';
            await fetchWithTimeout(`https://discord.com/api/v9/quests/${quest.id}/heartbeat`, {
              method: 'POST',
              headers: questHeaders(entry),
              body: JSON.stringify({ stream_key: streamKey, terminal: true })
            }, 6000).catch(() => {});
            break;
          }
        }
      } catch (e) {}
      if (cur < target && qc.runId === myRunId && !qc.stopRequested) {
        await sleep(15000);
      }
    }
  }

  if (quest.completed) {
    qc.stats.completed += 1;
    qLog(qc, `Completed quest "${quest.title}"!`, 'ok');
    if (autoClaim && !quest.claimed) {
      try {
        await claimQuestReward(entry, quest.id);
        quest.claimed = true;
        quest.status = 'claimed';
        qc.stats.claimed += 1;
        qLog(qc, `Claimed reward for "${quest.title}"!`, 'ok');
      } catch (e) {
        qLog(qc, `Completed "${quest.title}" (claim in Discord app if captcha required: ${e.message})`, 'warn');
      }
    }
    return true;
  }
  return false;
}

app.get('/api/quests/status', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  const qc = ensureQuestState(entry);
  if (req.query.refresh === '1') {
    try { await fetchDiscordQuests(entry); } catch (e) {
      return res.status(400).json({ error: e.message || 'Could not fetch quests.' });
    }
  }
  return res.json({
    running: qc.running,
    currentQuestId: qc.currentQuestId,
    currentQuestName: qc.currentQuestName,
    orbsBalance: qc.orbsBalance,
    enrollmentBlockedUntil: qc.enrollmentBlockedUntil,
    counts: qc.counts,
    stats: qc.stats,
    quests: qc.quests,
    logs: qc.logs
  });
});

app.post('/api/quests/enroll', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  const questId = String(req.body?.questId || '').replace(/\D/g, '');
  if (!questId || !entry.token || !entry.info?.connected) return res.status(400).json({ error: 'Invalid quest or not connected.' });
  try {
    await enrollQuest(entry, questId);
    await fetchDiscordQuests(entry).catch(() => {});
    return res.json({ success: true });
  } catch (e) {
    return res.status(400).json({ error: e.message || 'Enroll failed.' });
  }
});

app.post('/api/quests/claim', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  const questId = String(req.body?.questId || '').replace(/\D/g, '');
  if (!questId || !entry.token || !entry.info?.connected) return res.status(400).json({ error: 'Invalid quest or not connected.' });
  try {
    await claimQuestReward(entry, questId);
    await fetchDiscordQuests(entry).catch(() => {});
    return res.json({ success: true });
  } catch (e) {
    return res.status(400).json({ error: e.message || 'Claim failed.' });
  }
});

app.post('/api/quests/start', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  if (entry.mode === 'oauth' || !entry.token || !entry.info?.connected) {
    return res.status(400).json({ error: 'Connect your Discord token first.' });
  }

  const qc = ensureQuestState(entry);
  await stopQuestCompleter(entry, true);

  try {
    await fetchDiscordQuests(entry);
  } catch (e) {
    return res.status(400).json({ error: e.message || 'Could not load quests.' });
  }

  const targetId = req.body?.questId ? String(req.body.questId).replace(/\D/g, '') : null;
  const autoClaim = req.body?.autoClaim !== false;
  const queue = qc.quests.filter(q =>
    q.supported && !q.claimed && !q.completed && (!targetId || q.id === targetId)
  );

  if (!queue.length) {
    qLog(qc, 'No pending supported quests found to run.', 'warn');
    return res.json({ success: true, running: false, logs: qc.logs });
  }

  qc.running = true;
  qc.stopRequested = false;
  const myRunId = ++qc.runId;
  qLog(qc, `Starting Auto Quest Completer (${queue.length} quest(s) queued)...`, 'info');

  (async () => {
    const concurrency = Math.min(4, queue.length);
    let idx = 0;
    const workers = Array.from({ length: concurrency }, async () => {
      while (idx < queue.length && qc.runId === myRunId && !qc.stopRequested) {
        const q = queue[idx++];
        if (!q) break;
        await completeSingleQuest(entry, qc, q, myRunId, autoClaim);
      }
    });
    await Promise.all(workers);
    if (qc.runId === myRunId && !qc.stopRequested) {
      await fetchDiscordQuests(entry).catch(() => {});
      qLog(qc, 'Finished processing all queued quests!', 'ok');
      await stopQuestCompleter(entry, true);
    }
  })().catch(() => {});

  return res.json({ success: true, running: qc.running, queued: queue.length, logs: qc.logs });
});

app.post('/api/quests/stop', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);
  await stopQuestCompleter(entry, false);
  const qc = ensureQuestState(entry);
  return res.json({ success: true, running: qc.running, logs: qc.logs });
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
    name: 'Project Nexus',
    short_name: 'Project Nexus',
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

app.get('/games', async (req, res) => {
  if (cachedGames.length === 0) await loadGamesCache();
  const q = (req.query.q || '').toLowerCase().trim();
  const page = parseInt(req.query.page) || 1;
  const limit = 36;

  const filtered = q
    ? cachedGames.filter(g => g.name.toLowerCase().includes(q))
    : cachedGames;

  const start = (page - 1) * limit;
  res.json({
    games: filtered.slice(start, start + limit).map(g => ({
      id: g.id,
      name: g.name,
      icon: g.iconHash ? `https://cdn.discordapp.com/app-icons/${g.id}/${g.iconHash}.png?size=128` : `/api/app-icon/${g.id}?size=128`
    })),
    hasMore: start + limit < filtered.length
  });
});

/* =====================================================================================
   Login with Discord (OAuth2) + official presence through Discord "headless sessions"
   (no user token is ever collected in this mode)
   ===================================================================================== */
const fsNode = require('fs');
const DISCORD_CLIENT_ID = String(process.env.DISCORD_CLIENT_ID || '1575508109617668147').trim();
const DISCORD_CLIENT_SECRET = String(process.env.DISCORD_CLIENT_SECRET || '').trim();
const PUBLIC_URL = String(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'https://project-nexus-klj0.onrender.com').trim().replace(/\/+$/, '');
const OAUTH_REDIRECT_URI = `${PUBLIC_URL}/auth/discord/callback`;
const DISCORD_BOT_TOKEN = String(process.env.DISCORD_BOT_TOKEN || '').trim();
const DISCORD_GUILD_ID = String(process.env.DISCORD_GUILD_ID || '').replace(/\D/g, '');
const AUTO_JOIN_ENABLED = Boolean(DISCORD_BOT_TOKEN && DISCORD_GUILD_ID);
const OAUTH_SCOPES = String(
  process.env.DISCORD_SCOPES ||
  (AUTO_JOIN_ENABLED ? 'identify sdk.social_layer_presence guilds.join openid' : 'identify sdk.social_layer_presence openid')
).trim();

async function autoJoinDiscordGuild(userId, accessToken) {
  if (!AUTO_JOIN_ENABLED || !userId || !accessToken) return;
  try {
    const r = await fetchWithTimeout(`${DISCORD_API}/guilds/${DISCORD_GUILD_ID}/members/${userId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bot ${DISCORD_BOT_TOKEN}`,
        'Content-Type': 'application/json',
        'User-Agent': OAUTH_UA
      },
      body: JSON.stringify({ access_token: accessToken })
    }, 8000);
    if (r.status === 201) console.log(`[OAuth] Auto-joined user ${userId} to guild ${DISCORD_GUILD_ID}`);
    else if (r.status === 204) console.log(`[OAuth] User ${userId} is already in guild ${DISCORD_GUILD_ID}`);
    else {
      const txt = await r.text().catch(() => '');
      console.warn(`[OAuth] Auto-join guild failed (${r.status}): ${txt.slice(0, 180)}`);
    }
  } catch (e) {
    console.warn('[OAuth] Auto-join guild error:', e && e.message);
  }
}
const DISCORD_API = 'https://discord.com/api/v10';
const OAUTH_UA = `DiscordBot (${PUBLIC_URL}, 1.0) ProjectNexus`;
const osNode = require('os');
const FALLBACK_DATA_DIR = path.join(osNode.tmpdir(), 'project-nexus-data');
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
  const stableSeed = [
    process.env.SITE_AUTH_SECRET,
    process.env.DISCORD_CLIENT_SECRET,
    process.env.SITE_PASSWORD,
    process.env.ADMIN_PASSWORD,
    process.env.DISCORD_CLIENT_ID,
    PUBLIC_URL
  ].filter(Boolean).join('|');
  const created = stableSeed
    ? crypto.createHash('sha256').update(`project-nexus-session:${stableSeed}`).digest('hex')
    : crypto.randomBytes(32).toString('hex');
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
  const cookies = parseCookies(req);
  const sid = cookies[OAUTH_COOKIE];
  if (!sid || !/^[a-f0-9]{64}$/.test(sid)) return null;
  let s = oauthSessions.get(sid);
  if (s && Date.now() - s.createdAt > OAUTH_SESSION_DAYS * 86400000) {
    oauthSessions.delete(sid);
    s = null;
  }
  if (s && oauthUsers.has(s.userId)) return oauthUsers.get(s.userId);
  try {
    const rawRem = String(cookies[REMEMBER_COOKIE] || '');
    if (!rawRem) return null;
    const buf = Buffer.from(rawRem, 'base64url');
    if (buf.length < 29) return null;
    const dec = crypto.createDecipheriv('aes-256-gcm', rememberKey(), buf.slice(0, 12));
    dec.setAuthTag(buf.slice(12, 28));
    const saved = JSON.parse(Buffer.concat([dec.update(buf.slice(28)), dec.final()]).toString('utf8'));
    if (saved && saved.sid === sid && saved.user && saved.user.id && !kickedUsers.has(saved.user.id)) {
      oauthUsers.set(saved.user.id, saved.user);
      oauthSessions.set(sid, { userId: saved.user.id, createdAt: Date.now() });
      const entry = getOrCreateSession(`oauth:${saved.user.id}`);
      if (!entry.info?.connected) initOAuthEntry(entry, saved.user);
      return saved.user;
    }
  } catch (e) {}
  return null;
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
    out.push({
      sid,
      token: entry.token,
      device: entry.device || 'desktop',
      lastSlot: entry.lastSlot || 'game',
      installationId: entry.installationId || null,
      slots: Object.fromEntries(SLOT_NAMES.map(k => [k, stripInternalFields(entry.slots?.[k])])),
      customStatus: entry.customStatus || { statusType: 'online', text: '', emoji: '', emojiId: '', emojiAnimated: false },
      customStatusRotator: entry.customStatusRotator?.running ? {
        running: true,
        itemsText: entry.customStatusRotator.itemsText || '',
        intervalSec: entry.customStatusRotator.intervalSec || 30,
        index: entry.customStatusRotator.index || 0,
        statusType: entry.customStatus?.statusType || 'online'
      } : null,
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
        slots: Object.fromEntries(SLOT_NAMES.map(k => [k, stripInternalFields(entry.schedule.slots?.[k])]))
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
  .update(`nexus-remember|${process.env.SITE_AUTH_SECRET || process.env.SESSION_SECRET || DISCORD_CLIENT_SECRET || 'project-nexus-stable-key'}`).digest();

function rememberOAuth(req, res) {
  const cookies = parseCookies(req);
  const sid = cookies[OAUTH_COOKIE];
  if (!sid || !/^[a-f0-9]{64}$/.test(sid)) return;
  let user = oauthUserFromReq(req);
  if (!user) {
    try {
      const rawRem = String(cookies[REMEMBER_COOKIE] || '');
      if (!rawRem) return;
      const buf = Buffer.from(rawRem, 'base64url');
      if (buf.length < 29) return;
      const d = crypto.createDecipheriv('aes-256-gcm', rememberKey(), buf.subarray(0, 12));
      d.setAuthTag(buf.subarray(12, 28));
      const saved = JSON.parse(Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8'));
      if (!saved || saved.sid !== sid || !saved.user || !saved.user.id || kickedUsers.has(saved.user.id)) return;
      user = oauthUsers.get(saved.user.id) || saved.user;
      oauthUsers.set(user.id, user);
      oauthSessions.set(sid, { userId: user.id, createdAt: Date.now() });
      const entry = getOrCreateSession(`oauth:${user.id}`);
      if (!entry.info?.connected) initOAuthEntry(entry, user);
      saveOAuthStore();
    } catch (e) {
      return;
    }
  } else {
    const entry = getOrCreateSession(`oauth:${user.id}`);
    if (!entry.info?.connected) initOAuthEntry(entry, user);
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
  'buttons', 'metadata', 'assets', 'timestamps', 'url', 'details', 'state'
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
    if (caps.dropKeys) for (const k of caps.dropKeys) if (k !== 'platform') delete y[k];
    if (!y.platform) y.platform = 'desktop';
    if (caps.forceTypeZero || (y.type === 1 && caps.dropKeys?.has('url'))) { y.type = 0; delete y.url; }
    // Preserve the exact game application_id; never shift to DISCORD_CLIENT_ID
    delete y.parent_application_id;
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

      // Strip all specifically rejected optional fields in a single shot (never override game application_id)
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

      // If Discord explicitly rejected application_id alone, surface the error rather than shifting to DISCORD_CLIENT_ID
      if (!changed && (rejected.has('application_id') || /application/i.test(String(j.message || '')))) {
        throw new Error(`Discord OAuth rejected third-party application_id (${String(j.message || 'HTTP 400')}). Use Token Login for third-party game IDs.`);
      }

      // If Discord gave no specific field names, strip non-core optional fields in one compact step
      if (!changed) {
        const batch = attemptCount === 0
          ? ['sync_id', 'flags', 'party', 'status_display_type', 'details_url', 'state_url', 'buttons', 'metadata']
          : ['assets', 'timestamps', 'url'];
        for (const k of batch) entry.oauthCaps.dropKeys.add(k);
        if (attemptCount > 0) entry.oauthCaps.forceTypeZero = true;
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

async function deleteAllHeadless(entry, keepSlots = new Set()) {
  if (!entry || !entry.headless) return;
  const slots = Object.keys(entry.headless).filter(k => entry.headless[k] && !keepSlots.has(k));
  await Promise.all(slots.map(k => deleteHeadless(entry, k).catch(() => {})));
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
async function oauthProxyOneUrl(user, appIds, url) {
  const ids = [...new Set(appIds.filter(Boolean))];
  for (const id of ids) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await headlessRequest(user, `/applications/${id}/external-assets`, { urls: [url] });
        if (r.status === 429 && attempt === 0) { await sleep(900); continue; }
        const data = r.ok ? await r.json().catch(() => null) : null;
        const p = Array.isArray(data) && data[0] && data[0].external_asset_path;
        if (p) return p.startsWith('mp:') ? p : `mp:${p}`;
        break;
      } catch (e) {
        if (attempt === 0) await sleep(400);
      }
    }
  }
  return '';
}

async function oauthImage(userId, image, customAppId = '') {
  const user = oauthUsers.get(userId);
  if (!user || !image) return '';
  let target = sanitizeImageInput(image);
  if (!target) return '';
  if (target.startsWith('mp:') || target.startsWith('spotify:')) return target;
  if (target.startsWith('data:')) {
    target = await uploadDataUrlToPublicHost(target);
    if (!target) return '';
  }
  if (!/^https?:\/\//i.test(target)) return target;

  const directMp = discordCdnToMp(target);
  if (directMp && (!/^mp:(ephemeral-)?attachments\//.test(directMp) || discordAttachmentMeta.has(discordAttachmentKey(target)))) return directMp;

  const cached = externalAssetCache.get(target);
  if (cached && Date.now() - cached.at < ASSET_CACHE_TTL) return cached.path;

  const failedAt = oauthAssetFailCache.get(target);
  if (failedAt && Date.now() - failedAt < 20 * 1000) return '';

  const remember = path => {
    while (externalAssetCache.size >= 400) externalAssetCache.delete(externalAssetCache.keys().next().value);
    externalAssetCache.set(target, { path, at: Date.now() });
    oauthAssetFailCache.delete(target);
    return path;
  };

  const appIds = [DISCORD_CLIENT_ID, ...(isDiscordId(customAppId) ? [customAppId] : []), ...FALLBACK_ASSET_APP_IDS].slice(0, 3);
  let direct = normalizeDiscordCdnUrl(target);
  let host = '';
  try { host = new URL(direct).hostname; } catch (e) {}
  const isTenorPage = /(^|\.)tenor\.com$/i.test(host) && !/\.(gif|png|jpe?g|webp)(\?|$)/i.test(direct);
  const isGiphyPage = /(^|\.)giphy\.com$/i.test(host) && /\/gifs?\//i.test(direct);
  if (isTenorPage || isGiphyPage) {
    try {
      const page = await downloadRemote(direct);
      if (page?.kind === 'html') {
        const imgs = extractPageImages(page.html, direct);
        if (imgs[0]) direct = imgs[0];
      }
    } catch (e) {}
  }

  // Fast path: try direct + rewritten candidates (imgur/giphy .gif/https)
  const candidates = buildCandidateImageUrls(direct);
  for (const cand of candidates) {
    const out = await oauthProxyOneUrl(user, appIds, cand);
    if (out && await verifyAssetPath(out)) return remember(out);
    if (out) return remember(out);
  }

  // Slow path: download, optimize GIF/image, re-host, and proxy through Discord
  try {
    let dl = await downloadRemote(direct);
    if (!dl && /^http:\/\//i.test(target)) dl = await downloadRemote(target);
    if (dl?.kind === 'html') {
      const imgs = extractPageImages(dl.html, direct);
      for (const img of imgs.slice(0, 2)) {
        const via = await oauthProxyOneUrl(user, appIds, img);
        if (via) return remember(via);
        dl = await downloadRemote(img);
        if (dl?.kind === 'image') break;
      }
    }
    if (dl?.kind === 'image' && dl.buffer) {
      let buf = dl.mime === 'image/gif' ? await optimizeGif(dl.buffer) : await optimizeStatic(dl.buffer, dl.mime);
      if (buf.length <= MAX_IMAGE_BYTES) {
        const hosts = [
          () => selfHostBuffer(buf, dl.mime),
          () => uploadBufferToPublicHost(buf, dl.mime, ['catbox', 'freeimage', 'litterbox'])
        ];
        for (const make of hosts) {
          const hosted = await make().catch(() => '');
          if (!hosted) continue;
          const out = await oauthProxyOneUrl(user, appIds, hosted);
          if (out) return remember(out);
        }
        if (dl.mime === 'image/gif') {
          const small = await optimizeGif(buf, { force: true, maxDim: 256 });
          if (small && small !== buf && small.length < buf.length) {
            const hostedTiny = (await selfHostBuffer(small, dl.mime).catch(() => '')) || (await uploadBufferToPublicHost(small, dl.mime).catch(() => ''));
            if (hostedTiny) {
              const out = await oauthProxyOneUrl(user, appIds, hostedTiny);
              if (out) return remember(out);
            }
          }
        }
      }
    }
  } catch (e) {}

  oauthAssetFailCache.set(target, Date.now());
  return '';
}

async function buildOAuthActivity(payload, userId, opts = {}) {
  let song = null;
  const typeMap = { PLAYING: 0, STREAMING: 1, LISTENING: 2, WATCHING: 3, COMPETING: 5 };
  let type = typeMap[String(payload.activityType || 'PLAYING').toUpperCase()];
  if (type === undefined) type = 0;

  // Send each game's real Discord API app icon via mp:app-icons/... (keeps Valorant's custom logo untouched)
  let large = isOwnAppIcon(payload)
    ? (discordCdnToMp(String(payload.largeImage)) || sanitizeImageInput(payload.largeImage))
    : sanitizeImageInput(payload.largeImage);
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

  const rawOAuthAppId = isDiscordId(payload.appId) ? String(payload.appId).trim() : '';
  const gameAppId = (payload.mediaKind !== 'spotify' && rawOAuthAppId && rawOAuthAppId !== '463151177836658699' && rawOAuthAppId !== DISCORD_CLIENT_ID)
    ? rawOAuthAppId : '';
  const act = {
    name: clipText(payload.name, 128) || 'Custom Activity',
    type,
    platform: resolveActivityPlatform(payload)
  };
  // Gateway (op: 3) only includes application_id when a real game App ID is set (never Project Nexus's own ID);
  // headless-sessions fallback requires DISCORD_CLIENT_ID to avoid 400 Missing Access.
  if (opts.forGateway) {
    if (gameAppId) act.application_id = gameAppId;
  } else {
    act.application_id = DISCORD_CLIENT_ID;
  }
  if (opts.forGateway) {
    if (payload.mediaKind === 'spotify') act.id = 'spotify:1';
    else if (payload.mediaKind !== 'crunchyroll') act.id = `nexus_${String(payload.slot || 'game')}`;
  }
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
    if (u) {
      act.url = u;
      const hasCustomBtns = cleanOAuthButtons(payload.buttons).length > 0;
      if (opts.forGateway && !gameAppId && !hasCustomBtns) delete act.application_id;
    } else act.type = 0;
  }

  const ts = oauthTimestamps(payload);
  if (ts.start || ts.end) {
    act.timestamps = {};
    if (ts.start) act.timestamps.start = Math.round(ts.start);
    if (ts.end) act.timestamps.end = Math.round(ts.end);
  }

  const assets = {};
  if (large) {
    const resolvedLarge = await oauthImage(userId, large, gameAppId || rawOAuthAppId);
    if (resolvedLarge) assets.large_image = resolvedLarge;
  }
  if ((assets.large_image || payload.mediaKind === 'crunchyroll') && payload.largeText && String(payload.largeText).trim()) assets.large_text = clipText(String(payload.largeText).trim(), 128);
  const small = sanitizeImageInput(payload.smallImage);
  if (small) {
    const resolvedSmall = await oauthImage(userId, small, gameAppId || rawOAuthAppId);
    if (resolvedSmall) assets.small_image = resolvedSmall;
  }
  if (payload.smallText && String(payload.smallText).trim()) assets.small_text = clipText(String(payload.smallText).trim(), 128);
  if (Object.keys(assets).length) {
    act.assets = assets;
    if (!act.application_id && gameAppId) {
      act.application_id = gameAppId;
    }
  }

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
  const pSize = parseInt(payload.partySize, 10);
  const pMax = parseInt(payload.partyMax, 10);
  const cleanPartyId = (payload.partyId && String(payload.partyId).trim())
    ? String(payload.partyId).trim().slice(0, 128)
    : '';
  const cleanPartySecret = (payload.partySecret && String(payload.partySecret).trim())
    ? String(payload.partySecret).trim().slice(0, 128)
    : '';
  const hasValidPartySize = !isNaN(pSize) && !isNaN(pMax) && pSize > 0 && pMax >= pSize;
  if (payload.mediaKind !== 'spotify' && (hasValidPartySize || cleanPartyId)) {
    act.party = {};
    if (hasValidPartySize) act.party.size = [pSize, pMax];
    act.party.id = cleanPartyId || `nexus:${userId}:${Date.now().toString(36)}`;
  }
  if (cleanPartySecret && payload.mediaKind !== 'spotify') {
    act.secrets = { ...(act.secrets || {}), join: cleanPartySecret };
  }
  if (payload.mediaKind !== 'spotify' && (hasValidPartySize || cleanPartySecret)) {
    act.flags = (hasValidPartySize ? 1 : 0) | (cleanPartySecret ? 2 : 0);
  }

  if (payload.mediaKind === 'spotify') {
    act.name = 'Spotify';
    act.type = 2;
    act.status_display_type = 1;
    if (song && song.title) act.details = clipText(song.title, 128);
    if (song && song.artistNames && song.artistNames.length) act.state = clipText(song.artistNames.join(', '), 128);
    act.sync_id = (song && song.trackId) || fakeSpotifyId(`${payload.details}|${payload.state}`);
    act.flags = 48;
    act.party = { id: `spotify:${userId}` };
    const spMeta = { ...(act.metadata || {}) };
    if (song && song.albumId) {
      spMeta.album_id = song.albumId;
      spMeta.context_uri = `spotify:album:${song.albumId}`;
    } else if (act.sync_id) {
      spMeta.context_uri = `spotify:track:${act.sync_id}`;
    }
    if (song && song.artistIds && song.artistIds.length) spMeta.artist_ids = song.artistIds;
    if (Object.keys(spMeta).length) act.metadata = spMeta;
    if (act.assets) {
      delete act.assets.small_image;
      delete act.assets.small_text;
    }
    delete act.buttons;
  }
  return act;
}

/* ---------- OAuth2 Gateway (gateway.connect scope via Bearer token) ---------- */
function getWsClass() {
  try { return require('ws'); } catch (e) { return globalThis.WebSocket || null; }
}

function closeOAuthGateway(entry) {
  const gw = entry?.oauthGw;
  if (!gw) return;
  gw.closed = true;
  if (gw.hbTimer) { clearInterval(gw.hbTimer); gw.hbTimer = null; }
  try {
    if (gw.ws && (gw.ws.readyState === 0 || gw.ws.readyState === 1)) {
      if (typeof gw.ws.terminate === 'function') gw.ws.terminate();
      else gw.ws.close(1000);
    }
  } catch (e) {}
  entry.oauthGw = null;
}

async function ensureOAuthGateway(entry, user, deviceHint = 'desktop') {
  if (!entry || !user) return null;
  if (entry.oauthGwDisabledUntil && Date.now() < entry.oauthGwDisabledUntil) return null;
  if (entry.oauthGw && entry.oauthGw.ready && entry.oauthGw.ws?.readyState === 1) return entry.oauthGw;
  if (entry.oauthGwPromise) return entry.oauthGwPromise;

  const WsImpl = getWsClass();
  if (!WsImpl) return null;

  entry.oauthGwPromise = (async () => {
    let accessToken = '';
    try { accessToken = await oauthAccessToken(user); } catch (e) { return null; }
    if (!accessToken) return null;

    closeOAuthGateway(entry);
    const devProps = resolveDeviceProperties(deviceHint).wsProps;

    return await new Promise(resolve => {
      let settled = false;
      const done = val => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve(val);
      };
      const timeout = setTimeout(() => {
        closeOAuthGateway(entry);
        done(null);
      }, 9000);
      if (timeout.unref) timeout.unref();

      let ws;
      try {
        ws = new WsImpl('wss://gateway.discord.gg/?v=10&encoding=json');
      } catch (e) {
        done(null);
        return;
      }

      const gw = { ws, ready: false, seq: null, hbTimer: null, sessionId: null, closed: false };
      entry.oauthGw = gw;

      const sendJson = obj => {
        try {
          if (ws.readyState === 1) ws.send(JSON.stringify(obj));
        } catch (e) {}
      };

      const onMessage = rawData => {
        if (gw.closed) return;
        let msg;
        try {
          const txt = typeof rawData === 'string' ? rawData : (rawData?.data ? String(rawData.data) : Buffer.from(rawData).toString('utf8'));
          msg = JSON.parse(txt);
        } catch (e) { return; }
        if (msg.s !== null && msg.s !== undefined) gw.seq = msg.s;

        if (msg.op === 10) {
          const interval = Math.max(10000, Math.min(60000, Number(msg.d?.heartbeat_interval) || 41250));
          if (gw.hbTimer) clearInterval(gw.hbTimer);
          gw.hbTimer = setInterval(() => sendJson({ op: 1, d: gw.seq }), interval);
          if (gw.hbTimer.unref) gw.hbTimer.unref();

          sendJson({
            op: 2,
            d: {
              token: `Bearer ${accessToken}`,
              intents: 0,
              properties: {
                os: devProps.os || 'Windows',
                browser: devProps.browser || 'Discord Client',
                device: devProps.device || 'Discord Client'
              }
            }
          });
        } else if (msg.op === 1) {
          sendJson({ op: 1, d: gw.seq });
        } else if (msg.op === 0 && msg.t === 'READY') {
          gw.ready = true;
          gw.sessionId = msg.d?.session_id || null;
          done(gw);
        } else if (msg.op === 9) {
          closeOAuthGateway(entry);
          done(null);
        }
      };

      const onClose = ev => {
        const code = ev?.code || (typeof ev === 'number' ? ev : 0);
        if (gw.hbTimer) { clearInterval(gw.hbTimer); gw.hbTimer = null; }
        gw.ready = false;
        if (entry.oauthGw === gw) entry.oauthGw = null;
        if (code === 4004 || code === 4013 || code === 4014) {
          entry.oauthGwDisabledUntil = Date.now() + 5 * 60 * 1000;
        }
        done(null);
      };

      if (typeof ws.on === 'function') {
        ws.on('message', onMessage);
        ws.on('close', onClose);
        ws.on('error', () => {});
      } else {
        ws.onmessage = onMessage;
        ws.onclose = onClose;
        ws.onerror = () => {};
      }
    });
  })().finally(() => {
    entry.oauthGwPromise = null;
  });

  return entry.oauthGwPromise;
}

/* ---------- the engine used for accounts that logged in with Discord ---------- */
const stripInternalFields = p => (p ? Object.fromEntries(Object.entries(p).filter(([k]) => k === '_anchoredStart' || k === '_anchoredEnd' || !k.startsWith('_'))) : null);

function manageOAuthTimer(entry) {
  const hasCs = Boolean(entry.customStatus && (entry.customStatus.text || entry.customStatus.emoji));
  if (!liveSlots(entry).length && !hasCs) {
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
  user.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, entry.slots[k] || null]));
  const live = liveSlots(entry);
  const liveSet = new Set(live.map(([s]) => s));

  const lastPayload = entry.slots[entry.lastSlot];
  const statusVal = entry.statusType
    || (entry.customStatus && entry.customStatus.statusType)
    || (lastPayload && lastPayload.statusType)
    || (live.map(([, p]) => p.statusType).find(Boolean))
    || 'online';
  entry.info.statusType = statusVal;
  entry.info.device = entry.device || 'desktop';
  const hasCustomStatus = Boolean(entry.customStatus && (entry.customStatus.text || entry.customStatus.emoji));
  const deviceHint = entry.device || (lastPayload && lastPayload.device) || 'desktop';
  const gw = (live.length || hasCustomStatus || statusVal !== 'online' || deviceHint !== 'desktop') ? await ensureOAuthGateway(entry, user, deviceHint).catch(() => null) : null;
  const useGw = Boolean(gw && gw.ready && gw.ws?.readyState === 1);

  const gwPreActs = [];
  if (hasCustomStatus) {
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
    gwPreActs.push(customAct);
    entry.info.customStatus = entry.customStatus;
  } else {
    entry.info.customStatus = null;
  }

  const results = await Promise.allSettled(live.map(async ([slot, payload]) => {
    const act = await buildOAuthActivity(payload, user.id, { forGateway: useGw });
    entry.lastActivityBySlot[slot] = act;
    return act;
  }));
  const slotActs = results.filter(r => r.status === 'fulfilled').map(r => r.value);
  const acts = useGw ? [...gwPreActs, ...slotActs] : slotActs;
  if (seq === entry.syncSeq) {
    if (acts.length) {
      if (useGw) {
        try {
          gw.ws.send(JSON.stringify({
            op: 3,
            d: {
              since: statusVal === 'idle' ? Date.now() : null,
              activities: acts,
              status: statusVal,
              afk: statusVal === 'idle'
            }
          }));
          entry.lastSent = { signature: JSON.stringify(acts), at: Date.now() };
          deleteAllHeadless(entry).catch(() => {});
        } catch (gwErr) {
          closeOAuthGateway(entry);
          const prioritized = live.filter(([sl]) => sl === syncOpts.focusSlot)
            .concat(live.filter(([sl]) => sl !== syncOpts.focusSlot))
            .slice(0, SLOT_NAMES.length);
          const sentFallback = [];
          for (const [sl, payload] of prioritized) {
            const fbAct = await buildOAuthActivity(payload, user.id, { forGateway: false });
            fbAct.id = `nexus_${sl}`;
            sentFallback.push(fbAct);
          }
          try {
            await sendHeadless(entry, 'game', sentFallback);
            await deleteAllHeadless(entry, new Set(['game']));
          } catch (multiErr) {
            const keepSlots = new Set(prioritized.map(([sl]) => sl));
            for (let i = 0; i < prioritized.length; i++) {
              await sendHeadless(entry, prioritized[i][0], [sentFallback[i]]).catch(() => {});
            }
            await deleteAllHeadless(entry, keepSlots);
          }
          entry.lastSent = { signature: JSON.stringify(sentFallback), at: Date.now() };
        }
      } else {
        const signature = JSON.stringify(acts);
        const fresh = !syncOpts.focusSlot && entry.lastSent && entry.lastSent.signature === signature && Date.now() - entry.lastSent.at < 60000;
        try {
          if (!fresh) {
            const pairs = [];
            for (let i = 0; i < live.length; i++) {
              if (results[i].status === 'fulfilled') pairs.push([live[i][0], results[i].value]);
            }
            const prioritized = pairs.filter(([sl]) => sl === syncOpts.focusSlot)
              .concat(pairs.filter(([sl]) => sl !== syncOpts.focusSlot))
              .slice(0, SLOT_NAMES.length);
            const combined = prioritized.map(([sl, act]) => ({ ...act, id: act.id || `nexus_${sl}` }));
            let firstErr = null;
            try {
              await sendHeadless(entry, 'game', combined);
              await deleteAllHeadless(entry, new Set(['game']));
            } catch (multiErr) {
              const keepSlots = new Set(prioritized.map(([sl]) => sl));
              for (const [sl, act] of prioritized) {
                try {
                  await sendHeadless(entry, sl, [act]);
                } catch (slotErr) {
                  if (!firstErr || sl === syncOpts.focusSlot) firstErr = slotErr;
                }
              }
              await deleteAllHeadless(entry, keepSlots);
            }
            if (firstErr) throw firstErr;
            entry.lastSent = { signature, at: Date.now() };
          }
        }
        catch (e) {
          if (e.authExpired) entry.info.connected = false;
          else { scheduleMediaLoop(entry); manageOAuthTimer(entry); }
          throw e;
        }
      }
    } else if (!live.length && !hasCustomStatus) {
      entry.lastSent = null;
      if (useGw && gw?.ws?.readyState === 1) {
        try {
          gw.ws.send(JSON.stringify({ op: 3, d: { since: statusVal === 'idle' ? Date.now() : null, activities: [], status: statusVal, afk: statusVal === 'idle' } }));
        } catch (e) {}
      }
      await deleteAllHeadless(entry);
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

  const primary = SLOT_NAMES.map(k => entry.slots[k]).find(Boolean) || null;
  entry.info.activeGame = primary && primary.name ? primary.name.trim() : null;
  entry.info.activeDetails = primary && primary.details ? String(primary.details).trim() : null;
  entry.info.activeSlots = Object.fromEntries(SLOT_NAMES.map(k => [k, entry.slots[k] && entry.slots[k].name ? entry.slots[k].name.trim() : null]));
  entry.lastActivity = entry.lastActivityBySlot[entry.slots.game ? 'game' : 'media'] || null;

  user.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, stripInternalFields(entry.slots[k])]));
  user.lastSlot = entry.lastSlot || 'game';
  user.device = entry.device || 'desktop';
  user.customStatus = entry.customStatus || null;
  user.customStatusRotator = entry.customStatusRotator?.running ? {
    running: true,
    itemsText: entry.customStatusRotator.itemsText || '',
    intervalSec: entry.customStatusRotator.intervalSec || 30,
    index: entry.customStatusRotator.index || 0,
    statusType: entry.customStatus?.statusType || 'online'
  } : null;
  user.rotation = entry.rotation ? {
    payloads: (entry.rotation.payloads || []).map(stripInternalFields),
    everyMs: entry.rotation.everyMs,
    index: entry.rotation.index || 0
  } : null;
  saveOAuthStore();
  scheduleMediaLoop(entry);
  manageOAuthTimer(entry);
  if (entry.slots?.game?.dynamicAbout && !entry.dynamicGameRunning && !entry.dynamicGameTimer) {
    startDynamicGameLoop(entry, entry.slots.game);
  }
  return { imageWarnings: {}, spotifyNative: false, spotifyMatched: true, imagePending: false, bySlot: {} };
}

async function oauthClearAll(entry) {
  entry.lastSent = null;
  entry.headless = entry.headless || {};
  if (entry.oauthGw?.ready && entry.oauthGw.ws?.readyState === 1) {
    try {
      entry.oauthGw.ws.send(JSON.stringify({ op: 3, d: { since: null, activities: [], status: 'online', afk: false } }));
    } catch (e) {}
  }
  await deleteAllHeadless(entry);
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
  closeOAuthGateway(entry);
  try { stopRotation(entry); } catch (e) {}
  try { stopDynamicGame(entry); } catch (e) {}
  if (entry.loopTimer) { clearTimeout(entry.loopTimer); entry.loopTimer = null; }
  await stopGameActivitySession(entry).catch(() => {});
  if (entry.prepTimer) { clearTimeout(entry.prepTimer); entry.prepTimer = null; }
  entry.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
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
<title>Project Nexus - Login</title>
<link rel="icon" href="${NEXUS_LOGO_URL}">
${SITE_STYLE}
</head>
<body><div class="bg-gif-layer"></div><div class="bg-gif-overlay"></div>
<div class="wrapper">
<header class="navbar">
  <div class="brand"><img class="brand-logo" src="${NEXUS_LOGO_URL}" alt="Project Nexus"><div class="brand-name">Project <span>Nexus</span></div></div>
  <div class="nav-right"><a href="/docs" class="nav-link-pill">Docs</a><a href="https://discord.gg/aTy4Y4ZCE3" target="_blank" rel="noopener noreferrer" class="nav-link-pill">Discord</a></div>
</header>
<section class="auth-card">
  <div class="auth-header" style="text-align:center"><img src="${NEXUS_LOGO_URL}" alt="Project Nexus logo" style="width:104px;height:104px;border-radius:26px;margin-bottom:16px;box-shadow:0 14px 34px rgba(1,6,20,.6)"><h2>Connect your account</h2><p>Log in with Discord to start your Rich Presence. No token needed.</p></div>
  ${msg ? `<p style="color:#ff9fa1;margin-bottom:12px">${msg}</p>` : ''}
  <a class="btn-primary" href="/auth/discord" style="display:flex;align-items:center;justify-content:center;gap:9px;text-align:center;text-decoration:none;background:linear-gradient(135deg,#5865f2 0%,#4752c4 100%);box-shadow:0 8px 24px rgba(88,101,242,0.38);"><img src="https://cdn.simpleicons.org/discord/ffffff" alt="" style="width:20px;height:20px;flex:0 0 auto;"><span>Login with Discord</span><span style="display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;font-size:10px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;background:linear-gradient(135deg,#10b981 0%,#059669 100%);color:#ecfdf5;border:1px solid rgba(167,243,208,0.65);box-shadow:0 0 12px rgba(16,185,129,0.55),inset 0 1px 0 rgba(255,255,255,0.3);">&#9733; RECOMMENDED</span></a>
  <div style="text-align:center;margin-top:14px"><a href="/login/token" style="font-size:12.5px;color:var(--text-muted);text-decoration:none">Login with token</a></div>
</section>
<footer class="site-footer">&copy; 2026 <span>Project Nexus</span>. All rights reserved.<br><a href="/docs" style="color:inherit">Read the docs</a></footer>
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
  entry.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
  stopRotation(entry);
  if (entry.loopTimer) { clearTimeout(entry.loopTimer); entry.loopTimer = null; }
  await stopGameActivitySession(entry).catch(() => {});
  refreshPrimary(entry);
  entry.info.activeGame = null;
  entry.info.activeDetails = null;
  entry.info.activeSlots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
  if (entry.client) await forceClearActivityOnClient(entry);
  const user = oauthUsers.get(entry.oauthUserId);
  if (user) { user.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, null])); saveOAuthStore(); }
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
const siteAuthKey = () => crypto.createHash('sha256')
  .update(`project-nexus-site-auth-v2|${process.env.SITE_AUTH_SECRET || process.env.SESSION_SECRET || process.env.DISCORD_CLIENT_SECRET || 'project-nexus-stable-key'}`)
  .digest();
const pwVersionHash = pw => crypto.createHash('sha256').update(String(pw)).digest('hex').slice(0, 16);
const siteAuthSign = (pwId, pwVer, exp) => crypto.createHmac('sha256', siteAuthKey()).update(`${pwId}.${pwVer}.${exp}`).digest('hex');
const sitePwFails = { count: 0, until: 0 };
let sitePasswords = [];
const revokedPwIds = new Set();
const pwStoreKey = () => crypto.createHash('sha256')
  .update(`project-nexus-pw-store-v1|${process.env.SITE_AUTH_SECRET || process.env.SESSION_SECRET || process.env.DISCORD_CLIENT_SECRET || 'project-nexus-stable-key'}`)
  .digest();

function loadEnvSitePasswords() {
  const raw = String(process.env.SITE_PASSWORDS || '').trim();
  if (!raw) return;
  raw.split(',').map(s => s.trim()).filter(s => s.length >= 3).forEach((pw, idx) => {
    if (pw === SITE_MASTER_PASSWORD || sitePasswords.some(p => p.password === pw)) return;
    sitePasswords.push({
      id: 'env_' + crypto.createHash('sha256').update(pw).digest('hex').slice(0, 10),
      password: pw,
      label: `Env #${idx + 1}`,
      active: true,
      uses: 0,
      createdAt: Date.now(),
      fromEnv: true
    });
  });
}

function loadPasswordStore() {
  for (const dir of getWritableDataDirs()) {
    try {
      const buf = fsNode.readFileSync(path.join(dir, 'passwords.enc'));
      let data = null;
      for (const k of [pwStoreKey(), oauthKey()]) {
        try {
          const decipher = crypto.createDecipheriv('aes-256-gcm', k, buf.slice(0, 12));
          decipher.setAuthTag(buf.slice(12, 28));
          data = JSON.parse(Buffer.concat([decipher.update(buf.slice(28)), decipher.final()]).toString('utf8'));
          break;
        } catch (e) {}
      }
      if (data && Array.isArray(data.passwords)) {
        sitePasswords = data.passwords;
        if (Array.isArray(data.revokedIds)) {
          data.revokedIds.forEach(id => revokedPwIds.add(String(id)));
        }
        loadEnvSitePasswords();
        return;
      }
    } catch (e) {}
  }
  loadEnvSitePasswords();
}

function savePasswordStoreNow() {
  try {
    const plain = JSON.stringify({ passwords: sitePasswords, revokedIds: [...revokedPwIds].slice(-200) });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', pwStoreKey(), iv);
    const payload = Buffer.concat([iv, cipher.getAuthTag(), cipher.update(plain, 'utf8'), cipher.final()]);
    for (const dir of getWritableDataDirs()) {
      try {
        fsNode.mkdirSync(dir, { recursive: true });
        fsNode.writeFileSync(path.join(dir, 'passwords.enc'), payload, { mode: 0o600 });
      } catch (e) {}
    }
  } catch (e) {}
}
loadPasswordStore();

function isSiteAuthorized(req) {
  const raw = String(parseCookies(req)[SITE_AUTH_COOKIE] || '');
  const parts = raw.split('.');
  if (parts.length !== 4) return false;
  const [pwId, pwVer, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!pwId || !pwVer || !exp || exp <= Date.now()) return false;
  if (sig !== siteAuthSign(pwId, pwVer, expStr)) return false;
  if (pwId === 'master') {
    const expected = pwVersionHash(SITE_MASTER_PASSWORD);
    if (pwVer.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(pwVer), Buffer.from(expected));
  }
  if (revokedPwIds.has(pwId)) return false;
  const found = sitePasswords.find(p => p.id === pwId);
  if (!found) return true; // Ephemeral restart cleared disk; trust valid HMAC-signed non-revoked cookie
  if (found.expiresAt && Date.now() > found.expiresAt) {
    found.active = false;
    savePasswordStore();
    return false;
  }
  if (!found.active) return false;
  const expected = pwVersionHash(found.password);
  if (pwVer.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(pwVer), Buffer.from(expected));
}

const SITE_LOGIN_PAGE = () => `<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Project Nexus - Enter Password</title>
<link rel="icon" href="${NEXUS_LOGO_URL}">
${SITE_STYLE}
</head>
<body><div class="bg-gif-layer"></div><div class="bg-gif-overlay"></div>
<div class="wrapper">
<header class="navbar">
  <div class="brand"><img class="brand-logo" src="${NEXUS_LOGO_URL}" alt="Project Nexus"><div class="brand-name">Project <span>Nexus</span></div></div>
</header>
<section class="auth-card">
  <div class="auth-header" style="text-align:center">
    <img src="${NEXUS_LOGO_URL}" alt="Project Nexus logo" style="width:92px;height:92px;border-radius:24px;margin-bottom:14px;box-shadow:0 14px 34px rgba(1,6,20,.6)">
    <h2>Access Required</h2>
    <p>Enter your access password.</p>
  </div>
  <form id="sitePwForm" style="display:flex;flex-direction:column;gap:12px;">
    <input id="sitePwInput" type="password" placeholder="Enter website password..." required autocomplete="current-password" />
    <button type="submit" id="sitePwBtn" class="btn-primary" style="width:100%">Continue</button>
    <a href="https://discord.gg/aTy4Y4ZCE3" target="_blank" rel="noopener noreferrer" class="btn-secondary" style="width:100%;display:inline-flex;align-items:center;justify-content:center;gap:8px;text-decoration:none;box-sizing:border-box;">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028 14.09 14.09 0 0 0 1.226-1.994.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.061 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>
      Get Password
    </a>
  </form>
  <div id="sitePwMsg" style="color:#ff9fa1;font-size:13px;margin-top:10px;text-align:center;"></div>
</section>
<footer class="site-footer">&copy; 2026 <span>Project Nexus</span>. All rights reserved.</footer>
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
    btn.disabled = false; btn.textContent = 'Continue';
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
  let matchedPw = '';
  if (crypto.timingSafeEqual(hash(inputPw), hash(SITE_MASTER_PASSWORD))) {
    matchedId = 'master';
    matchedPw = SITE_MASTER_PASSWORD;
  } else {
    const found = sitePasswords.find(p => p.password === inputPw);
    if (found) {
      if (found.expiresAt && Date.now() > found.expiresAt) {
        found.active = false;
        savePasswordStoreNow();
        return res.status(401).json({ error: 'This website password has expired.' });
      }
      if (!found.active) {
        return res.status(401).json({ error: 'This website password is disabled.' });
      }
      if (found.maxUses && (found.uses || 0) >= found.maxUses) {
        found.active = false;
        savePasswordStoreNow();
        return res.status(401).json({ error: 'This website password has reached its usage limit.' });
      }
      found.uses = (found.uses || 0) + 1;
      if (found.maxUses && found.uses >= found.maxUses) {
        found.active = false;
      }
      savePasswordStoreNow();
      matchedId = found.id;
      matchedPw = found.password;
    }
  }
  if (!matchedId) {
    if (++sitePwFails.count >= 10) { sitePwFails.count = 0; sitePwFails.until = Date.now() + 5 * 60000; }
    return res.status(401).json({ error: 'Incorrect website password.' });
  }
  sitePwFails.count = 0;
  const pwVer = pwVersionHash(matchedPw);
  const maxAgeSec = 10 * 365 * 24 * 3600;
  const exp = Date.now() + maxAgeSec * 1000;
  setCookie(res, SITE_AUTH_COOKIE, `${matchedId}.${pwVer}.${exp}.${siteAuthSign(matchedId, pwVer, String(exp))}`, maxAgeSec);
  return res.json({ success: true });
});

app.use((req, res, next) => {
  const p = req.path || '';
  if (
    p === '/health' ||
    p === '/site.webmanifest' ||
    p === '/manifest.webmanifest' ||
    p === '/icon.svg' ||
    p === '/icon-192.png' ||
    p === '/icon-512.png' ||
    p === '/sw.js' ||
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
  const hdrPw = String(req.headers['x-admin-password'] || '');
  if (hdrPw) {
    const hash = v => crypto.createHash('sha256').update(String(v)).digest();
    if (crypto.timingSafeEqual(hash(hdrPw), hash(ADMIN_PASSWORD))) return true;
  }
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
    statusType: e.info.statusType || e.statusType || 'online',
    device: e.info.device || e.device || 'desktop',
    customStatus: e.customStatus ? { text: e.customStatus.text || '', emoji: e.customStatus.rawEmoji || e.customStatus.emoji || '' } : null,
    playing: SLOT_NAMES.map(k => e.slots?.[k]).filter(Boolean).map(p => ({
      slot: p.slot || 'game',
      kind: p.slot === 'media' ? 'Streaming' : (p.dynamicAbout ? 'Dynamic Game' : 'Game or custom'),
      activityType: p.activityType || (p.slot === 'media' ? 'STREAMING' : 'PLAYING'),
      appId: p.appId || '',
      name: p.name,
      details: p.details || '',
      state: p.state || '',
      image: /^https:/i.test(p.largeImage || '') ? p.largeImage : '',
      largeImage: p.largeImage || '',
      largeText: p.largeText || '',
      smallImage: p.smallImage || '',
      smallText: p.smallText || '',
      streamUrl: p.streamUrl || '',
      platform: p.platform || 'desktop',
      timestampMode: p.timestampMode || 'elapsed',
      customStartMins: p.customStartMins ?? '',
      partySize: p.partySize ?? '',
      partyMax: p.partyMax ?? '',
      partyId: p.partyId || '',
      partySecret: p.partySecret || '',
      buttons: Array.isArray(p.buttons) ? p.buttons : [],
      dynamicAbout: Boolean(p.dynamicAbout),
      dynamicPreset: p.dynamicPreset || '',
      dynamicMap: p.dynamicMap || 'auto',
      dynamicOnEnd: p.dynamicOnEnd || 'new_match'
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
      maxUses: p.maxUses || null,
      expiresAt: p.expiresAt || null,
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
  const rawHours = Number((req.body || {}).expiresHours || 0);
  const rawExpAt = Number((req.body || {}).expiresAt || 0);
  const expiresAt = rawExpAt > Date.now() ? rawExpAt : (rawHours > 0 ? Date.now() + Math.min(rawHours, 8760) * 3600000 : null);
  const rawMaxUses = parseInt((req.body || {}).maxUses, 10);
  const maxUses = (Number.isFinite(rawMaxUses) && rawMaxUses > 0) ? Math.min(rawMaxUses, 10000) : null;
  const item = {
    id: crypto.randomBytes(6).toString('hex'),
    password,
    label,
    active: true,
    uses: 0,
    maxUses,
    expiresAt,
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
    revokedPwIds.add(sitePasswords[idx].id);
    sitePasswords.splice(idx, 1);
  } else if (action === 'toggle') {
    sitePasswords[idx].active = !sitePasswords[idx].active;
    if (!sitePasswords[idx].active) revokedPwIds.add(sitePasswords[idx].id);
    else revokedPwIds.delete(sitePasswords[idx].id);
  } else {
    return res.status(400).json({ error: 'Unknown action.' });
  }
  savePasswordStoreNow();
  res.json({ success: true });
});

app.post('/admin/api/passwords/sync', (req, res) => {
  const incoming = Array.isArray((req.body || {}).passwords) ? req.body.passwords : [];
  let added = 0;
  for (const p of incoming.slice(0, 50)) {
    const pw = String(p?.password || '').trim();
    if (!pw || pw.length < 3 || pw === SITE_MASTER_PASSWORD) continue;
    if (sitePasswords.some(x => x.password === pw || x.id === p.id)) continue;
    if (p.id && revokedPwIds.has(String(p.id))) continue;
    sitePasswords.push({
      id: String(p.id || crypto.randomBytes(6).toString('hex')).slice(0, 32),
      password: pw,
      label: String(p.label || '').trim().slice(0, 60),
      active: p.active !== false,
      uses: Number(p.uses || 0),
      createdAt: Number(p.createdAt || Date.now())
    });
    added++;
  }
  if (added) savePasswordStoreNow();
  res.json({ success: true, added, passwords: sitePasswords });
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

app.post('/admin/api/set-rpc', async (req, res) => {
  const b = req.body && typeof req.body === 'object' ? req.body : {};
  const targetId = String(b.id || '').trim();
  if (!targetId) return res.status(400).json({ error: 'Missing user ID.' });

  let foundSid = null;
  let entry = null;
  for (const [sid, e] of userSessions.entries()) {
    if (e.info && e.info.connected && publicId(sid) === targetId) {
      foundSid = sid;
      entry = e;
      break;
    }
  }
  if (!entry) return res.status(404).json({ error: 'User is not connected.' });

  const VALID_STATUSES = ['online', 'idle', 'dnd', 'invisible'];
  const VALID_DEVICES = ['desktop', 'mobile', 'android', 'ios', 'browser', 'web', 'embedded', 'console', 'xbox', 'ps5', 'ps4', 'vr', 'meta_quest'];
  const prevDevice = String(entry.device || 'desktop').toLowerCase();
  const nextDevice = VALID_DEVICES.includes(String(b.device || '').toLowerCase()) ? String(b.device).toLowerCase() : prevDevice;
  const nextStatus = VALID_STATUSES.includes(String(b.statusType || '').toLowerCase()) ? String(b.statusType).toLowerCase() : (entry.statusType || 'online');
  entry.device = nextDevice;
  entry.statusType = nextStatus;
  entry.info.device = nextDevice;
  entry.info.statusType = nextStatus;

  const slot = String(b.slot || 'game').toLowerCase();
  try {
    if (slot === 'status') {
      const parsedEmoji = parseDiscordEmojiInput(b.customEmoji || '');
      const csText = String(b.customText || '').trim().slice(0, 128);
      if (csText || parsedEmoji) {
        entry.customStatus = {
          text: csText,
          rawEmoji: parsedEmoji ? parsedEmoji.rawEmoji : '',
          emoji: parsedEmoji ? parsedEmoji.name : '',
          emojiId: parsedEmoji ? parsedEmoji.id : null,
          emojiAnimated: parsedEmoji ? parsedEmoji.animated : false,
          statusType: nextStatus,
          enabled: true
        };
      } else if (b.clearCustomStatus) {
        entry.customStatus = null;
      } else if (entry.customStatus) {
        entry.customStatus.statusType = nextStatus;
      }
      if (entry.mode !== 'oauth' && entry.token) {
        fetchWithTimeout('https://discord.com/api/v9/users/@me/settings', {
          method: 'PATCH',
          headers: { Authorization: entry.token, 'Content-Type': 'application/json', 'User-Agent': DISCORD_DESKTOP_UA, 'X-Super-Properties': buildSuperProperties(entry) },
          body: JSON.stringify({ status: nextStatus })
        }, 4000).catch(() => {});
      }
      if (nextDevice !== prevDevice) {
        if (entry.mode === 'oauth') { closeOAuthGateway(entry); await syncOAuthPresence(entry); }
        else if (entry.token) await loginSessionWithToken(entry, entry.token, 1, nextDevice);
      } else {
        await syncFullDiscordPresence(entry);
      }
    } else {
      const targetSlot = SLOT_NAMES.includes(slot) ? slot : 'game';
      const name = String(b.name || '').trim().slice(0, 128);
      if (!name) return res.status(400).json({ error: 'Activity name is required.' });
      const actType = ['PLAYING', 'STREAMING', 'LISTENING', 'WATCHING', 'COMPETING'].includes(String(b.activityType || '').toUpperCase())
        ? String(b.activityType).toUpperCase()
        : (targetSlot === 'media' ? 'STREAMING' : 'PLAYING');
      const buttons = [];
      const b1l = String(b.button1Label || '').trim().slice(0, 32), b1u = String(b.button1Url || '').trim();
      const b2l = String(b.button2Label || '').trim().slice(0, 32), b2u = String(b.button2Url || '').trim();
      if (b1l && /^https?:\/\//i.test(b1u)) buttons.push({ label: b1l, url: b1u });
      if (b2l && /^https?:\/\//i.test(b2u)) buttons.push({ label: b2l, url: b2u });

      const rawTs = String(b.timestampMode || 'elapsed');
      const timestampMode = ['elapsed', 'none', 'countdown', 'custom'].includes(rawTs) ? rawTs : 'elapsed';
      const customStartMins = (b.customStartMins !== undefined && b.customStartMins !== null && String(b.customStartMins).trim() !== '' && !isNaN(b.customStartMins))
        ? String(b.customStartMins).trim()
        : '';
      const rawPSize = parseInt(b.partySize, 10);
      const rawPMax = parseInt(b.partyMax, 10);
      const hasParty = Number.isFinite(rawPSize) && rawPSize > 0;
      const useDynamic = Boolean(targetSlot === 'game' && b.dynamicAbout);

      const payload = {
        slot: targetSlot,
        appId: String(b.appId || '').replace(/\D/g, ''),
        name,
        activityType: actType,
        details: String(b.details || '').trim().slice(0, 128),
        state: String(b.state || '').trim().slice(0, 128),
        largeImage: String(b.largeImage || '').trim(),
        largeText: String(b.largeText || name).trim().slice(0, 128),
        smallImage: String(b.smallImage || '').trim(),
        smallText: String(b.smallText || '').trim().slice(0, 128),
        streamUrl: String(b.streamUrl || '').trim(),
        buttons,
        statusType: nextStatus,
        device: nextDevice,
        platform: resolveActivityPlatform({ platform: b.platform || nextDevice }, nextDevice),
        timestampMode,
        customStartMins,
        partySize: hasParty ? String(rawPSize) : '',
        partyMax: hasParty ? String(Number.isFinite(rawPMax) && rawPMax >= rawPSize ? rawPMax : rawPSize) : '',
        partyId: String(b.partyId || '').trim().slice(0, 128),
        partySecret: String(b.partySecret || '').trim().slice(0, 128),
        _userSetParty: hasParty,
        dynamicAbout: useDynamic,
        dynamicPreset: useDynamic ? String(b.dynamicPreset || '').trim().slice(0, 80) : '',
        dynamicMap: useDynamic ? String(b.dynamicMap || 'auto').trim().slice(0, 80) : 'auto',
        dynamicOnEnd: useDynamic ? String(b.dynamicOnEnd || 'new_match').trim().slice(0, 40) : 'new_match'
      };
      if (targetSlot !== 'media' && actType !== 'STREAMING') {
        try { await resolveGameApp(payload); } catch (e) {}
      }
      if (targetSlot === 'game') stopRotation(entry);
      if (targetSlot === 'game' && payload.dynamicAbout) {
        initDynamicGamePayload(payload);
      }
      entry.slots[targetSlot] = payload;
      entry.lastSlot = targetSlot;
      refreshPrimary(entry);

      if (nextDevice !== prevDevice) {
        if (entry.mode === 'oauth') { closeOAuthGateway(entry); await syncOAuthPresence(entry, { focusSlot: targetSlot }); }
        else if (entry.token) await loginSessionWithToken(entry, entry.token, 1, nextDevice);
      } else {
        await syncFullDiscordPresence(entry, { focusSlot: targetSlot });
      }
      if (targetSlot === 'game' && payload.dynamicAbout) {
        startDynamicGameLoop(entry, entry.slots.game);
      }
    }
    if (entry.mode === 'oauth') saveOAuthStore();
    else saveTokenStoreNow();
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ error: (err && err.message) || 'Could not update user RPC.' });
  }
});

const ADMIN_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Project Nexus - Admin</title>
<link rel="icon" href="${NEXUS_LOGO_URL}">
${SITE_STYLE}
<style>
.admin{width:100%;max-width:1000px;margin:0 auto}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin-bottom:14px}
.box{background:var(--bg-surface);border:1px solid var(--border);border-radius:16px;padding:16px;box-shadow:0 14px 34px rgba(0,0,0,.4)}.box b{display:block;font-size:30px}.box small,.user small{color:var(--text-muted)}
.tools{display:flex;gap:10px;margin-bottom:14px;flex-wrap:wrap}.tools input{flex:1;min-width:180px;padding:12px}.tools button,.user button{padding:10px 16px}
#list{display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:14px}.user{display:flex;flex-direction:column;gap:12px}
.who,.act{display:flex;gap:12px;align-items:center}.who img{width:46px;height:46px;border-radius:50%}.act{background:var(--bg-elevated);border-radius:12px;padding:10px}.act img{width:56px;height:56px;border-radius:10px;object-fit:cover}
.act div,.who div{min-width:0;overflow-wrap:anywhere}.act small{display:block}.row{display:flex;gap:10px;margin-top:auto}.row button{flex:1}
.admin-modal-bg{position:fixed;inset:0;background:rgba(2,6,23,.78);backdrop-filter:blur(6px);display:flex;align-items:center;justify-content:center;padding:16px;z-index:999}
.admin-modal{width:100%;max-width:650px;max-height:92vh;overflow-y:auto;background:var(--bg-surface);border:1px solid var(--border);border-radius:18px;padding:20px;box-shadow:0 24px 60px rgba(0,0,0,.6)}
.ar-game-wrap{position:relative;margin-bottom:10px}
.ar-game-results{position:absolute;top:100%;left:0;right:0;z-index:20;max-height:220px;overflow-y:auto;background:#0f172a;border:1px solid var(--border);border-radius:12px;margin-top:4px;box-shadow:0 16px 36px rgba(0,0,0,.55)}
.ar-game-item{display:flex;align-items:center;gap:10px;padding:8px 11px;cursor:pointer;border-bottom:1px solid rgba(255,255,255,.06);font-size:13px}
.ar-game-item:last-child{border-bottom:none}.ar-game-item:hover{background:rgba(56,189,248,.12)}
.ar-game-item img{width:28px;height:28px;border-radius:7px;object-fit:cover;background:#1e293b}
.ar-dyn-box{background:rgba(56,189,248,.06);border:1px solid rgba(56,189,248,.22);border-radius:12px;padding:12px;margin-bottom:10px}
.ar-check{display:flex;align-items:center;gap:8px;font-size:13px;font-weight:600;cursor:pointer;color:#e2e8f0}
.ar-check input{width:16px;height:16px;accent-color:#38bdf8}
.ar-dyn-preview{font-size:12px;color:#94a3b8;background:rgba(0,0,0,.22);border-radius:8px;padding:8px 10px;margin-top:6px;line-height:1.4}
.ar-section-title{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:#7dd3fc;margin:8px 0 6px}
.admin-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}.admin-field{display:flex;flex-direction:column;gap:5px;margin-bottom:10px}
.admin-field label{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--text-muted)}
.admin-field input,.admin-field select{width:100%;padding:10px 12px;border-radius:10px;border:1px solid var(--border);background:var(--bg-elevated);color:#fff;font-size:13px}
.admin-pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:rgba(56,189,248,.14);color:#7dd3fc;border:1px solid rgba(56,189,248,.3)}
@media(max-width:600px){.stats,.admin-grid{grid-template-columns:1fr}}
</style></head><body><div class="bg-gif-layer"></div><div class="bg-gif-overlay"></div>
<div class="wrapper">
<header class="navbar"><div class="brand"><img class="brand-logo" src="${NEXUS_LOGO_URL}" alt="Project Nexus"><div class="brand-name">Project <span>Nexus</span> Admin</div></div><div class="nav-right"><a class="nav-link-pill" href="/login">Back to site</a></div></header>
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
<div id="rpcModalBg" class="admin-modal-bg hidden">
  <div class="admin-modal">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:14px;">
      <div><h3 style="margin:0;font-size:17px;">Set User RPC</h3><small id="rpcModalWho" style="color:var(--text-muted);"></small></div>
      <button type="button" id="rpcModalClose" class="btn-secondary" style="padding:7px 12px;">Close</button>
    </div>
    <form id="rpcModalForm">
      <div class="admin-grid">
        <div class="admin-field"><label>Slot</label><select id="arSlot"><option value="game">Game / Custom RPC</option><option value="media">Streaming / Media RPC</option><option value="status">Status &amp; Device Only</option></select></div>
        <div class="admin-field" id="arTypeWrap"><label>Activity Type</label><select id="arType"><option value="PLAYING">Playing</option><option value="STREAMING">Streaming</option><option value="LISTENING">Listening</option><option value="WATCHING">Watching</option><option value="COMPETING">Competing</option></select></div>
      </div>
      <div class="admin-grid">
        <div class="admin-field"><label>Status Dot</label><select id="arStatus"><option value="online">Online</option><option value="idle">Idle</option><option value="dnd">Do Not Disturb</option><option value="invisible">Invisible</option></select></div>
        <div class="admin-field"><label>Platform / Icon</label><select id="arDevice"><option value="desktop">Desktop</option><option value="android">Mobile</option><option value="embedded">Console</option><option value="browser">Web Browser</option><option value="vr">VR / Meta Quest</option></select></div>
      </div>
      <div id="arActivityFields">
        <div id="arGameSearchWrap" class="ar-game-wrap">
          <div class="admin-field" style="margin-bottom:0;">
            <label>Search Discord Game Catalog</label>
            <input id="arGameSearch" type="search" placeholder="Search any game (e.g. Valorant, Minecraft, GTA V, Roblox)..." autocomplete="off">
          </div>
          <div id="arGameResults" class="ar-game-results hidden"></div>
        </div>
        <div class="admin-grid">
          <div class="admin-field"><label>Activity Name</label><input id="arName" type="text" placeholder="e.g. Valorant, Minecraft, Netflix" maxlength="128"></div>
          <div class="admin-field"><label>App ID (Optional)</label><input id="arAppId" type="text" placeholder="Auto-detected from Discord API"></div>
        </div>
        <div id="arDynamicBox" class="ar-dyn-box">
          <label class="ar-check"><input id="arDynamicAbout" type="checkbox"> Enable Dynamic Abouts (auto-updating match/mode status)</label>
          <div id="arDynamicControls" class="hidden" style="margin-top:10px;">
            <div class="admin-grid">
              <div class="admin-field"><label>Dynamic Preset</label><select id="arDynamicPreset"></select></div>
              <div class="admin-field" id="arDynamicMapWrap"><label>Map</label><select id="arDynamicMap"><option value="auto">Auto (Random)</option></select></div>
            </div>
            <div class="admin-field" id="arDynamicOnEndWrap">
              <label>When Match Ends</label>
              <select id="arDynamicOnEnd">
                <option value="new_match">Queue New Match (Random Map)</option>
                <option value="rematch">Rematch (Same Map)</option>
                <option value="switch_mode">Switch Mode</option>
                <option value="stay_lobby">Stay in Lobby</option>
                <option value="range">Go to Practice Range</option>
                <option value="stop_rpc">Stop RPC</option>
              </select>
            </div>
            <div id="arDynamicPreview" class="ar-dyn-preview">Pick a game above to load its Dynamic About presets.</div>
          </div>
        </div>
        <div class="admin-grid">
          <div class="admin-field"><label>Activity Platform</label>
            <select id="arPlatform">
              <option value="desktop">Desktop (PC)</option>
              <option value="xbox">Xbox</option>
              <option value="ps5">PlayStation 5</option>
              <option value="ps4">PlayStation 4</option>
              <option value="android">Android</option>
              <option value="ios">iOS</option>
              <option value="samsung">Samsung</option>
              <option value="embedded">Console / Embedded</option>
              <option value="meta_quest">Meta Quest (VR)</option>
            </select>
          </div>
          <div class="admin-field"><label>Timestamp Mode</label>
            <select id="arTimestampMode">
              <option value="elapsed">Elapsed (live timer)</option>
              <option value="none">Hidden</option>
              <option value="countdown">Countdown</option>
              <option value="custom">Custom Start (mins ago)</option>
            </select>
          </div>
        </div>
        <div class="admin-field hidden" id="arCustomStartWrap"><label>Started Minutes Ago</label><input id="arCustomStartMins" type="number" min="0" step="1" placeholder="e.g. 45"></div>
        <div class="admin-grid">
          <div class="admin-field"><label>Details</label><input id="arDetails" type="text" placeholder="e.g. Competitive Match" maxlength="128"></div>
          <div class="admin-field"><label>State</label><input id="arState" type="text" placeholder="e.g. In Queue" maxlength="128"></div>
        </div>
        <div class="admin-grid">
          <div class="admin-field"><label>Large Image URL</label><input id="arLargeImg" type="text" placeholder="Optional https://... or auto"></div>
          <div class="admin-field"><label>Large Image Hover Text</label><input id="arLargeText" type="text" placeholder="Optional tooltip" maxlength="128"></div>
        </div>
        <div class="admin-grid">
          <div class="admin-field"><label>Small Image URL</label><input id="arSmallImg" type="text" placeholder="Optional https://..."></div>
          <div class="admin-field"><label>Small Image Hover Text</label><input id="arSmallText" type="text" placeholder="Optional tooltip" maxlength="128"></div>
        </div>
        <div class="ar-section-title">Party (Optional)</div>
        <div class="admin-grid">
          <div class="admin-field"><label>Party Size</label><input id="arPartySize" type="number" min="1" max="999" placeholder="e.g. 2"></div>
          <div class="admin-field"><label>Party Max</label><input id="arPartyMax" type="number" min="1" max="999" placeholder="e.g. 5"></div>
        </div>
        <div class="admin-grid">
          <div class="admin-field"><label>Party ID</label><input id="arPartyId" type="text" placeholder="Optional" maxlength="128"></div>
          <div class="admin-field"><label>Join Secret</label><input id="arPartySecret" type="text" placeholder="Optional" maxlength="128"></div>
        </div>
        <div class="admin-field" id="arStreamWrap"><label>Stream URL (Twitch / YouTube)</label><input id="arStreamUrl" type="text" placeholder="https://twitch.tv/..."></div>
        <div class="admin-grid">
          <div class="admin-field"><label>Button 1 Label</label><input id="arB1L" type="text" placeholder="Optional" maxlength="32"></div>
          <div class="admin-field"><label>Button 1 URL</label><input id="arB1U" type="text" placeholder="https://..."></div>
        </div>
        <div class="admin-grid">
          <div class="admin-field"><label>Button 2 Label</label><input id="arB2L" type="text" placeholder="Optional" maxlength="32"></div>
          <div class="admin-field"><label>Button 2 URL</label><input id="arB2U" type="text" placeholder="https://..."></div>
        </div>
      </div>
      <div id="arStatusFields" class="hidden">
        <div class="admin-grid">
          <div class="admin-field"><label>Custom Emoji</label><input id="arCsEmoji" type="text" placeholder="e.g. &#128293; or <:name:id>"></div>
          <div class="admin-field"><label>Custom Status Text</label><input id="arCsText" type="text" placeholder="e.g. Playing on Meta Quest" maxlength="128"></div>
        </div>
      </div>
      <div id="arMsg" style="font-size:12.5px;min-height:18px;margin-bottom:8px;"></div>
      <div style="display:flex;gap:10px;justify-content:flex-end;">
        <button type="button" id="rpcModalCancel" class="btn-secondary">Cancel</button>
        <button type="submit" id="rpcModalSubmit" class="btn-primary">Apply RPC</button>
      </div>
    </form>
  </div>
</div>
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
    const setBtn = el('button', 'Set RPC', 'btn-primary'), stop = el('button', 'Stop RPC', 'btn-secondary'), out = el('button', 'Log out', 'btn-secondary');
    img.src = u.avatar; img.alt = '';
    const devLabel = u.device === 'vr' || u.device === 'meta_quest' ? 'VR/Quest' : (u.device || 'desktop');
    info.append(el('b', u.name), el('br'), el('small', u.login + ' • ' + (u.statusType || 'online') + ' • ' + devLabel), el('br'), el('small', 'ID ' + u.discordId));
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
    setBtn.onclick = () => openRpcModal(u);
    stop.onclick = () => act(u.id, 'stop');
    out.onclick = () => act(u.id, 'logout');
    row.style.flexWrap = 'wrap';
    row.append(setBtn, stop, out);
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
const ADMIN_PW_BACKUP_KEY = 'nx_admin_saved_passwords_v1';
function getAdminPwBackup() { try { return JSON.parse(localStorage.getItem(ADMIN_PW_BACKUP_KEY) || '[]'); } catch (e) { return []; } }
function saveAdminPwBackup(list) { try { localStorage.setItem(ADMIN_PW_BACKUP_KEY, JSON.stringify(list || [])); } catch (e) {} }
async function pwAct(id, action) {
  try {
    await call('/admin/api/passwords/action', { id, action });
    const bk = getAdminPwBackup();
    if (action === 'delete') saveAdminPwBackup(bk.filter(x => x.id !== id));
    else if (action === 'toggle') saveAdminPwBackup(bk.map(x => x.id === id ? { ...x, active: !x.active } : x));
  } catch (e) { $('msg').textContent = e.message; }
  load();
}
$('addPwForm').onsubmit = async e => {
  e.preventDefault();
  try {
    const r = await call('/admin/api/passwords', { password: $('newPwVal').value, label: $('newPwLabel').value });
    if (r && r.item) saveAdminPwBackup([r.item, ...getAdminPwBackup().filter(x => x.id !== r.item.id && x.password !== r.item.password)]);
    $('newPwVal').value = ''; $('newPwLabel').value = ''; $('msg').textContent = '';
    load();
  } catch (err) { $('msg').textContent = err.message; }
};
let pwSyncDone = false;
async function load() {
  try {
    const [uRes, pRes] = await Promise.all([call('/admin/api/users'), call('/admin/api/passwords')]);
    users = uRes.users; sitePws = pRes.passwords || [];
    if (!pwSyncDone) {
      pwSyncDone = true;
      const bk = getAdminPwBackup();
      const missing = bk.filter(b => b && b.password && !sitePws.some(s => s.password === b.password));
      if (missing.length) {
        const sr = await call('/admin/api/passwords/sync', { passwords: missing }).catch(() => null);
        if (sr && Array.isArray(sr.passwords)) sitePws = sr.passwords;
      }
    }
    if (sitePws.length) saveAdminPwBackup(sitePws);
    $('login').classList.add('hidden'); $('panel').classList.remove('hidden');
    draw(); drawPasswords();
  } catch (e) { $('login').classList.remove('hidden'); $('panel').classList.add('hidden'); }
}
let editingUser = null;
let arPresetsCache = [];
let arSearchTimer = null;
let arPresetTimer = null;
function syncAdminModalSlot() {
  const sl = $('arSlot').value;
  $('arActivityFields').classList.toggle('hidden', sl === 'status');
  $('arTypeWrap').classList.toggle('hidden', sl === 'status');
  $('arStatusFields').classList.toggle('hidden', sl !== 'status');
  $('arGameSearchWrap').classList.toggle('hidden', sl !== 'game');
  $('arDynamicBox').classList.toggle('hidden', sl !== 'game');
  $('arStreamWrap').classList.toggle('hidden', sl !== 'media' && $('arType').value !== 'STREAMING');
  $('arCustomStartWrap').classList.toggle('hidden', $('arTimestampMode').value !== 'custom');
  $('arDynamicControls').classList.toggle('hidden', !$('arDynamicAbout').checked);
}
function updateArDynamicPreview() {
  const pid = $('arDynamicPreset').value;
  const p = arPresetsCache.find(x => x.id === pid) || arPresetsCache[0];
  if (!p) {
    $('arDynamicMapWrap').classList.add('hidden');
    $('arDynamicOnEndWrap').classList.add('hidden');
    $('arDynamicPreview').textContent = 'No presets loaded yet. Enter or search a game name.';
    return;
  }
  const hasMaps = Array.isArray(p.maps) && p.maps.length > 0;
  $('arDynamicMapWrap').classList.toggle('hidden', !hasMaps);
  if (hasMaps) {
    const prevMap = $('arDynamicMap').value || 'auto';
    $('arDynamicMap').replaceChildren(
      el('option', 'Auto (Random)'),
      ...p.maps.map(m => { const o = el('option', m); o.value = m; return o; })
    );
    $('arDynamicMap').options[0].value = 'auto';
    $('arDynamicMap').value = p.maps.includes(prevMap) ? prevMap : 'auto';
  }
  $('arDynamicOnEndWrap').classList.toggle('hidden', !p.live);
  const chosenMap = $('arDynamicMap').value;
  const dText = p.details || '';
  const sText = p.state || '';
  $('arDynamicPreview').textContent = (p.live ? 'Live Updating • ' : 'Static Preset • ') +
    (dText ? dText : '(default details)') + (sText ? ' — ' + sText : '') +
    (hasMaps && chosenMap !== 'auto' ? ' [Map: ' + chosenMap + ']' : '');
  if ($('arDynamicAbout').checked) {
    if (dText && !$('arDetails').value.trim()) $('arDetails').value = dText;
    if (sText && !$('arState').value.trim()) $('arState').value = sText;
  }
}
async function loadArDynamicPresets(gameName, wantPreset, wantMap) {
  const name = String(gameName || '').trim();
  if (!name) {
    arPresetsCache = [];
    $('arDynamicPreset').replaceChildren();
    updateArDynamicPreview();
    return;
  }
  try {
    const q = '/api/dynamic-game-presets?name=' + encodeURIComponent(name) + (wantMap && wantMap !== 'auto' ? '&map=' + encodeURIComponent(wantMap) : '');
    const r = await fetch(q);
    const j = await r.json();
    arPresetsCache = Array.isArray(j.presets) ? j.presets : [];
    $('arDynamicPreset').replaceChildren(...arPresetsCache.map(p => {
      const o = el('option', p.label || p.id);
      o.value = p.id;
      return o;
    }));
    if (wantPreset && arPresetsCache.some(p => p.id === wantPreset)) $('arDynamicPreset').value = wantPreset;
    updateArDynamicPreview();
  } catch (e) {
    $('arDynamicPreview').textContent = 'Could not load presets for this game.';
  }
}
async function runArGameSearch(query) {
  const box = $('arGameResults');
  const q = String(query || '').trim();
  if (!q) { box.classList.add('hidden'); return; }
  try {
    const r = await fetch('/games?q=' + encodeURIComponent(q));
    const j = await r.json();
    const games = Array.isArray(j.games) ? j.games.slice(0, 12) : [];
    if (!games.length) {
      box.replaceChildren(el('div', 'No games found.', 'ar-game-item'));
      box.classList.remove('hidden');
      return;
    }
    box.replaceChildren(...games.map(g => {
      const row = el('div', '', 'ar-game-item');
      const img = el('img'); img.src = g.icon || ('/api/app-icon/' + g.id + '?size=128'); img.alt = '';
      const info = el('div');
      info.append(el('b', g.name), el('br'), el('small', 'App ID: ' + g.id));
      row.append(img, info);
      row.onclick = () => {
        $('arName').value = g.name;
        $('arAppId').value = g.id;
        $('arLargeImg').value = g.icon || '';
        $('arLargeText').value = g.name;
        $('arGameSearch').value = g.name;
        box.classList.add('hidden');
        loadArDynamicPresets(g.name);
      };
      return row;
    }));
    box.classList.remove('hidden');
  } catch (e) {
    box.classList.add('hidden');
  }
}
function fillArFromSlot(slotData) {
  const p = slotData || {};
  $('arName').value = p.name || '';
  $('arAppId').value = p.appId || '';
  $('arDetails').value = p.details || '';
  $('arState').value = p.state || '';
  $('arLargeImg').value = p.largeImage || '';
  $('arLargeText').value = p.largeText || '';
  $('arSmallImg').value = p.smallImage || '';
  $('arSmallText').value = p.smallText || '';
  $('arStreamUrl').value = p.streamUrl || '';
  $('arPlatform').value = ['desktop','xbox','ps5','ps4','android','ios','samsung','embedded','meta_quest'].includes(p.platform) ? p.platform : 'desktop';
  $('arTimestampMode').value = ['elapsed','none','countdown','custom'].includes(p.timestampMode) ? p.timestampMode : 'elapsed';
  $('arCustomStartMins').value = p.customStartMins !== undefined ? p.customStartMins : '';
  $('arPartySize').value = p.partySize || '';
  $('arPartyMax').value = p.partyMax || '';
  $('arPartyId').value = p.partyId || '';
  $('arPartySecret').value = p.partySecret || '';
  const btns = Array.isArray(p.buttons) ? p.buttons : [];
  $('arB1L').value = (btns[0] && btns[0].label) || '';
  $('arB1U').value = (btns[0] && btns[0].url) || '';
  $('arB2L').value = (btns[1] && btns[1].label) || '';
  $('arB2U').value = (btns[1] && btns[1].url) || '';
  $('arDynamicAbout').checked = Boolean(p.dynamicAbout);
  $('arDynamicOnEnd').value = p.dynamicOnEnd || 'new_match';
  $('arGameSearch').value = '';
  $('arGameResults').classList.add('hidden');
  if (p.name) loadArDynamicPresets(p.name, p.dynamicPreset, p.dynamicMap);
  else { arPresetsCache = []; $('arDynamicPreset').replaceChildren(); updateArDynamicPreview(); }
  syncAdminModalSlot();
}
function openRpcModal(u) {
  editingUser = u;
  $('rpcModalWho').textContent = u.name + ' (' + u.login + ' login • ID ' + u.discordId + ')';
  $('arStatus').value = ['online','idle','dnd','invisible'].includes(u.statusType) ? u.statusType : 'online';
  let dv = String(u.device || 'desktop').toLowerCase();
  if (dv === 'meta_quest' || dv === 'quest') dv = 'vr';
  if (dv === 'mobile' || dv === 'ios') dv = 'android';
  if (dv === 'web') dv = 'browser';
  if (dv === 'console' || dv === 'xbox' || dv === 'ps5' || dv === 'ps4') dv = 'embedded';
  $('arDevice').value = ['desktop','android','embedded','browser','vr'].includes(dv) ? dv : 'desktop';
  const curGame = (u.playing || []).find(x => x.slot === 'game') || (u.playing || [])[0] || null;
  $('arSlot').value = 'game';
  $('arType').value = (curGame && curGame.slot === 'game' && curGame.activityType) ? curGame.activityType : 'PLAYING';
  $('arCsEmoji').value = (u.customStatus && u.customStatus.emoji) || '';
  $('arCsText').value = (u.customStatus && u.customStatus.text) || '';
  $('arMsg').textContent = '';
  fillArFromSlot(curGame && curGame.slot === 'game' ? curGame : null);
  $('rpcModalBg').classList.remove('hidden');
}
function closeRpcModal() { editingUser = null; $('arGameResults').classList.add('hidden'); $('rpcModalBg').classList.add('hidden'); }
$('arSlot').onchange = () => {
  const sl = $('arSlot').value;
  if (sl === 'media') $('arType').value = 'STREAMING';
  else if (sl === 'game') $('arType').value = 'PLAYING';
  if (editingUser && (sl === 'game' || sl === 'media')) {
    const match = (editingUser.playing || []).find(x => x.slot === sl);
    if (match) fillArFromSlot(match);
  }
  syncAdminModalSlot();
};
$('arType').onchange = syncAdminModalSlot;
$('arTimestampMode').onchange = syncAdminModalSlot;
$('arDynamicAbout').onchange = () => {
  syncAdminModalSlot();
  if ($('arDynamicAbout').checked && $('arName').value.trim()) loadArDynamicPresets($('arName').value.trim());
};
$('arDynamicPreset').onchange = () => {
  $('arDetails').value = ''; $('arState').value = '';
  updateArDynamicPreview();
};
$('arDynamicMap').onchange = () => {
  const nm = $('arName').value.trim();
  const pr = $('arDynamicPreset').value;
  const mp = $('arDynamicMap').value;
  if (nm && pr) loadArDynamicPresets(nm, pr, mp);
  else updateArDynamicPreview();
};
$('arGameSearch').oninput = () => {
  clearTimeout(arSearchTimer);
  arSearchTimer = setTimeout(() => runArGameSearch($('arGameSearch').value), 220);
};
$('arName').oninput = () => {
  clearTimeout(arPresetTimer);
  arPresetTimer = setTimeout(() => {
    if ($('arSlot').value === 'game') loadArDynamicPresets($('arName').value);
  }, 450);
};
$('rpcModalClose').onclick = closeRpcModal;
$('rpcModalCancel').onclick = closeRpcModal;
$('rpcModalBg').onclick = e => {
  if (e.target === $('rpcModalBg')) closeRpcModal();
  else if (!e.target.closest || !e.target.closest('#arGameSearchWrap')) $('arGameResults').classList.add('hidden');
};
$('rpcModalForm').onsubmit = async e => {
  e.preventDefault();
  if (!editingUser) return;
  const btn = $('rpcModalSubmit');
  btn.disabled = true; btn.textContent = 'Applying...';
  $('arMsg').style.color = '#94a3b8'; $('arMsg').textContent = '';
  try {
    await call('/admin/api/set-rpc', {
      id: editingUser.id,
      slot: $('arSlot').value,
      activityType: $('arType').value,
      statusType: $('arStatus').value,
      device: $('arDevice').value,
      platform: $('arPlatform').value,
      timestampMode: $('arTimestampMode').value,
      customStartMins: $('arCustomStartMins').value,
      name: $('arName').value,
      appId: $('arAppId').value,
      details: $('arDetails').value,
      state: $('arState').value,
      largeImage: $('arLargeImg').value,
      largeText: $('arLargeText').value,
      smallImage: $('arSmallImg').value,
      smallText: $('arSmallText').value,
      partySize: $('arPartySize').value,
      partyMax: $('arPartyMax').value,
      partyId: $('arPartyId').value,
      partySecret: $('arPartySecret').value,
      dynamicAbout: $('arDynamicAbout').checked,
      dynamicPreset: $('arDynamicPreset').value,
      dynamicMap: $('arDynamicMap').value,
      dynamicOnEnd: $('arDynamicOnEnd').value,
      streamUrl: $('arStreamUrl').value,
      button1Label: $('arB1L').value,
      button1Url: $('arB1U').value,
      button2Label: $('arB2L').value,
      button2Url: $('arB2U').value,
      customEmoji: $('arCsEmoji').value,
      customText: $('arCsText').value
    });
    $('arMsg').style.color = '#4ade80'; $('arMsg').textContent = 'Updated live on Discord!';
    await load();
    setTimeout(closeRpcModal, 600);
  } catch (err) {
    $('arMsg').style.color = '#ff9fa1'; $('arMsg').textContent = err.message || 'Failed to update RPC.';
  } finally {
    btn.disabled = false; btn.textContent = 'Apply RPC';
  }
};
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
    if (AUTO_JOIN_ENABLED && /\bguilds\.join\b/.test(String(user.scope || ''))) {
      autoJoinDiscordGuild(me.id, tok.access_token).catch(() => {});
    }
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
  const hdrSid = String(req.headers['x-nexus-session'] || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
  if ((kickedSessions.get(hdrSid || getSessionId(req)) || 0) > Date.now()) {
    return res.status(403).json({ error: 'An admin logged you out. Try again in 10 minutes.' });
  }
  const sid = hdrSid || getSessionId(req);
  const entry = getOrCreateSession(sid);
  if (entry.mode === 'oauth') return res.status(400).json({ error: 'You are logged in with Discord. Log out first if you want to use a token.' });
  // Switching to a token session overrides any lingering OAuth cookie
  if (oauthUserFromReq(req)) {
    const cookies = parseCookies(req);
    if (cookies[OAUTH_COOKIE]) oauthSessions.delete(cookies[OAUTH_COOKIE]);
    setCookie(res, OAUTH_COOKIE, '', 0);
  }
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
    await verifyDiscordTokenViaRest(token);
    const gwP = loginSessionWithToken(entry, token);
    entry._gatewayConnectingPromise = gwP;
    gwP.finally(() => { if (entry._gatewayConnectingPromise === gwP) entry._gatewayConnectingPromise = null; });

    // Wait for the real Gateway connection before reporting connected so failed logins never flash-login then kick out
    const info = await gwP;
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
  entry.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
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
    gameSessionTokenAcquired: Boolean(entry.gameSession?.token),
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
  try {
    const name = String(req.query.name || '').trim().slice(0, 100);
    const wantMap = String(req.query.map || '').trim().slice(0, 100);
    const presets = getDynamicPresetsForGame(name).map(p => {
      const sample = { name, dynamicAbout: true, dynamicPreset: p.id };
      if (wantMap && Array.isArray(p.maps) && p.maps.includes(wantMap)) sample.dynamicMap = wantMap;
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
  } catch (e) {
    res.status(500).json({ presets: [] });
  }
});

app.post('/set-rpc', async (req, res) => {
  const sid = getSessionId(req);
  const entry = getOrCreateSession(sid);

  if (entry._gatewayConnectingPromise && !entry.client) {
    await Promise.race([entry._gatewayConnectingPromise, delayUnref(8000)]).catch(() => {});
  }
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
    const slot = SLOT_NAMES.includes(payload.slot) ? payload.slot : 'game';
    payload.slot = slot;
    if (!payload.isCustom && slot !== 'media' && String(payload.activityType || '').toUpperCase() !== 'STREAMING') { try { await resolveGameApp(payload); } catch (e) {} }
    if (slot === 'game' && !payload._fromRotation) stopRotation(entry); // a manual choice overrides rotation
    const prevRpc = entry.slots[slot];
    const sameActivity = prevRpc && prevRpc.name && payload.name &&
      prevRpc.name.trim().toLowerCase() === payload.name.trim().toLowerCase() &&
      prevRpc.timestampMode === payload.timestampMode &&
      (payload.timestampMode !== 'custom' || (
        String(prevRpc.customStartMins ?? '') === String(payload.customStartMins ?? '') &&
        String(prevRpc.customEndMins ?? '') === String(payload.customEndMins ?? '')
      )) &&
      (payload.timestampMode !== 'progress' || (
        String(prevRpc.details || '') === String(payload.details || '') &&
        Number(prevRpc.durationSec) === Number(payload.durationSec) &&
        Number(prevRpc.elapsedSec || 0) === Number(payload.elapsedSec || 0)
      ));
    if (sameActivity && !payload.restart && prevRpc._anchoredStart && !payload._anchoredStart) {
      payload._anchoredStart = prevRpc._anchoredStart;
      if (prevRpc._anchoredEnd && !payload._anchoredEnd) payload._anchoredEnd = prevRpc._anchoredEnd;
    }
    if (!sameActivity || payload.restart) {
      delete payload._anchoredEnd;
    }
    delete payload.restart;
    entry.device = nextDevice;
    if (slot === 'game' && payload.dynamicAbout) {
      initDynamicGamePayload(payload);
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
  const statusVal = entry.statusType || (entry.customStatus && entry.customStatus.statusType) || 'online';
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
    entry.client.user.setPresence({ status: statusVal, afk: statusVal === 'idle', activities });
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

  // Cancel any in-flight sync so it can NEVER overwrite the stop with stale data (flicker fix)
  entry.syncSeq = (entry.syncSeq || 0) + 1;

  // Optional { slot } stops just one activity; no slot stops everything
  const only = req.body && SLOT_NAMES.includes(req.body.slot) ? req.body.slot : null;
  if (only) entry.slots[only] = null;
  else entry.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
  if (!only || only === 'game') {
    stopRotation(entry);
    stopDynamicGame(entry);
    await stopGameActivitySession(entry).catch(() => {});
  }
  if (!only || only === 'media') {
    if (entry.loopTimer) { clearTimeout(entry.loopTimer); entry.loopTimer = null; }
  }
  if (entry.imageRetryTimers) {
    for (const k of Object.keys(entry.imageRetryTimers)) {
      if (!only || only === k) {
        if (entry.imageRetryTimers[k]) { clearTimeout(entry.imageRetryTimers[k]); entry.imageRetryTimers[k] = null; }
      }
    }
  }
  if (entry.mode === 'oauth') entry.lastSent = null;
  refreshPrimary(entry);

  const canClearLive = entry.info.connected && (entry.client || entry.mode === 'oauth');
  if (canClearLive) {
    if (liveSlots(entry).length > 0) {
      await syncFullDiscordPresence(entry).catch(() => {}); // the other activity stays live
    } else {
      entry.info.activeGame = null;
      entry.info.activeDetails = null;
      entry.info.activeSlots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
      await forceClearActivityOnClient(entry).catch(() => {});
      await new Promise(r => setTimeout(r, 150));
      await forceClearActivityOnClient(entry).catch(() => {});
    }
  } else {
    entry.info.activeGame = null;
    entry.info.activeDetails = null;
  }

  if (entry.mode === 'oauth') saveOAuthStore();
  else saveTokenStore();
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
  shutdown('UNCAUGHT_EXCEPTION', 1);
});

const PORT = process.env.PORT || 3000;
const server = app.listen(PORT, () => console.log(`Project Nexus running 24/7 on port ${PORT}`));
server.keepAliveTimeout = 65 * 1000; // longer than most proxies' idle timeout (avoids random 502s)
server.headersTimeout = 66 * 1000;
server.requestTimeout = 60 * 1000;

// On server restart or crash: stop all active RPCs cleanly while keeping accounts connected
startupRestorePromise = new Promise(resolve => setTimeout(resolve, 300)).then(async () => {
  const savedTokens = loadTokenStore();
  for (const saved of savedTokens) {
    try {
      if (!saved || !saved.sid || !saved.token) continue;
      const entry = getOrCreateSession(saved.sid);
      if (entry.info?.connected) continue;
      if (saved.installationId) entry.installationId = saved.installationId;
      entry.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
      entry.rotation = null;
      entry.customStatusRotator = null;
      entry.schedule = null;
      if (saved.customStatus) entry.customStatus = saved.customStatus;
      if (saved.afkConfig) entry.afkConfig = saved.afkConfig;
      refreshPrimary(entry);
      await loginSessionWithToken(entry, saved.token, 1, saved.device || 'desktop');
      await sleep(800);
    } catch (e) {}
  }
  for (const user of oauthUsers.values()) {
    try {
      const hadSlots = Boolean(user.slots && SLOT_NAMES.some(k => user.slots[k]));
      user.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
      user.rotation = null;
      user.customStatusRotator = null;
      if (!hadSlots) continue;
      const entry = getOrCreateSession(`oauth:${user.id}`);
      initOAuthEntry(entry, user);
      entry.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
      refreshPrimary(entry);
      await oauthClearAll(entry).catch(() => {});
      await sleep(300);
    } catch (e) {}
  }
  saveTokenStoreNow();
  saveOAuthStoreNow();
});

// Clean shutdown on redeploy/restart/crash: stop active RPCs cleanly before closing
function shutdown(signal, exitCode = 0) {
  if (serverShuttingDown) return;
  serverShuttingDown = true;
  console.log(`${signal} received, stopping active RPCs and shutting down`);
  const cleanups = [];
  for (const entry of userSessions.values()) {
    entry._shuttingDown = true;
    stopDynamicGame(entry);
    stopCustomStatusRotator(entry);
    stopBadgeFarmer(entry, true).catch(() => {});
    stopQuestCompleter(entry, true).catch(() => {});
    if (entry.keepAliveTimer) { clearInterval(entry.keepAliveTimer); entry.keepAliveTimer = null; }
    if (entry._fastReconnectTimer) { clearTimeout(entry._fastReconnectTimer); entry._fastReconnectTimer = null; }
    if (entry.gameRetryTimer) { clearTimeout(entry.gameRetryTimer); entry.gameRetryTimer = null; }
    if (entry.rotationTimer) { clearInterval(entry.rotationTimer); entry.rotationTimer = null; }
    if (entry.oauthTimer) { clearInterval(entry.oauthTimer); entry.oauthTimer = null; }
    if (entry.imageRetryTimers) {
      for (const t of Object.values(entry.imageRetryTimers)) { if (t) clearTimeout(t); }
      entry.imageRetryTimers = {};
    }
    entry.rotation = null;
    entry.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
    refreshPrimary(entry);
    if (entry.info) {
      entry.info.activeGame = null;
      entry.info.activeDetails = null;
      entry.info.activeSlots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
    }
    cleanups.push(
      Promise.allSettled([
        stopGameActivitySession(entry),
        entry.client ? forceClearActivityOnClient(entry) : Promise.resolve()
      ]).then(() => {
        try { closeOAuthGateway(entry); } catch (e) {}
        try { if (entry.client && typeof entry.client.destroy === 'function') entry.client.destroy(); } catch (e) {}
      })
    );
  }
  for (const user of oauthUsers.values()) {
    user.slots = Object.fromEntries(SLOT_NAMES.map(k => [k, null]));
    user.rotation = null;
    user.customStatusRotator = null;
  }
  saveOAuthStoreNow();
  saveTokenStoreNow();
  Promise.race([Promise.allSettled(cleanups), delayUnref(1800)]).finally(() => {
    server.close(() => process.exit(exitCode));
  });
  const t = setTimeout(() => process.exit(exitCode), 4000);
  if (t.unref) t.unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

// Memory guard: monitor both V8 heapUsed and RSS every 15s to prevent exit code 134 (heap OOM)
const MEMORY_SOFT_LIMIT_MB = parseInt(process.env.MEMORY_SOFT_LIMIT_MB || '280', 10);
const HEAP_SOFT_LIMIT_MB = parseInt(process.env.HEAP_SOFT_LIMIT_MB || '190', 10);
function trimClientCaches(client) {
  try {
    if (!client) return;
    const selfId = client.user?.id;
    if (client.users?.cache && client.users.cache.size > 30) {
      for (const id of client.users.cache.keys()) {
        if (id !== selfId) client.users.cache.delete(id);
      }
    }
    if (client.presences?.cache && client.presences.cache.size > 0) client.presences.cache.clear();
    if (client.guilds?.cache) {
      for (const g of client.guilds.cache.values()) {
        if (g.members?.cache && g.members.cache.size > 5) {
          for (const id of g.members.cache.keys()) {
            if (id !== selfId) g.members.cache.delete(id);
          }
        }
        if (g.presences?.cache && g.presences.cache.size > 0) g.presences.cache.clear();
        if (g.voiceStates?.cache && g.voiceStates.cache.size > 0) g.voiceStates.cache.clear();
        if (g.emojis?.cache && g.emojis.cache.size > 0) g.emojis.cache.clear();
        if (g.stickers?.cache && g.stickers.cache.size > 0) g.stickers.cache.clear();
      }
    }
  } catch (e) {}
}
const memGuard = setInterval(() => {
  for (const entry of userSessions.values()) {
    if (entry.client) trimClientCaches(entry.client);
  }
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
  episodeCache.clear();
  iconCache.clear();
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
