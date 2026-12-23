// SpotJP: as músicas da pasta do PC (config "musicDir") num app instalável no iPhone/Android (Tela de Início),
// tocando offline. O que a pessoa baixa fica no IndexedDB do celular; o service worker (public/musica/sw.js,
// gerado pelo build.mjs a partir de src/musica-sw.js) guarda o próprio app, então ele abre sem internet / PC desligado.
import { t as T, tr } from './i18n.js';
import './musica.css';

// ---------- helpers ----------
const h = (tag, props, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null && c !== false) el.append(c);
  return el;
};
const fill = (el, ...kids) => { el.replaceChildren(); for (const c of kids.flat()) if (c != null && c !== false) el.append(c); };
const $ = (s) => document.querySelector(s);
const qs = (o) => new URLSearchParams(o).toString();
const fmtDur = (s) => (s && isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00');
const fmtSize = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' KB');
const titleOf = (name) => name.replace(/\s*\[[\w-]{11}\]\.\w+$/, '').replace(/\.\w+$/, '').replace(/_/g, ' ').trim();
const thumbUrl = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const APP = document.title && !document.title.includes('{{') ? document.title : T('Músicas'); // nome do app (config "musicName")
const vibrate = () => { try { navigator.vibrate?.(8); } catch {} };

const ICONS = {
  play: '<path d="M7 4.5v15l13-7.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>',
  next: '<path d="M5 5v14l10-7z" fill="currentColor" stroke="none"/><path d="M19 5v14"/>',
  prev: '<path d="M19 5v14L9 12z" fill="currentColor" stroke="none"/><path d="M5 5v14"/>',
  down: '<path d="M12 4v11m-5-5 5 5 5-5M5 20h14"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  shuffle: '<path d="M16 4h4v4M4 20 20 4M20 16v4h-4M15 15l5 5M4 4l5 5"/>',
  repeat: '<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  note: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
  chev: '<path d="m6 9 6 6 6-6"/>',
  more: '<circle cx="5" cy="12" r="1.6" fill="currentColor"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><circle cx="19" cy="12" r="1.6" fill="currentColor"/>',
};
const icon = (n) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ic'); s.innerHTML = ICONS[n]; return s; };
const ibtn = (n, onclick, label, cls = '') => h('button', { class: 'ib ' + cls, onclick, 'aria-label': label, title: label }, icon(n));

let toastT;
function toast(msg, err) {
  let el = $('.toast'); if (!el) document.body.append(el = h('div', { class: 'toast' }));
  el.textContent = msg; el.classList.toggle('err', !!err); el.classList.add('on');
  clearTimeout(toastT); toastT = setTimeout(() => el.classList.remove('on'), 2600);
}

// ---------- IndexedDB: músicas baixadas ----------
// "songs" = só os dados (nome, título, tamanho), lidos todos ao abrir. "data" = o áudio e a capa (ArrayBuffer), lido
// só na hora de tocar. ArrayBuffer e não Blob: o WebKit recusa Blob no IndexedDB em aba privada.
const DB = {
  db: null,
  open() {
    return this.db ||= new Promise((ok, no) => {
      const r = indexedDB.open('rz-musica', 2);
      r.onupgradeneeded = () => {
        // NUNCA apague store nem registro aqui: é onde ficam as músicas que a pessoa baixou.
        // Versão nova = só cria o que falta (e, se mudar formato, converte sem perder nada).
        const db = r.result, has = (n) => db.objectStoreNames.contains(n);
        if (!has('songs')) db.createObjectStore('songs', { keyPath: 'name' });
        if (!has('data')) db.createObjectStore('data');
        if (!has('meta')) db.createObjectStore('meta');
      };
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  },
  async tx(store, mode, fn) {
    const db = await this.open();
    return new Promise((ok, no) => {
      const t = db.transaction(store, mode), s = t.objectStore(store); let out;
      const r = fn(s); if (r) r.onsuccess = () => { out = r.result; };
      t.oncomplete = () => ok(out); t.onerror = t.onabort = () => no(t.error || new Error('IndexedDB'));
    });
  },
  all() { return this.tx('songs', 'readonly', (s) => s.getAll()); },
  data(name) { return this.tx('data', 'readonly', (s) => s.get(name)); },
  async put(rec, data) { // dados e áudio na mesma transação: nunca fica um sem o outro
    const db = await this.open();
    return new Promise((ok, no) => {
      const t = db.transaction(['songs', 'data'], 'readwrite');
      t.objectStore('data').put(data, rec.name); t.objectStore('songs').put(rec);
      t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error || new Error('IndexedDB'));
    });
  },
  async del(name) {
    const db = await this.open();
    return new Promise((ok, no) => {
      const t = db.transaction(['songs', 'data'], 'readwrite');
      t.objectStore('songs').delete(name); t.objectStore('data').delete(name);
      t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error || new Error('IndexedDB'));
    });
  },
  getMeta(k) { return this.tx('meta', 'readonly', (s) => s.get(k)); },
  setMeta(k, v) { return this.tx('meta', 'readwrite', (s) => s.put(v, k)); },
};

