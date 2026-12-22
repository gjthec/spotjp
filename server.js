#!/usr/bin/env node
// SpotJP: servidor do app de músicas. Node puro, sem dependências.
// - Serve o app (public/musica) e a API (/musica/api/*) só em 127.0.0.1; quem publica na internet é o Tailscale Funnel.
// - As músicas ficam numa pasta do PC (musicDir). O yt-dlp baixa do YouTube pra lá.
// - Config em ~/.config/spotjp/config.json (criado na 1ª vez, com senha aleatória).
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HOME = os.homedir();
const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, 'public', 'musica');
const CONFIG_DIR = process.env.SPOTJP_CONFIG || path.join(HOME, '.config', 'spotjp');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

// ---------- config ----------
fs.mkdirSync(CONFIG_DIR, { recursive: true });
const readCfg = () => { try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return {}; } };
let cfg = readCfg();
if (!cfg.password || !cfg.secret) {
  cfg = {
    password: cfg.password || crypto.randomBytes(12).toString('base64url'),
    secret: cfg.secret || crypto.randomBytes(32).toString('hex'),
    port: 7780, name: 'SpotJP', musicDir: path.join(HOME, 'Musicas-SpotJP'), ...cfg,
  };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2), { mode: 0o600 });
  console.log(`Config criada em ${CONFIG_FILE} (a senha do app está lá)`);
}
const tilde = (p) => (p.startsWith('~') ? path.join(HOME, p.slice(1)) : p);
const PORT = Number(process.env.PORT || cfg.port || 7780);
const MUSIC_DIR = path.resolve(tilde(cfg.musicDir || path.join(HOME, 'Musicas-SpotJP')));
const which = (bin) => {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const d of [path.join(HOME, '.local', 'bin'), ...(process.env.PATH || '').split(path.delimiter)])
    for (const e of exts) { const f = path.join(d, bin + e); if (d && fs.existsSync(f)) return f; }
  return null;
};
const YTDLP = cfg.ytdlp ? tilde(cfg.ytdlp) : which('yt-dlp') || 'yt-dlp';
const FFMPEG = cfg.ffmpeg ? tilde(cfg.ffmpeg) : null; // pasta ou binário do ffmpeg, se não estiver no PATH

// ---------- helpers ----------
const httpErr = (code, msg) => Object.assign(new Error(msg), { code });
function send(res, code, body, headers = {}) {
  const txt = typeof body === 'string';
  res.writeHead(code, { 'content-type': txt ? 'text/plain; charset=utf-8' : 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(txt ? body : JSON.stringify(body));
}
async function readBody(req, limit) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > limit) throw httpErr(413, 'Pedido grande demais'); chunks.push(c); }
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return raw ? JSON.parse(raw) : {}; } catch { throw httpErr(400, 'JSON inválido'); }
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
  return out;
}
function run(cmd, args, { timeout = 60000 } = {}) {
  return new Promise((ok) => {
    let stdout = '', stderr = '', done = false;
    let p;
    try { p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return ok({ ok: false, stdout, stderr: String(e.message) }); }
    const tm = setTimeout(() => { p.kill('SIGKILL'); }, timeout);
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    const end = (code, err) => { if (done) return; done = true; clearTimeout(tm); ok({ ok: code === 0, code, stdout, stderr: stderr + (err ? '\n' + err.message : '') }); };
    p.on('error', (e) => end(-1, e)); p.on('close', (c) => end(c));
  });
}
// Caminho pro YouTube: uma VPN que puxa toda a internet IPv4 (sem deixar sair) faz o yt-dlp ficar esperando até o
// tempo acabar. Confere (no máximo 1x por minuto) se o IPv4 chega no YouTube; se não chegar, vai pelo IPv6
// (por cima do --force-ipv4 que possa estar no config do yt-dlp).
const v4 = { at: 0, ok: true };
async function ytNet() {
  if (Date.now() - v4.at > 60000) {
    v4.at = Date.now();
    v4.ok = await new Promise((ok) => {
      const s = net.connect({ host: 'www.youtube.com', port: 443, family: 4, timeout: 3000 });
      s.once('connect', () => { s.destroy(); ok(true); });
      s.once('timeout', () => { s.destroy(); ok(false); });
      s.once('error', () => ok(false));
    });
  }
  return v4.ok ? [] : ['--force-ipv6'];
}
const ytRun = async (args, opts) => run(YTDLP, [...(await ytNet()), ...args], opts);
const ytErr = (r, fallback) => (r.stderr.split('\n').find((l) => l.includes('ERROR')) || (r.code === -1 ? 'yt-dlp não encontrado' : fallback));