// ---------- estado ----------
const S = {
  remote: [],          // lista do PC [{name,size,mtime,id}]
  local: new Map(),    // name -> {name,title,id,size,mtime,added} (sem o blob; o blob só é lido na hora de tocar)
  online: false,
  filter: 'all',       // all | local
  q: '',
  queue: [], qi: -1,   // fila = nomes
  shuffle: false, repeat: false,
  dl: new Map(),       // name -> 0..1 (baixando no celular)
  dlQueue: [],
  cur: null, url: null,
  kept: [],            // o que o celular tinha baixado, guardado no PC (pra restaurar se o iPhone apagar)
  recs: null, recsAt: 0, recsBusy: false, recsErr: '', // "Pra você": [{seed:{id,title}, items}]
  rel: new Map(),      // id -> recomendadas daquela música (player cheio)
  getting: new Set(),  // ids do YouTube que o PC está baixando
  yt: new Map(),       // 'yt:<id>' -> {name,title,id,channel,duration}: música do YouTube tocando sem estar baixada
};
try { Object.assign(S, JSON.parse(localStorage.getItem('rzm.prefs') || '{}')); } catch {}
const savePrefs = () => localStorage.setItem('rzm.prefs', JSON.stringify({ filter: S.filter, shuffle: S.shuffle, repeat: S.repeat }));

// todas as músicas que dá pra mostrar: as do PC (quando online) + as baixadas (mesmo que o PC não tenha mais)
function songs() {
  const map = new Map();
  for (const r of S.remote) map.set(r.name, { name: r.name, title: titleOf(r.name), id: r.id, size: r.size, mtime: r.mtime });
  for (const l of S.local.values()) if (!map.has(l.name)) map.set(l.name, { ...l, gone: S.online });
  let list = [...map.values()].sort((a, b) => b.mtime - a.mtime);
  if (S.filter === 'local' || !S.online) list = list.filter((s) => S.local.has(s.name));
  else if (S.filter === 'recs') return [];
  if (S.q) { const q = S.q.toLowerCase(); list = list.filter((s) => s.title.toLowerCase().includes(q)); }
  return list;
}
const byName = (n) => S.remote.find((r) => r.name === n) || S.local.get(n) || S.yt.get(n);
const isYT = (n) => typeof n === 'string' && n.startsWith('yt:');
const curId = () => S.cur && byName(S.cur)?.id;

// ---------- rede ----------
async function api(path, body, ms = 0) {
  const ac = new AbortController(), tm = ms && setTimeout(() => ac.abort(), ms); // PC fora do ar: o Tailscale pode demorar muito pra desistir
  const res = await fetch(path, { signal: ac.signal, ...(body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }).finally(() => clearTimeout(tm));
  if (res.status === 401) { showLogin(); throw Object.assign(new Error(T('Faça login')), { login: true }); }
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(tr(d.error) || T('Erro ') + res.status);
  return d;
}
async function refresh() {
  try {
    const { items } = await api('/musica/api/list', null, 8000);
    S.remote = items; S.online = true;
    DB.setMeta('remote', items).catch(() => {});
    S.kept = (await api('/musica/api/kept', null, 8000).catch(() => null))?.names || S.kept;
  } catch (e) {
    if (e?.login) return;
    S.online = false;
  }
  render();
}

// ---------- baixar pro celular ----------
async function download(name) {
  if (S.local.has(name) || S.dl.has(name)) return;
  S.dl.set(name, 0); S.dlQueue.push(name); render();
  if (S.dlQueue.length === 1) pump();
}
async function pump() {
  while (S.dlQueue.length) {
    const name = S.dlQueue[0];
    try { await fetchSong(name); }
    catch (e) { console.error(e); if (!e?.login) toast(T('Não deu pra baixar “{0}”', titleOf(name)), true); }
    S.dlQueue.shift(); S.dl.delete(name); render();
  }
  storageInfo();
}
async function fetchSong(name) {
  const r = byName(name);
  const res = await fetch('/musica/api/file?' + qs({ name }));
  if (res.status === 401) { showLogin(); throw Object.assign(new Error('login'), { login: true }); }
  if (!res.ok) throw new Error(String(res.status));
  const total = Number(res.headers.get('content-length')) || r?.size || 0;
  const type = res.headers.get('content-type') || 'audio/mp4';
  let blob;
  if (res.body && total) { // com progresso
    const rd = res.body.getReader(), parts = []; let got = 0, last = 0;
    for (;;) {
      const { done, value } = await rd.read(); if (done) break;
      parts.push(value); got += value.length;
      if (got - last > total / 50) { last = got; S.dl.set(name, got / total); paintProgress(name); }
    }
    blob = new Blob(parts, { type });
  } else blob = await res.blob();
  let thumb = null;
  if (r?.id) try { const t = await fetch(thumbUrl(r.id), { mode: 'cors' }); if (t.ok) thumb = await t.arrayBuffer(); } catch {}
  const rec = { name, title: titleOf(name), id: r?.id || null, size: blob.size, mtime: r?.mtime || Date.now(), added: Date.now() };
  await DB.put(rec, { audio: await blob.arrayBuffer(), type, thumb });
  S.local.set(name, rec);
  keep(name, true);
}
// avisa o PC o que tem no celular: só soma ou tira uma música, nunca troca a lista inteira (celular vazio não apaga a lista)
function keep(name, on) {
  S.kept = on ? [...new Set([...S.kept, name])] : S.kept.filter((n) => n !== name);
  api('/musica/api/kept', { add: on ? [name] : [], del: on ? [] : [name] }).catch(() => {});
}
const missing = () => S.online ? S.kept.filter((n) => !S.local.has(n) && !S.dl.has(n) && S.remote.some((r) => r.name === n)) : [];
async function removeLocal(name) {
  await DB.del(name); S.local.delete(name); keep(name, false); render(); storageInfo();
}
function downloadAll() {
  const miss = S.remote.filter((r) => !S.local.has(r.name) && !S.dl.has(r.name));
  if (!miss.length) return toast(T('Tudo já está no celular'));
  vibrate(); miss.forEach((r) => download(r.name));
  toast(T('Baixando {0} músicas…', miss.length));
}
async function storageInfo() {
  const el = $('.m-store'); if (!el) return;
  let txt = T('{0} no celular', S.local.size);
  let used = 0; for (const l of S.local.values()) used += l.size || 0;
  if (used) txt += ' · ' + fmtSize(used);
  try { const e = await navigator.storage?.estimate?.(); if (e?.quota) txt += ' · ' + T('livre: {0}', fmtSize(Math.max(0, e.quota - e.usage))); } catch {}
  el.textContent = txt;
}

// ---------- do YouTube pro celular (busca, Pra você, relacionadas) ----------
// o PC baixa o áudio pra pasta dele e o celular já puxa uma cópia
async function getYT(r) {
  if (S.getting.has(r.id)) return;
  if (S.remote.some((x) => x.id === r.id)) return toast(T('Já está nas suas músicas'));
  vibrate(); S.getting.add(r.id); render();
  try {
    await api('/musica/api/get', { id: r.id });
    await refresh();
    const got = S.remote.find((x) => x.id === r.id);
    if (got) download(got.name);
  } catch (e) { if (!e?.login) toast(e.message, true); }
  S.getting.delete(r.id); render();
}
// toca na hora (sem baixar); o ⬇ guarda nas suas músicas. A fila vira a lista a partir da que foi tocada (tipo rádio).
function playYT(items, i) {
  vibrate();
  const names = items.map((r) => {
    const got = S.remote.find((x) => x.id === r.id);
    if (got) return got.name;
    S.yt.set('yt:' + r.id, { name: 'yt:' + r.id, title: r.title, id: r.id, channel: r.channel, duration: r.duration });
    return 'yt:' + r.id;
  });
  S.queue = names; S.qi = i;
  if (S.shuffle) shuffleRest();
  return load(true);
}
function ytRow(r, i, items) {
  const have = S.remote.some((x) => x.id === r.id), busy = S.getting.has(r.id), on = curId() === r.id;
  const sub = busy ? T('Baixando no PC…') : have ? T('✓ nas suas músicas') : [r.channel, r.duration && fmtDur(r.duration)].filter(Boolean).join(' · ');
  return h('div', { class: 'm-row' + (on ? ' on' : ''), onclick: () => playYT(items, i) },
    h('div', { class: 'm-art' }, h('img', { src: thumbUrl(r.id), loading: 'lazy', alt: '' })),
    h('div', { class: 'm-txt' }, h('b', null, r.title), h('small', null, sub)),
    have ? h('span', { class: 'ib m-have' }, icon('check')) : busy ? h('div', { class: 'm-ring spin', style: '--p:.25' })
      : ibtn('down', (e) => { e.stopPropagation(); getYT(r); }, T('Baixar no celular')));
}
async function loadRecs(force) {
  if (S.recsBusy || !S.online || (!force && S.recs && Date.now() - S.recsAt < 10 * 60 * 1000)) return;
  S.recsBusy = true; S.recsErr = ''; renderList();
  try {
    const { groups } = await api('/musica/api/recs?' + qs({ seed: curId() || '' }), null, 90000);
    S.recs = groups; S.recsAt = Date.now();
  } catch (e) { if (!e?.login) S.recsErr = e.message; }
  S.recsBusy = false; renderList();
}
function renderRecs() {
  const q = S.q.toLowerCase(), match = (r) => !q || r.title.toLowerCase().includes(q);
  if (!S.recs) {
    fill(els.list, h('div', { class: 'm-empty' }, S.recsErr ? T('Não deu pra carregar as recomendadas.') + ' ' + S.recsErr : T('Buscando recomendadas…')));
    return;
  }
  const groups = S.recs.map((g) => ({ ...g, items: g.items.filter(match) })).filter((g) => g.items.length);
  if (!groups.length) return fill(els.list, h('div', { class: 'm-empty' }, S.q ? T('Nada com “{0}”.', S.q) : T('Sem recomendadas ainda. Baixe algumas músicas e eu acho parecidas.')));
  fill(els.list, h('p', { class: 'm-hint' }, T('Toque pra ouvir na hora. O ⬇ guarda nas suas músicas e no celular.')),
    groups.flatMap((g) => [
      h('div', { class: 'm-sec' }, g.seed.title ? [h('small', null, T('Porque você ouviu')), h('b', null, g.seed.title)] : h('b', null, T('Parecidas com a que está tocando'))),
      ...g.items.map((r, i) => ytRow(r, i, g.items)),
    ]),
    h('button', { class: 'm-more', onclick: () => { S.recs = null; loadRecs(true); } }, T('Atualizar recomendadas')));
}

// ---------- player ----------
const audio = h('audio', { preload: 'auto', playsinline: true });
audio.setAttribute('playsinline', ''); audio.setAttribute('webkit-playsinline', '');
const artUrls = new Map(); // name -> objectURL da capa

async function artFor(name) {
  if (artUrls.has(name)) return artUrls.get(name);
  const d = S.local.has(name) ? await DB.data(name).catch(() => null) : null;
  let u = null;
  if (d?.thumb) u = URL.createObjectURL(new Blob([d.thumb], { type: 'image/jpeg' }));
  else { const r = byName(name); if (r?.id && S.online) u = thumbUrl(r.id); }
  if (u) artUrls.set(name, u);
  return u;
}

async function playAt(list, i) {
  vibrate();
  S.queue = list.map((s) => s.name); S.qi = i;
  if (S.shuffle) shuffleRest();
  await load(true);
}
function shuffleRest() { // embaralha o que vem depois da atual
  const rest = S.queue.slice(S.qi + 1);
  for (let i = rest.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [rest[i], rest[j]] = [rest[j], rest[i]]; }
  S.queue = [...S.queue.slice(0, S.qi + 1), ...rest];
}
let skips = 0;
async function load(autoplay) {
  let name = S.queue[S.qi]; if (!name) return;
  if (isYT(name)) { const got = S.remote.find((x) => x.id === name.slice(3)); if (got) name = S.queue[S.qi] = got.name; } // já baixou
  S.cur = name;
  const d = S.local.has(name) ? await DB.data(name).catch(() => null) : null;
  if (S.url) { URL.revokeObjectURL(S.url); S.url = null; }
  if (d?.audio) audio.src = S.url = URL.createObjectURL(new Blob([d.audio], { type: d.type || 'audio/mp4' }));
  else if (S.online && isYT(name)) audio.src = '/musica/api/stream?' + qs({ id: name.slice(3) });
  else if (S.online) audio.src = '/musica/api/file?' + qs({ name });
  else { toast(T('Essa não está no celular'), true); if (++skips > S.queue.length) { skips = 0; return render(); } return next(); }
  skips = 0;
  { // o PC já baixa as próximas da fila que não estão nas suas músicas, pra entrarem sem espera
    const nx = S.queue.slice(S.qi + 1, S.qi + 3).filter(isYT).map((n) => n.slice(3));
    if (S.online && nx.length) api('/musica/api/prefetch', { ids: nx }).catch(() => {});
  }
  render();
  if (autoplay) await audio.play().catch(() => {});
  const info = byName(name), art = await artFor(name);
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: info ? (info.title || titleOf(name)) : titleOf(name), artist: APP,
      artwork: art ? [{ src: art, sizes: '320x180', type: 'image/jpeg' }] : [{ src: '/musica/icon-512.png?v=2', sizes: '512x512', type: 'image/png' }],
    });
  } catch {}
  localStorage.setItem('rzm.last', JSON.stringify({ queue: S.queue, qi: S.qi, yt: S.queue.filter(isYT).map((n) => S.yt.get(n)).filter(Boolean) }));
}
function next(fromEnd) {
  if (fromEnd && S.repeat === 'one') { audio.currentTime = 0; audio.play(); return; }
  if (S.qi + 1 < S.queue.length) { S.qi++; return load(true); }
  if (S.repeat || !fromEnd) { if (S.shuffle) { S.qi = -1; shuffleRest(); } S.qi = 0; return load(true); }
  render();
}
function prev() {
  if (audio.currentTime > 4 || S.qi <= 0) { audio.currentTime = 0; return; }
  S.qi--; load(true);
}
const toggle = () => { if (!audio.src) { const l = songs(); if (l.length) playAt(l, 0); return; } audio.paused ? audio.play() : audio.pause(); };
audio.addEventListener('ended', () => next(true));
audio.addEventListener('error', () => { if (S.cur && !S.local.has(S.cur)) toast(isYT(S.cur) ? T('Não deu pra tocar essa música') : T('Não deu pra tocar. O PC está ligado?'), true); });
{
  const ms = navigator.mediaSession;
  if (ms) {
    const set = (k, f) => { try { ms.setActionHandler(k, f); } catch {} };
    set('play', () => audio.play()); set('pause', () => audio.pause());
    set('nexttrack', () => next()); set('previoustrack', () => prev());
    set('seekto', (d) => { audio.currentTime = d.seekTime; });
  }
}