// ---------- login (cookie assinado, 1 ano, renovado a cada uso) ----------
const MAX_AGE = 60 * 60 * 24 * 365;
const COOKIE = 'spotjp';
const sign = (v) => crypto.createHmac('sha256', cfg.secret).update(v).digest('base64url');
const token = () => { const exp = String(Date.now() + MAX_AGE * 1000); return `${exp}.${sign('musica.' + exp)}`; };
function valid(t) {
  const [exp, sig] = String(t || '').split('.');
  if (!exp || !sig) return false;
  const good = sign('musica.' + exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good)) && Number(exp) > Date.now();
}
const cookie = (v, age) => `${COOKIE}=${v}; Max-Age=${age}; Path=/musica/; HttpOnly; Secure; SameSite=Lax`;
const fails = new Map(); // ip -> {n, until}

// ---------- músicas ----------
const AUDIO = /\.(m4a|mp3|opus|webm|ogg|aac)$/i;
const MIME_AUDIO = { m4a: 'audio/mp4', mp3: 'audio/mpeg', opus: 'audio/ogg', webm: 'audio/webm', ogg: 'audio/ogg', aac: 'audio/aac' };
async function list() {
  await fsp.mkdir(MUSIC_DIR, { recursive: true });
  const names = (await fsp.readdir(MUSIC_DIR)).filter((n) => AUDIO.test(n) && !n.startsWith('.'));
  const items = await Promise.all(names.map(async (n) => {
    const st = await fsp.stat(path.join(MUSIC_DIR, n));
    return { name: n, size: st.size, mtime: st.mtimeMs, id: /\[([\w-]{11})\]\.\w+$/.exec(n)?.[1] || null };
  }));
  return items.sort((a, b) => b.mtime - a.mtime);
}
function musicFile(q) {
  const n = String(q.get('name') || '');
  if (!n || n !== path.basename(n) || n.startsWith('.') || !AUDIO.test(n)) throw httpErr(400, 'Nome inválido');
  return path.join(MUSIC_DIR, n);
}
async function serveFile(req, res, file) {
  const st = await fsp.stat(file);
  if (!st.isFile()) throw httpErr(404, 'Não encontrado');
  const headers = { 'content-type': MIME_AUDIO[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff' };
  let start = 0, end = st.size - 1, code = 200;
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && st.size) {
    if (m[1] === '') start = Math.max(0, st.size - Number(m[2]));
    else { start = Number(m[1]); if (m[2] !== '') end = Math.min(end, Number(m[2])); }
    if (start > end || start >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
    code = 206; headers['content-range'] = `bytes ${start}-${end}/${st.size}`;
  }
  headers['content-length'] = st.size ? end - start + 1 : 0;
  res.writeHead(code, headers);
  if (req.method === 'HEAD' || !st.size) return res.end();
  const s = fs.createReadStream(file, { start, end });
  s.on('error', () => res.destroy()); res.on('close', () => s.destroy());
  s.pipe(res);
}
const pick = (e) => ({ id: e.id, title: e.title, channel: e.channel || e.uploader || '', duration: e.duration || 0 });
const isId = (id) => /^[\w-]{11}$/.test(id);
async function search(q) {
  const term = String(q.get('q') || '').trim().slice(0, 200);
  if (!term) return { items: [] };
  const r = await ytRun(['--flat-playlist', '-J', '--no-warnings', `ytsearch12:${term}`], { timeout: 45000 });
  if (!r.ok) throw httpErr(502, 'Busca falhou: ' + ytErr(r, 'yt-dlp deu erro'));
  return { items: (JSON.parse(r.stdout).entries || []).filter((e) => e.id && isId(e.id)).map(pick) };
}
// Recomendadas = o "Mix" do YouTube daquela música (a rádio que ele monta). Cache de 30 min.
const relCache = new Map();
async function related(id) {
  if (!isId(id)) throw httpErr(400, 'id inválido');
  const c = relCache.get(id);
  if (c && Date.now() - c.at < 30 * 60 * 1000) return { items: c.items };
  const r = await ytRun(['--flat-playlist', '-J', '--no-warnings', '--playlist-items', '1:30', `https://www.youtube.com/watch?v=${id}&list=RD${id}`], { timeout: 45000 });
  if (!r.ok) throw httpErr(502, 'Não deu pra pegar as recomendadas');
  const items = (JSON.parse(r.stdout).entries || []).filter((e) => e.id && e.id !== id && isId(e.id)).map(pick);
  relCache.set(id, { at: Date.now(), items });
  return { items };
}
// "Pra você": recomendadas das últimas músicas (e da que está tocando), uma seção por música, sem repetir e sem o que já tem.
async function recs(q) {
  const mine = await list();
  const seedId = String(q.get('seed') || '');
  let seeds = mine.filter((m) => m.id).slice(0, 5);
  if (isId(seedId)) seeds = [mine.find((m) => m.id === seedId) || { id: seedId, name: '' }, ...seeds.filter((m) => m.id !== seedId)].slice(0, 5);
  const rel = await Promise.all(seeds.map((m) => related(m.id).catch(() => ({ items: [] }))));
  const seen = new Set(mine.map((m) => m.id).filter(Boolean)), groups = [];
  seeds.forEach((m, k) => {
    const items = rel[k].items.filter((e) => !seen.has(e.id)).slice(0, 10);
    items.forEach((e) => seen.add(e.id));
    if (items.length) groups.push({ seed: { id: m.id, title: m.name.replace(/\s*\[[\w-]{11}\]\.\w+$/, '').replace(/_/g, ' ').trim() }, items });
  });
  return { groups };
}
// Tocar sem baixar: o PC baixa o áudio pra um cache (fora da pasta de música) e manda pro celular com Range.
// O link direto do YouTube não serve: só vale pro PC e ele recusa quem não for o yt-dlp. O app pede antes a próxima
// da fila (/prefetch), aí ela já entra sem espera. O cache se limpa sozinho (fica abaixo de ~400 MB).
const STREAM_DIR = path.join(CONFIG_DIR, 'cache');
const streamJobs = new Map(); // id -> Promise<arquivo>
async function cached(id) {
  if (!isId(id)) throw httpErr(400, 'id inválido');
  if (streamJobs.has(id)) return streamJobs.get(id);
  await fsp.mkdir(STREAM_DIR, { recursive: true });
  const look = async () => (await fsp.readdir(STREAM_DIR)).find((n) => n.startsWith(id + '.') && !/\.(part|ytdl)$/.test(n));
  const have = await look();
  if (have) { const f = path.join(STREAM_DIR, have); fsp.utimes(f, new Date(), new Date()).catch(() => {}); return f; }
  const job = (async () => {
    const args = ['-f', 'ba[ext=m4a]/ba', '--no-playlist', '--no-warnings', '--retries', '3', '-o', path.join(STREAM_DIR, '%(id)s.%(ext)s'), `https://www.youtube.com/watch?v=${id}`];
    const r = await ytRun(args, { timeout: 120000 });
    const n = await look();
    if (!n) throw httpErr(502, 'Não deu pra tocar essa música: ' + ytErr(r, 'yt-dlp deu erro'));
    const all = await Promise.all((await fsp.readdir(STREAM_DIR)).map(async (x) => { const st = await fsp.stat(path.join(STREAM_DIR, x)).catch(() => null); return st && { x, st }; }));
    let total = 0;
    for (const e of all.filter(Boolean).sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)) { total += e.st.size; if (total > 400e6) fsp.unlink(path.join(STREAM_DIR, e.x)).catch(() => {}); }
    return path.join(STREAM_DIR, n);
  })().finally(() => streamJobs.delete(id));
  streamJobs.set(id, job);
  return job;
}
const jobs = new Map(); // id -> Promise (não baixa a mesma música 2x ao mesmo tempo)
async function find(id) {
  const names = await fsp.readdir(MUSIC_DIR).catch(() => []);
  const n = names.find((x) => x.includes(`[${id}]`) && AUDIO.test(x));
  return n ? path.join(MUSIC_DIR, n) : null;
}
async function get(id) {
  if (!isId(id)) throw httpErr(400, 'id inválido');
  await fsp.mkdir(MUSIC_DIR, { recursive: true });
  const have = await find(id);
  if (have) return have;
  if (!jobs.has(id)) {
    const args = ['-f', 'ba/b', '-x', '--audio-format', 'm4a', '--audio-quality', '128K', '--retries', '5', '--no-playlist', '--no-warnings', '--restrict-filenames',
      '-o', path.join(MUSIC_DIR, '%(title).70s [%(id)s].%(ext)s'), `https://www.youtube.com/watch?v=${id}`];
    if (FFMPEG) args.unshift('--ffmpeg-location', FFMPEG);
    jobs.set(id, ytRun(args, { timeout: 240000 }).finally(() => jobs.delete(id)));
  }
  const r = await jobs.get(id);
  const file = await find(id);
  if (!file) throw httpErr(502, 'Download falhou: ' + ytErr(r, 'yt-dlp deu erro'));
  return file;
}
// o que o celular deixou baixado (pra restaurar se o iPhone apagar o armazenamento do app)
const KEPT = path.join(CONFIG_DIR, 'celular.json');
const kept = () => { try { return JSON.parse(fs.readFileSync(KEPT, 'utf8')); } catch { return []; } };

async function api(req, res, url) {
  const route = `${req.method} ${url.pathname.slice('/musica/api'.length)}`;
  // pelo Funnel todo mundo chega como 127.0.0.1; o IP de verdade vem no X-Forwarded-For que o Tailscale põe
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress;
  if (route === 'POST /login') {
    const f = fails.get(ip);
    if (f && f.until > Date.now()) return send(res, 429, { error: 'Muitas tentativas. Espera um pouco.' });
    const b = await readBody(req, 4096);
    const a = Buffer.from(String(b.password || '')), g = Buffer.from(String(cfg.password));
    if (a.length !== g.length || !crypto.timingSafeEqual(a, g)) {
      const n = (f?.n || 0) + 1;
      fails.set(ip, { n, until: n >= 5 ? Date.now() + 60000 * Math.min(60, 2 ** (n - 5)) : 0 });
      return send(res, 401, { error: 'Senha errada' });
    }
    fails.delete(ip);
    return send(res, 200, { ok: true }, { 'set-cookie': cookie(token(), MAX_AGE) });
  }
  if (route === 'POST /logout') return send(res, 200, { ok: true }, { 'set-cookie': cookie('', 0) });
  const tok = cookies(req)[COOKIE];
  if (!valid(tok)) return send(res, 401, { error: 'login' });
  if (Number(tok.split('.')[0]) - Date.now() < (MAX_AGE - 86400) * 1000) res.setHeader('set-cookie', cookie(token(), MAX_AGE));
  const q = url.searchParams;
  switch (route) {
    case 'GET /list': return send(res, 200, { items: await list() });
    case 'GET /file': case 'HEAD /file': return serveFile(req, res, musicFile(q));
    case 'GET /search': return send(res, 200, await search(q));
    case 'GET /related': return send(res, 200, await related(String(q.get('id') || '')));
    case 'GET /recs': return send(res, 200, await recs(q));
    case 'GET /stream': case 'HEAD /stream': return serveFile(req, res, await cached(String(q.get('id') || '')));
    case 'POST /prefetch': { // baixa antes as próximas da fila, sem esperar
      const { ids } = await readBody(req, 4096);
      (Array.isArray(ids) ? ids : []).slice(0, 3).forEach((id) => cached(String(id)).catch(() => {}));
      return send(res, 200, { ok: true });
    }
    case 'POST /get': return send(res, 200, { name: path.basename(await get(String((await readBody(req, 4096)).id || ''))) });
    case 'GET /kept': return send(res, 200, { names: kept() });
    case 'POST /kept': { // só soma/tira nomes; nunca troca a lista inteira
      const b = await readBody(req, 512 * 1024);
      const ok = (a) => (Array.isArray(a) ? a : []).filter((n) => typeof n === 'string' && n.length < 300);
      const set = new Set(kept());
      ok(b.add).forEach((n) => set.add(n)); ok(b.del).forEach((n) => set.delete(n));
      const names = [...set].slice(-5000);
      await fsp.writeFile(KEPT, JSON.stringify(names));
      return send(res, 200, { names });
    }
    default: return send(res, 404, { error: 'rota não existe' });
  }
}

// ---------- arquivos do app ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png' };
async function serveApp(req, res, pathname) {
  if (pathname === '/musica/' || pathname === '/musica/index.html' || pathname === '/musica/manifest.webmanifest') {
    const manifest = pathname.endsWith('.webmanifest');
    const raw = await fsp.readFile(path.join(PUBLIC, manifest ? 'manifest.webmanifest' : 'index.html'), 'utf8');
    const name = String(readCfg().name || 'SpotJP').slice(0, 30); // lido na hora: trocar o nome não pede reiniciar
    const safe = manifest ? JSON.stringify(name).slice(1, -1) : name.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    res.writeHead(200, { 'content-type': MIME[manifest ? '.webmanifest' : '.html'], 'cache-control': 'no-cache' });
    return res.end(raw.replaceAll('{{NOME}}', safe));
  }
  const rel = pathname.slice('/musica/'.length);
  if (!/^[\w.-]+$/.test(rel) || rel.startsWith('.')) return send(res, 404, 'not found');
  // ícone próprio: ~/.config/spotjp/icon-180.png, icon-192.png, icon-512.png (se existir, vale no lugar do padrão)
  let file = path.join(PUBLIC, rel);
  if (/^icon-(180|192|512)\.png$/.test(rel) && fs.existsSync(path.join(CONFIG_DIR, rel))) file = path.join(CONFIG_DIR, rel);
  const data = await fsp.readFile(file).catch(() => null);
  if (!data) return send(res, 404, 'not found');
  const ext = path.extname(file);
  const versioned = /[?&]v=/.test(req.url);
  res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': rel === 'sw.js' || !versioned ? 'no-cache' : 'public, max-age=31536000, immutable' });
  res.end(req.method === 'HEAD' ? undefined : data);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/' || url.pathname === '/musica') { res.writeHead(302, { location: '/musica/' }); return res.end(); }
    if (url.pathname.startsWith('/musica/api/')) return await api(req, res, url);
    if (!url.pathname.startsWith('/musica/')) return send(res, 404, 'not found');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'no');
    return await serveApp(req, res, url.pathname);
  } catch (e) {
    const code = typeof e.code === 'number' ? e.code : e.code === 'ENOENT' ? 404 : 500;
    if (code === 500) console.error(e);
    if (!res.headersSent) send(res, code, { error: code === 404 ? 'Não encontrado' : e.message });
  }
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`SpotJP em http://127.0.0.1:${PORT}/musica/`);
  console.log(`Músicas em ${MUSIC_DIR} · yt-dlp: ${YTDLP}`);
});