// ---------- tela ----------
let els = {};
function mount() {
  const app = $('#app');
  app.replaceChildren(); window.__rzm = true;
  els.search = h('input', { class: 'm-q', type: 'search', placeholder: T('Procurar nas suas músicas'), autocapitalize: 'off', autocorrect: 'off', enterkeyhint: 'search',
    oninput: () => { S.q = els.search.value.trim(); renderList(); } });
  els.segAll = h('button', { class: 'seg', onclick: () => { S.filter = 'all'; savePrefs(); render(); } }, T('Todas'));
  els.segLocal = h('button', { class: 'seg', onclick: () => { S.filter = 'local'; savePrefs(); render(); } }, T('No celular'));
  els.segRecs = h('button', { class: 'seg', onclick: () => { S.filter = 'recs'; savePrefs(); render(); loadRecs(); scrollTo(0, 0); } }, T('Pra você'));
  els.status = h('div', { class: 'm-status' });
  els.list = h('div', { class: 'm-list' });
  els.top = h('header', { class: 'm-top' },
    h('div', { class: 'm-title' }, h('h1', null, APP), els.status,
      ibtn('search', () => YT.open(), T('Buscar no YouTube'), 'm-yt'),
      ibtn('down', downloadAll, T('Baixar todas no celular'), 'm-all')),
    els.search,
    h('div', { class: 'm-segs' }, els.segAll, els.segLocal, els.segRecs, h('span', { class: 'm-store' })));

  // mini player + player cheio
  els.mini = h('div', { class: 'm-mini hidden', onclick: (e) => { if (!e.target.closest('button')) Full.open(); } });
  els.prog = h('div', { class: 'm-miniprog' });
  app.append(els.top, els.list, els.mini, audio);
  Full.build(); app.append(Full.el);

  for (const ev of ['play', 'pause', 'timeupdate', 'loadedmetadata', 'durationchange']) audio.addEventListener(ev, paintTime);
  // carregando (música do YouTube que o PC ainda está pegando): o botão de tocar pulsa
  const busy = (on) => document.body.classList.toggle('m-loading', on);
  // só pulsa se a pessoa mandou tocar: o iPhone não pré-carrega, então a última música restaurada (pausada)
  // nunca chega no "canplay" e o botão ficava piscando sem parar
  audio.addEventListener('loadstart', () => busy(!audio.paused));
  audio.addEventListener('waiting', () => busy(true));
  for (const ev of ['canplay', 'playing', 'pause', 'error', 'emptied', 'loadedmetadata']) audio.addEventListener(ev, () => busy(false));
  audio.addEventListener('suspend', () => { if (audio.paused) busy(false); });
}
function render() {
  if (!els.list) return;
  els.segAll.classList.toggle('on', S.filter === 'all' && S.online);
  els.segLocal.classList.toggle('on', S.filter === 'local' || !S.online);
  els.segRecs.classList.toggle('on', S.filter === 'recs' && S.online);
  els.segAll.disabled = els.segRecs.disabled = !S.online;
  $('.m-all').classList.toggle('hidden', !S.online);
  $('.m-yt').classList.toggle('hidden', !S.online);
  els.status.textContent = S.online ? '' : T('offline');
  els.status.classList.toggle('off', !S.online);
  renderList(); renderMini(); Full.paint(); YT.paint?.(); storageInfo();
}
function renderList() {
  if (S.filter === 'recs' && S.online) return renderRecs();
  const list = songs();
  const miss = missing();
  const banner = miss.length > 0 && h('div', { class: 'm-restore' },
    h('div', null, h('b', null, T('{0} músicas sumiram do celular', miss.length)), h('small', null, T('O iPhone apagou o que estava guardado. O PC lembra quais eram.'))),
    h('button', { class: 'm-btn', onclick: () => { vibrate(); miss.forEach(download); } }, T('Restaurar')));
  if (!list.length) {
    const msg = !S.online && !S.local.size ? T('Sem conexão com o PC e nada baixado ainda. Quando estiver na rede, toque em ⬇ pra deixar as músicas no celular.')
      : S.q ? T('Nada com “{0}”.', S.q)
      : S.filter === 'local' ? T('Nenhuma música no celular ainda. Toque em ⬇ numa música (ou no ⬇ do topo pra baixar todas).')
      : T('Nenhuma música na pasta do PC. Toque na lupa pra buscar no YouTube.');
    fill(els.list, banner, h('div', { class: 'm-empty' }, msg));
    return;
  }
  fill(els.list, banner, list.map((s, i) => row(s, () => playAt(list, i))));
}
function row(s, onplay) {
  const on = S.cur === s.name, local = S.local.has(s.name), p = S.dl.get(s.name);
  const art = h('div', { class: 'm-art' }, icon('note'));
  if (s.id && S.online && !local) art.append(h('img', { src: thumbUrl(s.id), loading: 'lazy', alt: '' }));
  else if (local) artFor(s.name).then((u) => u && art.append(h('img', { src: u, alt: '' })));
  const act = p != null ? h('div', { class: 'm-ring', 'data-dl': s.name, style: `--p:${p}` })
    : local ? h('button', { class: 'ib m-have', onclick: (e) => { e.stopPropagation(); askRemove(s); }, 'aria-label': T('No celular') }, icon('check'))
    : ibtn('down', (e) => { e.stopPropagation(); vibrate(); download(s.name); }, T('Baixar no celular'));
  return h('div', { class: 'm-row' + (on ? ' on' : ''), onclick: onplay },
    art, h('div', { class: 'm-txt' }, h('b', null, s.title), h('small', null, [s.size && fmtSize(s.size), s.gone && T('só no celular')].filter(Boolean).join(' · '))), act);
}
function paintProgress(name) {
  const el = document.querySelector(`.m-ring[data-dl="${CSS.escape(name)}"]`);
  if (el) el.style.setProperty('--p', S.dl.get(name) || 0);
}
function askRemove(s) {
  Sheet.open(s.title, [
    [T('Tirar do celular'), () => removeLocal(s.name), true],
  ], T('A música continua no PC. Só some daqui do celular (e para de tocar offline).'));
}
function renderMini() {
  const s = S.cur && byName(S.cur);
  els.mini.classList.toggle('hidden', !S.cur);
  document.body.classList.toggle('has-mini', !!S.cur);
  if (!s) return;
  els.miniPP = ibtn(audio.paused ? 'play' : 'pause', toggle, T('Tocar/pausar'));
  const art = h('div', { class: 'm-art sm' }, icon('note'));
  artFor(S.cur).then((u) => u && art.append(h('img', { src: u, alt: '' })));
  fill(els.mini, els.prog, art, h('div', { class: 'm-txt' }, h('b', null, s.title || titleOf(s.name))), els.miniPP, ibtn('next', () => next(), T('Próxima')));
}
function paintTime() {
  const d = audio.duration, c = audio.currentTime;
  if (els.miniPP) fill(els.miniPP, icon(audio.paused ? 'play' : 'pause'));
  els.prog.style.width = d ? (c / d) * 100 + '%' : '0';
  Full.time();
  try { if (d && isFinite(d)) navigator.mediaSession.setPositionState({ duration: d, position: Math.min(c, d), playbackRate: 1 }); } catch {}
}

// player em tela cheia
const Full = {
  el: null,
  build() {
    this.art = h('div', { class: 'f-art' });
    this.title = h('h2');
    this.save = h('button', { class: 'f-save', onclick: () => { const s = byName(S.cur); if (s?.id) getYT(s); } });
    this.seek = h('input', { type: 'range', class: 'f-seek', min: 0, max: 1000, value: 0, oninput: () => { if (audio.duration) audio.currentTime = (this.seek.value / 1000) * audio.duration; } });
    this.t1 = h('span'); this.t2 = h('span');
    this.pp = h('button', { class: 'f-pp', onclick: toggle, 'aria-label': T('Tocar/pausar') });
    this.sh = ibtn('shuffle', () => { S.shuffle = !S.shuffle; if (S.shuffle) shuffleRest(); savePrefs(); this.paint(); }, T('Aleatório'));
    this.rp = h('button', { class: 'ib f-rp', onclick: () => { S.repeat = !S.repeat ? 'all' : S.repeat === 'all' ? 'one' : false; savePrefs(); this.paint(); }, 'aria-label': T('Repetir') }, icon('repeat'));
    this.upnext = h('div', { class: 'f-next' });
    this.rel = h('div', { class: 'f-rel' });
    this.el = h('div', { class: 'm-full' },
      h('div', { class: 'f-bar' }, ibtn('chev', () => this.close(), T('Fechar'))),
      this.art, this.title, this.save,
      h('div', { class: 'f-seekw' }, this.seek, h('div', { class: 'f-times' }, this.t1, this.t2)),
      h('div', { class: 'f-ctl' }, this.sh, ibtn('prev', prev, T('Anterior'), 'big'), this.pp, ibtn('next', () => next(), T('Próxima'), 'big'), this.rp),
      this.upnext, this.rel);
    // arrastar pra baixo fecha
    let y0 = null;
    this.el.addEventListener('touchstart', (e) => { y0 = e.target.closest('.f-seekw, .f-next, .f-rel') ? null : e.touches[0].clientY; }, { passive: true });
    this.el.addEventListener('touchend', (e) => { if (y0 != null && e.changedTouches[0].clientY - y0 > 90) this.close(); y0 = null; });
  },
  open() { this.el.classList.add('on'); this.paint(); },
  close() { this.el.classList.remove('on'); },
  paint() {
    if (!this.el) return;
    const s = S.cur && byName(S.cur);
    this.title.textContent = s ? s.title || titleOf(s.name) : '';
    const yt = isYT(S.cur), busy = yt && S.getting.has(s?.id);
    this.save.classList.toggle('hidden', !yt || !S.online);
    fill(this.save, icon('down'), busy ? T('Baixando no PC…') : T('Baixar nas minhas músicas'));
    this.save.disabled = !!busy;
    const name = S.cur;
    fill(this.art, icon('note'));
    if (name) artFor(name).then((u) => { if (u && S.cur === name) this.art.append(h('img', { src: u, alt: '' })); });
    fill(this.pp, icon(audio.paused ? 'play' : 'pause'));
    this.sh.classList.toggle('on', S.shuffle);
    this.rp.classList.toggle('on', !!S.repeat);
    this.rp.classList.toggle('one', S.repeat === 'one');
    const nx = S.queue.slice(S.qi + 1, S.qi + 6).map(byName).filter(Boolean);
    fill(this.upnext, nx.length && h('div', { class: 'f-nexth' }, T('A seguir')),
      nx.map((x, k) => h('button', { class: 'f-nexti', onclick: () => { S.qi = S.qi + 1 + k; load(true); } }, x.title || titleOf(x.name))));
    this.related(s);
    this.time();
  },
  // "Relacionadas": o Mix do YouTube da música que está tocando (só com o PC no ar)
  related(s) {
    const id = s?.id;
    if (!id || !S.online || !this.el.classList.contains('on')) return fill(this.rel);
    const got = S.rel.get(id);
    if (!got) {
      S.rel.set(id, 'busy');
      api('/musica/api/related?' + qs({ id }), null, 60000).then((d) => S.rel.set(id, d.items.slice(0, 15)), () => S.rel.delete(id)).finally(() => { if (S.cur === s.name) this.paint(); });
    }
    const list = Array.isArray(got) ? got : null;
    fill(this.rel, h('div', { class: 'f-nexth' }, T('Relacionadas')),
      list ? list.map((r, i) => ytRow(r, i, list)) : h('div', { class: 'm-hint f-relw' }, T('Buscando recomendadas…')));
  },
  time() {
    if (!this.el?.classList.contains('on')) return;
    const d = audio.duration, c = audio.currentTime;
    fill(this.pp, icon(audio.paused ? 'play' : 'pause'));
    if (d && document.activeElement !== this.seek) this.seek.value = Math.round((c / d) * 1000);
    this.t1.textContent = fmtDur(c); this.t2.textContent = d && isFinite(d) ? '-' + fmtDur(d - c) : '';
  },
};

// folha de ações (embaixo)
const Sheet = {
  open(title, actions, hint) {
    const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) bg.remove(); } },
      h('div', { class: 'sheet' }, h('b', { class: 'sheet-t' }, title), hint && h('p', { class: 'sheet-h' }, hint),
        actions.map(([label, fn, danger]) => h('button', { class: 'sheet-a' + (danger ? ' danger' : ''), onclick: () => { bg.remove(); fn(); } }, label)),
        h('button', { class: 'sheet-a cancel', onclick: () => bg.remove() }, T('Cancelar'))));
    document.body.append(bg);
  },
};

// buscar no YouTube: o PC baixa o áudio pra pasta dele e o celular já puxa uma cópia
const YT = {
  paint: null,
  open() {
    const input = h('input', { class: 'm-q', type: 'search', placeholder: T('Nome da música ou artista'), enterkeyhint: 'search', autocapitalize: 'off', autocorrect: 'off' });
    const list = h('div', { class: 'm-list' });
    const go = async () => {
      const q = input.value.trim(); if (!q) return; input.blur();
      fill(list, h('div', { class: 'm-empty' }, T('Buscando…')));
      try {
        const { items } = await api('/musica/api/search?' + qs({ q }));
        YT.items = items; YT.paint = () => list.isConnected && fill(list, YT.items.length ? YT.items.map((r, i) => ytRow(r, i, YT.items)) : h('div', { class: 'm-empty' }, T('Nada encontrado.')));
        YT.paint();
      } catch (e) { fill(list, h('div', { class: 'm-empty' }, e.message)); }
    };
    const el = h('div', { class: 'm-yt-panel' },
      h('div', { class: 'f-bar' }, h('b', null, T('Buscar no YouTube')), ibtn('x', () => { el.remove(); YT.paint = null; }, T('Fechar'))),
      h('form', { class: 'm-ytf', onsubmit: (e) => { e.preventDefault(); go(); } }, input),
      h('p', { class: 'm-hint' }, T('Toque pra ouvir na hora. O ⬇ guarda nas suas músicas e no celular.')),
      list);
    document.body.append(el);
    setTimeout(() => input.focus(), 50);
  },
};

// ---------- login ----------
function showLogin() {
  if ($('.m-login')) return;
  const input = h('input', { type: 'password', class: 'm-q', placeholder: T('Senha'), autocomplete: 'current-password' });
  const err = h('div', { class: 'm-err' });
  const form = h('form', { class: 'm-login', onsubmit: async (e) => {
    e.preventDefault(); err.textContent = '';
    try {
      const r = await fetch('/musica/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: input.value }) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(tr(d.error) || T('Erro ') + r.status);
      form.remove(); refresh();
    } catch (x) { err.textContent = x.message; }
  } }, h('img', { class: 'm-logo', src: '/musica/icon-192.png?v=2', alt: '' }), h('h1', null, APP), h('p', null, T('Entre com a sua senha.')), input, h('button', { class: 'm-btn', type: 'submit' }, T('Entrar')), err);
  document.body.append(form);
  setTimeout(() => input.focus(), 50);
}

// ---------- boot ----------
async function boot() {
  mount();
  try {
    const all = await DB.all();
    for (const rec of all) S.local.set(rec.name, rec);
    S.remote = (await DB.getMeta('remote').catch(() => null)) || [];
  } catch (e) { toast(T('O celular não deixou guardar músicas aqui'), true); }
  render();
  try { const l = JSON.parse(localStorage.getItem('rzm.last') || 'null'); (l?.yt || []).forEach((x) => x?.name && S.yt.set(x.name, x)); if (l?.queue?.length) { S.queue = l.queue; S.qi = Math.min(l.qi, l.queue.length - 1); S.cur = S.queue[S.qi]; } } catch {}
  refresh().then(() => { if (S.cur && byName(S.cur)) load(false); else S.cur = null; render(); if (S.filter === 'recs') loadRecs(); });
  // pede pro iOS não apagar as músicas quando faltar espaço
  try { navigator.storage?.persist?.(); } catch {}
  addEventListener('online', refresh);
  addEventListener('offline', () => { S.online = false; render(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  // versão nova do app: o iPhone deixa o app aberto dias sem recarregar. Confere ao voltar pro app e, quando a versão
  // nova assume, recarrega (só com a música parada, pra não cortar o que está tocando). As músicas do celular não mudam.
  if ('serviceWorker' in navigator) {
    const had = !!navigator.serviceWorker.controller;
    let pending = false;
    const reload = () => { if (pending && audio.paused) location.reload(); };
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { pending = true; reload(); } });
    audio.addEventListener('pause', () => setTimeout(reload, 400));
    navigator.serviceWorker.register('/musica/sw.js', { scope: '/musica/' }).then((reg) => {
      document.addEventListener('visibilitychange', () => { if (!document.hidden) { reg.update().catch(() => {}); reload(); } });
    }).catch(() => {});
  }
}
boot();
