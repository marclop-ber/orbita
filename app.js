// Órbita — tu música en 3D. (Antes «Sonora»: la base de datos conserva ese nombre para no perder tu biblioteca.)
// Tu música y tus videos se guardan en tu navegador (IndexedDB). Sin servidor, sin cuentas, sin anuncios.
//
// Segundo plano: el sonido SIEMPRE sale del <audio>. El <video> es solo imagen (silenciado) y se
// sincroniza con el audio. Así la música sigue sonando con la pantalla apagada o en otra pestaña/app,
// aunque el sistema pause los videos en segundo plano.

/* =========================================================
   Utilidades
   ========================================================= */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = encodeURIComponent;
const norm = (s) => String(s || '').toLocaleLowerCase('es').normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const coll = new Intl.Collator('es', { sensitivity: 'base', numeric: true });
const icon = (n, cls = '') => `<svg class="i ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
const hashStr = (s) => { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const isMobile = () => matchMedia('(max-width: 760px)').matches;
const uid = (p = 'p') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function fmt(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  sec = Math.floor(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = String(sec % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}
function fmtLong(sec) {
  const m = Math.round((sec || 0) / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const safeName = (s) => String(s).replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'playlist';

/* =========================================================
   Base de datos local (IndexedDB)
   ========================================================= */
let dbPromise;
function db() {
  return (dbPromise ||= new Promise((res, rej) => {
    const r = indexedDB.open('sonora', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('tracks', { keyPath: 'id' });
      r.result.createObjectStore('art', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
}
async function idb(store, mode, fn) {
  const d = await db();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const req = fn(t.objectStore(store));
    t.oncomplete = () => res(req?.result);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
  });
}
const getAll = (store) => idb(store, 'readonly', (s) => s.getAll());
// cada cambio local también avisa a la sincronización (si está encendida)
const put = (store, v) => { syncLocalPut(store, v); return idb(store, 'readwrite', (s) => s.put(v)); };
const del = (store, k) => { syncLocalDel(store, k); return idb(store, 'readwrite', (s) => s.delete(k)); };
const clearStore = (store) => idb(store, 'readwrite', (s) => s.clear());

/* =========================================================
   Estado
   ========================================================= */
const audio = $('#audio');
const video = $('#video');
const view = $('#view');
video.muted = true;
video.defaultMuted = true;

const S = {
  tracks: new Map(), artUrls: new Map(),
  queue: [], origQueue: null, qi: -1,
  shuffle: false, repeat: 'off', videoMode: true,
  favorites: new Set(), playlists: [], recent: [],
  sort: 'title',
  viewList: [], viewCtx: {}, route: null, param: null,
};
let LIB = null;
const dirty = () => { LIB = null; };

const KEY = 'sonora:v1';
function loadState() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    S.favorites = new Set(s.favorites || []);
    S.playlists = (s.playlists || []).map((p) => ({ missing: [], ...p }));
    S.recent = s.recent || [];
    S.history = Array.isArray(s.history) ? s.history : [];
    if (s.listening?.sec >= 20) S.history.push({ id: s.listening.id, at: s.listening.at || Date.now(), s: Math.round(s.listening.sec) });
    S.shuffle = !!s.shuffle;
    S.repeat = s.repeat || 'off';
    S.videoMode = s.videoMode ?? true;
    S.lyricsMode = !!s.lyricsMode;
    S.npStyle = s.npStyle || 'vinyl';
    // artistas que eliminaste (sus canciones se quedan «sueltas») y canciones sueltas que ya conoces
    S.removedArtists = new Map(Object.entries(s.removedArtists || {}));
    S.looseIds = new Set(s.looseIds || []);
    S.migrateLoose = !s.removedArtists && S.looseIds.size > 0;
    S.oldHiddenArtists = s.hiddenArtists || [];
    S.hiddenAlbums = new Set(s.hiddenAlbums || []);
    S.sort = s.sort || 'title';
    S.queue = s.queue || [];
    S.origQueue = s.origQueue || null;
    S.qi = s.qi ?? -1;
    audio.volume = s.volume ?? 1;
    audio.muted = !!s.muted;
    return s;
  } catch { return {}; }
}
let saveTimer;
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 250); }
function saveNow() {
  try {
    localStorage.setItem(KEY, JSON.stringify({
      favorites: [...S.favorites], playlists: S.playlists, recent: S.recent,
      shuffle: S.shuffle, repeat: S.repeat, videoMode: S.videoMode, lyricsMode: !!S.lyricsMode, npStyle: S.npStyle, sort: S.sort,
      queue: S.queue, origQueue: S.origQueue, qi: S.qi,
      looseIds: [...(S.looseIds || [])], removedArtists: Object.fromEntries(S.removedArtists || []), hiddenAlbums: [...(S.hiddenAlbums || [])],
      volume: baseVolume(), muted: audio.muted, time: audio.currentTime || 0,
      history: S.history || [], listening: LIS && LIS.sec >= 20 ? { id: LIS.id, at: LIS.at, sec: LIS.sec } : null,
    }));
  } catch { /* almacenamiento lleno o privado */ }
}
addEventListener('pagehide', saveNow);

/* =========================================================
   Biblioteca derivada
   ========================================================= */
// «KATSEYE feat. X» y «KATSEYE (ft. X)» se guardan con KATSEYE
const primaryArtist = (s) => String(s || '').replace(/\s*[([]?\s*\b(feat\.?|ft\.?|featuring)\s.*$/i, '').trim() || String(s || '');
const albumKey = (t) => norm(primaryArtist(t.albumArtist || t.artist)) + '\u0001' + norm(t.album);
const artistKey = (t) => norm(primaryArtist(t.albumArtist || t.artist));
const videoSrcOf = (t) => t?.videoBlob || (t?.isVideo ? (t.blob || t.url) : null) || t?.videoUrl || null;
const hasVideo = (t) => !!videoSrcOf(t);

function lib() {
  if (LIB) return LIB;
  const albums = new Map(), artists = new Map(), loose = [];
  const add = (t) => {
    const name = primaryArtist(t.albumArtist || t.artist);
    const k = albumKey(t);
    let a = albums.get(k);
    if (!a) albums.set(k, a = { key: k, title: t.album, artist: name, artistKey: artistKey(t), year: t.year, tracks: [], artId: null, addedAt: 0 });
    a.tracks.push(t);
    if (!a.artId && t.artId && S.artUrls.has(t.artId)) a.artId = t.artId;
    if (!a.year && t.year) a.year = t.year;
    a.addedAt = Math.max(a.addedAt, t.addedAt || 0);
    const ak = artistKey(t);
    let ar = artists.get(ak);
    if (!ar) artists.set(ak, ar = { key: ak, name, albums: new Set(), tracks: [] });
    ar.albums.add(k);
    ar.tracks.push(t);
  };
  // las canciones de un artista que eliminaste no forman artista ni disco: quedan sueltas
  for (const t of S.tracks.values()) { if (S.removedArtists?.has(artistKey(t))) loose.push(t); else add(t); }
  for (const a of albums.values()) {
    a.tracks.sort((x, y) => (x.disc || 1) - (y.disc || 1) || (x.track || 0) - (y.track || 0) || coll.compare(x.title, y.title));
  }
  return (LIB = { albums, artists });
}
// Discos que ocultaste: sus canciones siguen en Canciones, Videos y tus listas
const artistShown = (k) => lib().artists.has(k);
const albumShown = (a) => !S.hiddenAlbums?.has(a.key) && artistShown(a.artistKey);
const shownArtists = () => [...lib().artists.values()].filter((ar) => artistShown(ar.key));
const shownAlbums = () => [...lib().albums.values()].filter(albumShown);
function artOf(t) {
  if (!t) return null;
  if (t.artId && S.artUrls.has(t.artId)) return S.artUrls.get(t.artId);
  if (/^(Sin álbum|Videos musicales)$/.test(t.album)) return null;
  const a = lib().albums.get(albumKey(t));
  return a?.artId ? S.artUrls.get(a.artId) : null;
}
function artHTML(url, seed, cls = '') {
  return url
    ? `<img class="art ${cls}" src="${esc(url)}" alt="" loading="lazy" decoding="async">`
    : `<div class="art ph ${cls}" style="--h:${[48, 330, 236, 162, 22, 268][hashStr(seed) % 6]}" data-l="${esc((String(seed).trim()[0] || '♪').toUpperCase())}"></div>`;
}
const videoIds = () => [...S.tracks.values()].filter(hasVideo).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0) || coll.compare(a.title, b.title)).map((t) => t.id);

/* =========================================================
   Etiquetas (ID3, MP4/M4A/MOV, FLAC)
   ========================================================= */
const dec = (label) => new TextDecoder(label);
const bytes = async (file, a, b) => new Uint8Array(await file.slice(a, b).arrayBuffer());

async function readTags(file) {
  const head = await bytes(file, 0, 12);
  const sig = String.fromCharCode(...head.subarray(0, 4));
  if (sig.startsWith('ID3')) return readID3(file, head);
  if (sig === 'fLaC') return readFLAC(file);
  if (String.fromCharCode(...head.subarray(4, 8)) === 'ftyp') return readMP4(file);
  return /\.mp3$/i.test(file.name) ? readID3v1(file) : {};
}
function id3Text(b, e) {
  let s;
  if (e === 0) s = dec('iso-8859-1').decode(b);
  else if (e === 1) {
    if (b[0] === 0xfe && b[1] === 0xff) s = dec('utf-16be').decode(b.subarray(2));
    else if (b[0] === 0xff && b[1] === 0xfe) s = dec('utf-16le').decode(b.subarray(2));
    else s = dec('utf-16le').decode(b);
  } else if (e === 2) s = dec('utf-16be').decode(b);
  else s = dec('utf-8').decode(b);
  return s.replace(/^﻿/, '').split('\0')[0].trim();
}
const ID3MAP = {
  TIT2: 'title', TT2: 'title', TPE1: 'artist', TP1: 'artist', TALB: 'album', TAL: 'album',
  TPE2: 'albumArtist', TP2: 'albumArtist', TYER: 'year', TYE: 'year', TDRC: 'year',
  TRCK: 'track', TRK: 'track', TPOS: 'disc', TPA: 'disc', TCON: 'genre', TCO: 'genre',
};
async function readID3(file, head) {
  const ver = head[3], flags = head[5];
  const size = (head[6] << 21) | (head[7] << 14) | (head[8] << 7) | head[9];
  const buf = await bytes(file, 10, 10 + size);
  const out = {}, pics = [];
  let p = 0;
  if (flags & 0x40) p = ver === 4 ? ((buf[0] << 21) | (buf[1] << 14) | (buf[2] << 7) | buf[3]) : (((buf[0] << 24) | (buf[1] << 16) | (buf[2] << 8) | buf[3]) + 4);
  const idLen = ver === 2 ? 3 : 4, hdr = ver === 2 ? 6 : 10;
  while (p + hdr <= buf.length) {
    const id = String.fromCharCode(...buf.subarray(p, p + idLen));
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let sz;
    if (ver === 2) sz = (buf[p + 3] << 16) | (buf[p + 4] << 8) | buf[p + 5];
    else if (ver === 4) sz = (buf[p + 4] << 21) | (buf[p + 5] << 14) | (buf[p + 6] << 7) | buf[p + 7];
    else sz = ((buf[p + 4] << 24) | (buf[p + 5] << 16) | (buf[p + 6] << 8) | buf[p + 7]) >>> 0;
    const data = buf.subarray(p + hdr, p + hdr + sz);
    p += hdr + sz;
    if (!sz) continue;
    const field = ID3MAP[id];
    if (field && !out[field]) {
      const v = id3Text(data.subarray(1), data[0]);
      if (field === 'track' || field === 'disc') out[field] = parseInt(v) || 0;
      else if (field === 'year') out.year = v.slice(0, 4);
      else out[field] = v;
    } else if ((id === 'USLT' || id === 'ULT') && !out.lyrics && data.length > 5) {
      const e = data[0];
      let q = 4;
      if (e === 1 || e === 2) { while (q + 1 < data.length && !(data[q] === 0 && data[q + 1] === 0)) q += 2; q += 2; }
      else { while (q < data.length && data[q] !== 0) q++; q++; }
      const b = data.subarray(q);
      const s = e === 0 ? dec('iso-8859-1').decode(b) : e === 1 ? (b[0] === 0xfe ? dec('utf-16be').decode(b.subarray(2)) : dec('utf-16le').decode(b[0] === 0xff ? b.subarray(2) : b)) : e === 2 ? dec('utf-16be').decode(b) : dec('utf-8').decode(b);
      out.lyrics = s.replace(/^\uFEFF/, '').replace(/\0+$/, '').trim();
    } else if (id === 'APIC' || id === 'PIC') {
      try { pics.push(parseID3Pic(data, id === 'PIC')); } catch { /* imagen corrupta */ }
    }
  }
  const pic = pics.find((x) => x.type === 3) || pics[0];
  if (pic) out.picture = pic.blob;
  if (!out.title) Object.assign(out, { ...(await readID3v1(file)), ...out });
  return out;
}
function parseID3Pic(d, v22) {
  const e = d[0];
  let p = 1, mime;
  if (v22) {
    mime = String.fromCharCode(d[1], d[2], d[3]).toLowerCase() === 'png' ? 'image/png' : 'image/jpeg';
    p = 4;
  } else {
    let q = p;
    while (q < d.length && d[q] !== 0) q++;
    mime = String.fromCharCode(...d.subarray(p, q)).toLowerCase() || 'image/jpeg';
    if (!mime.includes('/')) mime = 'image/' + (mime === 'jpg' ? 'jpeg' : mime);
    p = q + 1;
  }
  const type = d[p++];
  if (e === 1 || e === 2) { while (p + 1 < d.length && !(d[p] === 0 && d[p + 1] === 0)) p += 2; p += 2; }
  else { while (p < d.length && d[p] !== 0) p++; p++; }
  return { type, blob: new Blob([d.slice(p)], { type: mime }) };
}
async function readID3v1(file) {
  if (file.size < 128) return {};
  const b = await bytes(file, file.size - 128, file.size);
  if (b[0] !== 0x54 || b[1] !== 0x41 || b[2] !== 0x47) return {};
  const t = (a, z) => dec('iso-8859-1').decode(b.subarray(a, z)).split('\0')[0].trim();
  return { title: t(3, 33), artist: t(33, 63), album: t(63, 93), year: t(93, 97), track: b[125] === 0 ? b[126] : 0 };
}
async function readFLAC(file) {
  const out = {};
  let off = 4;
  const map = { TITLE: 'title', ARTIST: 'artist', ALBUM: 'album', ALBUMARTIST: 'albumArtist', 'ALBUM ARTIST': 'albumArtist', DATE: 'year', YEAR: 'year', TRACKNUMBER: 'track', DISCNUMBER: 'disc', LYRICS: 'lyrics', UNSYNCEDLYRICS: 'lyrics', GENRE: 'genre' };
  for (let n = 0; n < 128; n++) {
    const h = await bytes(file, off, off + 4);
    if (h.length < 4) break;
    const last = h[0] & 0x80, type = h[0] & 0x7f, len = (h[1] << 16) | (h[2] << 8) | h[3];
    if (type === 4 || (type === 6 && !out.picture)) {
      const b = await bytes(file, off + 4, off + 4 + len);
      const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
      if (type === 4) {
        let p = 4 + dv.getUint32(0, true);
        const count = dv.getUint32(p, true); p += 4;
        for (let i = 0; i < count && p + 4 <= b.length; i++) {
          const l = dv.getUint32(p, true); p += 4;
          const s = dec('utf-8').decode(b.subarray(p, p + l)); p += l;
          const eq = s.indexOf('=');
          const f = eq > 0 && map[s.slice(0, eq).toUpperCase()];
          if (!f || out[f]) continue;
          const v = s.slice(eq + 1).trim();
          out[f] = f === 'year' ? v.slice(0, 4) : (f === 'track' || f === 'disc') ? parseInt(v) || 0 : v;
        }
      } else {
        let p = 4;
        const ml = dv.getUint32(p); p += 4;
        const mime = dec('utf-8').decode(b.subarray(p, p + ml)); p += ml;
        p += 4 + dv.getUint32(p);
        p += 16;
        const pl = dv.getUint32(p); p += 4;
        out.picture = new Blob([b.slice(p, p + pl)], { type: mime || 'image/jpeg' });
      }
    }
    off += 4 + len;
    if (last) break;
  }
  return out;
}
async function readMP4(file) {
  let off = 0;
  while (off + 8 <= file.size) {
    const h = await bytes(file, off, off + 16);
    const dv = new DataView(h.buffer);
    let len = dv.getUint32(0);
    const type = String.fromCharCode(...h.subarray(4, 8));
    if (len === 1) len = Number(dv.getBigUint64(8));
    else if (len === 0) len = file.size - off;
    if (len < 8) break;
    if (type === 'moov') return len > 80e6 ? {} : parseMoov(await bytes(file, off, off + len));
    off += len;
  }
  return {};
}
function mp4Atoms(buf, start, end, cb) {
  let p = start;
  while (p + 8 <= end) {
    const len = ((buf[p] << 24) | (buf[p + 1] << 16) | (buf[p + 2] << 8) | buf[p + 3]) >>> 0;
    if (len < 8 || p + len > end) break;
    if (cb(String.fromCharCode(buf[p + 4], buf[p + 5], buf[p + 6], buf[p + 7]), p + 8, p + len) === false) break;
    p += len;
  }
}
function mp4Find(buf, s, e, type) {
  let r = null;
  mp4Atoms(buf, s, e, (t, a, b) => { if (t === type) { r = [a, b]; return false; } });
  return r;
}
function parseMoov(buf) {
  const out = {};
  const udta = mp4Find(buf, 8, buf.length, 'udta');
  const meta = udta && mp4Find(buf, udta[0], udta[1], 'meta');
  const ilst = meta && (mp4Find(buf, meta[0] + 4, meta[1], 'ilst') || mp4Find(buf, meta[0], meta[1], 'ilst'));
  if (!ilst) return out;
  mp4Atoms(buf, ilst[0], ilst[1], (t, a, b) => {
    const d = mp4Find(buf, a, b, 'data');
    if (!d) return;
    const kind = buf[d[0] + 3];
    const payload = buf.subarray(d[0] + 8, d[1]);
    const txt = () => dec('utf-8').decode(payload).trim();
    switch (t) {
      case '©nam': out.title = txt(); break;
      case '©ART': out.artist = txt(); break;
      case '©alb': out.album = txt(); break;
      case 'aART': out.albumArtist = txt(); break;
      case '©day': out.year = txt().slice(0, 4); break;
      case '©lyr': out.lyrics = txt(); break;
      case '©gen': out.genre = txt(); break;
      case 'trkn': out.track = (payload[2] << 8) | payload[3]; break;
      case 'disk': out.disc = (payload[2] << 8) | payload[3]; break;
      case 'covr': if (!out.picture) out.picture = new Blob([payload.slice()], { type: kind === 14 ? 'image/png' : 'image/jpeg' }); break;
    }
  });
  return out;
}

const VIDEO_JUNK = /\s*[([]\s*[^)\]]*\b(official|oficial|music|musical|lyric|lyrics|letra|audio|video|videoclip|clip|visualizer|hd|4k|mv)\b[^)\]]*[)\]]/gi;
function splitArtistTitle(s) {
  let m = String(s).split(/\s+[-–—]\s+/);
  // «Título- Artista»: el guion pegado a la palabra (pero no «Jay-Z», que no lleva espacio)
  if (m.length < 2) m = String(s).split(/(?<=[^\s-])[-–—]\s+/);
  if (m.length >= 2) return { artist: m[0].trim(), title: m.slice(1).join(' - ').trim() };
  return { title: String(s).trim() };
}
function parseName(name) {
  let s = String(name).split(/[\\/]/).pop().replace(/\.[^.]+$/, '')
    // «[fi6B1IjTcvc]»: el código de YouTube que agregan los programas de descarga
    .replace(/\s*\[[A-Za-z0-9_-]{11}\]\s*$/, '').replace(/_/g, ' ').trim();
  s = s.replace(/^\d{1,3}\s*[-.)]?\s+/, '').replace(VIDEO_JUNK, '')
    // «(캣츠아이)», «(ジェイ)»: el nombre en otro alfabeto
    .replace(/\s*[([]\s*[^\p{Script=Latin}\d)\]]*[^\s\p{Script=Latin}\d)\]\p{P}][^\p{Script=Latin}\d)\]]*[)\]]/gu, '')
    // «Official MV», «M/V», «Music Video» sin paréntesis, al final
    .replace(/\s+[-–—|]?\s*(official\s+|oficial\s+)?(music\s+video|m\/?v|video\s*clip|videoclip|video\s+oficial|lyric\s+video|visualizer|performance\s+video|dance\s+practice)\s*$/i, '')
    .trim();
  // ARTISTA 'Título'  (así se nombran muchos videos oficiales)
  // (Windows no deja «"» en los nombres: a veces la comilla de apertura se vuelve «_»)
  const q = s.match(/^(.+?)\s+['‘’"“”«]([^'‘’"“”»]+)['‘’"“”»]\s*$/) || s.match(/^(\S.*?)\s{2,}([^'‘’"“”»]+?)['‘’"“”»]\s*$/);
  if (q) return { artist: q[1].trim(), title: q[2].trim() };
  const r = splitArtistTitle(s);
  return r.title ? r : { title: s || String(name) };
}

/* Duración, tamaño y miniatura (para videos) */
function probeMedia(blob) {
  return new Promise((res) => {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'metadata';
    const isUrl = typeof blob === 'string';
    const u = isUrl ? blob : URL.createObjectURL(blob);
    let done = false;
    const finish = (info) => {
      if (done) return;
      done = true;
      if (!isUrl) URL.revokeObjectURL(u);
      v.removeAttribute('src'); v.load();
      res(info);
    };
    v.onloadedmetadata = async () => {
      const info = { duration: isFinite(v.duration) ? v.duration : 0, width: v.videoWidth, height: v.videoHeight };
      if (!info.width) return finish(info);
      try {
        await new Promise((r) => { v.onseeked = r; setTimeout(r, 5000); v.currentTime = Math.min(info.duration * 0.3 || 1, 45); });
        const c = document.createElement('canvas');
        const k = Math.min(1, 720 / info.width);
        c.width = Math.round(info.width * k); c.height = Math.round(info.height * k);
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        info.thumb = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82));
      } catch { /* sin miniatura */ }
      finish(info);
    };
    v.onerror = () => finish({ duration: 0, width: 0, error: true });
    setTimeout(() => finish({ duration: 0, width: 0, error: isUrl }), 20000);
    v.src = u;
  });
}

/* =========================================================
   Coincidencias (para playlists importadas y videos)
   ========================================================= */
const FEAT = /\s+(feat\.?|ft\.?|featuring|con|with)\s+.*$/i;
function cleanTitle(s) {
  return norm(String(s || '').replace(VIDEO_JUNK, ''))
    .replace(/\s*[([][^)\]]*\b(feat|ft|with|con|remaster(ed)?|version|versión|mono|stereo|radio edit|explicit)\b[^)\]]*[)\]]/g, '')
    .replace(/\s+-\s+(\d{4}\s+)?(remaster(ed)?|live|en vivo|radio edit|single version).*$/, '')
    .replace(FEAT, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}
const cleanArtist = (s) => norm(s).split(/\s*(?:,|&|;|\/|\s+feat\.?\s+|\s+ft\.?\s+|\s+x\s+|\s+y\s+|\s+and\s+)\s*/)[0].replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const matchKey = (title, artist) => cleanTitle(title) + '|' + cleanArtist(artist);

function buildIndex() {
  const byTitle = new Map(), byFile = new Map();
  for (const t of S.tracks.values()) {
    const k = cleanTitle(t.title);
    if (!byTitle.has(k)) byTitle.set(k, []);
    byTitle.get(k).push(t);
    const fn = t.fileName || t.blob?.name;
    if (fn) byFile.set(norm(fn.replace(/\.[^.]+$/, '')), t);
  }
  return { byTitle, byFile };
}
function matchEntry(e, ix) {
  const tryPair = (title, artist) => {
    const c = ix.byTitle.get(cleanTitle(title));
    if (!c) return null;
    if (!artist) return c[0];
    const a = cleanArtist(artist);
    return c.find((t) => {
      const ta = cleanArtist(t.artist), tb = cleanArtist(t.albumArtist);
      return ta === a || (tb && tb === a) || (a && norm(t.artist).includes(a)) || (ta && a.includes(ta));
    }) || null;
  };
  let t = tryPair(e.title, e.artist);
  if (!t && e.path) {
    const b = norm(String(e.path).split(/[\\/]/).pop().replace(/\.[^.]+$/, ''));
    t = ix.byFile.get(b) || null;
    if (!t) { const n = parseName(e.path); t = tryPair(n.title, n.artist); }
  }
  if (!t && e.either && e.artist) t = tryPair(e.artist, e.title);
  if (!t && e.either && e.artist) t = tryPair(`${e.artist} - ${e.title}`, '');
  return t;
}

/* =========================================================
   Importar música y videos
   ========================================================= */
const AUDIO_EXT = /\.(mp3|m4a|aac|flac|ogg|oga|opus|wav|weba)$/i;
const VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv)$/i;
const PL_EXT = /\.(m3u8?|pls|xspf)$/i;
const isMedia = (f) => AUDIO_EXT.test(f.name) || VIDEO_EXT.test(f.name) || (/^(audio|video)\//.test(f.type) && !/mpegurl|playlist/i.test(f.type));
let importing = false;

async function importFiles(files) {
  const media = files.filter(isMedia);
  const lists = files.filter((f) => PL_EXT.test(f.name));
  const lrcs = files.filter((f) => /\.lrc$/i.test(f.name));
  if (!media.length && lrcs.length) { await importLrcFiles(lrcs); if (!lists.length) return; }
  if (!media.length && !lists.length) { toast('No encontré música, videos ni playlists compatibles'); return; }
  if (importing) { toast('Ya hay una importación en curso'); return; }
  importing = true;
  navigator.storage?.persist?.().catch(() => {});
  let added = 0, linked = 0, skipped = 0, failed = 0, full = false;
  try {
    for (let i = 0; i < media.length; i++) {
      const f = media[i];
      toast(`Subiendo ${i + 1} de ${media.length}: ${f.name}`, 0);
      const id = `l:${f.name}:${f.size}`;
      if (S.tracks.has(id) || [...S.tracks.values()].some((t) => t.videoBlob && t.videoBlob.name === f.name && t.videoBlob.size === f.size)) { skipped++; continue; }
      try {
        const r = await buildTrack(f, id);
        if (r.linked) { linked++; continue; }
        await put('tracks', r.track);
        S.tracks.set(id, r.track);
        added++;
        if (added % 30 === 0) { dirty(); rerender(); }
      } catch (err) {
        console.warn('No se pudo importar', f.name, err);
        if (err?.name === 'QuotaExceededError') { full = true; break; }
        failed++;
      }
    }
  } finally {
    importing = false;
    dirty();
    const relinked = rematchMissing();
    rerender();
    renderPlaylistsNav();
    setTimeout(checkRemovedArtists, 3000);
    const msg = [
      added && plural(added, 'archivo nuevo', 'archivos nuevos'),
      linked && plural(linked, 'video unido a su canción', 'videos unidos a sus canciones'),
      relinked && `${relinked} completan tus playlists`,
      skipped && `${skipped} ya estaban`,
      failed && `${failed} con error`,
      full && 'el navegador se quedó sin espacio',
    ].filter(Boolean).join(' · ');
    if (media.length) toast(msg || 'Nada nuevo que subir', 4500);
    if (added) setTimeout(enrichMissing, 1500);
  }
  if (lrcs.length) await importLrcFiles(lrcs);
  if (lists.length) await importPlaylistFiles(lists);
}

/* =========================================================
   Portadas e información desde internet (buscador público de Apple/iTunes).
   Solo se envían el título y el artista de la canción. Se puede apagar.
   ========================================================= */
const ONLINE_KEY = 'prisma:online-art';
const onlineArtOn = () => { try { return localStorage.getItem(ONLINE_KEY) !== 'off'; } catch { return true; } };
const EXTRA_VER = /\b(remix|live|en vivo|acoustic|acústic|instrumental|karaoke|sped ?up|slowed|reverb|version|versión|demo|edit)\b/i;
function scoreHit(x, t, artistKnown) {
  const ct = cleanTitle(t.title), xt = cleanTitle(x.trackName || '');
  if (!ct || !xt) return -1;
  let s;
  if (xt === ct) s = 10;
  else if (xt.startsWith(ct) || ct.startsWith(xt)) s = 5;
  else return -1;
  if (artistKnown) {
    const a = cleanArtist(t.artist);
    if (cleanArtist(x.artistName) === a || norm(x.artistName || '').includes(a) || a.includes(cleanArtist(x.artistName))) s += 6;
    else return -1;
  }
  // «Bonus Track Version» o «Deluxe Version» siguen siendo el disco original; «Remix», «Live», etc. no
  const col = String(x.collectionName || '').replace(/[([](bonus track|deluxe|expanded|international|special|anniversary|remastered)[^)\]]*[)\]]/gi, '');
  if (EXTRA_VER.test(`${x.trackName} ${col}`) && !EXTRA_VER.test(t.title)) s -= 4;
  // a igualdad, mejor el disco original que un recopilatorio
  if (/\b(best of|greatest hits|the essential|essentials|collection|anthology|the very best|hits)\b/i.test(col)) s -= 1;
  if (t.duration && x.trackTimeMillis) {
    const d = Math.abs(x.trackTimeMillis / 1000 - t.duration);
    if (d < 3) s += 3; else if (d > 25) s -= 3;
  }
  if (!PLACEHOLDER_ALBUM.test(t.album) && norm(x.collectionName || '').includes(norm(t.album))) s += 3;
  return s;
}
const cleanAlbum = (s) => String(s || '').replace(/\s+-\s+(EP|Single)$/i, '').replace(/\s*\((bonus track|international|expanded) (version|edition)\)/i, '').trim();
async function lookupOnline(t) {
  const artistKnown = t.artist && t.artist !== 'Artista desconocido';
  // el buscador de Apple se confunde si se le quitan los apóstrofes («That's» → «that s»):
  // primero se busca con el nombre casi tal cual y, si no aparece, con el nombre limpio
  const rawTitle = String(t.title).replace(/\s*[([][^)\]]*[)\]]/g, '').replace(/\s+(ft|feat|featuring)\.?\s.*$/i, '').trim();
  const terms = [...new Set([
    (artistKnown ? `${primaryArtist(t.artist)} ` : '') + rawTitle,
    (artistKnown ? `${cleanArtist(t.artist)} ` : '') + cleanTitle(t.title),
  ])];
  let results = [];
  for (const term of terms) {
    const r = await fetch(`https://itunes.apple.com/search?media=music&entity=song&limit=20&term=${encodeURIComponent(term)}`, { credentials: 'omit' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const got = (await r.json()).results || [];
    results = results.concat(got.filter((x) => !results.some((y) => y.trackId === x.trackId)));
    if (got.some((x) => cleanTitle(x.trackName || '') === cleanTitle(t.title) || (artistKnown && cleanTitle(x.trackName || '') === cleanTitle(t.artist)))) break;
  }
  // Si ya tienes otras canciones de ese artista en un álbum, se prefiere ese álbum
  const mine = new Set([...S.tracks.values()].filter((x) => x !== t && artistKey(x) === artistKey(t) && !PLACEHOLDER_ALBUM.test(x.album)).map((x) => norm(x.album)));
  let best = null, bestS = artistKnown ? 10 : 12, swapped = false;
  // a veces el nombre viene al revés («Canción - Artista»): se prueban los dos órdenes
  const flip = artistKnown && { ...t, title: t.artist, artist: t.title };
  for (const x of results) {
    for (const [tt, sw] of [[t, false], ...(flip ? [[flip, true]] : [])]) {
      let s = scoreHit(x, tt, artistKnown);
      if (s > 0 && mine.has(norm(cleanAlbum(x.collectionName)))) s += 4;
      if (s > bestS) { best = x; bestS = s; swapped = sw; }
    }
  }
  if (!best) return null;
  return {
    art: best.artworkUrl100 ? best.artworkUrl100.replace(/\/\d+x\d+bb\./, '/1000x1000bb.') : null,
    album: cleanAlbum(best.collectionName),
    release: /\s-\s+Single$/i.test(best.collectionName || '') ? 'single' : /\s-\s+EP$/i.test(best.collectionName || '') ? 'ep' : 'album',
    year: (best.releaseDate || '').slice(0, 4),
    genre: best.primaryGenreName || '',
    artist: best.artistName || '',
    track: best.trackNumber || 0,
    disc: best.discNumber || 0,
    swapped, title: best.trackName || '',
  };
}
// Si la canción no está en el catálogo de Apple, se busca su álbum por nombre
// (el nombre lo da LRCLIB, junto con la letra)
const albumStem = (s) => norm(cleanAlbum(s)).replace(/\s*\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Discografía del artista en Apple (se guarda mientras la app está abierta)
const DISCO = new Map();
async function discography(artist) {
  if (DISCO.has(artist)) return DISCO.get(artist);
  const pr = (async () => {
    const s = await fetch(`https://itunes.apple.com/search?media=music&entity=musicArtist&limit=5&term=${encodeURIComponent(artist)}`, { credentials: 'omit' });
    if (!s.ok) throw new Error('HTTP ' + s.status);
    const id = (await s.json()).results?.find((x) => cleanArtist(x.artistName) === artist)?.artistId;
    if (!id) return [];
    const l = await fetch(`https://itunes.apple.com/lookup?id=${id}&entity=album&limit=200`, { credentials: 'omit' });
    if (!l.ok) throw new Error('HTTP ' + l.status);
    return (await l.json()).results.filter((x) => x.wrapperType === 'collection');
  })();
  DISCO.set(artist, pr);
  pr.catch(() => DISCO.delete(artist));
  return pr;
}
async function lookupAlbumOnline(t, names) {
  const artist = cleanArtist(primaryArtist(t.artist));
  const albums = await discography(artist);
  for (const nm of names.slice(0, 3)) {
    const stem = albumStem(nm);
    // si hay versión normal y deluxe, la más corta (la original)
    const hit = albums.filter((x) => albumStem(x.collectionName) === stem).sort((p, q) => p.collectionName.length - q.collectionName.length)[0];
    if (!hit) continue;
    const cn = hit.collectionName || '';
    return {
      art: hit.artworkUrl100 ? hit.artworkUrl100.replace(/\/\d+x\d+bb\./, '/1000x1000bb.') : null,
      album: cleanAlbum(cn),
      year: (hit.releaseDate || '').slice(0, 4),
      genre: hit.primaryGenreName || '',
      artist: hit.artistName || '',
      track: 0, disc: 0,
      release: /\s-\s+Single$/i.test(cn) ? 'single' : /\s-\s+EP$/i.test(cn) ? 'ep' : 'album',
    };
  }
  return null;
}
const LOOKUP_V = 5;
const needsLookup = (t) => isOwnTrack(t) && (t.lookup || 0) < LOOKUP_V;
// En un video, la «portada» que tiene es una captura del video: la portada real la reemplaza
const hasRealArt = (t) => !!artOf(t) && !(t.isVideo && t.artId === 'a:t:' + t.id && !t.realArt);
async function enrichTrack(t, force = false) {
  if (!isOwnTrack(t)) return false;
  if (!force && !needsLookup(t)) return false;
  let info = null;
  if (force || !hasRealArt(t) || PLACEHOLDER_ALBUM.test(t.album) || t.artist === 'Artista desconocido' || !t.track || !t.release) {
    info = await lookupOnline(t);
    if (!info && t.artist !== 'Artista desconocido' && (PLACEHOLDER_ALBUM.test(t.album) || !hasRealArt(t))) {
      if (!t.lrcAlbums) { try { await fetchLyrics(t); } catch { /* sin conexión */ } }
      const names = PLACEHOLDER_ALBUM.test(t.album) ? (t.lrcAlbums || []) : [t.album];
      if (names.length) info = await lookupAlbumOnline(t, names);
    }
  }
  t.lookup = LOOKUP_V;
  let changed = false;
  if (info) {
    if (info.swapped && info.artist) { t.title = cleanTitle(info.title) === cleanTitle(t.artist) ? t.artist : info.title; t.artist = info.artist; changed = true; }
    if (t.artist === 'Artista desconocido' && info.artist) { t.artist = info.artist; changed = true; }
    if (PLACEHOLDER_ALBUM.test(t.album) && info.album) { t.album = info.album; changed = true; }
    if (norm(t.album) === norm(info.album)) {
      t.release = info.release;
      if (!t.track && info.track) { t.track = info.track; changed = true; }
      if (!t.disc && info.disc) t.disc = info.disc;
    }
    if (!t.year && info.year) t.year = info.year;
    if (!t.genre && info.genre) t.genre = info.genre;
    dirty();
    if (info.art && (force || !hasRealArt(t))) {
      try {
        const b = await (await fetch(info.art, { credentials: 'omit' })).blob();
        if (b.size && b.type.startsWith('image/')) { await saveArt(t, 'a:t:' + t.id, b); t.realArt = true; changed = true; }
      } catch (e) { console.warn('Portada no disponible', e); }
    }
  }
  // Letra, para tenerla también sin internet
  if (!t.lrc && !t.lyrics && !t.lyricsLooked) { try { await fetchLyrics(t); } catch (e) { console.warn('Letra', e); } }
  await put('tracks', t);
  return changed;
}
let enriching = false;
async function enrichMissing() {
  if (enriching || !onlineArtOn() || !navigator.onLine) return;
  enriching = true;
  let found = 0;
  try {
    const todo = [...S.tracks.values()].filter(needsLookup);
    for (const t of todo) {
      if (!S.tracks.has(t.id)) continue;
      try { if (await enrichTrack(t)) found++; } catch (e) { console.warn('Búsqueda en internet', e); break; }
      if (found && found % 5 === 0) { dirty(); rerender(); }
      await new Promise((r) => setTimeout(r, 700));
    }
  } finally {
    enriching = false;
    if (found) {
      dirty(); rerender(); updateNow(); refreshArtistPhotos(); checkRemovedArtists();
      toast(`Completé ${plural(found, 'canción', 'canciones')}: portada, álbum y letra`);
    }
  }
}
async function findCover(id) {
  const t = S.tracks.get(id);
  if (!t) return;
  toast('Buscando portada…', 0);
  try {
    const ok = await enrichTrack(t, true);
    dirty(); rerender();
    if (current()?.id === id) updateNow();
    toast(ok ? 'Portada encontrada' : 'No encontré esa canción. Prueba corrigiendo el título o el artista (Editar información).', ok ? 2600 : 5000);
  } catch { toast('Sin conexión con el buscador de portadas'); }
}

/* =========================================================
   Letras: del archivo, de un .lrc, pegadas a mano o de LRCLIB (lrclib.net)
   ========================================================= */
function parseLRC(text) {
  const out = [];
  let offset = 0;
  for (const raw of String(text || '').split(/\r?\n/)) {
    const off = raw.match(/^\[offset:\s*([+-]?\d+)\]/i);
    if (off) { offset = +off[1] / 1000; continue; }
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!stamps.length) continue;
    const line = raw.replace(/\[[^\]]*\]/g, '').replace(/<\d+:\d+(?:\.\d+)?>/g, '').trim();
    for (const m of stamps) out.push({ t: +m[1] * 60 + parseFloat(m[2].replace(':', '.')) - offset, text: line });
  }
  return out.length >= 2 ? out.sort((a, b) => a.t - b.t) : null;
}
async function fetchLyrics(t) {
  const artist = primaryArtist(t.artist);
  if (!t.title || artist === 'Artista desconocido') return false;
  const r = await fetch(`https://lrclib.net/api/search?track_name=${encodeURIComponent(cleanTitle(t.title))}&artist_name=${encodeURIComponent(cleanArtist(artist))}`, { credentials: 'omit' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const list = await r.json();
  let best = null, bestS = 0;
  for (const x of Array.isArray(list) ? list : []) {
    if (cleanTitle(x.trackName) !== cleanTitle(t.title)) continue;
    let s = 5;
    if (x.syncedLyrics) s += 4;
    if (t.duration && x.duration) { const d = Math.abs(x.duration - t.duration); if (d <= 2) s += 4; else if (d > 8) s -= 6; }
    if (x.instrumental) s -= 2;
    if (s > bestS) { best = x; bestS = s; }
  }
  t.lyricsLooked = Date.now();
  // Álbumes que LRCLIB asocia a esta canción (sin listas de éxitos ni rarezas)
  const groups = new Map();
  for (const x of Array.isArray(list) ? list : []) {
    if (cleanTitle(x.trackName) !== cleanTitle(t.title) || !x.albumName) continue;
    if (t.duration && x.duration && Math.abs(x.duration - t.duration) > 4) continue;
    const a = String(x.albumName).trim(), k = albumStem(a);
    if (!k || k === norm(artist) || /^\d+\s*\d*$/.test(k) || /playlist|hits|top \d|mix|compilation|various|unknown|desconocido|неизвестн|vevo|songs|videos|views|visualizaciones|reproducciones|^null$|^undefined$/i.test(a)) continue;
    const g = groups.get(k) || { n: 0, name: a };
    g.n++; if (a.length > g.name.length) g.name = a;
    groups.set(k, g);
  }
  t.lrcAlbums = [...groups.values()].sort((p, q) => q.n - p.n).map((g) => g.name);
  if (!best) return false;
  if (best.syncedLyrics) t.lrc = best.syncedLyrics;
  if (best.plainLyrics) t.lyrics = best.plainLyrics;
  if (best.instrumental && !t.lyrics) t.lyrics = '♪ Instrumental ♪';
  return !!(t.lrc || t.lyrics);
}
async function importLrcFiles(files) {
  let n = 0;
  const ix = buildIndex();
  for (const f of files) {
    const text = await readTextFile(f);
    const base = f.name.replace(/\.lrc$/i, '');
    const t = ix.byFile.get(norm(base)) || matchEntry({ ...parseName(base), either: true }, ix);
    if (!t) continue;
    if (parseLRC(text)) t.lrc = text; else t.lyrics = text;
    if (isOwnTrack(t)) await put('tracks', t);
    n++;
    if (current()?.id === t.id) loadLyrics(t);
  }
  toast(n ? `${plural(n, 'letra añadida', 'letras añadidas')}` : 'No encontré las canciones de esas letras (el .lrc debe llamarse igual que la canción)', 4000);
}

/* Vista de letra en «Sonando ahora» */
let lyr = { id: null, lines: null, idx: -1, userScroll: 0 };
async function loadLyrics(t = current(), force = false) {
  const box = $('#lyrics');
  if (!t) { box.innerHTML = ''; return; }
  if (lyr.id === t.id && !force && box.childElementCount) return;
  lyr = { id: t.id, lines: null, idx: -1, userScroll: 0 };
  if (!t.lrc && !t.lyrics && (force || !t.lyricsLooked) && onlineArtOn() && navigator.onLine) {
    box.innerHTML = '<p class="ly-msg">Buscando la letra…</p>';
    try { await fetchLyrics(t); if (isOwnTrack(t)) await put('tracks', t); } catch { /* sin conexión */ }
    if (current()?.id !== t.id) return;
  }
  const synced = parseLRC(t.lrc);
  if (synced) {
    lyr.lines = synced;
    box.innerHTML = `<div class="ly-pad"></div>${synced.map((l, i) => `<p class="ly-line" data-li="${i}">${esc(l.text) || '♪'}</p>`).join('')}<div class="ly-pad"></div>`;
    syncLyrics(true);
  } else if (t.lyrics) {
    box.innerHTML = `<div class="ly-plain">${t.lyrics.split(/\r?\n/).map((l) => `<p>${esc(l) || '&nbsp;'}</p>`).join('')}</div>`;
  } else {
    box.innerHTML = `<div class="ly-empty"><p class="ly-msg">No tengo la letra de esta canción.</p>
      <div class="actions">${onlineArtOn() ? btn('ly-search', 'Buscar en internet', 'search', 'grad') : ''}${isOwnTrack(t) ? btn('ly-edit', 'Pegar la letra', 'edit') : ''}</div>
      <p class="hint">También puedes subir un archivo <b>.lrc</b> con el mismo nombre que la canción.</p></div>`;
  }
}
function syncLyrics(jump = false) {
  if (!lyr.lines || !document.body.classList.contains('lyrics-mode')) return;
  const now = audio.currentTime + 0.25;
  let i = -1;
  for (let k = 0; k < lyr.lines.length; k++) { if (lyr.lines[k].t <= now) i = k; else break; }
  if (i === lyr.idx && !jump) return;
  lyr.idx = i;
  const box = $('#lyrics');
  box.querySelectorAll('.ly-line.on, .ly-line.past').forEach((e) => e.classList.remove('on', 'past'));
  box.querySelectorAll('.ly-line').forEach((e, k) => { if (k < i) e.classList.add('past'); });
  const el = box.querySelector(`[data-li="${i}"]`);
  if (el) {
    el.classList.add('on');
    if (Date.now() - lyr.userScroll > 3500) box.scrollTo({ top: el.offsetTop - box.clientHeight * 0.38, behavior: jump ? 'auto' : 'smooth' });
  }
}
function setLyricsMode(on) {
  S.lyricsMode = on;
  if (on) S.videoModeBefore = S.videoMode;
  syncMode(); save(); syncVideo(true);
  if (on) loadLyrics(current());
}
function editLyrics(id) {
  const t = S.tracks.get(id);
  if (!isOwnTrack(t)) return;
  const d = $('#dialog');
  d.className = 'dialog wide';
  d.returnValue = '';
  d.innerHTML = `<form method="dialog">
    <h3>Letra</h3>
    <p>Pega la letra. Si tiene tiempos tipo <code>[01:23.45]</code> (formato LRC) se irá resaltando mientras suena.</p>
    <textarea id="lyText" rows="12" spellcheck="false">${esc(t.lrc || t.lyrics || '')}</textarea>
    <div class="dlg-actions"><button class="btn grad" value="ok">Guardar</button><button class="btn" value="cancel">Cancelar</button></div>
  </form>`;
  d.onclose = async () => {
    if (d.returnValue !== 'ok') return;
    const v = $('#lyText').value.trim();
    t.lrc = parseLRC(v) ? v : '';
    t.lyrics = t.lrc ? (t.lyrics || '') : v;
    if (!v) { t.lrc = ''; t.lyrics = ''; }
    t.lyricsLooked = Date.now();
    await put('tracks', t);
    if (current()?.id === t.id) loadLyrics(t, true);
    toast('Letra guardada');
  };
  d.showModal();
}
(() => {
  const box = $('#lyrics');
  const mark = () => { lyr.userScroll = Date.now(); };
  box.addEventListener('wheel', mark, { passive: true });
  box.addEventListener('touchmove', mark, { passive: true });
  box.addEventListener('click', (e) => {
    const l = e.target.closest('.ly-line');
    if (!l || !lyr.lines) return;
    audio.currentTime = Math.max(0, lyr.lines[+l.dataset.li].t);
    lyr.userScroll = 0;
    if (audio.paused) audio.play().catch(() => {});
    syncLyrics(true);
  });
})();
/* Carpetas como pista: …/Artista/Álbum/canción.mp3 o …/Artista/canción.mp3 */
const GENERIC_DIR = /^(music|música|musica|my music|mi música|itunes|itunes media|media|audio|songs|canciones|downloads|descargas|desktop|escritorio|documents|documentos|mp3|videos|vídeos|nueva carpeta|new folder|compilations|unknown artist|unknown album)$/i;
function dirInfo(path) {
  if (!path) return {};
  const dirs = String(path).split(/[\\/]/).slice(0, -1).map((s) => s.trim()).filter((s) => s && !GENERIC_DIR.test(s));
  if (dirs.length >= 2) return { artist: dirs[dirs.length - 2], album: dirs[dirs.length - 1] };
  if (dirs.length === 1) return { artist: dirs[0] };
  return {};
}

/* Editar título, artista, álbum y portada */
function editTrack(id) {
  const t = S.tracks.get(id);
  if (!isOwnTrack(t)) return;
  const d = $('#dialog');
  d.className = 'dialog';
  d.returnValue = '';
  d.innerHTML = `<form method="dialog">
    <h3>Editar información</h3>
    <label>Título<input id="edTitle" value="${esc(t.title)}" autocomplete="off"></label>
    <label>Artista<input id="edArtist" value="${esc(t.artist === 'Artista desconocido' ? '' : t.artist)}" placeholder="Artista desconocido" autocomplete="off"></label>
    <label>Álbum<input id="edAlbum" value="${esc(PLACEHOLDER_ALBUM.test(t.album) ? '' : t.album)}" placeholder="(sin álbum)" autocomplete="off"></label>
    <label>Portada (imagen)<input id="edCover" type="file" accept="image/*"></label>
    <div class="dlg-actions"><button class="btn grad" value="ok">Guardar</button><button class="btn" value="cancel">Cancelar</button></div>
  </form>`;
  d.onclose = async () => {
    if (d.returnValue !== 'ok') return;
    const oldAlbumKey = albumKey(t), oldName = t.title + '|' + t.artist;
    t.title = $('#edTitle').value.trim() || t.title;
    t.artist = $('#edArtist').value.trim() || 'Artista desconocido';
    t.album = $('#edAlbum').value.trim() || (t.isVideo ? 'Videos musicales' : 'Sin álbum');
    const img = $('#edCover').files[0];
    if (img) await saveArt(t, 'a:t:' + t.id, img);
    else if (t.artId && t.artId.startsWith('a:') && !t.artId.startsWith('a:t:') && albumKey(t) !== oldAlbumKey) {
      // la portada del álbum anterior no se pierde al mover la canción
      const url = S.artUrls.get(t.artId);
      if (url) { const blob = await (await fetch(url)).blob(); await saveArt(t, 'a:t:' + t.id, blob); }
    }
    if (oldName !== t.title + '|' + t.artist) { t.lookup = 0; if (!t.lrc && !t.lyrics) t.lyricsLooked = 0; }
    await put('tracks', t);
    dirty(); rerender();
    if (current()?.id === t.id) updateNow();
    toast('Información guardada');
    if (!artOf(t)) enrichMissing();
  };
  d.showModal();
}

// Los programas de descarga suelen guardar como «artista» el canal o el título del video
// («awkWERD», «[HYBE x Geffen] Dream Academy - Mission 3»…). Si el archivo menciona un
// artista que ya tienes en tu biblioteca, se usa ese.
function knownArtistIn(m, n, fileName) {
  const names = new Map();
  for (const t of S.tracks.values()) {
    const a = primaryArtist(t.albumArtist || t.artist);
    if (a && a !== 'Artista desconocido' && a.length >= 3 && !/[[\]]/.test(a)) names.set(norm(a), a);
  }
  if (!names.size) return '';
  const tag = norm(m.artist || '');
  if (names.has(tag)) return names.get(tag);
  const hay = ' ' + norm([fileName, m.artist, m.albumArtist, m.title, m.album, n.artist, n.title].filter(Boolean).join(' ')).replace(/[^\p{L}\p{N}]+/gu, ' ') + ' ';
  let best = '';
  for (const [k, a] of names) {
    const w = k.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    if (w && hay.includes(' ' + w + ' ') && w.length > best.length) best = a;
  }
  return best ? names.get(norm(best)) || best : '';
}
// Cambiar el artista de varias canciones a la vez (o unir un artista con otro)
async function setArtistFor(ids, name) {
  let n = 0;
  for (const id of ids) {
    const t = S.tracks.get(id);
    if (!t || !isOwnTrack(t)) continue;
    t.artist = name; t.albumArtist = ''; t.lookup = 0;
    S.looseIds?.delete(id);
    await put('tracks', t); n++;
  }
  S.removedArtists?.delete(norm(name));
  dirty(); save(); rerender();
  if (ids.includes(current()?.id)) updateNow();
  toast(n === 1 ? `Ahora es de ${name}` : `${plural(n, 'canción', 'canciones')} ahora de ${name}`);
  return n;
}
function askArtist(ids, title, current = '') {
  const d = $('#dialog');
  const known = [...new Set([...S.tracks.values()].map((t) => primaryArtist(t.albumArtist || t.artist)).filter((a) => a && a !== 'Artista desconocido'))].sort(coll.compare);
  d.className = 'dialog';
  d.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3>
    <p>Escribe el artista o elige uno que ya tienes. Si eliges uno existente, se juntan.</p>
    <label>Artista<input id="arName" list="arList" value="${esc(current)}" autocomplete="off" placeholder="KATSEYE"></label>
    <datalist id="arList">${known.map((a) => `<option value="${esc(a)}">`).join('')}</datalist>
    <div class="ar-chips">${known.slice(0, 12).map((a) => `<button type="button" class="chip" data-ar="${esc(a)}">${esc(a)}</button>`).join('')}</div>
    <div class="dlg-actions"><button class="btn grad" value="ok">Guardar</button><button class="btn" value="cancel">Cancelar</button></div></form>`;
  d.querySelector('.ar-chips').onclick = (e) => { const b = e.target.closest('[data-ar]'); if (b) { $('#arName').value = b.dataset.ar; $('#arName').focus(); } };
  d.onclose = async () => {
    d.onclose = null;
    const name = $('#arName')?.value.trim();
    if (d.returnValue !== 'ok' || !name) return;
    if (S.selecting) setSelecting(false);
    await setArtistFor(ids, name);
  };
  d.returnValue = '';
  d.showModal();
  setTimeout(() => { const i = $('#arName'); i?.focus(); i?.select(); }, 30);
}

// Mover una o varias canciones a otro disco (uno que ya tienes, o uno nuevo)
async function setAlbumFor(ids, target) {
  let n = 0;
  for (const id of ids) {
    const t = S.tracks.get(id);
    if (!t || !isOwnTrack(t)) continue;
    const before = albumKey(t);
    t.album = target.title;
    // si el disco es de otro artista, la canción conserva su artista pero se agrupa en ese disco
    t.albumArtist = target.artist && norm(primaryArtist(t.artist)) !== norm(target.artist) ? target.artist : '';
    if (albumKey(t) !== before) { t.track = target.nextTrack ? target.nextTrack++ : 0; t.disc = 0; }
    if (target.year && !t.year) t.year = target.year;
    if (target.release) t.release = target.release;
    S.hiddenAlbums?.delete(albumKey(t));
    await put('tracks', t); n++;
  }
  dirty(); save(); rerender();
  if (ids.includes(current()?.id)) updateNow();
  toast(`${n === 1 ? 'Movida' : plural(n, 'canción movida', 'canciones movidas')} a «${target.title}»`);
  return n;
}
function askAlbum(ids) {
  const d = $('#dialog');
  const tracks = ids.map((id) => S.tracks.get(id)).filter(Boolean);
  const count = new Map(); for (const t of tracks) { const a = primaryArtist(t.albumArtist || t.artist); count.set(a, (count.get(a) || 0) + 1); }
  const mainArtist = [...count].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const albums = [...lib().albums.values()].filter((a) => !PLACEHOLDER_ALBUM.test(a.title))
    // primero los discos del mismo artista
    .sort((a, b) => (norm(b.artist) === norm(mainArtist)) - (norm(a.artist) === norm(mainArtist)) || coll.compare(a.title, b.title));
  const here = new Set(tracks.map(albumKey));
  d.className = 'dialog wide album-dlg';
  d.innerHTML = `<form method="dialog"><h3>Mover ${tracks.length === 1 ? `«${esc(tracks[0].title)}»` : plural(tracks.length, 'canción', 'canciones')} a otro disco</h3>
    <p>Elige un disco que ya tienes, o escribe el nombre de uno nuevo.</p>
    <div class="alb-pick">${albums.map((a) => `<button type="button" class="alb-opt${here.has(a.key) && here.size === 1 ? ' cur' : ''}" data-key="${esc(a.key)}">
      ${artHTML(a.artId ? S.artUrls.get(a.artId) : artOf(a.tracks[0]), a.title, 'alb-c')}<span><b>${esc(a.title)}</b><small>${esc(a.artist)}${a.year ? ' · ' + esc(a.year) : ''} · ${plural(a.tracks.length, 'canción', 'canciones')}</small></span></button>`).join('') || '<p class="muted">Todavía no tienes discos.</p>'}</div>
    <label>Disco nuevo<input id="albNew" autocomplete="off" placeholder="Nombre del disco"></label>
    <div class="dlg-actions"><button class="btn grad" value="new">Crear y mover</button><button class="btn" value="cancel">Cancelar</button></div></form>`;
  const go = async (target) => { d.onclose = null; d.close(); if (S.selecting) setSelecting(false); await setAlbumFor(ids, target); };
  d.querySelector('.alb-pick').onclick = (e) => {
    const b = e.target.closest('[data-key]'); if (!b) return;
    const a = lib().albums.get(b.dataset.key); if (!a) return;
    const nextTrack = Math.max(0, ...a.tracks.map((x) => +x.track || 0)) + 1;
    go({ title: a.title, artist: a.artist, year: a.year, release: a.tracks.find((x) => x.release)?.release, nextTrack });
  };
  d.onclose = () => {
    d.onclose = null;
    const name = $('#albNew')?.value.trim();
    if (d.returnValue === 'new' && name) setAlbumFor(ids, { title: name, artist: mainArtist, nextTrack: 1 }).then(() => S.selecting && setSelecting(false));
  };
  d.returnValue = '';
  d.showModal();
}

async function buildTrack(f, id) {
  let m = {};
  try { m = (await readTags(f)) || {}; } catch (e) { console.warn('Etiquetas ilegibles', f.name, e); }
  const info = await probeMedia(f);
  const isVideo = info.width > 0;
  const n = parseName(f.name);
  const title = (m.title || n.title).replace(isVideo ? VIDEO_JUNK : /$^/, '').trim() || n.title;
  const fromDir = dirInfo(f.relPath || f.webkitRelativePath);
  const artist = knownArtistIn(m, n, f.name) || m.artist || n.artist || fromDir.artist || 'Artista desconocido';

  // ¿Es el video de una canción que ya tienes? Entonces se une a ella.
  if (isVideo) {
    const key = matchKey(title, artist);
    const target = [...S.tracks.values()].find((t) => isOwnTrack(t) && !t.isVideo && !hasVideo(t) && matchKey(t.title, t.artist) === key);
    if (target) {
      target.videoBlob = f;
      if (!artOf(target) && info.thumb) await saveArt(target, 'a:t:' + target.id, info.thumb);
      await put('tracks', target);
      if (current()?.id === target.id) { setVideo(target); syncVideo(true); }
      return { linked: target };
    }
  }

  const t = {
    id, title, artist,
    album: m.album || fromDir.album || (isVideo ? 'Videos musicales' : 'Sin álbum'),
    albumArtist: m.albumArtist || '',
    year: m.year || '',
    track: +m.track || 0,
    disc: +m.disc || 0,
    genre: (m.genre || '').replace(/^\(\d+\)/, '').trim(),
    lyrics: m.lyrics || '',
    duration: info.duration,
    addedAt: Date.now(),
    fileName: f.name,
    blob: f,
    isVideo,
    artId: null,
  };
  if (m.picture?.size) {
    const aid = 'a:' + albumKey(t);
    if (!S.artUrls.has(aid)) await saveArt(null, aid, m.picture);
    t.artId = aid;
  } else if (isVideo && info.thumb) {
    await saveArt(null, 'a:t:' + id, info.thumb);
    t.artId = 'a:t:' + id;
  }
  return { track: t };
}
async function saveArt(track, aid, blob) {
  await put('art', { id: aid, blob });
  if (S.artUrls.has(aid)) URL.revokeObjectURL(S.artUrls.get(aid));
  S.artUrls.set(aid, URL.createObjectURL(blob));
  if (track) track.artId = aid;
}

async function linkVideo(id, f) {
  const t = S.tracks.get(id);
  if (!isOwnTrack(t) || !f) return;
  toast('Preparando video…', 0);
  const info = await probeMedia(f);
  if (!info.width) { toast('Ese archivo no parece un video'); return; }
  t.videoBlob = f;
  if (!artOf(t) && info.thumb) await saveArt(t, 'a:t:' + t.id, info.thumb);
  try { await put('tracks', t); } catch (e) { toast('No hay espacio para ese video'); delete t.videoBlob; return; }
  dirty();
  if (current()?.id === id) { setVideo(t); syncVideo(true); }
  rerender();
  toast('Video unido a la canción');
}
async function unlinkVideo(id) {
  const t = S.tracks.get(id);
  if (!t?.videoBlob && !(t?.videoUrl && !t.remote)) return;
  delete t.videoBlob;
  if (!t.remote) delete t.videoUrl;
  await put('tracks', t);
  if (current()?.id === id) setVideo(t);
  dirty(); rerender();
  toast('Video quitado');
}

// Canción con su video aparte: se queda solo el video (el audio sale del propio video) y se borra el mp3
async function keepOnlyVideo(id) {
  const t = S.tracks.get(id);
  if (!t?.videoBlob || !t.blob) return;
  const ok = await ask({ title: 'Dejar solo el video', text: `«${t.title}» se quedará solo con el video (el sonido sale del video) y se borrará el archivo de audio de este dispositivo.`, ok: 'Dejar solo el video', danger: true });
  if (!ok) return;
  const wasCurrent = current()?.id === id, at = audio.currentTime, playing = !audio.paused;
  t.audioFileName = t.fileName;
  t.blob = t.videoBlob;
  t.fileName = t.videoBlob.name || t.fileName;
  t.type = t.videoBlob.type || 'video/mp4';
  t.isVideo = true;
  delete t.videoBlob;
  await put('tracks', t);
  dirty();
  if (wasCurrent) loadCurrent(playing, at); else rerender();
  toast('Listo: solo queda el video');
}

async function filesFromDrop(dt) {
  const entries = [...(dt.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...dt.files];
  const out = [];
  const walk = async (en) => {
    if (en.isFile) { const f = await new Promise((r, j) => en.file(r, j)); try { Object.defineProperty(f, 'relPath', { value: en.fullPath }); } catch { /* ignorar */ } out.push(f); }
    else if (en.isDirectory) {
      const rd = en.createReader();
      let batch;
      do {
        batch = await new Promise((r, j) => rd.readEntries(r, j));
        for (const b of batch) await walk(b);
      } while (batch.length);
    }
  };
  for (const en of entries) { try { await walk(en); } catch (e) { console.warn(e); } }
  return out;
}
const pickFiles = () => $('#fileInput').click();
const pickFolder = () => $('#folderInput').click();

async function loadRemote() {
  if (!location.protocol.startsWith('http')) return;
  try {
    const r = await fetch('music/library.json', { cache: 'no-cache' });
    if (!r.ok) return;
    const data = await r.json();
    for (const x of Array.isArray(data) ? data : data.tracks || []) {
      if (!x?.file) continue;
      const id = 'r:' + x.file;
      let artId = null;
      if (x.cover) { artId = 'r:' + x.cover; S.artUrls.set(artId, new URL(x.cover, location.href).href); }
      const n = parseName(x.file);
      S.tracks.set(id, {
        id, title: x.title || n.title, artist: x.artist || n.artist || 'Artista desconocido',
        album: x.album || 'Sin álbum', albumArtist: x.albumArtist || '', year: String(x.year || ''),
        track: +x.track || 0, disc: +x.disc || 0, duration: +x.duration || 0, addedAt: 0,
        fileName: x.file.split('/').pop(),
        url: new URL(x.file, location.href).href,
        videoUrl: x.video ? new URL(x.video, location.href).href : null,
        isVideo: false, artId, remote: true,
      });
    }
  } catch { /* sin música publicada */ }
}

// Canciones guardadas antes como enlace (suenan desde internet) siguen funcionando
const isOwnTrack = (t) => !!(t && (t.blob || t.link || t.cloud?.a));

/* =========================================================
   Playlists de otras apps: lectura de formatos
   ========================================================= */
async function readTextFile(file) {
  const b = new Uint8Array(await file.arrayBuffer());
  if (b[0] === 0xff && b[1] === 0xfe) return dec('utf-16le').decode(b.subarray(2));
  if (b[0] === 0xfe && b[1] === 0xff) return dec('utf-16be').decode(b.subarray(2));
  let s = dec('utf-8').decode(b);
  if (s.includes('�')) s = dec('windows-1252').decode(b);
  return s.replace(/^﻿/, '');
}
function parsePlaylistText(text, fileName = '') {
  const ext = (fileName.match(/\.([^.]+)$/)?.[1] || '').toLowerCase();
  const base = fileName.replace(/\.[^.]+$/, '') || 'Playlist importada';
  const t = text.trim();
  if (ext === 'json' || /^[[{]/.test(t)) { try { return parseJSONPl(JSON.parse(t), base); } catch { /* no es JSON */ } }
  if (t.startsWith('<')) {
    if (t.includes('<plist')) return parseITunes(t);
    if (/<playlist[\s>]/i.test(t)) return [parseXSPF(t, base)];
  }
  if (/^#EXTM3U/i.test(t) || ext === 'm3u' || ext === 'm3u8') return [parseM3U(t, base)];
  if (/^\[playlist\]/i.test(t) || ext === 'pls') return [parsePLS(t, base)];
  const table = parseTable(t);
  if (table) return [{ name: base, entries: table }];
  return [{ name: base, entries: parseLines(t) }];
}
const fromPath = (p) => { try { return decodeURIComponent(String(p).replace(/^file:\/\/\/?/i, '')); } catch { return String(p); } };

function parseM3U(t, name) {
  const entries = [];
  let info = null;
  for (const raw of t.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) continue;
    if (/^#PLAYLIST:/i.test(l)) { name = l.slice(10).trim() || name; continue; }
    if (/^#EXTINF:/i.test(l)) {
      const m = l.match(/^#EXTINF:\s*(-?[\d.]+)[^,]*,(.*)$/i);
      info = m ? { duration: +m[1], ...splitArtistTitle(m[2].trim()) } : null;
      continue;
    }
    if (l.startsWith('#')) continue;
    const path = fromPath(l);
    const n = parseName(path);
    entries.push({ path, title: info?.title || n.title, artist: info?.artist || n.artist || '', duration: info?.duration > 0 ? info.duration : 0 });
    info = null;
  }
  return { name, entries };
}
function parsePLS(t, name) {
  const files = {}, titles = {};
  for (const l of t.split(/\r?\n/)) {
    const m = l.match(/^(File|Title)(\d+)=(.*)$/i);
    if (m) (m[1].toLowerCase() === 'file' ? files : titles)[m[2]] = m[3].trim();
  }
  return {
    name,
    entries: Object.keys(files).sort((a, b) => a - b).map((k) => {
      const path = fromPath(files[k]);
      const info = titles[k] ? splitArtistTitle(titles[k]) : parseName(path);
      return { path, title: info.title, artist: info.artist || '' };
    }),
  };
}
function parseXSPF(t, name) {
  const doc = new DOMParser().parseFromString(t, 'application/xml');
  const get = (el, tag) => el.getElementsByTagName(tag)[0]?.textContent?.trim() || '';
  const pl = doc.getElementsByTagName('playlist')[0];
  const ttl = pl && [...pl.children].find((c) => c.tagName === 'title');
  return {
    name: ttl?.textContent?.trim() || name,
    entries: [...doc.getElementsByTagName('track')].map((tr) => {
      const path = fromPath(get(tr, 'location'));
      const n = parseName(path);
      return { path, title: get(tr, 'title') || n.title, artist: get(tr, 'creator') || n.artist || '', album: get(tr, 'album') };
    }),
  };
}
function plistVal(el) {
  switch (el.tagName) {
    case 'dict': { const o = {}; const k = [...el.children]; for (let i = 0; i + 1 < k.length; i += 2) o[k[i].textContent] = plistVal(k[i + 1]); return o; }
    case 'array': return [...el.children].map(plistVal);
    case 'integer': case 'real': return +el.textContent;
    case 'true': return true;
    case 'false': return false;
    default: return el.textContent;
  }
}
function parseITunes(t) {
  const doc = new DOMParser().parseFromString(t, 'application/xml');
  const root = doc.querySelector('plist > dict');
  if (!root) return [];
  const data = plistVal(root);
  const tracks = data.Tracks || {};
  const entryOf = (x) => ({ title: x.Name || '', artist: x.Artist || x['Album Artist'] || '', album: x.Album || '', path: x.Location ? fromPath(x.Location) : '', duration: (x['Total Time'] || 0) / 1000 });
  return (data.Playlists || [])
    .filter((p) => !p.Master && !p['Distinguished Kind'] && p.Visible !== false && !p.Folder && (p['Playlist Items'] || []).length)
    .map((p) => ({ name: p.Name || 'Playlist importada', entries: p['Playlist Items'].map((it) => tracks[it['Track ID']]).filter(Boolean).map(entryOf) }));
}
function parseCSV(text, d) {
  const rows = [];
  let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
      else f += c;
    } else if (c === '"') q = true;
    else if (c === d) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(f); rows.push(row); row = []; f = '';
    } else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
function parseTable(t) {
  const first = t.split(/\r?\n/, 1)[0];
  const d = first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
  if (first.split(d).length < 2) return null;
  const rows = parseCSV(t, d);
  const head = rows[0].map((h) => norm(h).replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim());
  const find = (...names) => head.findIndex((h) => names.includes(h));
  const ti = find('track name', 'name', 'title', 'song', 'song name', 'track', 'track title', 'nombre', 'cancion', 'titulo', 'nombre de la cancion');
  if (ti < 0) return null;
  const ai = find('artist names', 'artist name s', 'artist name', 'artist', 'artists', 'artista', 'artistas', 'creator', 'album artist', 'nombre del artista');
  const al = find('album name', 'album', 'album title', 'nombre del album');
  const du = find('duration ms', 'track duration ms', 'duration', 'time', 'total time', 'duracion');
  const dur = (v, h) => {
    if (!v) return 0;
    if (v.includes(':')) return v.split(':').reduce((s, x) => s * 60 + (+x || 0), 0);
    return h.includes('ms') ? +v / 1000 : +v || 0;
  };
  return rows.slice(1).map((r) => ({
    title: (r[ti] || '').trim(),
    artist: (ai >= 0 ? r[ai] || '' : '').split(/[,;]/)[0].trim(),
    album: al >= 0 ? (r[al] || '').trim() : '',
    duration: du >= 0 ? dur(r[du], head[du]) : 0,
  })).filter((e) => e.title);
}
function parseLines(t) {
  return t.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'))
    .map((l) => l.replace(/^\d{1,4}\s*[.)\-]\s*/, ''))
    .map((l) => {
      const by = l.match(/^(.+?)\s+(?:by|de)\s+(.+)$/i);
      const parts = l.split(/\s+[-–—·|]\s+/);
      if (parts.length >= 2) return { artist: parts[0], title: parts.slice(1).join(' - '), either: true };
      if (by) return { title: by[1], artist: by[2], either: true };
      return { title: l, artist: '' };
    });
}
function parseJSONPl(o, base) {
  const toEntries = (arr) => (arr || []).map((x) => Array.isArray(x)
    ? { title: x[0], artist: x[1] || '' }
    : { title: x.title || x.name || x.track || '', artist: x.artist || x.artists?.[0]?.name || x.creator || '', album: x.album?.name || x.album || '' });
  if (Array.isArray(o)) return [{ name: base, entries: toEntries(o) }];
  if (Array.isArray(o.playlists)) return o.playlists.map((p) => ({ name: p.name || base, entries: toEntries(p.tracks || p.items) }));
  return [{ name: o.name || o.n || base, entries: toEntries(o.tracks || o.t || o.items) }];
}

async function importPlaylistFiles(files) {
  const all = [];
  for (const f of files) {
    try { all.push(...parsePlaylistText(await readTextFile(f), f.name)); }
    catch (e) { console.warn('Playlist ilegible', f.name, e); }
  }
  const valid = all.filter((p) => p.entries.length);
  if (!valid.length) { toast('No pude leer canciones en ese archivo'); return; }
  importPlaylistData(valid);
}
function uniqueName(name) {
  let n = name, i = 2;
  while (S.playlists.some((p) => p.name === n)) n = `${name} (${i++})`;
  return n;
}
function importPlaylistData(pls, go = true) {
  const ix = buildIndex();
  let found = 0, total = 0;
  const created = [];
  for (const pl of pls) {
    const ids = [], missing = [];
    for (const e of pl.entries) {
      if (!e.title) continue;
      total++;
      const t = matchEntry(e, ix);
      if (t) { if (!ids.includes(t.id)) ids.push(t.id); found++; }
      else missing.push({ title: e.title, artist: e.artist || '', album: e.album || '', either: e.either || undefined });
    }
    const p = { id: uid(), name: uniqueName(pl.name || 'Playlist importada'), ids, missing, createdAt: Date.now(), imported: true };
    S.playlists.push(p);
    created.push(p);
  }
  save();
  renderPlaylistsNav();
  const what = created.length === 1 ? `«${created[0].name}» importada` : `${created.length} playlists importadas`;
  toast(`${what} · ${found} de ${total} canciones encontradas`, 5000);
  if (go) {
    if (created.length === 1) location.hash = '#/playlist/' + created[0].id;
    else if (S.route === 'playlists') rerender(); else location.hash = '#/playlists';
  }
  return created;
}
function rematchMissing() {
  const ix = buildIndex();
  let n = 0;
  for (const p of S.playlists) {
    if (!p.missing?.length) continue;
    p.missing = p.missing.filter((m) => {
      const t = matchEntry(m, ix);
      if (!t) return true;
      if (!p.ids.includes(t.id)) p.ids.push(t.id);
      n++;
      return false;
    });
  }
  if (n) save();
  return n;
}

/* Compartir playlists entre dispositivos (enlace) y con otras apps (M3U) */
function bytesToB64u(b) {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64uToBytes(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
  return b;
}
async function packPlaylist(p) {
  const t = [
    ...p.ids.map((id) => S.tracks.get(id)).filter(Boolean).map((x) => [x.title, x.artist]),
    ...(p.missing || []).map((m) => [m.title, m.artist || '']),
  ];
  const raw = new TextEncoder().encode(JSON.stringify({ n: p.name, t }));
  if ('CompressionStream' in window) {
    const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    return 'z' + bytesToB64u(z);
  }
  return 'j' + bytesToB64u(raw);
}
async function unpackPlaylist(code) {
  let b = b64uToBytes(code.slice(1));
  if (code[0] === 'z') b = new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  const d = JSON.parse(new TextDecoder().decode(b));
  return { name: d.n || 'Playlist compartida', entries: (d.t || []).map(([title, artist]) => ({ title, artist })) };
}
async function sharePlaylist(pid, how) {
  const p = findPl(pid);
  if (!p) return;
  if (how === 'm3u') return exportM3U(p);
  const url = `${location.origin}${location.pathname}#/import/${await packPlaylist(p)}`;
  if (how === 'share' && navigator.share) {
    try { await navigator.share({ title: p.name, text: `Playlist «${p.name}» para Órbita`, url }); } catch { /* cancelado */ }
    return;
  }
  try { await navigator.clipboard.writeText(url); toast('Enlace copiado. Ábrelo en tu otro dispositivo.', 3500); }
  catch { await ask({ title: 'Copia este enlace', value: url, ok: 'Listo' }); }
}
function exportM3U(p) {
  const lines = ['#EXTM3U', `#PLAYLIST:${p.name}`];
  for (const id of p.ids) {
    const t = S.tracks.get(id);
    if (!t) continue;
    lines.push(`#EXTINF:${Math.round(t.duration) || -1},${t.artist} - ${t.title}`);
    lines.push(t.fileName || t.blob?.name || `${t.artist} - ${t.title}`);
  }
  for (const m of p.missing || []) {
    const label = (m.artist ? m.artist + ' - ' : '') + m.title;
    lines.push(`#EXTINF:-1,${label}`, `${label}.mp3`);
  }
  download(new Blob([lines.join('\n') + '\n'], { type: 'audio/x-mpegurl' }), safeName(p.name) + '.m3u8');
  toast('Playlist descargada (.m3u8)');
}

/* =========================================================
   Reproductor
   ========================================================= */
let objUrl = null, pendingSeek = 0, seeking = false;
const current = () => S.tracks.get(S.queue[S.qi]);

function playQueue(ids, i = 0) {
  ids = ids.filter((id) => S.tracks.has(id));
  if (!ids.length) return;
  S.queue = [...ids];
  S.qi = Math.max(0, Math.min(i, ids.length - 1));
  S.origQueue = null;
  if (S.shuffle) shuffleRest();
  loadCurrent(true);
}
function shufflePlay(ids) {
  if (!ids.length) return;
  S.shuffle = true;
  syncControls();
  playQueue(ids, Math.floor(Math.random() * ids.length));
}
function playInOrder(ids, i = 0) {
  if (S.shuffle) { S.shuffle = false; syncControls(); }
  playQueue(ids, i);
}
function shuffleRest() {
  S.origQueue = [...S.queue];
  const cur = S.queue[S.qi];
  const rest = S.queue.filter((_, i) => i !== S.qi);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  S.queue = cur !== undefined ? [cur, ...rest] : rest;
  S.qi = cur !== undefined ? 0 : -1;
}
function toggleShuffle() {
  S.shuffle = !S.shuffle;
  if (S.queue.length) {
    if (S.shuffle) shuffleRest();
    else if (S.origQueue) {
      const cur = S.queue[S.qi];
      S.queue = S.origQueue.filter((id) => S.tracks.has(id));
      S.qi = Math.max(0, S.queue.indexOf(cur));
      S.origQueue = null;
    }
  }
  syncControls(); renderQueue(); save();
}
function cycleRepeat() {
  S.repeat = { off: 'all', all: 'one', one: 'off' }[S.repeat] || 'off';
  syncControls(); save();
  toast({ off: 'Repetir: desactivado', all: 'Repetir: toda la cola', one: 'Repetir: esta canción' }[S.repeat], 1400);
}

function loadCurrent(autoplay, startAt = 0) {
  if (XF.busy && !XF.switching) endCrossfade();
  lisFlush();
  const t = current();
  if (objUrl) { URL.revokeObjectURL(objUrl); objUrl = null; }
  if (!t) {
    audio.removeAttribute('src');
    audio.load();
    setVideo(null);
    updateNow(); renderQueue();
    return;
  }
  if (!t.blob && !t.url && t.cloud?.a) {
    // todavía se está bajando de tu nube: se baja esta primero y suena en cuanto llega
    audio.removeAttribute('src');
    toast(`Bajando «${t.title}» de tu nube…`, 0);
    syncWaitFor(t.id).then(() => { toast('Lista', 1000); if (current()?.id === t.id) loadCurrent(autoplay, startAt); });
    updateNow(); renderQueue();
    return;
  }
  if (t.blob) { objUrl = URL.createObjectURL(t.blob); audio.src = objUrl; }
  else audio.src = t.url;
  setVideo(t);
  pendingSeek = startAt;
  if (autoplay) {
    addRecent(t.id);
    audio.play().catch((err) => {
      if (err.name !== 'AbortError') { console.warn(err); toast('No se pudo reproducir este archivo'); }
    });
  }
  updateNow(); renderQueue(); save(); eqApply(); renderSoundOpts();
}
function togglePlay() {
  if (!current()) {
    const ids = sortedIds();
    if (ids.length) playQueue(ids, 0); else pickFiles();
    return;
  }
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}
function next(auto = false) {
  if (!S.queue.length) return;
  if (auto && S.repeat === 'one') { audio.currentTime = 0; audio.play().catch(() => {}); return; }
  if (S.qi < S.queue.length - 1) S.qi++;
  else if (S.repeat === 'all' || !auto) S.qi = 0;
  else { audio.currentTime = 0; updateTime(); syncVideo(true); return; }
  loadCurrent(true);
}
function prev() {
  if (audio.currentTime > 3 || S.qi <= 0) { audio.currentTime = 0; return; }
  S.qi--;
  loadCurrent(true);
}
function addRecent(id) { S.recent = [id, ...S.recent.filter((x) => x !== id)].slice(0, 100); }

function playNext(id) {
  if (!current()) { playQueue([id]); return; }
  S.queue.splice(S.qi + 1, 0, id);
  if (S.origQueue) S.origQueue.splice(S.origQueue.indexOf(S.queue[S.qi]) + 1, 0, id);
  renderQueue(); save();
  toast('Sonará a continuación');
}
function addToQueue(id) {
  if (!current()) { playQueue([id]); return; }
  S.queue.push(id);
  S.origQueue?.push(id);
  renderQueue(); save();
  toast('Añadida a la cola');
}
function removeFromQueue(i) {
  if (i === S.qi || i < 0 || i >= S.queue.length) return;
  const [id] = S.queue.splice(i, 1);
  if (i < S.qi) S.qi--;
  if (S.origQueue) { const j = S.origQueue.indexOf(id); if (j >= 0) S.origQueue.splice(j, 1); }
  renderQueue(); save();
}
function clearUpNext() {
  if (S.qi < 0) return;
  S.queue = S.queue.slice(0, S.qi + 1);
  S.origQueue = null;
  renderQueue(); save();
}

/* Eventos del audio (el que suena, también en segundo plano) */
audio.addEventListener('play', () => { document.body.classList.add('is-playing'); setPlaybackState(); syncVideo(true); miniRender(); pulseSync(); });
audio.addEventListener('playing', () => pulseSync());
audio.addEventListener('pause', () => { if (XF.busy && performance.now() - (XF.switchAt || 0) > 1500) endCrossfade(); document.body.classList.remove('is-playing'); setPlaybackState(); syncVideo(); saveNow(); miniRender(); pulseSync(); });
audio.addEventListener('ended', () => next(true));
audio.addEventListener('seeked', () => syncVideo(true));
audio.addEventListener('loadedmetadata', () => {
  if (pendingSeek) { audio.currentTime = Math.min(pendingSeek, audio.duration || pendingSeek); pendingSeek = 0; }
  const t = current();
  if (t && !t.duration && isFinite(audio.duration)) t.duration = audio.duration;
  updateTime(); setPosition();
});
audio.addEventListener('error', () => {
  if (audio.getAttribute('src') && current()) toast(`No se pudo reproducir «${current().title}»`);
});
let lastSave = 0;
audio.addEventListener('timeupdate', () => {
  updateTime();
  syncVideo();
  lisTick();
  maybeCrossfade();
  const now = Date.now();
  if (now - lastSave > 5000) { lastSave = now; save(); setPosition(); }
});
audio.addEventListener('volumechange', () => {
  if (XF.tail) XF.tail.muted = audio.muted;
  if (XF.base != null) return; // durante la transición el volumen lo mueve el fundido
  const v = audio.muted ? 0 : Math.round(Math.sqrt(audio.volume) * 100);
  $$('.vol').forEach((el) => setRange(el, v));
  document.body.classList.toggle('is-muted', audio.muted || audio.volume === 0);
  save();
});

function setRange(el, v) {
  el.value = v;
  el.style.setProperty('--p', (v / (+el.max || 1)) * 100 + '%');
}
function updateTime() {
  const d = (isFinite(audio.duration) && audio.duration) || current()?.duration || 0;
  const c = audio.currentTime || 0;
  if (!seeking) $$('.seek').forEach((el) => setRange(el, d ? (c / d) * 1000 : 0));
  $$('.tCur').forEach((e) => (e.textContent = fmt(c)));
  $$('.tDur').forEach((e) => (e.textContent = fmt(d)));
  $$('.tRem').forEach((e) => (e.textContent = '-' + fmt(Math.max(0, d - c))));
  syncLyrics();
  miniTime();
  $('#ring').style.width = (d ? (c / d) * 100 : 0) + '%';
}
$$('.seek').forEach((el) => {
  el.addEventListener('input', () => {
    seeking = true;
    setRange(el, el.value);
    const d = audio.duration || 0;
    $$('.tCur').forEach((e) => (e.textContent = fmt((el.value / 1000) * d)));
  });
  el.addEventListener('change', () => {
    const d = audio.duration;
    if (d) audio.currentTime = (el.value / 1000) * d;
    seeking = false;
    updateTime();
  });
});
$$('.vol').forEach((el) => el.addEventListener('input', () => {
  audio.muted = false;
  if (XF.base != null) XF.base = (el.value / 100) ** 2; else audio.volume = (el.value / 100) ** 2;
  setRange(el, el.value);
}));

/* =========================================================
   Motor de sonido (solo cuando hace falta)
   El audio pasa por aquí si enciendes el ecualizador, o en iPhone/iPad
   para la transición (allí la página no puede cambiar el volumen y se
   usa un control de volumen propio). Sin eso, el audio va directo.
   ========================================================= */
const VOLUME_WORKS = (() => { try { const a = new Audio(); a.volume = 0.5; return a.volume === 0.5; } catch { return false; } })();
const EQ_FREQS = [60, 230, 910, 3600, 12000];
const AG = { ctx: null, src: null, filters: [], gain: null, an: null };
function audioGraph() {
  if (AG.src) return AG;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return null;
  try {
    AG.ctx = PULSE.ctx || new Ctx();
    PULSE.ctx = AG.ctx;
    AG.src = AG.ctx.createMediaElementSource(audio);
    AG.filters = EQ_FREQS.map((f, i) => {
      const b = AG.ctx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f; b.Q.value = 0.9; b.gain.value = 0;
      return b;
    });
    AG.gain = AG.ctx.createGain();
    AG.an = AG.ctx.createAnalyser();
    let node = AG.src;
    for (const f of AG.filters) { node.connect(f); node = f; }
    node.connect(AG.gain);
    AG.gain.connect(AG.ctx.destination);
    AG.gain.connect(AG.an);
    AG.ctx.resume?.();
    // el fondo que reacciona usa este mismo análisis (más preciso, y también en iPhone)
    PULSE.src?.disconnect(); PULSE.src = null;
    PULSE.an = AG.an; PULSE.an.fftSize = 512; PULSE.an.smoothingTimeConstant = .45; PULSE.an.minDecibels = -90; PULSE.an.maxDecibels = -6;
    PULSE.data = new Uint8Array(PULSE.an.frequencyBinCount); PULSE.fake = false; PULSE.lo = PULSE.hi = null;
    eqApply();
    return AG;
  } catch (e) { console.warn('motor de sonido', e); return null; }
}
const graphWanted = () => EQ.on || (!VOLUME_WORKS && XF.on && XF.secs > 0);
// los navegadores solo dejan encender el sonido «procesado» tras un toque tuyo
function ensureGraph() { if (graphWanted()) { audioGraph(); AG.ctx?.resume?.(); } else AG.ctx?.resume?.(); }
document.addEventListener('pointerdown', ensureGraph, { capture: true });
document.addEventListener('keydown', ensureGraph, { capture: true });
document.addEventListener('visibilitychange', () => { if (!document.hidden && AG.ctx?.state !== 'running') AG.ctx?.resume?.(); });

/* =========================================================
   Ecualizador (apagado hasta que lo enciendas)
   ========================================================= */
const EQ_KEY = 'prisma:eq';
const EQ_PRESETS = { Plano: [0, 0, 0, 0, 0], Pop: [2, 1, -1, 2, 3], 'Más bajo': [6, 4, 0, -1, 0], Voces: [-2, -1, 3, 4, 1], Noche: [1, 1, 0, -2, -4], 'K-pop': [4, 2, -1, 3, 4] };
const EQ_LABELS = ['Bajos', 'Graves', 'Medios', 'Voces', 'Brillo'];
const EQ = (() => {
  try { const s = JSON.parse(localStorage.getItem(EQ_KEY)); if (s) return { on: !!s.on, preset: s.preset || 'Plano', gains: s.gains || [0, 0, 0, 0, 0], perSong: s.perSong || {} }; } catch { /* sin datos */ }
  return { on: false, preset: 'Plano', gains: [0, 0, 0, 0, 0], perSong: {} };
})();
function eqSave() { try { localStorage.setItem(EQ_KEY, JSON.stringify(EQ)); } catch { /* privado */ } }
function eqFor(t) { const s = t && EQ.perSong[t.id]; return s ? s : { preset: EQ.preset, gains: EQ.gains }; }
function eqApply() {
  if (!AG.filters.length) return;
  const g = EQ.on ? eqFor(current()).gains : [0, 0, 0, 0, 0];
  const now = AG.ctx.currentTime;
  AG.filters.forEach((f, i) => f.gain.setTargetAtTime(g[i] || 0, now, 0.05));
}
function eqSet(preset, gains) {
  const t = current();
  const target = { preset, gains: [...gains] };
  if (t && EQ.perSong[t.id]) EQ.perSong[t.id] = target; else { EQ.preset = preset; EQ.gains = [...gains]; }
  eqSave(); eqApply();
}
function eqToggle() {
  EQ.on = !EQ.on;
  if (EQ.on) audioGraph();
  eqSave(); eqApply(); renderSoundOpts();
  toast(EQ.on ? 'Ecualizador encendido' : 'Ecualizador apagado', 1400);
}
function eqRemember(on) {
  const t = current();
  if (!t) return;
  if (on) EQ.perSong[t.id] = { preset: EQ.preset, gains: [...EQ.gains] }; else delete EQ.perSong[t.id];
  eqSave(); eqApply(); renderSoundOpts();
  toast(on ? `«${t.title}» recordará su estilo` : 'Usará el estilo general', 1800);
}

/* =========================================================
   Transición suave entre canciones (crossfade)
   Al final de una canción, una copia de ella sigue sonando y se apaga
   mientras la siguiente entra subiendo. El «audio» principal siempre es
   la canción nueva (controles del celular, segundo plano, etc.).
   ========================================================= */
const XF_KEY = 'prisma:xfade';
const XF = (() => {
  const raw = localStorage.getItem(XF_KEY);
  let on = true, secs = 6;
  if (raw != null) { const v = +raw; if (v > 0) secs = v; else on = false; const s = localStorage.getItem(XF_KEY + ':s'); if (!on && s) secs = +s || 6; }
  return { on, secs, tail: null, tailGain: null, url: null, base: null, timer: null, busy: false };
})();
const baseVolume = () => (XF.base ?? audio.volume);
function xfSave() { try { localStorage.setItem(XF_KEY, String(XF.on ? XF.secs : 0)); localStorage.setItem(XF_KEY + ':s', String(XF.secs)); } catch { /* privado */ } }
function setCrossfade(on, secs = XF.secs) {
  XF.on = on; XF.secs = Math.min(12, Math.max(1, Math.round(secs)));
  xfSave();
  if (on && !VOLUME_WORKS) audioGraph();
  renderSoundOpts();
}
const hasNextTrack = () => S.qi < S.queue.length - 1 || S.repeat === 'all';
function maybeCrossfade() {
  if (!XF.on || !XF.secs || XF.busy || audio.paused || S.repeat === 'one' || !hasNextTrack()) return;
  // en iPhone hace falta el motor de sonido (se enciende con tu primer toque)
  if (!VOLUME_WORKS && (!AG.src || AG.ctx.state !== 'running')) return;
  const d = audio.duration;
  if (!isFinite(d) || d < XF.secs * 2 + 8) return;
  if (d - audio.currentTime > XF.secs) return;
  startCrossfade();
}
function startCrossfade() {
  const t = current();
  if (!t) return;
  XF.busy = true;
  const useGraph = !!AG.src; // con motor: el fundido lo hacen sus controles de volumen
  const tail = new Audio();
  XF.url = t.blob ? URL.createObjectURL(t.blob) : null;
  tail.src = XF.url || t.url;
  tail.preload = 'auto';
  tail.muted = audio.muted;
  tail.volume = audio.volume;
  XF.tail = tail;
  if (useGraph) {
    try {
      const ts = AG.ctx.createMediaElementSource(tail);
      XF.tailGain = AG.ctx.createGain();
      // la cola también pasa por el ecualizador para que no cambie el sonido de golpe
      ts.connect(XF.tailGain); XF.tailGain.connect(AG.filters[0] || AG.gain);
    } catch (e) { console.warn(e); }
  }
  let go = false;
  const begin = () => {
    if (go || XF.tail !== tail) return;
    go = true;
    tail.currentTime = audio.currentTime + 0.05;
    tail.play().then(() => {
      if (XF.tail !== tail) return;
      if (useGraph) AG.gain.gain.value = 0; else { XF.base = audio.volume; audio.volume = 0; }
      XF.switching = true; XF.switchAt = performance.now();
      next(true);
      XF.switching = false;
      const t0 = performance.now(), ms = XF.secs * 1000, base = XF.base ?? 1;
      clearInterval(XF.timer);
      XF.timer = setInterval(() => {
        const p = Math.min(1, (performance.now() - t0) / ms);
        // curva de igual potencia: el volumen total no baja a la mitad
        const out = Math.cos(p * Math.PI / 2), inn = Math.sin(p * Math.PI / 2);
        if (useGraph) { AG.gain.gain.value = inn; if (XF.tailGain) XF.tailGain.gain.value = out; }
        else { tail.volume = Math.max(0, base * out); audio.volume = Math.min(1, base * inn); }
        if (p >= 1) endCrossfade();
      }, 50);
    }).catch(() => endCrossfade());
  };
  tail.addEventListener('loadedmetadata', begin, { once: true });
  tail.addEventListener('error', () => endCrossfade(), { once: true });
  setTimeout(() => { if (!go) endCrossfade(); }, 4000);
}
function endCrossfade() {
  clearInterval(XF.timer); XF.timer = null;
  if (XF.tail) { XF.tail.pause(); XF.tail.removeAttribute('src'); XF.tail.load(); XF.tail = null; }
  if (XF.tailGain) { try { XF.tailGain.disconnect(); } catch { /* ya */ } XF.tailGain = null; }
  if (XF.url) { URL.revokeObjectURL(XF.url); XF.url = null; }
  if (XF.base != null) { audio.volume = XF.base; XF.base = null; }
  if (AG.gain) AG.gain.gain.value = 1;
  XF.busy = false;
}

/* =========================================================
   Registro de escucha (para «Tu resumen»): solo en este dispositivo
   Cuenta los segundos que de verdad suenan; desde 20 s cuenta como escuchada.
   ========================================================= */
let LIS = null;
function lisTick() {
  const t = current();
  if (!t || audio.paused) return;
  const now = audio.currentTime;
  if (!LIS || LIS.id !== t.id || now < LIS.last - 5) { lisFlush(); LIS = { id: t.id, sec: 0, last: now, at: Date.now() }; return; }
  const d = now - LIS.last;
  LIS.last = now;
  if (d > 0 && d < 2.5) LIS.sec += d;
}
function lisFlush() {
  if (LIS && LIS.sec >= 20) {
    S.history.push({ id: LIS.id, at: LIS.at, s: Math.round(LIS.sec) });
    if (S.history.length > 6000) S.history.splice(0, S.history.length - 6000);
    save();
  }
  LIS = null;
}

/* =========================================================
   Tu resumen
   ========================================================= */
const PERIODS = [['week', 'Esta semana', 7], ['month', 'Este mes', 30], ['year', 'Este año', 365], ['all', 'Siempre', 0]];
function summaryData(period) {
  const days = PERIODS.find((p) => p[0] === period)?.[2] ?? 7;
  const from = days ? Date.now() - days * 864e5 : 0;
  const songs = new Map(), artists = new Map(), albums = new Map(), hours = new Array(24).fill(0);
  let secs = 0, plays = 0;
  const all = [...S.history];
  if (LIS && LIS.sec >= 20) all.push({ id: LIS.id, at: LIS.at, s: Math.round(LIS.sec) });
  for (const h of all) {
    if (h.at < from) continue;
    const t = S.tracks.get(h.id);
    if (!t) continue;
    secs += h.s; plays++;
    hours[new Date(h.at).getHours()] += h.s;
    const so = songs.get(t.id) || { t, n: 0, s: 0 }; so.n++; so.s += h.s; songs.set(t.id, so);
    const ak = artistKey(t);
    const ar = artists.get(ak) || { key: ak, name: primaryArtist(t.albumArtist || t.artist), n: 0, s: 0, t }; ar.n++; ar.s += h.s; artists.set(ak, ar);
    if (!PLACEHOLDER_ALBUM.test(t.album)) { const k = albumKey(t); const al = albums.get(k) || { key: k, title: t.album, artist: primaryArtist(t.albumArtist || t.artist), n: 0, s: 0, t }; al.n++; al.s += h.s; albums.set(k, al); }
  }
  const by = (a, b) => b.s - a.s || b.n - a.n;
  const topHour = secs ? hours.indexOf(Math.max(...hours)) : -1;
  return { days, secs, plays, songs: [...songs.values()].sort(by), artists: [...artists.values()].sort(by), albums: [...albums.values()].sort(by), topHour };
}
const hourLabel = (h) => (h < 0 ? '—' : h < 6 ? 'de madrugada' : h < 12 ? 'por la mañana' : h < 19 ? 'por la tarde' : 'por la noche');
const minsLabel = (s) => { const m = Math.round(s / 60); return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`; };
function summaryHTML(period) {
  const D = summaryData(period);
  const label = PERIODS.find((p) => p[0] === period)?.[1] || '';
  const chips = `<div class="sum-chips" role="tablist">${PERIODS.map(([k, l]) => `<a class="chip${k === period ? ' on' : ''}" href="#/resumen/${k}" role="tab">${l}</a>`).join('')}</div>`;
  const head = pageHead('Tu resumen', `Lo que más escuchaste · ${label.toLowerCase()}`,
    D.plays ? btn('sum-play', 'Reproducir tu top', 'play', 'grad', `data-period="${period}"`) + btn('sum-image', 'Guardar como imagen', 'download', '', `data-period="${period}"`) : '');
  if (!D.plays) {
    return head + chips + `<p class="lead">Todavía no hay nada ${period === 'all' ? '' : label.toLowerCase() + ' '}por aquí. Cada canción que escuches más de 20 segundos se cuenta, y tu resumen se va armando solo. Todo se queda en este dispositivo.</p>`;
  }
  const top = D.songs[0];
  const stat = (b, s) => `<div class="sum-stat"><b>${b}</b><span>${s}</span></div>`;
  const songRows = D.songs.slice(0, 10).map((x, i) => `<button class="sum-row" data-act="play-one" data-id="${esc(x.t.id)}"><span class="sum-n">${i + 1}</span>${artHTML(artOf(x.t), x.t.title)}<span class="sum-txt"><b>${esc(x.t.title)}</b><small>${esc(x.t.artist)}</small></span><span class="sum-c">${plural(x.n, 'vez', 'veces')}<small>${minsLabel(x.s)}</small></span></button>`).join('');
  const artistBits = D.artists.slice(0, 6).map((a, i) => {
    const ar = lib().artists.get(a.key);
    const img = ar ? artistArt(ar) : artOf(a.t);
    const inner = `<span class="sum-ball${i === 0 ? ' first' : ''}">${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : `<i>${esc(a.name[0] || '♪')}</i>`}<em>${i + 1}</em></span><b>${esc(a.name)}</b><small>${minsLabel(a.s)}</small>`;
    return ar ? `<a class="sum-artist" href="#/artist/${enc(a.key)}">${inner}</a>` : `<div class="sum-artist">${inner}</div>`;
  }).join('');
  const al = D.albums[0];
  return head + chips + `
    <section class="sum-hero">
      <div class="sum-hero-bg" style="${artOf(top.t) ? `background-image:url('${esc(artOf(top.t))}')` : ''}"></div>
      <button class="sum-cover" data-act="play-one" data-id="${esc(top.t.id)}" aria-label="Reproducir">${artHTML(artOf(top.t), top.t.title)}</button>
      <div class="sum-hero-info">
        <span class="eyebrow">Tu canción nº 1</span>
        <h2>${esc(top.t.title)}</h2>
        <p class="sum-hero-a">${esc(top.t.artist)}</p>
        <p class="sub">${plural(top.n, 'vez', 'veces')} · ${minsLabel(top.s)}</p>
      </div>
    </section>
    <div class="sum-stats">${stat(minsLabel(D.secs), 'escuchando')}${stat(D.songs.length, D.songs.length === 1 ? 'canción distinta' : 'canciones distintas')}${stat(D.artists.length, D.artists.length === 1 ? 'artista' : 'artistas')}${stat(hourLabel(D.topHour).replace(/^(de|por) (la )?/, ''), 'cuando más escuchas')}</div>
    ${section('Tus artistas', `<div class="sum-artists">${artistBits}</div>`)}
    <div class="sum-cols">
      ${section('Tus canciones', `<div class="sum-list">${songRows}</div>`)}
      ${al ? section('Tu disco', `<a class="sum-album"${lib().albums.has(al.key) ? ` href="#/album/${enc(al.key)}"` : ''}>${artHTML(artOf(al.t), al.title)}<b>${esc(al.title)}</b><small>${esc(al.artist)} · ${minsLabel(al.s)}</small></a>`) : ''}
    </div>`;
}
function summaryPlay(period) {
  const ids = summaryData(period).songs.slice(0, 25).map((x) => x.t.id);
  if (ids.length) playInOrder(ids, 0);
}

/* Guardar el resumen como imagen (para historias / estados) */
function loadImg(src) {
  return new Promise((res) => {
    if (!src) return res(null);
    const im = new Image();
    if (!/^(blob:|data:)/.test(src)) im.crossOrigin = 'anonymous';
    im.onload = () => res(im); im.onerror = () => res(null);
    im.src = src;
  });
}
function coverDraw(ctx, im, x, y, w, h, r) {
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.clip();
  if (im) {
    const s = Math.max(w / im.width, h / im.height), iw = im.width * s, ih = im.height * s;
    ctx.drawImage(im, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  } else { ctx.fillStyle = 'rgba(255,255,255,.12)'; ctx.fillRect(x, y, w, h); }
  ctx.restore();
}
function fitText(ctx, txt, max) {
  if (ctx.measureText(txt).width <= max) return txt;
  while (txt.length > 1 && ctx.measureText(txt + '…').width > max) txt = txt.slice(0, -1);
  return txt + '…';
}
async function summaryImage(period) {
  const D = summaryData(period);
  if (!D.plays) return;
  toast('Preparando la imagen…', 0);
  const W = 1080, H = 1920, cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  const css = getComputedStyle(document.documentElement);
  const a1 = css.getPropertyValue('--a1').trim() || '#c0262e', a2 = css.getPropertyValue('--a2').trim() || '#8f1d24';
  const font = (w, s) => `${w} ${s}px "Inter Tight", "Segoe UI", system-ui, sans-serif`;
  const top = D.songs[0];
  const topImg = await loadImg(artOf(top.t));
  // fondo: la portada nº 1 muy desenfocada sobre negro, con el rojo de la app
  ctx.fillStyle = '#0d0d0e'; ctx.fillRect(0, 0, W, H);
  if (topImg) { ctx.save(); ctx.filter = 'blur(90px) saturate(1.4)'; ctx.globalAlpha = .7; ctx.drawImage(topImg, -300, -200, W + 600, W + 600); ctx.restore(); }
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(13,13,14,.15)'); g.addColorStop(.45, 'rgba(13,13,14,.75)'); g.addColorStop(1, 'rgba(13,13,14,.98)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#fff'; ctx.textBaseline = 'alphabetic';
  ctx.font = font(800, 40); ctx.fillText('órbita', 80, 120);
  ctx.font = font(600, 34); ctx.globalAlpha = .7; ctx.textAlign = 'right';
  ctx.fillText((PERIODS.find((p) => p[0] === period)?.[1] || '').toUpperCase(), W - 80, 120); ctx.textAlign = 'left'; ctx.globalAlpha = 1;
  ctx.font = font(900, 104); ctx.fillText('Tu resumen', 80, 270);
  // portada nº 1
  ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.5)'; ctx.shadowBlur = 60; ctx.shadowOffsetY = 24; coverDraw(ctx, topImg, 80, 330, 440, 440, 36); ctx.restore();
  const gr = ctx.createLinearGradient(560, 0, 1000, 0); gr.addColorStop(0, a1); gr.addColorStop(1, a2);
  ctx.fillStyle = gr; ctx.beginPath(); ctx.roundRect(570, 360, 300, 56, 28); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = font(800, 28); ctx.fillText('TU CANCIÓN Nº 1', 596, 398);
  ctx.font = font(900, 62);
  const words = top.t.title.split(' '); let line = '', y = 500, lines = 0;
  for (const w of words) { const test = line ? line + ' ' + w : w; if (ctx.measureText(test).width > 430 && line) { ctx.fillText(line, 570, y); y += 70; line = w; if (++lines === 2) break; } else line = test; }
  if (lines < 3) ctx.fillText(fitText(ctx, line, 430), 570, y);
  ctx.font = font(600, 36); ctx.globalAlpha = .8; ctx.fillText(fitText(ctx, top.t.artist, 430), 570, y + 56);
  ctx.font = font(600, 30); ctx.globalAlpha = .6; ctx.fillText(`${plural(top.n, 'vez', 'veces')} · ${minsLabel(top.s)}`, 570, y + 104); ctx.globalAlpha = 1;
  // cifras
  const stats = [[minsLabel(D.secs), 'escuchando'], [String(D.songs.length), D.songs.length === 1 ? 'canción' : 'canciones'], [String(D.artists.length), D.artists.length === 1 ? 'artista' : 'artistas']];
  stats.forEach(([b, s], i) => {
    const x = 80 + i * 314;
    ctx.fillStyle = 'rgba(255,255,255,.08)'; ctx.beginPath(); ctx.roundRect(x, 830, 290, 150, 28); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = font(900, b.length > 8 ? 44 : 56); ctx.fillText(b, x + 28, 905);
    ctx.font = font(600, 28); ctx.globalAlpha = .65; ctx.fillText(s, x + 28, 950); ctx.globalAlpha = 1;
  });
  // top canciones
  ctx.font = font(800, 40); ctx.fillText('Tus canciones', 80, 1070);
  const rows = D.songs.slice(0, 5);
  const imgs = await Promise.all(rows.map((x) => loadImg(artOf(x.t))));
  rows.forEach((x, i) => {
    const y0 = 1105 + i * 112;
    ctx.font = font(900, 40); ctx.globalAlpha = .5; ctx.fillText(String(i + 1), 80, y0 + 62); ctx.globalAlpha = 1;
    coverDraw(ctx, imgs[i], 140, y0, 88, 88, 14);
    ctx.font = font(800, 36); ctx.fillText(fitText(ctx, x.t.title, 560), 254, y0 + 40);
    ctx.font = font(600, 28); ctx.globalAlpha = .65; ctx.fillText(fitText(ctx, x.t.artist, 560), 254, y0 + 78);
    ctx.textAlign = 'right'; ctx.fillText(plural(x.n, 'vez', 'veces'), W - 80, y0 + 56); ctx.textAlign = 'left'; ctx.globalAlpha = 1;
  });
  // top artistas
  ctx.font = font(800, 40); ctx.fillText('Tus artistas', 80, 1720);
  ctx.font = font(700, 34);
  let ax = 80;
  D.artists.slice(0, 4).forEach((a, i) => {
    const txt = `${i + 1}. ${a.name}`;
    const w = Math.min(ctx.measureText(txt).width + 48, W - 80 - ax);
    if (w < 120) return;
    ctx.fillStyle = i === 0 ? gr : 'rgba(255,255,255,.1)'; ctx.beginPath(); ctx.roundRect(ax, 1752, w, 68, 34); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(fitText(ctx, txt, w - 48), ax + 24, 1798);
    ax += w + 14;
  });
  const blob = await new Promise((r) => cv.toBlob(r, 'image/png'));
  if (!blob) { toast('No se pudo crear la imagen'); return; }
  const file = new File([blob], `orbita-resumen-${period}.png`, { type: 'image/png' });
  if (isMobile() && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: 'Mi resumen de Órbita' }); toast('Listo'); return; } catch { /* cancelado: se descarga */ }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = file.name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  toast('Imagen guardada en tus descargas', 3000);
}

/* =========================================================
   Fondo que reacciona a la música
   Sin el motor de sonido, escucha una copia (captureStream) para no tocar
   lo que suena. Con el motor encendido usa su propio análisis. Si nada de
   eso se puede, el fondo «respira» al compás aproximado de la canción.
   ========================================================= */
const PULSE_KEY = 'prisma:pulse';
const PULSE_LEVELS = { suave: .6, media: 1, fuerte: 1.6 };
const PULSE = {
  on: localStorage.getItem(PULSE_KEY) !== '0',
  level: (localStorage.getItem(PULSE_KEY + ':lvl') in PULSE_LEVELS) ? localStorage.getItem(PULSE_KEY + ':lvl') : 'fuerte',
  ctx: null, an: null, src: null, trackId: '', data: null, raf: 0, v: 0, fake: false,
};
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
function pulseLevelApply() { document.documentElement.style.setProperty('--pk', PULSE_LEVELS[PULSE.level]); }
pulseLevelApply();
function setPulse(on) {
  PULSE.on = on;
  try { localStorage.setItem(PULSE_KEY, on ? '1' : '0'); } catch { /* privado */ }
  renderSoundOpts(); pulseSync();
}
function setPulseLevel(l) {
  PULSE.level = l;
  try { localStorage.setItem(PULSE_KEY + ':lvl', l); } catch { /* privado */ }
  pulseLevelApply(); renderSoundOpts();
}
function pulseConnect() {
  if (AG.an) return; // ya hay análisis del motor de sonido
  const cap = audio.captureStream || audio.mozCaptureStream;
  if (!cap) { PULSE.fake = true; return; }
  try {
    const stream = cap.call(audio);
    const tr = stream.getAudioTracks()[0];
    if (!tr) return;
    if (tr.id === PULSE.trackId && PULSE.src) return;
    PULSE.ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (!PULSE.an) { PULSE.an = PULSE.ctx.createAnalyser(); PULSE.an.fftSize = 512; PULSE.an.smoothingTimeConstant = .45; PULSE.an.minDecibels = -90; PULSE.an.maxDecibels = -6; PULSE.data = new Uint8Array(PULSE.an.frequencyBinCount); }
    PULSE.src?.disconnect();
    PULSE.src = PULSE.ctx.createMediaStreamSource(new MediaStream([tr]));
    PULSE.src.connect(PULSE.an); // solo al analizador: no suena dos veces
    PULSE.trackId = tr.id; PULSE.lo = PULSE.hi = null;
    PULSE.fake = false;
    PULSE.ctx.resume?.();
  } catch (e) { console.warn('pulso', e); PULSE.fake = true; }
}
function pulseFrame() {
  PULSE.raf = 0;
  if (!PULSE.on || audio.paused || document.hidden || reduceMotion.matches) { pulseSet(0); return; }
  let v = 0;
  if (PULSE.an && !PULSE.fake && PULSE.ctx?.state === 'running') {
    PULSE.an.getByteFrequencyData(PULSE.data);
    // graves (hasta ~250 Hz) pesan más: es lo que se «siente»
    let bass = 0, mid = 0;
    for (let i = 1; i < 7; i++) bass += PULSE.data[i];
    for (let i = 7; i < 40; i++) mid += PULSE.data[i];
    // cada canción suena distinto de fuerte: se compara con lo que viene sonando (piso y techo que se adaptan)
    const e = (bass / 6) * .8 + (mid / 33) * .2;
    PULSE.lo = PULSE.lo == null ? e : e < PULSE.lo ? e : PULSE.lo + (e - PULSE.lo) * .015;
    PULSE.hi = PULSE.hi == null ? e : e > PULSE.hi ? e : PULSE.hi + (e - PULSE.hi) * .015;
    v = Math.min(1, Math.max(0, (e - PULSE.lo) / Math.max(14, PULSE.hi - PULSE.lo)));
    v = v * v * (3 - 2 * v); // más contraste entre golpe y silencio
  } else {
    const ph = (audio.currentTime * (118 / 60)) % 1; // compás aproximado
    v = Math.exp(-ph * 5);
  }
  PULSE.v += (v - PULSE.v) * (v > PULSE.v ? .6 : .14);
  pulseSet(PULSE.v);
  PULSE.raf = requestAnimationFrame(pulseFrame);
}
function pulseSet(v) {
  document.documentElement.style.setProperty('--pulse', v.toFixed(3));
  document.body.classList.toggle('pulsing', v > 0);
}
function pulseSync() {
  if (!PULSE.on || audio.paused || document.hidden || reduceMotion.matches) { if (!PULSE.raf) pulseSet(0); return; }
  pulseConnect();
  if (!PULSE.raf) PULSE.raf = requestAnimationFrame(pulseFrame);
}

/* Ajustes de sonido, dentro de «A continuación» */
function renderSoundOpts() {
  const box = $('#soundOpts');
  if (!box) return;
  const t = current(), mine = !!(t && EQ.perSong[t.id]), cur = eqFor(t);
  const sw = (act, on, label) => `<button class="so-switch${on ? ' on' : ''}" data-act="${act}" role="switch" aria-checked="${on}" aria-label="${label}"><i></i></button>`;
  box.innerHTML = `
    <div class="so-row so-col">
      <div class="so-top"><div><b>Transición suave</b><small>${XF.on ? `La siguiente canción entra ${XF.secs} s antes, mezclándose` : 'Apagada: las canciones cambian de golpe'}</small></div>${sw('xf-toggle', XF.on, 'Transición suave')}</div>
      <label class="so-range${XF.on ? '' : ' off'}"><span>1 s</span><input type="range" class="range" min="1" max="12" step="1" value="${XF.secs}" data-input="xf-secs" aria-label="Duración de la transición" style="--p:${((XF.secs - 1) / 11) * 100}%"><span>12 s</span><output>${XF.secs} s</output></label>
    </div>
    <div class="so-row so-col">
      <div class="so-top"><div><b>Fondo que reacciona</b><small>El color de la portada late con la música</small></div>${sw('pulse', PULSE.on, 'Fondo que reacciona')}</div>
      <div class="so-seg${PULSE.on ? '' : ' off'}">${Object.keys(PULSE_LEVELS).map((l) => `<button data-act="pulse-lvl" data-v="${l}" class="${PULSE.level === l ? 'on' : ''}">${l[0].toUpperCase() + l.slice(1)}</button>`).join('')}</div>
    </div>
    <div class="so-row so-col">
      <div class="so-top"><div><b>Ecualizador</b><small>${EQ.on ? (mine ? `Estilo propio de «${esc(t.title)}»` : 'Estilo general para todas') : 'Apagado: suena tal cual'}</small></div>${sw('eq-toggle', EQ.on, 'Ecualizador')}</div>
      ${EQ.on ? `<div class="eq-chips">${Object.keys(EQ_PRESETS).map((k) => `<button data-act="eq-preset" data-v="${esc(k)}" class="${cur.preset === k ? 'on' : ''}">${esc(k)}</button>`).join('')}${cur.preset === 'Personalizado' ? '<button class="on">Personalizado</button>' : ''}</div>
      <div class="eq-bands">${EQ_LABELS.map((l, i) => `<label><output>${cur.gains[i] > 0 ? '+' : ''}${cur.gains[i]}</output><input type="range" min="-8" max="8" step="1" value="${cur.gains[i]}" data-input="eq-band" data-i="${i}" aria-label="${l}"><span>${l}</span></label>`).join('')}</div>
      ${t ? `<label class="eq-mem"><input type="checkbox" data-change="eq-mem"${mine ? ' checked' : ''}> Recordar este estilo para «${esc(t.title)}»</label>` : ''}` : ''}
    </div>`;
}

document.addEventListener('visibilitychange', pulseSync);
addEventListener('pagehide', () => { if (LIS && LIS.sec >= 20) saveNow(); });
renderSoundOpts();


/* =========================================================
   Video sincronizado (imagen) — el sonido siempre viene del audio
   ========================================================= */
let vidUrl = null, vidOwnAt = 0, lastFix = 0;
const own = () => { vidOwnAt = Date.now(); };
const isOwn = () => Date.now() - vidOwnAt < 700;
const inPip = () => document.pictureInPictureElement === video || video.webkitPresentationMode === 'picture-in-picture';
const inFs = () => document.fullscreenElement === $('#screen') || document.webkitFullscreenElement === $('#screen') || !!video.webkitDisplayingFullscreen;

function setVideo(t) {
  if (vidUrl) { URL.revokeObjectURL(vidUrl); vidUrl = null; }
  const s = videoSrcOf(t);
  own();
  if (s) {
    if (s instanceof Blob) { vidUrl = URL.createObjectURL(s); video.src = vidUrl; }
    else video.src = s;
  } else {
    if (document.pictureInPictureElement === video) document.exitPictureInPicture().catch(() => {});
    video.removeAttribute('src');
    video.load();
  }
  document.body.classList.toggle('has-video', !!s);
  syncMode();
}
const videoWanted = () => !!video.getAttribute('src') && (inPip() || inFs() || (npOpen && S.videoMode && !S.lyricsMode && !document.hidden));
function syncVideo(force = false) {
  if (!video.getAttribute('src')) return;
  if (!videoWanted()) { if (!video.paused) { own(); video.pause(); } return; }
  if (video.readyState >= 1) {
    const drift = Math.abs(video.currentTime - audio.currentTime);
    const now = Date.now();
    if (force || (drift > 0.35 && now - lastFix > 1500)) { own(); video.currentTime = audio.currentTime; lastFix = now; }
  }
  if (audio.paused) { if (!video.paused) { own(); video.pause(); } }
  else if (video.paused) { own(); video.play().catch(() => {}); }
}
video.addEventListener('loadedmetadata', () => syncVideo(true));
// Controles nativos del video flotante / pantalla completa → mueven el audio.
video.addEventListener('pause', () => { if (!isOwn() && (inPip() || inFs()) && !audio.paused) audio.pause(); });
video.addEventListener('play', () => { if (!isOwn() && audio.paused && current()) audio.play().catch(() => {}); });
video.addEventListener('seeked', () => { if (!isOwn() && (inPip() || inFs())) audio.currentTime = video.currentTime; });
video.addEventListener('leavepictureinpicture', () => syncVideo(true));
video.addEventListener('webkitpresentationmodechanged', () => syncVideo(true));
document.addEventListener('fullscreenchange', () => syncVideo(true));
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); syncVideo(true); });

function syncMode() {
  const ly = !!S.lyricsMode;
  const on = !ly && S.videoMode && document.body.classList.contains('has-video');
  document.body.classList.toggle('video-mode', on);
  document.body.classList.toggle('lyrics-mode', ly);
  document.body.classList.toggle('vinyl-mode', !ly && !on && S.npStyle === 'vinyl');
  $$('[data-act="mode-vinyl"]').forEach((b) => b.classList.toggle('on', !ly && !on && S.npStyle === 'vinyl'));
  $$('[data-act="mode-video"]').forEach((b) => b.classList.toggle('on', on));
  $$('[data-act="mode-disc"]').forEach((b) => b.classList.toggle('on', !on && !ly && S.npStyle !== 'vinyl'));
  $$('[data-act="mode-lyrics"]').forEach((b) => b.classList.toggle('on', ly));
}
function setVideoMode(on) {
  S.videoMode = on;
  S.lyricsMode = false;
  syncMode(); save(); syncVideo(true);
}
async function togglePip() {
  if (!video.getAttribute('src')) return;
  try {
    if (inPip()) {
      if (document.exitPictureInPicture && document.pictureInPictureElement) await document.exitPictureInPicture();
      else video.webkitSetPresentationMode?.('inline');
      return;
    }
    if (video.readyState < 1) await new Promise((r) => video.addEventListener('loadedmetadata', r, { once: true }));
    own(); video.currentTime = audio.currentTime;
    if (video.requestPictureInPicture && document.pictureInPictureEnabled) await video.requestPictureInPicture();
    else if (video.webkitSupportsPresentationMode?.('picture-in-picture')) video.webkitSetPresentationMode('picture-in-picture');
    else { toast('Tu navegador no permite video flotante'); return; }
    syncVideo(true);
  } catch (e) { console.warn(e); toast('No se pudo abrir el video flotante'); }
}
function toggleFullscreen() {
  const sc = $('#screen');
  if (document.fullscreenElement) { document.exitFullscreen(); return; }
  if (sc.requestFullscreen) sc.requestFullscreen().catch(() => video.webkitEnterFullscreen?.());
  else if (sc.webkitRequestFullscreen) sc.webkitRequestFullscreen();
  else video.webkitEnterFullscreen?.();
  setTimeout(() => syncVideo(true), 300);
}
function watch(id) {
  if (id && current()?.id !== id) {
    const vids = videoIds();
    playInOrder(vids, Math.max(0, vids.indexOf(id)));
  } else if (current() && audio.paused) {
    audio.play().catch(() => {});
  }
  S.videoMode = true;
  S.lyricsMode = false;
  syncMode(); save();
  openNP();
}

/* Controles del sistema: pantalla de bloqueo, auriculares, teclas multimedia */
function setPlaybackState() {
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = audio.paused ? 'paused' : 'playing';
}
function setPosition() {
  try {
    if ('mediaSession' in navigator && isFinite(audio.duration) && audio.duration > 0) {
      navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: audio.playbackRate });
    }
  } catch { /* no soportado */ }
}
if ('mediaSession' in navigator) {
  const handlers = {
    play: () => audio.play(),
    pause: () => audio.pause(),
    stop: () => { audio.pause(); audio.currentTime = 0; },
    previoustrack: prev,
    nexttrack: () => next(),
    seekto: (e) => { audio.currentTime = e.seekTime; setPosition(); },
    seekbackward: (e) => { audio.currentTime = Math.max(0, audio.currentTime - (e.seekOffset || 10)); setPosition(); },
    seekforward: (e) => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + (e.seekOffset || 10)); setPosition(); },
  };
  for (const [k, f] of Object.entries(handlers)) { try { navigator.mediaSession.setActionHandler(k, f); } catch { /* no soportado */ } }
}

/* Paleta de colores de la carátula */
function palette(url) {
  return new Promise((res) => {
    if (!url) return res(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const N = 32;
        const c = document.createElement('canvas');
        c.width = c.height = N;
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(img, 0, 0, N, N);
        const d = x.getImageData(0, 0, N, N).data;
        const buckets = new Map();
        for (let i = 0; i < d.length; i += 4) {
          const r = d[i], g = d[i + 1], b = d[i + 2];
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          const w = 0.12 + (mx ? (mx - mn) / mx : 0) * (mx / 255);
          const key = ((r >> 5) << 6) | ((g >> 5) << 3) | (b >> 5);
          const e = buckets.get(key) || { r: 0, g: 0, b: 0, w: 0 };
          e.r += r * w; e.g += g * w; e.b += b * w; e.w += w;
          buckets.set(key, e);
        }
        const list = [...buckets.values()].sort((a, b) => b.w - a.w).map((e) => [e.r / e.w, e.g / e.w, e.b / e.w]);
        const picked = [];
        for (const col of list) {
          if (picked.every((p) => Math.hypot(p[0] - col[0], p[1] - col[1], p[2] - col[2]) > 64)) picked.push(col);
          if (picked.length === 3) break;
        }
        while (picked.length < 3) picked.push(picked[0] || [60, 56, 90]);
        res(picked.map((col) => col.map((v) => Math.round(v))));
      } catch { res(null); }
    };
    img.onerror = () => res(null);
    img.src = url;
  });
}

let nowToken = 0;
async function updateNow() {
  const t = current();
  const art = artOf(t);
  document.body.classList.toggle('has-track', !!t);
  $('#pArt').innerHTML = artHTML(art, t ? t.title : 'P');
  $('#npArt').innerHTML = t ? artHTML(art, t.title) : '';
  const bgImg = art ? `url("${art}")` : '';
  $('#amb').style.backgroundImage = bgImg;
  $('#npGlow').style.backgroundImage = bgImg;
  const tt = $('#tt');
  tt.dataset.vurl = art || '';
  tt.dataset.vseed = t ? albumKey(t) : '';
  // Sencillos y EP a 45 rpm (más rápido); álbumes a 33⅓
  const fast = !!t && (t.release === 'single' || t.release === 'ep');
  tt.style.setProperty('--vspin', fast ? '1.33s' : '1.8s');
  $('#ttRpm').textContent = fast ? '45' : '33⅓';
  paintVinyl(tt);
  miniRender();
  document.body.classList.toggle('has-art', !!art);
  if (S.lyricsMode) loadLyrics(t);
  const nc = $('#view .now-card');
  if (nc) nc.outerHTML = nowCardHTML();
  $('#dockTitle').textContent = t ? t.title : 'Nada sonando';
  $('#dockArtist').textContent = t ? t.artist : S.tracks.size ? 'Elige una canción' : 'Sube tu música para empezar';  const npT = $('#npTitle');
  npT.textContent = t?.title || '';
  npT.style.setProperty('--len', Math.max(4, Math.min(40, (t?.title || '').length)));
  $('#npKicker').textContent = t ? (t.isVideo && PLACEHOLDER_ALBUM.test(t.album) ? 'Video musical' : [PLACEHOLDER_ALBUM.test(t.album) ? '' : t.album, t.year, t.genre].filter(Boolean).join(' · ') || 'Sonando ahora') : '';
  const na = $('#npArtist');
  na.textContent = t?.artist || '';
  na.href = t ? '#/artist/' + enc(artistKey(t)) : '#/';
  document.title = t ? `${t.title} · ${t.artist}` : 'Órbita';
  syncFav();
  markPlaying();
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.metadata = t ? new MediaMetadata({ title: t.title, artist: t.artist, album: t.album, artwork: art ? [{ src: art, sizes: '512x512' }] : [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml' }] }) : null;
    } catch { /* no soportado */ }
  }
  updateTime();
  const tok = ++nowToken;
  const pal = await palette(art);
  if (tok !== nowToken) return;
  // color de neón para el escenario: el tono más vivo de la carátula, saturado
  let hue, sat;
  if (pal) {
    const hsl = pal.map(rgbToHsl).sort((a, b) => b[1] * (1 - Math.abs(b[2] - 0.5)) - a[1] * (1 - Math.abs(a[2] - 0.5)));
    [hue, sat] = hsl[0];
    if (sat < 0.12) { hue = (hashStr(t?.title || '') % 360) / 360; sat = 0.8; }
  } else { hue = (hashStr(t?.title || 'prisma') % 360) / 360; sat = 0.8; }
  const rgb = hslToRgb(hue, Math.max(0.68, Math.min(sat + 0.25, 0.95)), 0.55);
  const root = document.documentElement.style;
  root.setProperty('--tint', rgb.join(' '));
}
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb(h, s, l) {
  const f = (n) => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))); };
  return [f(0), f(8), f(4)];
}
function markPlaying() {
  const id = current()?.id;
  $$('.row').forEach((r) => r.classList.toggle('playing', r.dataset.id === id));
}
function syncFav() {
  const t = current();
  $$('.fav-cur').forEach((b) => b.classList.toggle('on', !!t && S.favorites.has(t.id)));
}
function syncControls() {
  $$('[data-act="shuffle"]').forEach((b) => b.classList.toggle('on', S.shuffle));
  $$('[data-act="repeat"]').forEach((b) => {
    b.classList.toggle('on', S.repeat !== 'off');
    b.querySelector('use').setAttribute('href', S.repeat === 'one' ? '#i-repeat-1' : '#i-repeat');
  });
  syncMode();
}

/* =========================================================
   Favoritos y playlists
   ========================================================= */
function toggleFav(id) {
  if (!id || !S.tracks.has(id)) return;
  const on = !S.favorites.has(id);
  if (on) S.favorites.add(id); else S.favorites.delete(id);
  save(); syncFav();
  $$(`.row[data-id="${CSS.escape(id)}"] .c-fav`).forEach((b) => { b.classList.toggle('on', on); b.innerHTML = icon(on ? 'heart-fill' : 'heart'); });
  if (S.route === 'favorites') rerender();
}
const findPl = (id) => S.playlists.find((p) => p.id === id);

async function newPlaylist(ids = []) {
  const name = await ask({ title: 'Nueva playlist', value: `Playlist ${S.playlists.length + 1}`, ok: 'Crear' });
  if (!name) return null;
  const p = { id: uid(), name, ids: [...new Set(ids)], missing: [], createdAt: Date.now() };
  S.playlists.push(p);
  save(); renderPlaylistsNav();
  if (ids.length) toast(`Añadida a «${name}»`);
  return p;
}
function addToPlaylist(pid, ids) {
  const p = findPl(pid);
  if (!p) return;
  const before = p.ids.length;
  for (const id of ids) if (!p.ids.includes(id)) p.ids.push(id);
  save();
  toast(p.ids.length > before ? `Añadida a «${p.name}»` : `Ya estaba en «${p.name}»`);
  if (S.route === 'playlist' && S.param === pid) rerender();
}
async function renamePlaylist(pid) {
  const p = findPl(pid);
  if (!p) return;
  const name = await ask({ title: 'Renombrar playlist', value: p.name, ok: 'Guardar' });
  if (!name) return;
  p.name = name;
  save(); renderPlaylistsNav(); rerender();
}
async function deletePlaylist(pid) {
  const p = findPl(pid);
  if (!p) return;
  const ok = await ask({ title: '¿Eliminar playlist?', text: `«${p.name}» se borrará. Las canciones seguirán en tu biblioteca.`, ok: 'Eliminar', danger: true });
  if (!ok) return;
  S.playlists = S.playlists.filter((x) => x !== p);
  save(); renderPlaylistsNav();
  location.hash = '#/playlists';
}
function renderPlaylistsNav() {
  // Las listas viven en su propia sección (Listas); solo refrescamos si estás ahí.
  if (S.route === 'playlists') rerender();
}
function openPlaylistImport() {
  const d = $('#dialog');
  d.className = 'dialog wide';
  d.innerHTML = `<form method="dialog">
    <h3>Trae tus playlists</h3>
    <p>Exporta la playlist desde tu otra app y súbela aquí. Órbita busca cada canción en tu biblioteca; las que no tengas quedan anotadas y se agregan solas cuando subas esos archivos.</p>
    <div class="sources">
      <div class="source"><b>Spotify</b>Expórtala a <code>.csv</code> (por ejemplo con Exportify).</div>
      <div class="source"><b>Apple Music / iTunes</b>Archivo › Biblioteca › Exportar playlist (<code>.txt</code> o <code>.xml</code>).</div>
      <div class="source"><b>YouTube Music, Deezer, Tidal…</b>Usa un servicio de transferencia que exporte a <code>.csv</code> o <code>.txt</code>.</div>
      <div class="source"><b>VLC, Winamp, Musicolet, Poweramp…</b>Guarda la lista como <code>.m3u</code> / <code>.m3u8</code>.</div>
      <div class="source"><b>Otro dispositivo con Órbita</b>Compartir › Copiar enlace, y ábrelo aquí.</div>
    </div>
    <button type="button" class="btn primary block" data-act="pick-playlist-file">${icon('upload')}<span>Elegir archivo de playlist</span></button>
    <div class="or">o pega la lista</div>
    <label>Una canción por línea, como <span class="mono">Artista - Canción</span>
      <textarea name="list" placeholder="Artista - Canción&#10;Otro artista - Otra canción"></textarea></label>
    <label>Nombre de la playlist<input name="name" value="Mi playlist" maxlength="80" autocomplete="off"></label>
    <div class="dlg-actions"><button value="ok" class="btn primary">Importar lista pegada</button><button value="cancel" formnovalidate class="btn ghost">Cancelar</button></div>
  </form>`;
  d.returnValue = '';
  d.onclose = () => {
    if (d.returnValue !== 'ok') return;
    const txt = d.querySelector('textarea').value;
    const name = d.querySelector('input[name=name]').value.trim() || 'Playlist importada';
    if (txt.trim()) importPlaylistData([{ name, entries: parseLines(txt) }]);
    else toast('La lista estaba vacía');
  };
  d.showModal();
}

/* Borrar */
async function deleteTrack(id) {
  const t = S.tracks.get(id);
  if (!isOwnTrack(t)) return;
  const ok = await ask({ title: '¿Eliminar de la biblioteca?', text: `«${t.title}» se borrará de este dispositivo.`, ok: 'Eliminar', danger: true });
  if (ok) await removeTracks([id]);
}
// Borra varias canciones a la vez (de la biblioteca, Me gusta, listas y cola)
async function removeTracks(ids, quiet = false) {
  const gone = new Set(ids.filter((id) => isOwnTrack(S.tracks.get(id))));
  if (!gone.size) return 0;
  for (const id of gone) await del('tracks', id);
  const wasCurrent = gone.has(current()?.id);
  const removedBefore = S.queue.slice(0, Math.max(0, S.qi)).filter((x) => gone.has(x)).length;
  for (const id of gone) { S.tracks.delete(id); S.favorites.delete(id); S.looseIds.delete(id); }
  S.recent = S.recent.filter((x) => !gone.has(x));
  for (const p of S.playlists) p.ids = p.ids.filter((x) => !gone.has(x));
  S.queue = S.queue.filter((x) => !gone.has(x));
  S.origQueue = S.origQueue?.filter((x) => !gone.has(x)) || null;
  S.qi = Math.min(S.qi - removedBefore, S.queue.length - 1);
  if (wasCurrent) { audio.pause(); loadCurrent(false); } else renderQueue();
  await cleanupArt();
  dirty(); save(); rerender();
  if (!quiet) toast(gone.size === 1 ? 'Eliminado' : `Eliminé ${plural(gone.size, 'canción', 'canciones')}`);
  return gone.size;
}

/* Ocultar o eliminar un artista o un disco */
function artistMenu(key, anchor) {
  const ar = lib().artists.get(key);
  if (!ar) return;
  menuCtx = { artist: key };
  const n = ar.tracks.length;
  showMenu(`<div class="m-title">${esc(ar.name)}</div>`
    + mi('rename-artist', 'Cambiar o unir con otro artista <small>por ejemplo, juntar todo en uno</small>', 'user')
    + mi('loose-artist', `Eliminar artista <small>${n === 1 ? 'la canción se queda' : `las ${n} canciones se quedan`} en Canciones</small>`, 'user')
    + '<hr>' + mi('delete-artist', `Eliminar artista y ${plural(n, 'canción', 'canciones')}`, 'trash', 'danger'), anchor);
}
function albumMenu(key, anchor) {
  const a = lib().albums.get(key);
  if (!a) return;
  menuCtx = { album: key };
  const n = a.tracks.length;
  showMenu(`<div class="m-title">${esc(albumLabel(a))}</div>`
    + (S.hiddenAlbums.has(key)
      ? mi('unhide-album', 'Mostrar otra vez en Discos', 'album')
      : mi('hide-album', 'Ocultar de Discos <small>las canciones se quedan</small>', 'x'))
    + '<hr>' + mi('delete-album', `Eliminar disco y ${plural(n, 'canción', 'canciones')}`, 'trash', 'danger'), anchor);
}
function looseArtists(keys) {
  const L = lib();
  let n = 0;
  for (const k of keys) { const ar = L.artists.get(k); if (!ar) continue; n++; S.removedArtists.set(k, ar.name); for (const t of ar.tracks) S.looseIds.add(t.id); delete PHOTOS[k]; }
  savePhotos(); dirty(); save();
  return n;
}
function restoreArtists(keys) {
  for (const k of keys) S.removedArtists.delete(k);
  dirty(); save(); refreshArtistPhotos();
}
// Subiste canciones de un artista que habías eliminado: tú eliges si vuelve o no
let askingRemoved = false;
async function checkRemovedArtists() {
  if (askingRemoved || !S.removedArtists.size) return;
  askingRemoved = true;
  try {
    const fresh = new Map();
    for (const t of S.tracks.values()) {
      const k = artistKey(t);
      if (S.removedArtists.has(k) && !S.looseIds.has(t.id)) { if (!fresh.has(k)) fresh.set(k, []); fresh.get(k).push(t); }
    }
    for (const [k, list] of fresh) {
      const name = S.removedArtists.get(k) || list[0].artist, n = list.length;
      const back = await ask({
        title: `¿Vuelves a agregar a ${name}?`,
        text: `Subiste ${n === 1 ? `«${list[0].title}»` : plural(n, 'canción nueva', 'canciones nuevas')} de ${name}, a quien habías eliminado de tus artistas. Si no, ${n === 1 ? 'se queda suelta' : 'se quedan sueltas'} en Canciones.`,
        ok: 'Agregar artista', cancel: n === 1 ? 'Dejarla suelta' : 'Dejarlas sueltas',
      });
      for (const t of list) S.looseIds.add(t.id);
      if (back) { restoreArtists([k]); toast(`${name} está otra vez en tus artistas`); }
      save();
    }
    if (fresh.size) rerender();
  } finally { askingRemoved = false; }
}
function setHidden(set, key, hide) {
  if (hide) set.add(key); else set.delete(key);
  save(); rerender();
}
async function deleteGroup(kind, key) {
  const L = lib(), g = kind === 'artist' ? L.artists.get(key) : L.albums.get(key);
  if (!g) return;
  const ids = g.tracks.map((t) => t.id);
  const name = kind === 'artist' ? g.name : albumLabel(g);
  const ok = await ask({
    title: kind === 'artist' ? `¿Eliminar a ${name}?` : `¿Eliminar «${name}»?`,
    text: `Se borrarán ${plural(ids.length, 'canción', 'canciones')} de este dispositivo, también de tus listas. ${kind === 'artist' ? 'Si quieres quedarte con las canciones, usa «Eliminar artista» sin canciones.' : 'Si solo no lo quieres ver, mejor usa «Ocultar».'}`,
    ok: 'Eliminar', danger: true,
  });
  if (!ok) return;
  location.hash = kind === 'artist' ? '#/artists' : '#/albums';
  S.hiddenAlbums.delete(key);
  await removeTracks(ids);
}
// Diálogo con casillas: marcados = se ven
function chooseShown(kind) {
  const isA = kind === 'artist';
  // en artistas también salen los que eliminaste (desmarcados), por si quieres que vuelvan
  const removed = isA ? [...S.removedArtists].map(([key, name]) => {
    const tracks = [...S.tracks.values()].filter((t) => artistKey(t) === key);
    return { key, name, tracks, removed: true, art: tracks.map(artOf).find(Boolean) || null };
  }).filter((g) => g.tracks.length) : [];
  const list = isA ? [...lib().artists.values(), ...removed].sort((a, b) => coll.compare(a.name, b.name))
    : [...lib().albums.values()].filter((a) => artistShown(a.artistKey)).sort((a, b) => coll.compare(albumLabel(a), albumLabel(b)));
  const set = isA ? new Set() : S.hiddenAlbums;
  const d = $('#dialog');
  d.className = 'dialog';
  d.innerHTML = `<form method="dialog">
    <h3>${isA ? 'Elegir artistas' : 'Discos que quieres ver'}</h3>
    <p>${isA ? 'Marcados = se guardan como artistas. Desmarca los que quieras eliminar: sus canciones se quedan sueltas en Canciones, Videos y tus listas. Un artista eliminado no vuelve solo: si subes otra canción suya, Órbita te pregunta. También puedes marcarlo aquí para que vuelva.' : 'Los que desmarques se ocultan de Discos, pero sus canciones se quedan en Canciones, Videos y tus listas.'}</p>
    <div class="pick-list">${list.map((g) => {
      const art = isA ? (g.removed ? g.art : artistArt(g)) : (g.artId ? S.artUrls.get(g.artId) : null);
      return `<label class="pick${isA ? ' round' : ''}"><input type="checkbox" value="${esc(g.key)}"${set.has(g.key) || g.removed ? '' : ' checked'}>${artHTML(art, isA ? g.name : g.title, 'sm')}<span><b>${esc(isA ? g.name : albumLabel(g))}</b><small>${esc(isA ? (g.removed ? `eliminado · ${g.tracks.length === 1 ? 'su canción está suelta' : `sus ${g.tracks.length} canciones están sueltas`}` : plural(g.tracks.length, 'canción', 'canciones')) : g.artist)}</small></span></label>`;
    }).join('')}</div>
    <div class="dlg-actions"><button value="ok" class="btn primary">Guardar</button><button value="cancel" formnovalidate class="btn ghost">Cancelar</button></div>
  </form>`;
  d.returnValue = '';
  d.onclose = () => {
    if (d.returnValue !== 'ok') return;
    if (isA) {
      const boxes = [...d.querySelectorAll('.pick input')];
      const back = boxes.filter((b) => b.checked && S.removedArtists.has(b.value)).map((b) => b.value);
      const out = boxes.filter((b) => !b.checked && !S.removedArtists.has(b.value)).map((b) => b.value);
      restoreArtists(back);
      const n = looseArtists(out);
      rerender();
      toast([n && `Eliminé ${plural(n, 'artista', 'artistas')} (sus canciones siguen en Canciones)`, back.length && `${plural(back.length, 'artista volvió', 'artistas volvieron')}`].filter(Boolean).join(' · ') || 'Sin cambios');
      return;
    }
    for (const box of d.querySelectorAll('.pick input')) { if (box.checked) set.delete(box.value); else set.add(box.value); }
    save(); rerender();
    const hid = list.filter((g) => set.has(g.key)).length;
    toast(hid ? `${hid} ${isA ? (hid === 1 ? 'artista oculto' : 'artistas ocultos') : (hid === 1 ? 'disco oculto' : 'discos ocultos')} · sus canciones siguen en Canciones` : 'Se ven todos');
  };
  d.showModal();
}

/* Seleccionar varias canciones */
S.sel = new Set(); S.selecting = false;
function setSelecting(on) {
  S.selecting = on;
  if (!on) S.sel.clear();
  markSelection();
}
function markSelection() {
  view.classList.toggle('selecting', S.selecting);
  view.querySelectorAll('.row[data-id]').forEach((r) => r.classList.toggle('sel', S.sel.has(r.dataset.id)));
  let bar = $('#selbar');
  if (!S.selecting) { bar?.remove(); return; }
  if (!bar) { bar = document.createElement('div'); bar.id = 'selbar'; bar.className = 'selbar'; document.body.append(bar); }
  const n = S.sel.size, own = [...S.sel].filter((id) => isOwnTrack(S.tracks.get(id))).length;
  bar.innerHTML = `<b>${n ? plural(n, 'seleccionada', 'seleccionadas') : 'Toca las canciones'}</b>
    <button class="btn" data-act="sel-all">${S.viewList.length && S.viewList.every((id) => S.sel.has(id)) ? 'Ninguna' : 'Todas'}</button>
    <button class="btn" data-act="sel-addto"${n ? '' : ' disabled'}>${icon('plus')}<span>A una lista</span></button>
    <button class="btn" data-act="sel-album"${own ? '' : ' disabled'}>${icon('album')}<span>Disco</span></button>
    <button class="btn" data-act="sel-artist"${own ? '' : ' disabled'}>${icon('user')}<span>Artista</span></button>
    <button class="btn danger" data-act="sel-delete"${own ? '' : ' disabled'}>${icon('trash')}<span>Eliminar</span></button>
    <button class="btn icon-only" data-act="sel-cancel" aria-label="Terminar">${icon('x')}</button>`;
}
async function cleanupArt() {
  const used = new Set([...S.tracks.values()].map((t) => t.artId).filter(Boolean));
  for (const [k, url] of S.artUrls) {
    if (k.startsWith('a:') && !used.has(k)) {
      URL.revokeObjectURL(url);
      S.artUrls.delete(k);
      try { await del('art', k); } catch { /* ignorar */ }
    }
  }
}
async function clearLibrary() {
  const ok = await ask({ title: '¿Vaciar toda la biblioteca?', text: 'Se borrarán toda la música y los videos subidos, tus playlists y tus Me gusta de este navegador. No se puede deshacer.', ok: 'Vaciar', danger: true });
  if (!ok) return;
  audio.pause();
  await Promise.all([clearStore('tracks'), clearStore('art')]);
  localStorage.removeItem(KEY);
  location.hash = '#/';
  location.reload();
}

/* =========================================================
   Vistas — todo en 3D
   ========================================================= */
const btn = (act, label, ic, cls = '', attrs = '') => `<button class="btn ${cls}" data-act="${act}" ${attrs}>${ic ? icon(ic) : ''}<span>${label}</span></button>`;
const pageHead = (title, sub = '', actions = '') =>
  `<header class="page-h"><div><h1 class="mega">${title}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>${actions ? `<div class="actions">${actions}</div>` : ''}</header>`;
const section = (title, body, more = '', count = '') =>
  `<section class="section"><div class="section-h"><h2>${esc(title)}${count !== '' ? `<small>${count}</small>` : ''}</h2>${more ? `<a href="${more}">Ver todo →</a>` : ''}</div>${body}</section>`;
const peekAttr = (url) => (url ? ` data-peek="${esc(url)}"` : '');
const PLACEHOLDER_ALBUM = /^(Sin álbum|Videos musicales)$/;
const albumSeed = (a) => (PLACEHOLDER_ALBUM.test(a.title) ? a.artist : a.title);
const albumLabel = (a) => (PLACEHOLDER_ALBUM.test(a.title) ? `Canciones de ${a.artist}` : a.title);

function albumCover(a) {
  return `<div class="alb-3d">
      <div class="alb-disc" data-vurl="${esc(S.artUrls.get(a.artId) || '')}" data-vseed="${esc(a.key)}" style="--vspin:${a.tracks.some((x) => x.release === 'single' || x.release === 'ep') ? '1.33s' : '1.8s'}"></div>
      <div class="alb-cover">${artHTML(S.artUrls.get(a.artId), albumSeed(a))}</div>
      <button class="alb-play" data-act="play-album" data-key="${esc(a.key)}" aria-label="Reproducir ${esc(a.title)}">${icon('play')}</button>
    </div>`;
}
function albumCard(a) {
  return `<a class="alb" href="#/album/${enc(a.key)}" data-tilt>${albumCover(a)}
    <div class="alb-t">${esc(albumLabel(a))}</div><div class="alb-s">${esc([a.artist, a.year].filter(Boolean).join(' · '))}</div></a>`;
}
function albumArtOf(ar) {
  const L = lib();
  for (const k of ar.albums) { const a = L.albums.get(k); if (a?.artId) return S.artUrls.get(a.artId); }
  for (const t of ar.tracks) { const u = artOf(t); if (u) return u; }
  return null;
}
/* =========================================================
   Foto de perfil de cada artista: la misma que tiene ahora en Spotify.
   1) MusicBrainz (base de datos libre de música) dice cuál es su perfil de Spotify.
   2) Spotify da la foto actual de ese perfil.
   Si no se encuentra, se usa el catálogo de Deezer. Solo se envía el nombre del artista.
   Se vuelve a revisar cada 12 horas: si el artista cambia su foto, aquí también cambia.
   ========================================================= */
const PHOTO_KEY = 'prisma:artist-photos', PHOTO_TTL = 12 * 3600e3, PHOTO_V = 2;
let PHOTOS = {};
try { PHOTOS = JSON.parse(localStorage.getItem(PHOTO_KEY) || '{}'); } catch { PHOTOS = {}; }
const savePhotos = () => { try { localStorage.setItem(PHOTO_KEY, JSON.stringify(PHOTOS)); } catch { /* lleno */ } };
const nameKey = (s) => String(s || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
function artistArt(ar) { return PHOTOS[ar.key]?.url || albumArtOf(ar); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// MusicBrainz pide no más de una consulta por segundo
let mbLast = 0;
async function mb(path) {
  for (let k = 0; k < 3; k++) {
    const gap = mbLast + 1200 - Date.now(); if (gap > 0) await wait(gap);
    mbLast = Date.now();
    const r = await fetch(`https://musicbrainz.org/ws/2/${path}${path.includes('?') ? '&' : '?'}fmt=json`);
    if (r.ok) return r.json();
    if (r.status !== 503) throw new Error('MusicBrainz ' + r.status);
    await wait(2500);
  }
  throw new Error('MusicBrainz ocupado');
}
async function spotifyProfile(name) {
  const want = nameKey(primaryArtist(name));
  const s = await mb(`artist/?query=${encodeURIComponent(`artist:"${primaryArtist(name)}"`)}&limit=5`);
  for (const a of (s.artists || []).filter((x) => nameKey(x.name) === want || (x.aliases || []).some((al) => nameKey(al.name) === want))) {
    const d = await mb(`artist/${a.id}?inc=url-rels`);
    const sp = (d.relations || []).map((x) => x.url?.resource || '').find((u) => /open\.spotify\.com\/artist\//.test(u));
    if (sp) return sp;
  }
  return null;
}
async function spotifyPhoto(profile) {
  const o = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(profile)}`).then((r) => (r.ok ? r.json() : null));
  // la miniatura viene en 320 px; el mismo código con «e5eb» es la versión de 640 px
  return o?.thumbnail_url?.replace(/ab67616100005174/, 'ab6761610000e5eb') || null;
}
// Deezer no permite pedirle datos directo desde otra página, pero sí con JSONP
let jsonpN = 0;
function jsonp(url, ms = 9000) {
  return new Promise((resolve, reject) => {
    const cb = `__prismaCb${++jsonpN}`, s = document.createElement('script');
    const done = (fn, v) => { clearTimeout(tm); delete window[cb]; s.remove(); fn(v); };
    const tm = setTimeout(() => done(reject, new Error('tiempo agotado')), ms);
    window[cb] = (data) => done(resolve, data);
    s.onerror = () => done(reject, new Error('sin conexión'));
    s.src = `${url}${url.includes('?') ? '&' : '?'}output=jsonp&callback=${cb}`;
    document.head.append(s);
  });
}
async function deezerPhoto(name) {
  const res = await jsonp(`https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=8`);
  const want = nameKey(primaryArtist(name));
  const hits = (res?.data || []).filter((x) => nameKey(x.name) === want && x.picture_xl && !/\/artist\/\//.test(x.picture_xl));
  hits.sort((x, y) => (y.nb_fan || 0) - (x.nb_fan || 0));
  return hits[0]?.picture_xl || null;
}
async function fetchArtistPhoto(ar, prev) {
  let sp = prev?.sp, retry = false;
  // el perfil de Spotify casi nunca cambia: se busca de nuevo solo cada 30 días
  if (!sp || Date.now() - (prev.spAt || 0) > 30 * 86400e3) { try { sp = (await spotifyProfile(ar.name)) || sp; } catch { retry = !sp; } }
  let url = null;
  if (sp) { try { url = await spotifyPhoto(sp); } catch { /* Spotify no respondió */ } }
  if (!url) url = await deezerPhoto(ar.name);
  // si MusicBrainz estaba ocupado, lo vuelve a intentar en unos minutos y no en 12 horas
  return { url, retry, sp: sp || null, spAt: retry ? 0 : sp && sp !== prev?.sp ? Date.now() : prev?.spAt || Date.now() };
}let photoBusy = false;
async function refreshArtistPhotos(force = false) {
  if (photoBusy || !onlineArtOn() || !navigator.onLine) return;
  photoBusy = true;
  let changed = 0;
  try {
    const now = Date.now();
    // olvida las fotos de artistas que ya no están en tu biblioteca
    for (const k of Object.keys(PHOTOS)) if (!lib().artists.has(k)) delete PHOTOS[k];
    const todo = [...lib().artists.values()].filter((ar) => { const p = PHOTOS[ar.key]; return force || !p || p.v !== PHOTO_V || now - p.at > PHOTO_TTL; });
    for (const ar of todo) {
      const prev = PHOTOS[ar.key];
      let got;
      try { got = await fetchArtistPhoto(ar, prev?.v === PHOTO_V ? prev : null); } catch { break; }   // sin internet: lo intenta después
      const old = prev?.url || null, url = got.url || old;
      PHOTOS[ar.key] = { url, sp: got.sp, spAt: got.spAt, at: got.retry ? Date.now() - PHOTO_TTL + 10 * 60e3 : Date.now(), v: PHOTO_V };
      savePhotos();
      if (url !== old) changed++;
    }
  } finally {
    photoBusy = false;
    savePhotos();
    if (changed && !npOpen) rerender();
  }
}
setInterval(() => { if (!document.hidden) refreshArtistPhotos(); }, 10 * 60e3);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshArtistPhotos(); });
// si la foto deja de existir (el artista la cambió o no hay internet), usa la portada mientras tanto
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img.tagName !== 'IMG' || !img.dataset.fb || img.src === img.dataset.fb) return;
  img.src = img.dataset.fb;
  const key = img.closest('[data-ak]')?.dataset.ak;
  if (key && PHOTOS[key]) { PHOTOS[key].at = 0; savePhotos(); }
}, true);
function artistBall(ar) {
  const photo = PHOTOS[ar.key]?.url, fb = albumArtOf(ar);
  return photo
    ? `<img class="art" src="${esc(photo)}" alt="" loading="lazy" decoding="async"${fb ? ` data-fb="${esc(fb)}"` : ''}>`
    : artHTML(fb, ar.name);
}
function artistCard(ar, tier = 't2', i = 0) {
  return `<a class="ob ${tier}" href="#/artist/${enc(ar.key)}" data-ak="${esc(ar.key)}" style="--d:${(-i * 0.7).toFixed(1)}s" draggable="false">
    <span class="ob-ball">${artistBall(ar)}</span>
    <span class="ob-n">${esc(ar.name)}</span><span class="ob-c">${plural(ar.tracks.length, 'canción', 'canciones')}</span></a>`;
}
function videoCard(t) {
  return `<a class="tv" href="#" data-act="watch" data-id="${esc(t.id)}"><div class="tv-screen">${artHTML(artOf(t), t.title)}
    <span class="tv-play">${icon('play')}</span>${t.duration ? `<span class="tv-dur">${fmt(t.duration)}</span>` : ''}</div>
    <div class="tv-t">${esc(t.title)}</div><div class="tv-s">${esc(t.artist)}</div></a>`;
}
function mosaic(ids, seed) {
  const arts = [], seen = new Set();
  for (const id of ids) {
    const u = artOf(S.tracks.get(id));
    if (u && !seen.has(u)) { seen.add(u); arts.push(u); }
    if (arts.length === 4) break;
  }
  if (arts.length < 4) return artHTML(arts[0] || null, seed);
  return `<div class="art mosaic">${arts.map((u) => `<img src="${esc(u)}" alt="" loading="lazy">`).join('')}</div>`;
}
const stackHTML = (ids, seed, extra = '') =>
  `<div class="stk-3d"><div class="stk-l l3"></div><div class="stk-l l2"></div><div class="stk-l l1">${mosaic(ids, seed)}</div>${extra}</div>`;
function playlistCard(p) {
  const ids = p.ids.filter((id) => S.tracks.has(id));
  const miss = p.missing?.length || 0;
  const play = ids.length ? `<button class="stk-play" data-act="play-playlist" data-pl="${p.id}" aria-label="Reproducir ${esc(p.name)}">${icon('play')}</button>` : '';
  return `<a class="stk" href="#/playlist/${p.id}">${stackHTML(ids, p.name, play)}
    <div class="stk-n">${esc(p.name)}</div>
    <div class="stk-m">${plural(ids.length, 'canción', 'canciones')}${miss ? ` · faltan ${miss}` : ''}${p.imported ? ' · importada' : ''}</div></a>`;
}
const newCard = (act, ic, title, sub) => `<button class="stk new" data-act="${act}"><div class="stk-3d"><div class="stk-l l1">${icon(ic)}</div></div><div class="stk-n">${title}</div><div class="stk-m">${sub}</div></button>`;

const shelf = (items, kind = 'albums') => `<div class="${kind === 'vshelf' ? 'tvs' : 'albums'} row1">${items.join('')}</div>`;
const grid = (items) => `<div class="albums">${items.join('')}</div>`;

function lineupHTML(limit = 0) {
  let list = shownArtists().sort((a, b) => b.tracks.length - a.tracks.length || coll.compare(a.name, b.name));
  if (limit) list = list.slice(0, limit);
  const n = list.length;
  return `<div class="orbs">${list.map((ar, i) => artistCard(ar, i < Math.max(1, Math.ceil(n * 0.15)) ? 't1' : i < Math.ceil(n * 0.5) ? 't2' : 't3', i)).join('')}</div>`;
}
/* Burbujas de artistas: al dejar el cursor sobre una, se desliza al primer lugar y las demás le hacen espacio */
function startOrbs(root) {
  root.querySelectorAll('.orbs:not([data-on])').forEach((box) => {
    box.dataset.on = '1';
    if (box.children.length < 2) return;
    const tiers = [...box.children].map((el) => el.className.match(/\bt\d\b/)?.[0] || 't2');
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let over = null, ignore = null, timer = 0, moving = false;
    const toFront = (card) => {
      const items = [...box.children];
      const before = new Map(items.map((el) => [el, el.getBoundingClientRect()]));
      box.prepend(card);
      [...box.children].forEach((el, k) => { el.classList.remove('t1', 't2', 't3'); el.classList.add(tiers[k] || 't3'); });
      if (calm) return;
      moving = true;
      const anims = [...box.children].map((el) => {
        const o = before.get(el), n = el.getBoundingClientRect();
        const dx = (o.left + o.width / 2) - (n.left + n.width / 2), dy = (o.top + o.height / 2) - (n.top + n.height / 2);
        const s = o.width / n.width;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1 && Math.abs(s - 1) < 0.01) return null;
        return el.animate([{ translate: `${dx}px ${dy}px`, scale: String(s) }, { translate: '0 0', scale: '1' }],
          { duration: el === card ? 620 : 520, easing: 'cubic-bezier(.2,.9,.25,1.05)' }).finished;
      });
      Promise.allSettled(anims).then(() => { moving = false; });
    };
    box.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || moving) return;
      const card = e.target.closest('.ob');
      if (card === over) return;
      over = card; clearTimeout(timer);
      if (card !== ignore) ignore = null;
      if (!card || card === box.firstElementChild || card === ignore) return;
      timer = setTimeout(() => {
        if (over !== card) return;
        toFront(card);
        // lo que quede bajo el cursor después de moverse no se manda al frente hasta que el cursor se mueva a otra burbuja
        requestAnimationFrame(() => { ignore = document.elementFromPoint(e.clientX, e.clientY)?.closest('.ob') || null; over = ignore; });
      }, 280);
    });
    box.addEventListener('pointerleave', () => { over = null; ignore = null; clearTimeout(timer); });
  });
}
/* Carrusel 3D de discos */
let flowIdx = -1, flowItems = [];
function flowHTML(albums) {
  flowItems = albums;
  if (flowIdx < 0 || flowIdx >= albums.length) flowIdx = Math.floor((albums.length - 1) / 2);
  return `<div class="flow-wrap">
    <button class="ibtn flow-nav l" data-act="flow-prev" aria-label="Anterior">${icon('prev')}</button>
    <div class="flow" id="flow">${albums.map((a, i) => `<div class="fl" data-fi="${i}">${artHTML(S.artUrls.get(a.artId), albumSeed(a))}
      <button class="fl-play" data-act="play-album" data-key="${esc(a.key)}" aria-label="Reproducir">${icon('play')}</button></div>`).join('')}</div>
    <button class="ibtn flow-nav r" data-act="flow-next" aria-label="Siguiente">${icon('next')}</button>
    <div class="flow-info" id="flowInfo"></div></div>`;
}
function layoutFlow() {
  const els = $$('#flow .fl');
  if (!els.length) return;
  const mob = isMobile();
  els.forEach((el, i) => {
    const d = i - flowIdx, ad = Math.abs(d);
    const x = d === 0 ? 0 : Math.sign(d) * ((mob ? 70 : 130) + (ad - 1) * (mob ? 40 : 75));
    el.style.transform = d === 0 ? 'translateZ(90px)' : `translateX(${x}px) translateZ(${-ad * 60}px) rotateY(${-Math.sign(d) * 58}deg)`;
    el.style.zIndex = 100 - ad;
    el.style.opacity = ad > 5 ? 0 : 1;
    el.style.filter = d === 0 ? 'none' : `brightness(${Math.max(0.45, 0.85 - ad * 0.08)})`;
    el.classList.toggle('center', d === 0);
  });
  const a = flowItems[flowIdx];
  const info = $('#flowInfo');
  if (a && info) info.innerHTML = `<b>${esc(albumLabel(a))}</b><span>${esc(a.artist)}</span>`;
}
function flowGo(i) { flowIdx = Math.max(0, Math.min(flowItems.length - 1, i)); layoutFlow(); }
(() => {
  let x0 = null, i0 = 0, moved = false, wheelT = 0;
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('#flow') || e.button) return;
    x0 = e.clientX; i0 = flowIdx; moved = false;
  });
  document.addEventListener('pointermove', (e) => {
    if (x0 === null) return;
    const dx = e.clientX - x0;
    if (Math.abs(dx) > 8) { moved = true; $('#flow')?.classList.add('drag'); }
    const ni = Math.max(0, Math.min(flowItems.length - 1, i0 - Math.round(dx / (isMobile() ? 60 : 90))));
    if (ni !== flowIdx) flowGo(ni);
  });
  document.addEventListener('pointerup', () => { x0 = null; $('#flow')?.classList.remove('drag'); });
  document.addEventListener('click', (e) => {
    const fl = e.target.closest('#flow .fl');
    if (!fl) return;
    if (moved) { moved = false; e.stopPropagation(); e.preventDefault(); return; }
    if (e.target.closest('[data-act]')) return;
    const i = +fl.dataset.fi;
    if (i === flowIdx) location.hash = '#/album/' + enc(flowItems[i].key);
    else flowGo(i);
  }, true);
  document.addEventListener('wheel', (e) => {
    if (!e.target.closest('#flow') || (Math.abs(e.deltaX) < Math.abs(e.deltaY) && !e.shiftKey)) return;
    e.preventDefault();
    const now = Date.now();
    if (now - wheelT < 120) return;
    wheelT = now;
    flowGo(flowIdx + Math.sign(e.deltaX || e.deltaY));
  }, { passive: false });
  addEventListener('resize', layoutFlow);
})();

/* Inclinación 3D que sigue al cursor */
(() => {
  let cur = null;
  const target = (el) => el.querySelector('.alb-3d') || el;
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    const el = e.target.closest?.('[data-tilt]');
    if (cur && cur !== el) { const t = target(cur); t.style.removeProperty('--rx'); t.style.removeProperty('--ry'); cur = null; }
    if (!el) return;
    cur = el;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
    const t = target(el);
    t.style.setProperty('--ry', (px * 26).toFixed(1) + 'deg');
    t.style.setProperty('--rx', (-py * 22).toFixed(1) + 'deg');
    t.style.setProperty('--gx', (Math.atan2(py, px) * 180 / Math.PI + 90).toFixed(0));
  }, { passive: true });
})();

function rowsHTML(ids, { numbers = false, album = true } = {}) {
  const cur = current()?.id;
  return ids.map((id, i) => {
    const t = S.tracks.get(id);
    if (!t) return '';
    const fav = S.favorites.has(id);
    const art = artOf(t);
    return `<div class="row${cur === id ? ' playing' : ''}" data-i="${i}" data-id="${esc(id)}" tabindex="0"${peekAttr(art)}>
      <div class="c-num"><span class="num">${String(numbers && t.track ? t.track : i + 1).padStart(2, '0')}</span></div>
      <div class="c-art">${artHTML(art, t.title, 'sm')}</div>
      <div class="c-title"><div class="c-t">${esc(t.title)}${hasVideo(t) ? '<span class="tag">VIDEO</span>' : ''}${t.link ? '<span class="tag net">ENLACE</span>' : ''}</div><div class="c-sub">${esc(t.artist)}</div></div>
      ${album ? `<div class="c-album">${esc(PLACEHOLDER_ALBUM.test(t.album) ? '—' : t.album)}</div>` : '<div></div>'}
      <button class="c-fav${fav ? ' on' : ''}" data-act="fav" aria-label="Me gusta">${icon(fav ? 'heart-fill' : 'heart')}</button>
      <div class="c-dur">${t.duration ? fmt(t.duration) : ''}</div>
      <button class="c-more" data-act="more" aria-label="Más opciones">${icon('more')}</button>
    </div>`;
  }).join('');
}
function listHTML(ids, opts = {}) {
  const album = opts.album !== false;
  const head = opts.header
    ? `<div class="lhead"><div>#</div><div class="c-art"></div><div>Título</div><div>${album ? 'Álbum' : ''}</div><div></div><div class="c-dur">Dur.</div><div></div></div>`
    : '';
  return `<div class="list${opts.numbers ? ' noart' : ''}">${head}${rowsHTML(ids, { ...opts, album })}</div>`;
}
function sortedIds(sort = S.sort) {
  const arr = [...S.tracks.values()];
  const c = (a, b) => coll.compare(a || '', b || '');
  const by = {
    title: (a, b) => c(a.title, b.title) || c(a.artist, b.artist),
    artist: (a, b) => c(a.artist, b.artist) || c(a.album, b.album) || (a.disc || 0) - (b.disc || 0) || (a.track || 0) - (b.track || 0),
    album: (a, b) => c(a.album, b.album) || (a.disc || 0) - (b.disc || 0) || (a.track || 0) - (b.track || 0),
    added: (a, b) => (b.addedAt || 0) - (a.addedAt || 0) || c(a.title, b.title),
  };
  return arr.sort(by[sort] || by.title).map((t) => t.id);
}
const totalDuration = (ids) => ids.reduce((s, id) => s + (S.tracks.get(id)?.duration || 0), 0);
const notFound = () => `<section class="welcome"><div><h1 class="mega">No está <em>aquí</em></h1><p class="lead">Puede que lo hayas eliminado.</p>${btn('go-home', 'Volver al inicio', '', 'grad')}</div></section>`;
const bigCube = () => `<div class="hero-cube" aria-hidden="true"><span class="cube"><i class="f1"></i><i class="f2"></i><i class="f3"></i><i class="f4"></i><i class="f5"></i><i class="f6"></i></span></div>`;

function emptyState() {
  return `<section class="welcome">
    <div>
      <h1 class="mega"><span>Tu música,</span><span>en 3D.</span></h1>
      <p class="lead">Sube tus canciones y videos. Órbita los guarda en este dispositivo, los convierte en discos que giran y los sigue tocando aunque bloquees la pantalla.</p>
      <div class="actions">${btn('import', 'Subir música o videos', 'upload', 'grad')}${btn('import-folder', 'Una carpeta', 'folder')}${btn('import-playlist', 'Traer playlists', 'swap')}</div>
      <p class="hint">También puedes arrastrar archivos aquí · mp3 · m4a · flac · wav · ogg · mp4 · webm · mov</p>
    </div>
    ${bigCube()}
    <div class="facts">
      <div class="fact" data-tilt><b>Suena de fondo</b><span>Con la pantalla apagada, en otra app o en otra pestaña.</span></div>
      <div class="fact" data-tilt><b>Videos</b><span>Si el video se llama como la canción, se unen solos.</span></div>
      <div class="fact" data-tilt><b>Letras</b><span>Busca la letra sola y la va marcando mientras suena.</span></div>
      <div class="fact" data-tilt><b>Modo oscuro</b><span>Cámbialo con el botón de sol / luna de arriba.</span></div>
    </div>
  </section>`;
}

/* Tarjeta grande con la portada de lo que suena (o lo último que escuchaste) */
function nowCardHTML() {
  const t = current() || S.tracks.get(S.recent[0]);
  if (!t) return '';
  const art = artOf(t), playing = current()?.id === t.id;
  const meta = [PLACEHOLDER_ALBUM.test(t.album) ? '' : t.album, t.year, t.genre].filter(Boolean).map(esc).join(' · ');
  return `<section class="now-card">
    <div class="now-bg" style="${art ? `background-image:url('${esc(art)}')` : ''}"></div>
    <button class="now-cover" data-act="${playing ? 'open-np' : 'play-one'}" data-id="${esc(t.id)}" aria-label="Abrir">${artHTML(art, t.title)}</button>
    <div class="now-info">
      <span class="eyebrow">${playing ? 'Sonando ahora' : 'Seguir escuchando'}</span>
      <h2 class="now-t">${esc(t.title)}</h2>
      ${lib().artists.has(artistKey(t)) ? `<a class="now-a" href="#/artist/${enc(artistKey(t))}">${esc(t.artist)}</a>` : `<span class="now-a">${esc(t.artist)}</span>`}
      ${meta ? `<p class="sub">${meta}</p>` : ''}
      <div class="actions">${playing ? btn('toggle', 'Pausa / Play', 'play', 'grad') + btn('open-np', 'Ver en grande', 'expand') : btn('play-one', 'Reproducir', 'play', 'grad', `data-id="${esc(t.id)}"`)}${art ? '' : btn('m-cover-now', 'Buscar portada', 'search', '', `data-id="${esc(t.id)}"`)}</div>
    </div>
  </section>`;
}

const ROUTES = {
  home() {
    if (!S.tracks.size) return emptyState();
    const L = lib();
    const recent = [], seen = new Set();
    for (const id of S.recent) {
      const t = S.tracks.get(id);
      if (!t) continue;
      const k = albumKey(t);
      if (seen.has(k)) continue;
      seen.add(k);
      const a = L.albums.get(k);
      if (a && albumShown(a)) recent.push(a);
      if (recent.length >= 12) break;
    }
    const all = shownAlbums().sort((a, b) => b.addedAt - a.addedAt);
    const total = [...S.tracks.values()].reduce((s, t) => s + (t.duration || 0), 0);
    let out = `<header class="home-h"><div class="stats">${[[S.tracks.size, 'canción', 'canciones'], [shownArtists().length, 'artista', 'artistas'], [shownAlbums().length, 'disco', 'discos']]
        .map(([n, a, b]) => `<span class="stat"><b>${n}</b> ${n === 1 ? a : b}</span>`).join('')}<span class="stat"><b>${fmtLong(total)}</b> de música</span></div><div class="actions">${btn('shuffle-all', 'Mezclar todo', 'shuffle', 'grad')}</div></header>`;
    out += nowCardHTML();
    out += flowHTML(all.slice(0, 24));
    setTimeout(layoutFlow, 0);
    out += section('Artistas', lineupHTML(12), '#/artists');
    if (recent.length) out += section('Volver a escuchar', shelf(recent.map(albumCard)));
    if (S.playlists.length) out += section('Tus listas', `<div class="stacks">${S.playlists.slice(0, 6).map(playlistCard).join('')}</div>`, '#/playlists');
    const favs = [...S.favorites].filter((id) => S.tracks.has(id)).reverse().slice(0, 6);
    if (favs.length) { S.viewList = favs; out += section('Te encantan', listHTML(favs), '#/favorites'); }
    return out;
  },

  library() { location.replace('#/artists'); return ''; },

  resumen(p) { return summaryHTML(PERIODS.some((x) => x[0] === p) ? p : 'week'); },

  songs() {
    if (!S.tracks.size) return emptyState();
    const ids = sortedIds();
    S.viewList = ids;
    const opts = [['title', 'Título'], ['artist', 'Artista'], ['album', 'Álbum'], ['added', 'Recientes']]
      .map(([v, l]) => `<option value="${v}"${S.sort === v ? ' selected' : ''}>Ordenar: ${l}</option>`).join('');
    return pageHead('Canciones', `${plural(ids.length, 'canción', 'canciones')} · ${fmtLong(totalDuration(ids))}`,
      btn('play-list', 'Reproducir', 'play', 'grad') + btn('shuffle-list', 'Mezclar', 'shuffle'))
      + `<div class="toolbar"><select class="sel" data-change="sort" aria-label="Ordenar">${opts}</select>${btn('select', 'Seleccionar', 'list')}</div>`
      + listHTML(ids, { header: true })
      + `<div class="footnote"><span id="storageInfo"></span>${[...S.tracks.values()].some(isOwnTrack) ? '<button data-act="clear-library">Vaciar biblioteca</button>' : ''}<button data-act="toggle-online">Portadas y letras automáticas: ${onlineArtOn() ? 'sí' : 'no'}</button></div>`;
  },

  // Ya no hay sección de Videos: los videos están en Canciones (con la etiqueta VIDEO)
  videos() { location.replace('#/songs'); return ''; },

  albums() {
    if (!S.tracks.size) return emptyState();
    const list = shownAlbums().sort((a, b) => coll.compare(albumLabel(a), albumLabel(b)));
    const hid = lib().albums.size - list.length;
    return pageHead('Discos', plural(list.length, 'disco', 'discos') + (hid ? ` · ${hid} ${hid === 1 ? 'oculto' : 'ocultos'}` : ''), btn('choose-albums', 'Elegir cuáles ver', 'album')) + grid(list.map(albumCard));
  },

  album(key) {
    const a = lib().albums.get(key);
    if (!a) return notFound();
    const ids = a.tracks.map((t) => t.id);
    S.viewList = ids;
    const meta = [a.year, plural(ids.length, 'canción', 'canciones'), fmtLong(totalDuration(ids))].filter(Boolean).map(esc).join(' · ');
    return `<section class="hero"><div class="alb" data-tilt>${albumCover(a)}</div>
      <div><span class="eyebrow">${PLACEHOLDER_ALBUM.test(a.title) ? 'Sueltas' : 'Disco'}</span><h1 class="mega">${esc(albumLabel(a))}</h1>
      <a class="hero-artist" href="#/artist/${enc(a.artistKey)}">${esc(a.artist)}</a>
      <p class="sub">${meta}</p>
      <div class="actions">${btn('play-list', 'Reproducir', 'play', 'grad')}${btn('shuffle-list', 'Mezclar', 'shuffle')}${btn('select', 'Seleccionar', 'list')}<button class="btn icon-only" data-act="album-menu" data-key="${esc(a.key)}" aria-label="Ocultar o eliminar disco" title="Ocultar o eliminar">${icon('more')}</button></div></div></section>`
      + listHTML(ids, { numbers: true, album: false });
  },

  artists() {
    if (!S.tracks.size) return emptyState();
    const n = shownArtists().length;
    return pageHead('Artistas', plural(n, 'artista', 'artistas') + ' · más canciones = esfera más grande',
      (n || S.removedArtists.size) ? btn('choose-artists', 'Elegir artistas', 'user') : '')
      + (n ? lineupHTML() : '<p class="lead">No tienes artistas guardados. Tus canciones siguen en <a href="#/songs">Canciones</a>.</p>');
  },

  artist(key) {
    const L = lib();
    const ar = L.artists.get(key);
    if (!ar) return notFound();
    const albums = [...ar.albums].map((k) => L.albums.get(k)).filter(Boolean)
      .sort((a, b) => (b.year || '').localeCompare(a.year || '') || coll.compare(a.title, b.title));
    const ids = albums.flatMap((a) => a.tracks.map((t) => t.id));
    S.viewList = ids;
    return `<section class="artist-head"><div class="ob t1"><span class="ob-ball">${artHTML(artistArt(ar), ar.name)}</span></div>
      <div><span class="eyebrow">Artista</span><h1 class="mega">${esc(ar.name)}</h1>
      <p class="sub">${plural(albums.length, 'disco', 'discos')} · ${plural(ids.length, 'canción', 'canciones')}</p>
      <div class="actions" style="margin-top:20px">${btn('play-list', 'Reproducir', 'play', 'grad')}${btn('shuffle-list', 'Mezclar', 'shuffle')}${btn('select', 'Seleccionar', 'list')}<button class="btn icon-only" data-act="artist-menu" data-key="${esc(ar.key)}" aria-label="Ocultar o eliminar artista" title="Ocultar o eliminar">${icon('more')}</button></div></div></section>`
      + section('Discos', grid(albums.map(albumCard)), '', albums.length)
      + section('Canciones', listHTML(ids), '', ids.length);
  },

  favorites() {
    const ids = [...S.favorites].filter((id) => S.tracks.has(id)).reverse();
    S.viewList = ids;
    const head = pageHead('Me <em>gusta</em>', plural(ids.length, 'canción', 'canciones'),
      ids.length ? btn('play-list', 'Reproducir', 'play', 'grad') + btn('shuffle-list', 'Mezclar', 'shuffle') + btn('select', 'Seleccionar', 'list') : '');
    if (!ids.length) return head + '<p class="lead">Toca el corazón de cualquier canción para guardarla aquí.</p>';
    return head + listHTML(ids, { header: true });
  },

  playlists() {
    return pageHead('Listas', plural(S.playlists.length, 'lista', 'listas'), btn('import-playlist', 'Traer de otra app', 'swap', 'grad'))
      + `<div class="stacks">${[newCard('new-playlist', 'plus', 'Nueva lista', 'empieza de cero'), newCard('import-playlist', 'swap', 'Traer de otra app', 'Spotify · Apple Music · M3U · texto'), ...S.playlists.map(playlistCard)].join('')}</div>`;
  },

  playlist(id) {
    const p = findPl(id);
    if (!p) return notFound();
    const ids = p.ids.filter((x) => S.tracks.has(x));
    const miss = p.missing || [];
    S.viewList = ids;
    S.viewCtx = { playlist: p.id };
    const sub = [plural(ids.length, 'canción', 'canciones'), ids.length && fmtLong(totalDuration(ids)), miss.length && `faltan ${miss.length}`].filter(Boolean).join(' · ');
    let out = `<section class="hero"><div class="stk">${stackHTML(ids, p.name)}</div>
      <div><span class="eyebrow">${p.imported ? 'Lista importada' : 'Lista'}</span><h1 class="mega">${esc(p.name)}</h1>
      <p class="sub">${sub}</p>
      <div class="actions">
        ${ids.length ? btn('play-list', 'Reproducir', 'play', 'grad') + btn('shuffle-list', 'Mezclar', 'shuffle') : ''}
        <button class="btn icon-only" data-act="share-playlist" data-pl="${p.id}" aria-label="Compartir o exportar" title="Compartir o exportar">${icon('share')}</button>
        <button class="btn icon-only" data-act="rename-playlist" data-pl="${p.id}" aria-label="Renombrar" title="Renombrar">${icon('edit')}</button>
        <button class="btn icon-only" data-act="delete-playlist" data-pl="${p.id}" aria-label="Eliminar lista" title="Eliminar lista">${icon('trash')}</button>
      </div></div></section>`;
    out += ids.length ? listHTML(ids, { header: true })
      : `<p class="lead">${miss.length ? 'Todavía no tienes ninguna de estas canciones.' : 'Esta lista está vacía. Usa <b>···</b> en cualquier canción › «Añadir a una playlist».'}</p>`;
    if (miss.length) {
      out += `<section class="missing"><div class="section-h"><h2>Te faltan<small>${miss.length}</small></h2><button class="link" data-act="clear-missing" data-pl="${p.id}">Quitar de la lista</button></div>
        <p class="sub" style="margin:-12px 0 14px">Cuando subas estas canciones se agregan solas aquí.</p>
        <div class="list noart">${miss.map((m, i) => `<div class="row"><div class="c-num"><span class="num">${String(i + 1).padStart(2, '0')}</span></div><div class="c-art"></div>
          <div class="c-title"><div class="c-t">${esc(m.title)}</div><div class="c-sub">${esc(m.artist || '—')}</div></div><div></div><div></div><div></div><div></div></div>`).join('')}</div></section>`;
    }
    return out;
  },

  search(q) {
    return `<label class="search big">${icon('search')}<input id="searchPage" type="search" placeholder="Busca algo…" value="${esc(q)}" autocomplete="off" spellcheck="false"></label>
      <div id="results">${searchResults(q)}</div>`;
  },

  import(code) {
    setTimeout(() => fillSharedImport(code), 0);
    return `<div id="sharedImport"><p class="sub">Leyendo la lista compartida…</p></div>`;
  },
};

let sharedPending = null;
async function fillSharedImport(code) {
  const box = $('#sharedImport');
  if (!box) return;
  try {
    const pl = await unpackPlaylist(code);
    sharedPending = pl;
    const ix = buildIndex();
    const found = pl.entries.filter((e) => matchEntry(e, ix)).length;
    box.innerHTML = `<section class="hero"><div class="stk">${stackHTML([], pl.name)}</div>
      <div><span class="eyebrow">Lista compartida</span><h1 class="mega">${esc(pl.name)}</h1>
      <p class="sub">${plural(pl.entries.length, 'pista', 'pistas')} · tienes ${found} en este dispositivo</p>
      <div class="actions">${btn('save-shared', 'Guardar lista', 'download', 'grad')}${btn('go-home', 'Ahora no')}</div></div></section>
      <div class="list noart">${pl.entries.slice(0, 300).map((e, i) => `<div class="row"><div class="c-num"><span class="num">${String(i + 1).padStart(2, '0')}</span></div><div class="c-art"></div>
        <div class="c-title"><div class="c-t">${esc(e.title)}</div><div class="c-sub">${esc(e.artist || '—')}</div></div><div></div><div></div><div></div><div></div></div>`).join('')}</div>`;
  } catch (e) {
    console.warn(e);
    box.innerHTML = `<section class="welcome"><h1 class="mega">Enlace<br><em>roto.</em></h1><p class="lead">No pude leer esta lista. Pide que te vuelvan a copiar el enlace completo.</p>${btn('go-home', 'Ir al inicio', '', 'ink')}</section>`;
  }
}

function searchResults(q) {
  const n = norm(q);
  S.viewList = [];
  if (!S.tracks.size) return emptyState();
  if (!n) return `<p class="sub">Busca por título, artista o disco.</p>${S.tracks.size ? section('O mira el cartel', lineupHTML(30)) : ''}`;
  const L = lib();
  const words = n.split(/\s+/);
  const match = (s) => words.every((w) => s.includes(w));
  const tracks = [...S.tracks.values()].filter((t) => match(norm(`${t.title} ${t.artist} ${t.album} ${t.albumArtist}`))).slice(0, 150);
  const albums = [...L.albums.values()].filter((a) => match(norm(`${a.title} ${a.artist}`))).slice(0, 14);
  const artists = [...L.artists.values()].filter((a) => match(a.key)).slice(0, 14);
  if (!tracks.length && !albums.length && !artists.length) return `<h2 class="mega" style="font-size:clamp(40px,7vw,90px)">Nada para<br><em>«${esc(q)}»</em></h2>`;
  S.viewList = tracks.map((t) => t.id);
  let out = '';
  if (artists.length) out += section('Artistas', shelf(artists.map(artistCard)), '', artists.length);
  if (albums.length) out += section('Discos', shelf(albums.map(albumCard)), '', albums.length);
  if (tracks.length) out += section('Pistas', listHTML(S.viewList), '', tracks.length);
  return out;
}
function onSearch(q, from) {
  if (from !== $('#search')) $('#search').value = q;
  if (S.route !== 'search') { location.hash = '#/search/' + enc(q); return; }
  const pageInput = $('#searchPage');
  if (pageInput && from !== pageInput) pageInput.value = q;
  history.replaceState(null, '', '#/search/' + enc(q));
  S.param = q;
  $('#results').innerHTML = searchResults(q);
  markPlaying();
}

function parseRoute() {
  const raw = location.hash.replace(/^#\/?/, '');
  const [r = '', ...rest] = raw.split('/');
  let p = '';
  try { p = decodeURIComponent(rest.join('/')); } catch { p = rest.join('/'); }
  return [Object.hasOwn(ROUTES, r) ? r : 'home', p];
}
function render(keepScroll = false) {
  const [r, p] = parseRoute();
  const top = view.scrollTop;
  if (r !== S.route || p !== S.param) { S.selecting = false; S.sel.clear(); }
  S.route = r; S.param = p;
  S.viewList = []; S.viewCtx = {};
  view.innerHTML = ROUTES[r](p);
  view.scrollTop = keepScroll ? top : 0;
  updateNav(); markPlaying(); closeMenu(); paintVinyls(view); startOrbs(view); markSelection();
  if (r === 'search') {
    const i = $('#searchPage');
    if (document.activeElement !== $('#search')) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  }
  if (r === 'songs') showStorage();
}
const rerender = () => {
  if (S.route === 'search') { onSearch(S.param, null); return; }
  if (S.route === 'import') return;
  render(true);
};
function updateNav() {
  $$('.tabs a[data-r]').forEach((a) => a.classList.toggle('active', a.dataset.r.split(' ').includes(S.route)));
  hidePeek();
}

/* Carátula que sigue al cursor al pasar por el cartel y las pistas */
const peek = $('#peek');
let peekUrl = null;
function hidePeek() { peek.classList.remove('on'); peekUrl = null; }
document.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse') return;
  const el = e.target.closest?.('[data-peek]');
  if (!el || el.closest('.np, .menu, .queue')) { if (peekUrl) hidePeek(); return; }
  const url = el.dataset.peek;
  if (url !== peekUrl) { peekUrl = url; peek.src = url; }
  peek.classList.add('on');
  peek.style.left = e.clientX + 130 + 'px';
  peek.style.top = e.clientY + 'px';
}, { passive: true });
document.addEventListener('pointerleave', hidePeek);
async function showStorage() {
  try {
    const { usage, quota } = await navigator.storage.estimate();
    const gb = (b) => (b / 1024 ** 3).toFixed(b > 1024 ** 3 * 10 ? 0 : 1) + ' GB';
    const el = $('#storageInfo');
    if (el) el.textContent = `${gb(usage)} usados de ${gb(quota)} disponibles en este navegador`;
  } catch { /* no soportado */ }
}

/* Cola */
let qOpen = false;
function toggleQueue(force) {
  qOpen = force ?? !qOpen;
  $('#queue').classList.toggle('open', qOpen);
  $$('[data-act="queue"]').forEach((b) => b.classList.toggle('on', qOpen));
  if (qOpen) renderQueue();
}
function qrow(t, i, now = false) {
  return `<div class="qrow${now ? ' now' : ''}" data-qi="${i}">
    <span class="q-i">${now ? '▶' : String(i - S.qi).padStart(2, '0')}</span>
    <span class="q-t">${esc(t.title)}<small>${esc(t.artist)}</small></span>
    <span>${t.duration ? fmt(t.duration) : ''}</span>
    ${now ? '<span></span>' : `<button class="q-x" data-act="q-remove" data-qi="${i}" aria-label="Quitar">${icon('x')}</button>`}</div>`;
}
function renderQueue() {
  if (!qOpen) return;
  const t = current();
  $('#qNow').innerHTML = t ? qrow(t, S.qi, true) : '<p class="q-empty">Nada sonando</p>';
  const up = S.queue.slice(S.qi + 1, S.qi + 251);
  $('#qList').innerHTML = up.length
    ? up.map((id, k) => { const x = S.tracks.get(id); return x ? qrow(x, S.qi + 1 + k) : ''; }).join('')
    : '<p class="q-empty">No hay más canciones en la cola.</p>';
}

/* Modo claro / oscuro */
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('prisma:theme', t); } catch { /* sin almacenamiento */ }
  $('meta[name=theme-color]').content = t === 'light' ? '#f6f6f5' : '#0d0d0e';
  toast(t === 'light' ? 'Modo claro' : 'Modo oscuro', 1400);
}

/* =========================================================
   Vinilos con personalidad: cada disco toma los colores de su
   portada y un estilo propio (de color, marmoleado, salpicado,
   partido, con la imagen impresa, humo, clásico negro o blanco).
   Los sencillos giran a 45 rpm; los álbumes, a 33⅓.
   ========================================================= */
const PAL = new Map();
function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function coverPalette(url) {
  if (!url) return Promise.resolve(null);
  if (PAL.has(url)) return PAL.get(url);
  const pr = new Promise((res) => {
    const im = new Image();
    im.onload = () => {
      try {
        const N = 36, cv = document.createElement('canvas');
        cv.width = cv.height = N;
        const g = cv.getContext('2d', { willReadFrequently: true });
        g.drawImage(im, 0, 0, N, N);
        const d = g.getImageData(0, 0, N, N).data, bk = new Map();
        let lum = 0, sat = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const [, s, l] = rgb2hsl(d[i], d[i + 1], d[i + 2]);
          lum += l; sat += s * (1 - Math.abs(2 * l - 1)); n++;
          const k = ((d[i] >> 5) << 6) | ((d[i + 1] >> 5) << 3) | (d[i + 2] >> 5);
          const e = bk.get(k) || [0, 0, 0, 0];
          e[0] += d[i]; e[1] += d[i + 1]; e[2] += d[i + 2]; e[3]++;
          bk.set(k, e);
        }
        const cand = [...bk.values()].map(([r, gg, b, cnt]) => {
          r /= cnt; gg /= cnt; b /= cnt;
          const [, s, l] = rgb2hsl(r, gg, b);
          return { c: [r, gg, b].map(Math.round), s, l, cnt, score: cnt * (0.25 + s) * (l > 0.1 && l < 0.92 ? 1 : 0.35) };
        }).sort((a, b) => b.score - a.score);
        const pick = [];
        for (const x of cand) {
          if (pick.every((p) => Math.hypot(p.c[0] - x.c[0], p.c[1] - x.c[1], p.c[2] - x.c[2]) > 64)) pick.push(x);
          if (pick.length === 3) break;
        }
        while (pick.length < 3) pick.push(pick[pick.length - 1] || { c: [30, 30, 34], s: 0, l: 0.15 });
        // share: cuánto de la portada ocupa su color principal (y los parecidos)
        const main = pick[0].c;
        const near = cand.filter((x) => Math.hypot(x.c[0] - main[0], x.c[1] - main[1], x.c[2] - main[2]) < 60).reduce((s, x) => s + x.cnt, 0);
        res({ cols: pick.map((p) => p.c), lum: lum / n, sat: sat / n, share: near / n });
      } catch { res(null); }
    };
    im.onerror = () => res(null);
    im.src = url;
  });
  PAL.set(url, pr);
  return pr;
}
// Qué tanto le queda cada estilo a una portada (más un pequeño toque al azar, fijo por álbum)
function kindScores(pal, seed) {
  if (pal.sat < 0.07) return { [pal.lum < 0.5 ? 'classic' : 'white']: 9 };
  const [c0, ...rest] = pal.cols;
  // para «partido» solo cuentan colores de verdad (el negro o el blanco de una foto no)
  const colored = rest.filter((x) => { const [, s, l] = rgb2hsl(...x); return l > 0.14 && l < 0.9 && s > 0.15; });
  const contrast = colored.length ? Math.max(...colored.map((x) => Math.hypot(x[0] - c0[0], x[1] - c0[1], x[2] - c0[2]))) : 0;
  let h = hashStr(seed + '#estilo');
  const n = () => ((h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0) % 1000) / 4000;
  return {
    color: pal.share * 2 + n(), smoke: (1 - pal.lum) * 1.4 + n(), split: contrast / 150 + n(),
    picture: pal.lum * 1.4 + n(), marble: pal.sat * 3 + 0.3 + n(), splatter: pal.sat * 2.6 + 0.25 + n(),
  };
}
// Reparte los estilos en toda la biblioteca: cada álbum el que mejor le queda, sin repetir de más.
// Se reparte por orden de llegada, así que un álbum no cambia de vinilo cuando subes otros.
const KINDS = { sig: null, pr: null };
function albumKinds() {
  const albums = [...lib().albums.values()]
    .map((a) => ({ key: a.key, url: a.artId ? S.artUrls.get(a.artId) : null, first: Math.min(...a.tracks.map((t) => t.addedAt || 0)) }))
    .filter((a) => a.url)
    .sort((p, q) => p.first - q.first || (p.key < q.key ? -1 : 1));
  const sig = albums.map((a) => a.key + '|' + a.url).join('\n');
  if (KINDS.sig === sig) return KINDS.pr;
  KINDS.sig = sig;
  KINDS.pr = (async () => {
    const used = {}, out = new Map();
    for (const a of albums) {
      const pal = await coverPalette(a.url);
      if (!pal) continue;
      let best = null, bs = -1e9;
      for (const [k, v] of Object.entries(kindScores(pal, a.key))) { const s = v - 0.9 * (used[k] || 0); if (s > bs) { bs = s; best = k; } }
      used[best] = (used[best] || 0) + 1;
      out.set(a.key, best);
    }
    return out;
  })();
  return KINDS.pr;
}
function vinylLook(pal, seed, url, forced) {
  let h = hashStr(seed);
  const rnd = () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0) % 10000) / 10000;
  // b: el color más distinto de a (si todos se parecen, una versión más clara u oscura de a)
  const [c0, ...rest] = pal.cols;
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  const isColor = (x) => { const [, s, l] = rgb2hsl(...x); return l > 0.14 && l < 0.9 && s > 0.15; };
  rest.sort((p, q) => (isColor(q) - isColor(p)) || dist(q, c0) - dist(p, c0));
  const a = `rgb(${c0.join(' ')})`;
  const lum0 = (c0[0] * 0.3 + c0[1] * 0.59 + c0[2] * 0.11) / 255;
  const b = dist(rest[0], c0) > 95 ? `rgb(${rest[0].join(' ')})` : `color-mix(in srgb, ${a} 45%, ${lum0 > 0.5 ? '#141414' : '#fff'})`;
  const c = `rgb(${(rest[1] || rest[0]).join(' ')})`;
  // El estilo sale del carácter de la portada: un color que domina → disco de ese color;
  // oscura → humo; dos colores opuestos → partido; clara → con la imagen; muy colorida → marmoleado o salpicado
  const contrast = dist(c0, rest[0]);
  const kind = forced || (pal.sat < 0.07 ? (pal.lum < 0.5 ? 'classic' : 'white')
    : pal.share > 0.72 ? 'color'
    : pal.lum < 0.28 ? 'smoke'
    : contrast > 170 ? 'split'
    : pal.lum > 0.6 ? 'picture'
    : pal.sat > 0.3 ? ['marble', 'splatter'][h % 2]
    : ['picture', 'marble', 'splatter', 'smoke'][h % 4]);
  const groove = 'repeating-radial-gradient(circle, rgba(0,0,0,.2) 0 1px, transparent 1px 3px)';
  const img = `url("${url}") center / cover no-repeat`;
  let bg, lbl = img;
  switch (kind) {
    case 'classic': bg = `${groove}, radial-gradient(circle, transparent 0 62%, ${a} 62.4% 63%, transparent 63.4%), #161618`; break;
    case 'white': bg = `${groove}, radial-gradient(circle at 35% 30%, #fbfaf6, #dcd9d1)`; break;
    case 'color': bg = `${groove}, radial-gradient(circle at 32% 28%, color-mix(in srgb, ${a} 55%, white), ${a} 42%, color-mix(in srgb, ${a} 65%, black))`; break;
    case 'marble': {
      const r0 = Math.round(rnd() * 360);
      bg = `${groove}, radial-gradient(circle at ${20 + rnd() * 60}% ${20 + rnd() * 60}%, ${c} 0 8%, transparent 26%), conic-gradient(from ${r0}deg at ${40 + rnd() * 20}% ${40 + rnd() * 20}%, ${a}, ${b} 18%, ${a} 30%, ${c} 46%, ${b} 60%, ${a} 74%, ${b} 88%, ${a})`;
      break;
    }
    case 'splatter': {
      const spots = [];
      for (let i = 0; i < 16; i++) { const s = (2 + rnd() * 6).toFixed(1); spots.push(`radial-gradient(circle at ${(8 + rnd() * 84).toFixed(1)}% ${(8 + rnd() * 84).toFixed(1)}%, ${i % 3 ? b : c} 0 ${s}%, transparent ${(+s + 0.6).toFixed(1)}%)`); }
      bg = `${groove}, ${spots.join(', ')}, ${a}`;
      break;
    }
    case 'split': bg = `${groove}, linear-gradient(${Math.round(rnd() * 180)}deg, ${a} 50%, ${b} 50%)`; break;
    case 'picture': bg = `radial-gradient(circle, transparent 0 46%, rgba(0,0,0,.35) 47% 48%, transparent 48.5%), ${img}`; lbl = `radial-gradient(circle at 35% 30%, color-mix(in srgb, ${b} 70%, white), ${b})`; break;
    case 'smoke': bg = `${groove}, radial-gradient(ellipse at ${20 + rnd() * 30}% ${25 + rnd() * 30}%, color-mix(in srgb, ${b} 80%, transparent), transparent 55%), radial-gradient(ellipse at ${55 + rnd() * 25}% ${50 + rnd() * 30}%, color-mix(in srgb, ${c} 75%, transparent), transparent 50%), color-mix(in srgb, ${a} 85%, black)`; break;
  }
  return { kind, bg, lbl, accent: a };
}
const VINYL_NAMES = { classic: 'negro clásico', white: 'blanco', color: 'de color', marble: 'marmoleado', splatter: 'salpicado', split: 'partido', picture: 'con imagen', smoke: 'humo' };
async function paintVinyl(el) {
  const url = el.dataset.vurl;
  if (!url) { el.style.removeProperty('--vbg'); el.style.removeProperty('--lbl'); delete el.dataset.kind; return; }
  el.style.setProperty('--lbl', `url("${url}") center / cover no-repeat`);
  const pal = await coverPalette(url);
  if (!pal || el.dataset.vurl !== url) return;
  let forced = null;
  try { forced = (await albumKinds()).get(el.dataset.vseed); } catch { /* sin reparto */ }
  if (el.dataset.vurl !== url) return;
  const v = vinylLook(pal, el.dataset.vseed || url, url, forced);
  el.style.setProperty('--vbg', v.bg);
  el.style.setProperty('--lbl', v.lbl);
  el.style.setProperty('--vacc', v.accent);
  el.dataset.kind = v.kind;
  el.title = 'Vinilo ' + VINYL_NAMES[v.kind];
}
function paintVinyls(root = document) { root.querySelectorAll('[data-vurl]').forEach(paintVinyl); }

/* =========================================================
   Mini reproductor flotante (computadora): una ventanita que queda
   encima de todo, con la portada, la letra y los controles.
   Usa Document Picture-in-Picture (Chrome / Edge); si no existe,
   aparece flotando dentro de la página.
   ========================================================= */
const mini = { win: null, root: null, style: 'disc', id: null, lines: null, idx: -1 };
try { mini.style = localStorage.getItem('prisma:mini') || 'disc'; } catch { /* sin almacenamiento */ }
const ARC = { r: 47, a: 50 };
const arcPt = (deg) => [50 + ARC.r * Math.cos(deg * Math.PI / 180), 50 + ARC.r * Math.sin(deg * Math.PI / 180)];
const arcD = (() => { const [x1, y1] = arcPt(-ARC.a), [x2, y2] = arcPt(ARC.a); return `M${x1.toFixed(2)} ${y1.toFixed(2)} A${ARC.r} ${ARC.r} 0 0 1 ${x2.toFixed(2)} ${y2.toFixed(2)}`; })();
const MINI_SIZE = { disc: [620, 260], card: [660, 340], video: [520, 330] };
const MINI_STYLES = ['disc', 'card', 'video'];

function miniMarkup(inline) {
  const ib = (m, ic, label, cls = '') => `<button class="md-b ${cls}" data-m="${m}" aria-label="${label}" title="${label}">${ic}</button>`;
  const heart = `<svg class="i off"><use href="#i-heart"/></svg><svg class="i on"><use href="#i-heart-fill"/></svg>`;
  const play = `<svg class="i ic-play"><use href="#i-play"/></svg><svg class="i ic-pause"><use href="#i-pause"/></svg>`;
  return `<div class="md ms-${mini.style}${inline ? ' md-inline' : ''}">
    <div class="md-bg"><i class="md-bgi"></i></div>
    <div class="md-disc-area">
      <div class="md-disc"><div class="md-art"></div></div>
      <svg class="md-arc" viewBox="0 0 100 100">
        <path class="md-track" d="${arcD}" pathLength="100"/>
        <path class="md-fill" d="${arcD}" pathLength="100" stroke-dasharray="0 100"/>
        <circle class="md-knob" r="1.7" cx="${arcPt(-ARC.a)[0]}" cy="${arcPt(-ARC.a)[1]}"/>
        <text class="md-tt md-cur" x="84" y="9.5">0:00</text><text class="md-tt md-rem" x="84" y="93.5">-0:00</text>
      </svg>
    </div>
    <div class="md-card">
      <div class="md-art2"><div class="md-hover">${ib('prev', icon('prev'), 'Anterior')}${ib('toggle', play, 'Reproducir o pausar', 'md-play')}${ib('next', icon('next'), 'Siguiente')}</div></div>
      <div class="md-meta"><div class="md-txt"><b class="md-title"></b><span class="md-artist"></span></div>${ib('fav', heart, 'Me gusta', 'md-fav')}</div>
      <div class="md-bar"><i></i></div>
      <div class="md-times"><span class="md-cur"></span><span class="md-rem"></span></div>
    </div>
    <div class="md-main">
      <div class="md-head">
        <div class="md-txt"><span class="md-artist"></span><b class="md-title"></b></div>
        <div class="md-tools">${ib('style', icon('swap'), 'Cambiar diseño')}${ib('shuffle', icon('shuffle'), 'Aleatorio', 'md-shuf')}${ib('repeat', `<svg class="i r-all"><use href="#i-repeat"/></svg><svg class="i r-one"><use href="#i-repeat-1"/></svg>`, 'Repetir', 'md-rep')}${inline ? ib('close', icon('x'), 'Cerrar') : ''}</div>
      </div>
      <div class="md-lyrics"></div>
      <div class="md-ctrl">
        <span class="md-pill">${ib('fav', heart, 'Me gusta', 'md-fav')}${ib('open', icon('expand'), 'Abrir Órbita')}</span>
        <span class="md-pill">${ib('prev', icon('prev'), 'Anterior')}${ib('toggle', play, 'Reproducir o pausar', 'md-play')}${ib('next', icon('next'), 'Siguiente')}</span>
      </div>
    </div>
    <div class="md-card-tools">${ib('style', icon('swap'), 'Cambiar diseño')}${inline ? ib('close', icon('x'), 'Cerrar') : ''}</div>
    <div class="md-vid">
      <video class="md-video" muted playsinline disablepictureinpicture></video>
      <div class="md-vposter"></div>
      <div class="md-vtop">${ib('style', icon('swap'), 'Cambiar diseño')}${ib('open', icon('expand'), 'Abrir la app')}${inline ? ib('close', icon('x'), 'Cerrar') : ''}</div>
      <div class="md-vbottom">
        <div class="md-meta"><div class="md-txt"><b class="md-title"></b><span class="md-artist"></span></div>${ib('fav', heart, 'Me gusta', 'md-fav')}</div>
        <div class="md-bar md-vbar"><i></i></div>
        <div class="md-vctrl"><span class="md-cur"></span>${ib('prev', icon('prev'), 'Anterior')}${ib('toggle', play, 'Reproducir o pausar', 'md-play')}${ib('next', icon('next'), 'Siguiente')}<span class="md-rem"></span></div>
      </div>
    </div>
  </div>`;
}
async function openMini() {
  if (!current()) { toast('Pon una canción primero'); return; }
  if (mini.root) { if (mini.win) mini.win.focus?.(); return; }
  if ('documentPictureInPicture' in window) {
    try {
      const [w, h] = MINI_SIZE[mini.style] || MINI_SIZE.disc;
      const win = await documentPictureInPicture.requestWindow({ width: w, height: h });
      for (const ss of document.styleSheets) {
        try { const st = win.document.createElement('style'); st.textContent = [...ss.cssRules].map((r) => r.cssText).join('\n'); win.document.head.append(st); }
        catch { if (ss.href) { const l = win.document.createElement('link'); l.rel = 'stylesheet'; l.href = ss.href; win.document.head.append(l); } }
      }
      win.document.title = 'Órbita';
      win.document.documentElement.dataset.theme = document.documentElement.dataset.theme;
      win.document.body.className = 'mini-doc';
      const sprite = document.querySelector('svg symbol')?.closest('svg');
      if (sprite) win.document.body.append(sprite.cloneNode(true));
      win.document.body.insertAdjacentHTML('beforeend', miniMarkup(false));
      mini.win = win;
      mini.root = win.document.body;
      win.addEventListener('pagehide', () => { mini.win = null; mini.root = null; mini.id = null; });
      bindMini();
      return;
    } catch (e) { console.warn('Ventana flotante', e); }
  }
  // Sin ventanas flotantes: dentro de la página
  const box = document.createElement('div');
  box.className = 'mini-inline';
  box.innerHTML = miniMarkup(true);
  document.body.append(box);
  mini.root = box;
  bindMini();
  toast('Tu navegador no permite ventanas flotantes; el mini reproductor queda dentro de la página', 4000);
}
function closeMini() {
  if (mini.win) mini.win.close();
  else mini.root?.remove();
  mini.win = null; mini.root = null; mini.id = null;
}
function bindMini() {
  const R = mini.root;
  R.addEventListener('click', (e) => {
    const b = e.target.closest('[data-m]');
    const line = e.target.closest('[data-ml]');
    if (line && mini.lines) { audio.currentTime = Math.max(0, mini.lines[+line.dataset.ml].t); if (audio.paused) audio.play().catch(() => {}); return; }
    if (!b) return;
    const m = b.dataset.m;
    if (m === 'toggle') togglePlay();
    else if (m === 'prev') prev();
    else if (m === 'next') next();
    else if (m === 'fav') toggleFav(current()?.id);
    else if (m === 'shuffle') toggleShuffle();
    else if (m === 'repeat') cycleRepeat();
    else if (m === 'close') closeMini();
    else if (m === 'open') { window.focus(); openNP(); }
    else if (m === 'style') {
      mini.style = MINI_STYLES[(MINI_STYLES.indexOf(mini.style) + 1) % MINI_STYLES.length];
      try { localStorage.setItem('prisma:mini', mini.style); } catch { /* sin almacenamiento */ }
      const md = R.querySelector('.md');
      md.classList.remove('ms-disc', 'ms-card', 'ms-video'); md.classList.add('ms-' + mini.style);
      if (mini.style === 'video' && !video.getAttribute('src')) toast('Esta canción no tiene video: se ve la portada');
      if (mini.win) { const [w, h] = MINI_SIZE[mini.style]; try { mini.win.resizeTo(w, h + (mini.win.outerHeight - mini.win.innerHeight)); } catch { /* el usuario la ajusta */ } }
      mini.id = null;
    }
    miniRender();
  });
  const seekAt = (p) => { const d = audio.duration; if (d) { audio.currentTime = p * d; miniTime(); } };
  const svg = R.querySelector('.md-arc');
  const arcSeek = (e) => {
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const q = pt.matrixTransform(svg.getScreenCTM().inverse());
    const deg = Math.atan2(q.y - 50, q.x - 50) * 180 / Math.PI;
    seekAt(Math.max(0, Math.min(1, (deg + ARC.a) / (2 * ARC.a))));
  };
  svg.addEventListener('pointerdown', (e) => { if (!e.target.closest('.md-track, .md-fill, .md-knob')) return; arcSeek(e); svg.setPointerCapture(e.pointerId); svg.onpointermove = arcSeek; });
  svg.addEventListener('pointerup', () => { svg.onpointermove = null; });
  R.querySelectorAll('.md-bar').forEach((bar) => bar.addEventListener('pointerdown', (e) => { const r = bar.getBoundingClientRect(); seekAt((e.clientX - r.left) / r.width); }));
  miniRender(); miniTime();
}
function miniRender() {
  const R = mini.root;
  if (!R) return;
  const t = current();
  const art = artOf(t);
  const md = R.querySelector('.md');
  md.classList.toggle('is-playing', !audio.paused);
  md.classList.toggle('fav-on', !!t && S.favorites.has(t.id));
  md.classList.toggle('shuf-on', !!S.shuffle);
  md.dataset.repeat = S.repeat;
  R.querySelectorAll('.md-title').forEach((e) => (e.textContent = t ? t.title : 'Nada sonando'));
  R.querySelectorAll('.md-artist').forEach((e) => (e.textContent = t ? t.artist : ''));
  const bg = art ? `url("${art}")` : '';
  R.querySelectorAll('.md-art, .md-art2, .md-bgi, .md-vposter').forEach((e) => { e.style.backgroundImage = bg; e.classList.toggle('noart', !art); });
  if (mini.win) mini.win.document.documentElement.dataset.theme = document.documentElement.dataset.theme;
  if (t && mini.id !== t.id) miniLyrics(t);
  miniVideoSync(true);
}
/* Diseño «video»: el videoclip en la ventanita, siguiendo al audio (que es el que suena) */
function miniVideoSync(force = false) {
  const R = mini.root;
  if (!R) return;
  const v = R.querySelector('.md-video'), md = R.querySelector('.md'), src = video.getAttribute('src');
  const want = mini.style === 'video' && src;
  md.classList.toggle('no-video', mini.style === 'video' && !src);
  if (!want) { if (v.getAttribute('src')) { v.pause(); v.removeAttribute('src'); v.load(); } return; }
  if (v.getAttribute('src') !== src) { v.src = src; force = true; }
  if (v.readyState < 1) { v.addEventListener('loadedmetadata', () => miniVideoSync(true), { once: true }); return; }
  if (force || Math.abs(v.currentTime - audio.currentTime) > 0.35) v.currentTime = audio.currentTime;
  if (audio.paused) { if (!v.paused) v.pause(); } else if (v.paused) v.play().catch(() => {});
}
function miniLyrics(t) {
  const box = mini.root.querySelector('.md-lyrics');
  mini.id = t.id; mini.idx = -1;
  mini.lines = parseLRC(t.lrc);
  if (mini.lines) {
    box.innerHTML = `<div class="md-pad"></div>${mini.lines.map((l, i) => `<p class="md-l" data-ml="${i}">${esc(l.text) || '♪'}</p>`).join('')}<div class="md-pad"></div>`;
    miniTime(true);
  } else if (t.lyrics) {
    box.innerHTML = `<div class="md-plain">${t.lyrics.split(/\r?\n/).map((l) => `<p>${esc(l) || '&nbsp;'}</p>`).join('')}</div>`;
  } else if (!t.lyricsLooked && onlineArtOn() && navigator.onLine) {
    box.innerHTML = '<p class="md-msg">Buscando la letra…</p>';
    fetchLyrics(t).then(() => isOwnTrack(t) && put('tracks', t)).catch(() => {}).finally(() => { if (mini.root && current()?.id === t.id) { mini.id = null; miniRender(); } });
  } else {
    box.innerHTML = `<p class="md-msg">${esc([PLACEHOLDER_ALBUM.test(t.album) ? '' : t.album, t.year].filter(Boolean).join(' · ') || 'Sin letra')}</p>`;
  }
}
function miniTime(jump = false) {
  const R = mini.root;
  if (!R) return;
  const d = (isFinite(audio.duration) && audio.duration) || current()?.duration || 0;
  const c = audio.currentTime || 0, p = d ? Math.min(1, c / d) : 0;
  R.querySelector('.md-fill').setAttribute('stroke-dasharray', `${(p * 100).toFixed(2)} 100`);
  const [kx, ky] = arcPt(-ARC.a + 2 * ARC.a * p);
  const k = R.querySelector('.md-knob'); k.setAttribute('cx', kx.toFixed(2)); k.setAttribute('cy', ky.toFixed(2));
  R.querySelectorAll('.md-bar i').forEach((e) => (e.style.width = (p * 100).toFixed(2) + '%'));
  miniVideoSync();
  R.querySelectorAll('.md-cur').forEach((e) => (e.textContent = fmt(c)));
  R.querySelectorAll('.md-rem').forEach((e) => (e.textContent = '-' + fmt(Math.max(0, d - c))));
  if (!mini.lines) return;
  const now = c + 0.25;
  let i = -1;
  for (let n = 0; n < mini.lines.length; n++) { if (mini.lines[n].t <= now) i = n; else break; }
  if (i === mini.idx && !jump) return;
  mini.idx = i;
  const box = R.querySelector('.md-lyrics');
  box.querySelectorAll('.md-l').forEach((e, n) => { e.classList.toggle('on', n === i); e.classList.toggle('past', n < i); });
  const el = box.querySelector(`[data-ml="${i}"]`) || box.querySelector('.md-l');
  if (el) box.scrollTo({ top: el.offsetTop - box.clientHeight * 0.32, behavior: jump ? 'auto' : 'smooth' });
}

(() => {
  const np = $('#np');
  const set = (x, y) => { np.style.setProperty('--mx', x.toFixed(3)); np.style.setProperty('--my', y.toFixed(3)); };
  np.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') return;
    set(e.clientX / innerWidth - 0.5, e.clientY / innerHeight - 0.5);
  }, { passive: true });
  np.addEventListener('pointerleave', () => set(0, 0));
  addEventListener('deviceorientation', (e) => {
    if (!npOpen || e.gamma == null) return;
    set(Math.max(-0.5, Math.min(0.5, e.gamma / 60)), Math.max(-0.5, Math.min(0.5, (e.beta - 45) / 80)));
  }, { passive: true });
})();

/* Tocadiscos */
let npOpen = false;
function openNP() {
  if (!current()) return;
  npOpen = true;
  $('#np').classList.add('open');
  $('#np').setAttribute('aria-hidden', 'false');
  document.body.classList.add('np-open');
  syncVideo(true);
}
function closeNP() {
  npOpen = false;
  $('#np').classList.remove('open');
  $('#np').setAttribute('aria-hidden', 'true');
  document.body.classList.remove('np-open');
  syncVideo();
}
(() => {
  const np = $('#np');
  let y0 = null, dy = 0;
  np.addEventListener('touchstart', (e) => {
    if (e.target.closest('input, .screen, .queue')) return;
    y0 = e.touches[0].clientY; dy = 0;
  }, { passive: true });
  np.addEventListener('touchmove', (e) => {
    if (y0 === null) return;
    dy = Math.max(0, e.touches[0].clientY - y0);
    np.classList.add('dragging');
    np.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  np.addEventListener('touchend', () => {
    if (y0 === null) return;
    np.classList.remove('dragging');
    np.style.transform = '';
    if (dy > 120) closeNP();
    y0 = null;
  });
})();

/* =========================================================
   Menú y diálogos
   ========================================================= */
const menu = $('#menu'), scrim = $('#scrim');
let menuCtx = null, menuAnchor = null;
const mi = (act, label, ic, cls = '', attrs = '') => `<button class="mi ${cls}" data-act="${act}" ${attrs}>${icon(ic)}<span>${label}</span></button>`;

function openMenu(id, anchor, ctx = {}) {
  const t = S.tracks.get(id);
  if (!t) return;
  menuCtx = { id, ...ctx };
  const fav = S.favorites.has(id);
  let h = `<div class="m-head">${artHTML(artOf(t), albumKey(t), 'sm')}<div class="c-title"><div class="t">${esc(t.title)}</div><div class="s">${esc(t.artist)}</div></div></div>`;
  h += mi('m-next', 'Reproducir a continuación', 'playnext')
    + mi('m-queue', 'Añadir a la cola', 'list')
    + mi('m-addto', 'Añadir a una playlist…', 'plus')
    + mi('m-fav', fav ? 'Quitar de Me gusta' : 'Me gusta', fav ? 'heart-fill' : 'heart');
  if (hasVideo(t)) h += mi('m-watch', 'Ver video', 'film');
  if (isOwnTrack(t) && !hasVideo(t)) h += mi('m-addvideo', 'Añadir video…', 'film');
  if (t.videoBlob && t.blob) h += mi('m-onlyvideo', 'Dejar solo el video (borrar el audio)', 'film');
  if (t.videoBlob || (t.videoUrl && !t.remote)) h += mi('m-unvideo', 'Quitar video', 'x');
  const hasAlb = lib().albums.has(albumKey(t)), hasAr = lib().artists.has(artistKey(t));
  if (hasAlb || hasAr) h += '<hr>' + (hasAlb ? mi('m-album', 'Ir al álbum', 'album') : '') + (hasAr ? mi('m-artist', 'Ir al artista', 'user') : '');
  if (ctx.playlist) h += '<hr>' + mi('m-unlist', 'Quitar de esta playlist', 'x');
  if (isOwnTrack(t) && !t.isVideo) h += '<hr>' + mi('m-cover', 'Buscar portada en internet', 'search');
  if (isOwnTrack(t)) h += mi('m-move-album', 'Mover a otro disco…', 'album') + mi('m-lyrics', 'Editar letra…', 'note') + mi('m-edit', 'Editar información y portada…', 'edit') + mi('m-delete', 'Eliminar de la biblioteca', 'trash', 'danger');
  showMenu(h, anchor);
}
function showMenu(html, anchor) {
  menu.innerHTML = html;
  menu.hidden = false;
  scrim.hidden = false;
  if (isMobile()) { menu.classList.add('sheet'); return; }
  menu.classList.remove('sheet');
  if (anchor) menuAnchor = anchor; else anchor = menuAnchor;
  menu.style.left = '0px'; menu.style.top = '0px';
  const r = menu.getBoundingClientRect();
  let x, y;
  if (anchor instanceof Element) {
    const a = anchor.getBoundingClientRect();
    x = a.right - r.width; y = a.bottom + 6;
    if (y + r.height > innerHeight - 8) y = a.top - r.height - 6;
  } else {
    x = anchor.x; y = anchor.y;
    if (y + r.height > innerHeight - 8) y -= r.height;
  }
  menu.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  menu.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
  menu.querySelector('.mi')?.focus({ preventScroll: true });
}
function closeMenu() {
  if (menu.hidden) return;
  menu.hidden = true;
  scrim.hidden = true;
}
function playlistMenu() {
  let h = `<div class="m-title">Añadir a…</div>${mi('m-newpl', 'Nueva playlist…', 'plus')}`;
  if (S.playlists.length) h += '<hr>' + S.playlists.map((p) => mi('m-pl', esc(p.name), 'list', '', `data-pl="${p.id}"`)).join('');
  showMenu(h);
}
function shareMenu(pid, anchor) {
  menuCtx = { pl: pid };
  let h = `<div class="m-title">Compartir o exportar</div>`;
  if (navigator.share) h += mi('sh-share', 'Enviar a otro dispositivo…', 'share');
  h += mi('sh-link', 'Copiar enlace', 'link') + mi('sh-m3u', 'Descargar .m3u8 (para otras apps)', 'download');
  showMenu(h, anchor);
}

function ask({ title, text = '', value = null, ok = 'Aceptar', danger = false, cancel = 'Cancelar' }) {
  return new Promise((res) => {
    const d = $('#dialog');
    d.className = 'dialog';
    d.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}
      ${value !== null ? `<input name="v" value="${esc(value)}" autocomplete="off" required>` : ''}
      <div class="dlg-actions"><button value="ok" class="btn ${danger ? 'danger' : 'primary'}">${esc(ok)}</button>
      <button value="cancel" formnovalidate class="btn ghost">${esc(cancel)}</button></div></form>`;
    d.returnValue = '';
    d.onclose = () => {
      const okd = d.returnValue === 'ok';
      res(okd ? (value !== null ? d.querySelector('input').value.trim() || null : true) : null);
    };
    d.showModal();
    d.querySelector('input')?.select();
  });
}

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(toastTimer);
  if (ms) toastTimer = setTimeout(() => t.classList.remove('on'), ms);
}

/* =========================================================
   Acciones
   ========================================================= */
const rowId = (el) => el.closest('[data-id]')?.dataset.id;
const withMenu = (fn) => () => { const ctx = menuCtx; closeMenu(); if (ctx) fn(ctx.id, ctx); };
let linkTarget = null;

const ACTS = {
  toggle: togglePlay,
  sync: () => openSync(),
  theme: () => setTheme(document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'),
  'flow-prev': () => flowGo(flowIdx - 1),
  'flow-next': () => flowGo(flowIdx + 1),
  next: () => next(),
  prev,
  shuffle: toggleShuffle,
  repeat: cycleRepeat,
  mute: () => { audio.muted = !audio.muted; if (!audio.muted && audio.volume === 0) audio.volume = 0.25; },
  'open-np': openNP,
  'close-np': closeNP,
  queue: () => toggleQueue(),
  'close-queue': () => toggleQueue(false),
  'fav-current': () => toggleFav(current()?.id),
  'np-more': (el) => { const t = current(); if (t) openMenu(t.id, el); },
  'mode-disc': () => { S.npStyle = 'cover'; S.videoMode = false; setLyricsMode(false); },
  'mode-vinyl': () => { S.npStyle = 'vinyl'; S.videoMode = false; setLyricsMode(false); },
  mini: () => openMini(),
  'mode-video': () => setVideoMode(true),
  'mode-lyrics': () => setLyricsMode(true),
  'open-lyrics': () => { if (!current()) return; setLyricsMode(true); openNP(); },
  'ly-search': () => loadLyrics(current(), true),
  'ly-edit': () => { const t = current(); if (t) editLyrics(t.id); },
  'm-lyrics': withMenu((id) => editLyrics(id)),
  watch: (el) => watch(el.dataset.id || current()?.id),
  'watch-all': () => { const v = videoIds(); if (v.length) watch(v[0]); },
  pip: togglePip,
  fullscreen: toggleFullscreen,
  import: pickFiles,
  'import-folder': pickFolder,
  'import-playlist': openPlaylistImport,
  'pick-playlist-file': () => { $('#dialog').close('cancel'); $('#playlistInput').click(); },
  'go-home': () => { location.hash = '#/'; },
  fav: (el) => toggleFav(rowId(el)),
  more: (el) => openMenu(rowId(el), el, S.viewCtx),
  'play-list': () => playInOrder(S.viewList),
  'shuffle-list': () => shufflePlay(S.viewList),
  'shuffle-all': () => shufflePlay([...S.tracks.keys()]),
  'play-album': (el) => { const a = lib().albums.get(el.dataset.key); if (a) playInOrder(a.tracks.map((t) => t.id)); },
  'play-playlist': (el) => { const p = findPl(el.dataset.pl); if (p) playInOrder(p.ids); },
  'new-playlist': async () => { const p = await newPlaylist(); if (p) location.hash = '#/playlist/' + p.id; },
  'rename-playlist': (el) => renamePlaylist(el.dataset.pl),
  'delete-playlist': (el) => deletePlaylist(el.dataset.pl),
  'share-playlist': (el) => shareMenu(el.dataset.pl, el),
  'sh-share': () => { const pl = menuCtx?.pl; closeMenu(); sharePlaylist(pl, 'share'); },
  'sh-link': () => { const pl = menuCtx?.pl; closeMenu(); sharePlaylist(pl, 'link'); },
  'sh-m3u': () => { const pl = menuCtx?.pl; closeMenu(); sharePlaylist(pl, 'm3u'); },
  'clear-missing': (el) => { const p = findPl(el.dataset.pl); if (p) { p.missing = []; save(); rerender(); } },
  'save-shared': () => { if (sharedPending) { const pl = sharedPending; sharedPending = null; history.replaceState(null, '', '#/'); importPlaylistData([pl]); } },
  'q-remove': (el) => removeFromQueue(+el.dataset.qi),
  'q-clear': clearUpNext,
  'xf-toggle': () => setCrossfade(!XF.on),
  'pulse-lvl': (el) => setPulseLevel(el.dataset.v),
  'eq-toggle': eqToggle,
  'eq-preset': (el) => { eqSet(el.dataset.v, EQ_PRESETS[el.dataset.v]); renderSoundOpts(); },
  pulse: () => setPulse(!PULSE.on),
  'sum-play': (el) => summaryPlay(el.dataset.period),
  'sum-image': (el) => summaryImage(el.dataset.period),
  'clear-library': clearLibrary,
  'm-next': withMenu((id) => playNext(id)),
  'm-queue': withMenu((id) => addToQueue(id)),
  'm-fav': withMenu((id) => toggleFav(id)),
  'm-watch': withMenu((id) => { if (current()?.id !== id) playInOrder([id]); watch(); }),
  'm-addvideo': withMenu((id) => { linkTarget = id; $('#videoInput').click(); }),
  'm-unvideo': withMenu((id) => unlinkVideo(id)),
  'm-onlyvideo': withMenu((id) => keepOnlyVideo(id)),
  'm-addto': () => playlistMenu(),
  'm-newpl': withMenu(async (id, ctx) => { await newPlaylist(ctx.ids || [id]); if (ctx.ids) setSelecting(false); if (['playlists', 'home'].includes(S.route)) rerender(); }),
  'm-pl': (el) => { const ctx = menuCtx; closeMenu(); if (ctx) addToPlaylist(el.dataset.pl, ctx.ids || [ctx.id]); if (ctx?.ids) setSelecting(false); },
  'm-album': withMenu((id) => { closeNP(); location.hash = '#/album/' + enc(albumKey(S.tracks.get(id))); }),
  'm-artist': withMenu((id) => { closeNP(); location.hash = '#/artist/' + enc(artistKey(S.tracks.get(id))); }),
  'm-unlist': withMenu((id, ctx) => {
    const p = findPl(ctx.playlist);
    if (!p) return;
    p.ids = p.ids.filter((x) => x !== id);
    save(); rerender(); toast('Quitada de la playlist');
  }),
  'm-delete': withMenu((id) => deleteTrack(id)),
  'm-edit': withMenu((id) => editTrack(id)),
  'm-move-album': withMenu((id) => askAlbum([id])),
  'sel-album': () => { const ids = [...S.sel].filter((id) => isOwnTrack(S.tracks.get(id))); if (ids.length) askAlbum(ids); },
  'm-cover': withMenu((id) => findCover(id)),
  'm-cover-now': (el) => findCover(el.dataset.id),
  'artist-menu': (el) => artistMenu(el.dataset.key, el),
  'album-menu': (el) => albumMenu(el.dataset.key, el),
  'loose-artist': () => { const k = menuCtx?.artist; closeMenu(); if (!k) return; const name = lib().artists.get(k)?.name; looseArtists([k]); location.hash = '#/artists'; rerender(); toast(`Eliminé a ${name} · sus canciones siguen en Canciones`); },
  'rename-artist': () => { const k = menuCtx?.artist; closeMenu(); const ar = k && lib().artists.get(k); if (ar) askArtist(ar.tracks.map((t) => t.id), 'Artista de ' + plural(ar.tracks.length, 'canción', 'canciones'), ar.name); },
  'sel-artist': () => { const ids = [...S.sel].filter((id) => isOwnTrack(S.tracks.get(id))); if (ids.length) askArtist(ids, 'Artista de ' + plural(ids.length, 'canción', 'canciones')); },
  'delete-artist': () => { const k = menuCtx?.artist; closeMenu(); if (k) deleteGroup('artist', k); },
  'hide-album': () => { const k = menuCtx?.album; closeMenu(); if (!k) return; setHidden(S.hiddenAlbums, k, true); toast('Disco oculto · sus canciones siguen en Canciones'); },
  'unhide-album': () => { const k = menuCtx?.album; closeMenu(); if (k) setHidden(S.hiddenAlbums, k, false); },
  'delete-album': () => { const k = menuCtx?.album; closeMenu(); if (k) deleteGroup('album', k); },
  'choose-artists': () => chooseShown('artist'),
  'choose-albums': () => chooseShown('album'),
  'select': () => setSelecting(!S.selecting),
  'sel-cancel': () => setSelecting(false),
  'sel-all': () => { const all = S.viewList.every((id) => S.sel.has(id)); S.sel = new Set(all ? [] : S.viewList); markSelection(); },
  'sel-addto': () => { if (!S.sel.size) return; menuCtx = { ids: [...S.sel] }; menuAnchor = $('#selbar [data-act=sel-addto]'); playlistMenu(); },
  'sel-delete': async () => {
    const ids = [...S.sel].filter((id) => isOwnTrack(S.tracks.get(id)));
    if (!ids.length) return;
    const ok = await ask({ title: `¿Eliminar ${plural(ids.length, 'canción', 'canciones')}?`, text: 'Se borrarán de este dispositivo, también de tus listas.', ok: 'Eliminar', danger: true });
    if (!ok) return;
    setSelecting(false);
    await removeTracks(ids);
  },
  'play-one': (el) => { const id = el.dataset.id; const ids = S.viewList.includes(id) ? S.viewList : [id]; playQueue(ids, ids.indexOf(id)); },
  'toggle-online': () => { const on = !onlineArtOn(); try { localStorage.setItem(ONLINE_KEY, on ? 'on' : 'off'); } catch { /* ignorar */ } rerender(); toast(on ? 'Portadas y letras automáticas activadas' : 'Portadas y letras automáticas desactivadas'); if (on) enrichMissing(); },
};

document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-act]');
  if (a) {
    e.preventDefault();
    const f = ACTS[a.dataset.act];
    if (f) f(a, e);
    return;
  }
  if (e.target === scrim) { closeMenu(); return; }
  const q = e.target.closest('.qrow:not(.now)');
  if (q) { S.qi = +q.dataset.qi; loadCurrent(true); return; }
  const row = e.target.closest('#view .row[data-i]');
  if (row && S.selecting) { const id = row.dataset.id; if (S.sel.has(id)) S.sel.delete(id); else S.sel.add(id); markSelection(); return; }
  if (row) { playQueue(S.viewList, +row.dataset.i); return; }
  if (e.target.closest('#np a[href]')) closeNP();
});
document.addEventListener('dblclick', (e) => { if (e.target.closest('#screen video')) toggleFullscreen(); });
document.addEventListener('contextmenu', (e) => {
  // clic derecho en una burbuja de artista o en un disco: ocultar o eliminar
  const ob = e.target.closest('#view .ob[data-ak]'), alb = e.target.closest('#view a.alb[href^="#/album/"]');
  if (ob) { e.preventDefault(); artistMenu(ob.dataset.ak, { x: e.clientX, y: e.clientY }); return; }
  if (alb) { e.preventDefault(); albumMenu(decodeURIComponent(alb.getAttribute('href').slice(8)), { x: e.clientX, y: e.clientY }); return; }
  const row = e.target.closest('.row[data-id]');
  if (!row) return;
  e.preventDefault();
  openMenu(row.dataset.id, { x: e.clientX, y: e.clientY }, S.viewCtx);
});
document.addEventListener('change', (e) => {
  if (e.target.dataset.change === 'sort') { S.sort = e.target.value; save(); rerender(); }
  if (e.target.dataset.change === 'eq-mem') eqRemember(e.target.checked);
  if (e.target.dataset.input === 'eq-band' || e.target.dataset.input === 'xf-secs') renderSoundOpts();
});
// controles deslizantes de «Sonido»: se aplican mientras los mueves
function soundInput(el) {
  const v = +el.value;
  el.style.setProperty('--p', ((v - +el.min) / (+el.max - +el.min)) * 100 + '%');
  if (el.dataset.input === 'xf-secs') {
    XF.secs = v; XF.on = true; xfSave();
    el.closest('label').querySelector('output').textContent = v + ' s';
  } else if (el.dataset.input === 'eq-band') {
    const cur = eqFor(current()), g = [...cur.gains];
    g[+el.dataset.i] = v;
    eqSet('Personalizado', g);
    el.closest('label').querySelector('output').textContent = (v > 0 ? '+' : '') + v;
  }
}
document.addEventListener('input', (e) => {
  if (e.target.id === 'search' || e.target.id === 'searchPage') onSearch(e.target.value, e.target);
  if (e.target.dataset.input) soundInput(e.target);
});
addEventListener('resize', closeMenu);
view.addEventListener('scroll', closeMenu, { passive: true });

addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, dialog')) {
    if (e.key === 'Escape' && e.target.matches('input')) e.target.blur();
    return;
  }
  if (e.key === 'Escape') {
    if (!menu.hidden) closeMenu();
    else if (qOpen) toggleQueue(false);
    else if (npOpen) closeNP();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'Enter' && e.target.matches('.row[data-i]') && S.selecting) { e.target.click(); return; }
  if (e.key === 'Enter' && e.target.matches('.row[data-i]')) { playQueue(S.viewList, +e.target.dataset.i); return; }
  if (e.key === ' ' && e.target.closest('button, a') && !e.target.matches('.row')) return;
  switch (e.key) {
    case ' ': e.preventDefault(); togglePlay(); break;
    case 'ArrowRight': if (e.shiftKey) next(); else if (current()) audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 5); break;
    case 'ArrowLeft': if (e.shiftKey) prev(); else if (current()) audio.currentTime = Math.max(0, audio.currentTime - 5); break;
    case 'm': case 'M': ACTS.mute(); break;
    case 'l': case 'L': toggleFav(current()?.id); break;
    case 's': case 'S': toggleShuffle(); break;
    case 'r': case 'R': cycleRepeat(); break;
    case 'v': case 'V': if (hasVideo(current())) { if (npOpen && S.videoMode) setVideoMode(false); else watch(); } break;
    case 'f': case 'F': if (npOpen && S.videoMode && hasVideo(current())) toggleFullscreen(); break;
    case 'p': case 'P': if (hasVideo(current())) togglePip(); break;
    case '/': e.preventDefault(); if (isMobile()) location.hash = '#/search'; else $('#search').focus(); break;
  }
});

/* Archivos */
$('#fileInput').addEventListener('change', (e) => { importFiles([...e.target.files]); e.target.value = ''; });
$('#folderInput').addEventListener('change', (e) => { importFiles([...e.target.files]); e.target.value = ''; });
$('#videoInput').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (linkTarget && f) linkVideo(linkTarget, f); linkTarget = null; });
$('#playlistInput').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) importPlaylistFiles(fs); });
(() => {
  const dz = $('#dropzone');
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; dz.classList.add('on'); });
  addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) dz.classList.remove('on'); });
  addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    dz.classList.remove('on');
    const files = await filesFromDrop(e.dataTransfer);
    const other = files.filter((f) => /\.(csv|tsv|txt|xml|json)$/i.test(f.name));
    if (other.length && !files.some(isMedia)) importPlaylistFiles(other);
    else importFiles(files);
  });
})();


/* =========================================================
   Sincronización entre tus dispositivos (Supabase)
   - Inicias sesión con tu correo (código de 6 dígitos o enlace).
   - Cada canción, video y portada se sube UNA vez a tu espacio privado;
     el otro dispositivo la baja y la guarda, así suena sin internet.
   - Tus listas, me gusta, historial del resumen y ajustes viajan juntos.
   - Lo que borras en uno se borra en el otro.
   ========================================================= */
const SYNC_KEY = 'prisma:sync';
const SYNC_POLL = 300000; // respaldo por si un aviso en vivo se pierde
const SYNC = {
  cfg: null, sb: null, user: null, applying: false, busy: false, status: 'off', msg: '',
  meta: (() => { try { return JSON.parse(localStorage.getItem(SYNC_KEY)) || {}; } catch { return {}; } })(),
  upQ: new Set(), artQ: new Set(), downQ: new Map(), stateTimer: 0, pullTimer: 0, lastSig: '', waiters: new Map(),
};
function syncMetaSave() { try { localStorage.setItem(SYNC_KEY, JSON.stringify(SYNC.meta)); } catch { /* privado */ } }
function syncConfig() {
  const f = window.ORBITA_SYNC || {};
  let l = {};
  try { l = JSON.parse(localStorage.getItem(SYNC_KEY + ':cfg')) || {}; } catch { /* nada */ }
  // solo la dirección base del proyecto (si pegaste …/rest/v1/ u otra ruta, se quita)
  const url = (f.url || l.url || '').trim().replace(/^(https:\/\/[^/]+).*$/i, '$1'), key = (f.key || l.key || '').trim();
  return url && key ? { url, key, fromFile: !!(f.url && f.key) } : null;
}
// canciones de la app de ejemplo (r:) no se sincronizan: vienen con el sitio
const syncable = (t) => t && !String(t.id).startsWith('r:');
async function sha(s) {
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(s)));
  return [...new Uint8Array(b)].slice(0, 16).map((x) => x.toString(16).padStart(2, '0')).join('');
}
function setSyncStatus(status, msg = '') {
  SYNC.status = status; SYNC.msg = msg;
  const b = $('#syncBtn');
  if (b) { b.dataset.state = status; b.title = msg || { off: 'Sincronizar tus dispositivos', idle: 'Sincronizado', busy: 'Sincronizando…', error: 'Problema al sincronizar' }[status]; }
  if ($('#dialog')?.open && $('#dialog').classList.contains('sync-dlg')) renderSyncDialog();
}

async function syncInit() {
  SYNC.cfg = syncConfig();
  if (!SYNC.cfg) { setSyncStatus('off'); return; }
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
    SYNC.sb = createClient(SYNC.cfg.url, SYNC.cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'orbita-auth' } });
  } catch (e) {
    console.warn('sync: no cargó Supabase', e);
    setSyncStatus('error', 'Sin conexión: se sincroniza cuando vuelva internet');
    return;
  }
  SYNC.sb.auth.onAuthStateChange((_ev, session) => {
    const u = session?.user || null;
    if (u?.id === SYNC.user?.id) return;
    SYNC.user = u;
    if (u) {
      // otra cuenta u otro proyecto de Supabase: empieza de cero y vuelve a subir todo allá
      const fresh = SYNC.meta.uid !== u.id || (SYNC.meta.url && SYNC.meta.url !== SYNC.cfg.url);
      if (fresh) SYNC.meta = { uid: u.id, url: SYNC.cfg.url };
      SYNC.meta.url ||= SYNC.cfg.url;
      syncMetaSave();
      (fresh ? syncForgetCloud() : Promise.resolve()).then(() => setTimeout(() => syncAll(), 50));
      syncLive(true);
    } else { syncLive(false); setSyncStatus('off', 'Sin sesión'); }
  });
  const { data } = await SYNC.sb.auth.getSession();
  if (!data.session) setSyncStatus('off', 'Sin sesión');
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncSoon(800); });
  addEventListener('online', () => syncSoon(500));
  setInterval(() => { if (!document.hidden) syncSoon(0); }, SYNC_POLL);
  setInterval(syncCheckState, 4000);
}
// las canciones dejan de creer que ya están en la nube (porque es otra nube)
async function syncForgetCloud() {
  SYNC.applying = true;
  try {
    for (const t of S.tracks.values()) {
      if (!t.cloud && !t.cloudSkip) continue;
      delete t.cloud; delete t.cloudSkip;
      if (t.blob || t.videoBlob) await put('tracks', t);
    }
  } finally { SYNC.applying = false; }
}
// Cambios en vivo: Supabase avisa en cuanto el otro dispositivo cambia algo, y se trae al momento
function syncLive(on) {
  if (SYNC.channel) { SYNC.sb.removeChannel(SYNC.channel).catch(() => {}); SYNC.channel = null; SYNC.live = false; }
  if (!on || !SYNC.user) return;
  SYNC.channel = SYNC.sb.channel('orbita-' + SYNC.user.id)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'orbita_items', filter: 'user_id=eq.' + SYNC.user.id }, () => syncSoon(400))
    .subscribe((status) => {
      SYNC.live = status === 'SUBSCRIBED';
      // al reconectar (volviste a la app, regresó internet) se trae lo que pasó mientras tanto
      if (SYNC.live) syncSoon(300);
      if ($('#dialog')?.open && $('#dialog').classList.contains('sync-dlg')) renderSyncDialog();
    });
}
function syncSoon(ms = 1500) {
  if (!SYNC.user) return;
  clearTimeout(SYNC.pullTimer);
  SYNC.pullTimer = setTimeout(() => syncAll(), ms);
}

/* ---------- Lo que cambia aquí ---------- */
// se llama cuando la app guarda una canción o portada en este dispositivo
function syncLocalPut(store, v) {
  if (SYNC.applying || !v) return;
  if (store === 'tracks' && syncable(v)) { v.rev = Date.now(); SYNC.upQ.add(v.id); syncSoon(2500); }
  if (store === 'art' && !String(v.id).startsWith('r:')) { SYNC.artQ.add(v.id); syncSoon(2500); }
}
function syncLocalDel(store, k) {
  if (SYNC.applying || !SYNC.meta.uid) return;
  if (!SYNC.user || !navigator.onLine) { (SYNC.meta.tombs ||= []).push({ kind: store === 'art' ? 'art' : 'track', id: k, paths: store === 'tracks' ? [S.tracks.get(k)?.cloud?.a, S.tracks.get(k)?.cloud?.v].filter(Boolean) : [] }); syncMetaSave(); return; }
  if (store === 'tracks') {
    const t = S.tracks.get(k);
    if (!syncable(t)) return;
    const paths = [t.cloud?.a, t.cloud?.v].filter(Boolean);
    syncPushItems([{ kind: 'track', id: k, data: { rev: Date.now() }, deleted: true }]);
    if (paths.length) SYNC.sb.storage.from('orbita').remove(paths).catch(() => {});
  }
  if (store === 'art' && !String(k).startsWith('r:')) {
    syncPushItems([{ kind: 'art', id: k, data: { rev: Date.now() }, deleted: true }]);
    sha(k).then((h) => SYNC.sb.storage.from('orbita').remove([`${SYNC.user.id}/art/${h}`]).catch(() => {}));
  }
}

/* ---------- Tus datos (listas, me gusta, historial, ajustes) ---------- */
const SYNC_SETTINGS = ['prisma:theme', 'prisma:online-art', 'prisma:eq', 'prisma:xfade', 'prisma:xfade:s', 'prisma:pulse', 'prisma:pulse:lvl'];
function stateSnapshot() {
  const settings = {};
  for (const k of SYNC_SETTINGS) { const v = localStorage.getItem(k); if (v != null) settings[k] = v; }
  return {
    favorites: [...S.favorites], playlists: S.playlists, history: S.history || [],
    removedArtists: Object.fromEntries(S.removedArtists || []), looseIds: [...(S.looseIds || [])], hiddenAlbums: [...(S.hiddenAlbums || [])],
    sort: S.sort, npStyle: S.npStyle, videoMode: S.videoMode, settings,
  };
}
function stateSig(s = stateSnapshot()) {
  const h = s.history; const last = h[h.length - 1];
  return JSON.stringify({ ...s, history: [h.length, last?.at, last?.id] });
}
// cada pocos segundos: ¿cambiaste algo que haya que llevar al otro dispositivo?
function syncCheckState() {
  if (SYNC.applying) return;
  const sig = stateSig();
  if (!SYNC.lastSig) { SYNC.lastSig = sig; return; }
  if (sig === SYNC.lastSig) return;
  SYNC.lastSig = sig;
  SYNC.meta.stateRev = Date.now(); syncMetaSave();
  if (!SYNC.user) return;
  clearTimeout(SYNC.stateTimer);
  SYNC.stateTimer = setTimeout(() => syncPushItems([{ kind: 'state', id: 'main', data: { rev: SYNC.meta.stateRev, ...stateSnapshot() } }]), 2500);
}
function mergeHistory(a, b) {
  const m = new Map();
  for (const h of [...(a || []), ...(b || [])]) m.set(h.id + '@' + h.at, h);
  return [...m.values()].sort((x, y) => x.at - y.at).slice(-6000);
}
function applyState(r, merge) {
  SYNC.applying = true;
  try {
    if (merge) { // primera vez: se juntan las dos cosas, no se pierde nada
      S.favorites = new Set([...S.favorites, ...(r.favorites || [])]);
      const byId = new Map(S.playlists.map((p) => [p.id, p]));
      for (const p of r.playlists || []) { const l = byId.get(p.id); if (!l) byId.set(p.id, p); else l.ids = [...new Set([...l.ids, ...p.ids])]; }
      S.playlists = [...byId.values()];
      for (const [k, v] of Object.entries(r.removedArtists || {})) S.removedArtists.set(k, v);
      for (const id of r.looseIds || []) S.looseIds.add(id);
      for (const k of r.hiddenAlbums || []) S.hiddenAlbums.add(k);
    } else {
      S.favorites = new Set(r.favorites || []);
      S.playlists = r.playlists || [];
      S.removedArtists = new Map(Object.entries(r.removedArtists || {}));
      S.looseIds = new Set(r.looseIds || []);
      S.hiddenAlbums = new Set(r.hiddenAlbums || []);
      if (r.sort) S.sort = r.sort;
      if (r.npStyle) S.npStyle = r.npStyle;
      if (r.videoMode != null) S.videoMode = r.videoMode;
      for (const [k, v] of Object.entries(r.settings || {})) { try { localStorage.setItem(k, v); } catch { /* lleno */ } }
      syncApplySettings();
    }
    S.history = mergeHistory(S.history, r.history);
    dirty(); saveNow(); renderPlaylistsNav(); syncControls(); rerender();
  } finally { SYNC.applying = false; }
  SYNC.lastSig = stateSig();
}
// los ajustes que llegan del otro dispositivo se aplican en el momento
function syncApplySettings() {
  const th = localStorage.getItem('prisma:theme');
  if (th && th !== document.documentElement.dataset.theme) { document.documentElement.dataset.theme = th; $('meta[name=theme-color]').content = th === 'light' ? '#f6f6f5' : '#0d0d0e'; }
  try { const e = JSON.parse(localStorage.getItem('prisma:eq')); if (e) { Object.assign(EQ, e); if (EQ.on && AG.src) eqApply(); } } catch { /* nada */ }
  const x = localStorage.getItem('prisma:xfade');
  if (x != null) { XF.on = +x > 0; XF.secs = +x > 0 ? +x : (+localStorage.getItem('prisma:xfade:s') || XF.secs); }
  PULSE.on = localStorage.getItem('prisma:pulse') !== '0';
  const lv = localStorage.getItem('prisma:pulse:lvl'); if (lv in PULSE_LEVELS) { PULSE.level = lv; pulseLevelApply(); }
  renderSoundOpts(); pulseSync();
}

/* ---------- Subir ---------- */
async function syncPushItems(items) {
  if (!SYNC.user || !items.length) return;
  const rows = items.map((i) => ({ user_id: SYNC.user.id, kind: i.kind, id: i.id, data: i.data, deleted: !!i.deleted }));
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await SYNC.sb.from('orbita_items').upsert(rows.slice(i, i + 200), { onConflict: 'user_id,kind,id' });
    if (error) throw error;
  }
}
function trackMeta(t) {
  const m = {};
  for (const [k, v] of Object.entries(t)) if (!(v instanceof Blob) && k !== 'cloud') m[k] = v;
  m.rev = t.rev || 1;
  if (t.cloud?.a) m.a = { path: t.cloud.a, type: t.blob?.type || t.type || '', name: t.blob?.name || t.fileName || '' };
  if (t.cloud?.v) m.v = { path: t.cloud.v, type: t.videoBlob?.type || '', name: t.videoBlob?.name || '' };
  return m;
}
async function uploadBlob(path, blob, label) {
  SYNC.step = label.replace(/…$/, '').replace(/^Subiendo /, 'al subir ');
  setSyncStatus('busy', label);
  const { error } = await SYNC.sb.storage.from('orbita').upload(path, blob, { upsert: true, contentType: blob.type || 'application/octet-stream', cacheControl: '31536000' });
  if (error) {
    if (/exceed|too large|maximum|413/i.test(error.message || '') || error.statusCode === '413') throw Object.assign(new Error('grande'), { big: true });
    throw error;
  }
}
async function syncUpload() {
  const uid = SYNC.user.id;
  const pushed = (SYNC.meta.pushed ||= {});
  // canciones cuyo archivo falta en la nube, o cuyos datos todavía no llegan a la nube
  // (si una subida se cortaba a la mitad, el archivo quedaba arriba pero el otro dispositivo no la veía)
  const need = [...S.tracks.values()].filter((t) => syncable(t) && (
    (t.blob && !t.cloud?.a && !t.cloudSkip) || (t.videoBlob && !t.cloud?.v && !t.cloudSkip) || pushed[t.id] !== (t.rev || 1)));
  for (const t of need) SYNC.upQ.add(t.id);
  const ids = [...SYNC.upQ]; SYNC.upQ.clear();
  const files = ids.filter((id) => { const t = S.tracks.get(id); return t && !t.cloudSkip && ((t.blob && !t.cloud?.a) || (t.videoBlob && !t.cloud?.v)); }).length;
  let n = 0, big = 0, meta = [];
  const flush = async () => {
    if (!meta.length) return;
    const batch = meta; meta = [];
    await syncPushItems(batch);
    for (const it of batch) pushed[it.id] = it.data.rev;
    syncMetaSave();
  };
  try {
    for (const id of ids) {
      const t = S.tracks.get(id);
      if (!syncable(t)) continue;
      const h = await sha(id);
      let uploaded = false;
      try {
        if (t.blob && !t.cloud?.a && !t.cloudSkip) { n++; await uploadBlob(`${uid}/m/${h}.a`, t.blob, `Subiendo «${t.title}» (${n} de ${files})…`); t.cloud = { ...t.cloud, a: `${uid}/m/${h}.a` }; uploaded = true; }
        if (t.videoBlob && !t.cloud?.v && !t.cloudSkip) { await uploadBlob(`${uid}/m/${h}.v`, t.videoBlob, `Subiendo el video de «${t.title}»…`); t.cloud = { ...t.cloud, v: `${uid}/m/${h}.v` }; uploaded = true; }
      } catch (e) {
        if (e.big) { big++; t.cloudSkip = true; uploaded = true; } else { SYNC.upQ.add(id); throw e; }
      }
      if (uploaded) { SYNC.applying = true; try { await put('tracks', t); } finally { SYNC.applying = false; } }
      // solo se manda si hay algo que el otro pueda reproducir
      if (t.cloud?.a || t.cloud?.v || t.url) meta.push({ kind: 'track', id, data: trackMeta(t) });
      else pushed[id] = t.rev || 1;
      // los datos de cada canción viajan en cuanto su archivo está arriba
      if (uploaded || meta.length >= 50) await flush();
    }
  } finally { await flush().catch(() => {}); }
  // portadas
  const arts = await getAll('art');
  const have = new Set(SYNC.meta.arts || []);
  for (const a of arts) if (!have.has(a.id) && !String(a.id).startsWith('r:')) SYNC.artQ.add(a.id);
  let artItems = [];
  for (const aid of [...SYNC.artQ]) {
    const a = arts.find((x) => x.id === aid);
    SYNC.artQ.delete(aid);
    if (!a) continue;
    await uploadBlob(`${uid}/art/${await sha(aid)}`, a.blob, 'Subiendo portadas…');
    artItems.push({ kind: 'art', id: aid, data: { rev: Date.now(), type: a.blob.type } });
    if (artItems.length >= 10) { await syncPushItems(artItems); artItems.forEach((x) => have.add(x.id)); artItems = []; SYNC.meta.arts = [...have]; syncMetaSave(); }
  }
  await syncPushItems(artItems); artItems.forEach((x) => have.add(x.id));
  SYNC.meta.arts = [...have]; syncMetaSave();
  if (big) toast(`${plural(big, 'archivo es', 'archivos son')} demasiado grande${big === 1 ? '' : 's'} para tu plan de Supabase (máx. 50 MB en el gratis): ${big === 1 ? 'se queda' : 'se quedan'} solo aquí`, 7000);
}
/* ---------- Bajar ---------- */
async function syncPull() {
  const since = SYNC.meta.lastPull || '1970-01-01T00:00:00Z';
  let rows = [], from = 0;
  for (;;) {
    const { data, error } = await SYNC.sb.from('orbita_items').select('kind,id,data,deleted,updated_at').gt('updated_at', since).order('updated_at').range(from, from + 999);
    if (error) throw error;
    rows = rows.concat(data);
    if (data.length < 1000) break;
    from += 1000;
  }
  if (!rows.length) return;
  const first = !SYNC.meta.lastPull;
  let changed = false;
  const gone = [];
  for (const r of rows) {
    if (r.kind === 'state') {
      const rev = r.data?.rev || 0;
      if (first) applyState(r.data, true);
      else if (rev > (SYNC.meta.stateRev || 0)) { applyState(r.data, false); SYNC.meta.stateRev = rev; }
    } else if (r.kind === 'track') {
      const local = S.tracks.get(r.id);
      if (r.deleted) { if (local && (r.data?.rev || 0) >= (local.rev || 0)) gone.push(r.id); continue; }
      const d = r.data || {};
      (SYNC.meta.pushed ||= {});
      if (local && (d.rev || 0) === (local.rev || 1)) SYNC.meta.pushed[r.id] = d.rev || 1;
      if (local && (d.rev || 0) <= (local.rev || 0) && (local.blob || !d.a)) continue;
      if (!local && !d.a && !d.v && !d.url) continue;
      const { a, v, ...meta } = d;
      const t = { ...meta, cloud: { a: a?.path, v: v?.path } };
      if (local?.blob) t.blob = local.blob;
      if (local?.videoBlob) t.videoBlob = local.videoBlob;
      if (local && (local.rev || 0) > (d.rev || 0)) continue;
      SYNC.applying = true; try { await put('tracks', t); } finally { SYNC.applying = false; }
      S.tracks.set(t.id, t);
      SYNC.meta.pushed[t.id] = t.rev || 1;
      if (a && !t.blob) SYNC.downQ.set(t.id, { kind: 'a', path: a.path, type: a.type, name: a.name });
      if (v && !t.videoBlob) SYNC.downQ.set(t.id + '\u0001v', { kind: 'v', id: t.id, path: v.path, type: v.type, name: v.name });
      changed = true;
    } else if (r.kind === 'art') {
      if (r.deleted) continue;
      if (!S.artUrls.has(r.id)) SYNC.downQ.set('art:' + r.id, { kind: 'art', id: r.id, type: r.data?.type });
    }
    SYNC.meta.lastPull = r.updated_at;
  }
  syncMetaSave();
  if (gone.length) { SYNC.applying = true; try { await removeTracks(gone, true); } finally { SYNC.applying = false; } }
  if (changed) { dirty(); rerender(); renderQueue(); }
}
async function downloadPath(path) {
  const { data, error } = await SYNC.sb.storage.from('orbita').download(path);
  if (error) throw error;
  return data;
}
async function syncDownloads() {
  const total = SYNC.downQ.size;
  let i = 0;
  for (const [key, job] of [...SYNC.downQ]) {
    i++;
    try {
      if (job.kind === 'art') {
        setSyncStatus('busy', `Bajando portadas (${i} de ${total})…`);
        const b = await downloadPath(`${SYNC.user.id}/art/${await sha(job.id)}`);
        const blob = new Blob([b], { type: job.type || b.type || 'image/jpeg' });
        SYNC.applying = true; try { await put('art', { id: job.id, blob }); } finally { SYNC.applying = false; }
        S.artUrls.set(job.id, URL.createObjectURL(blob));
        (SYNC.meta.arts ||= []).push(job.id);
        dirty();
      } else {
        const id = job.kind === 'a' ? key : job.id;
        const t = S.tracks.get(id);
        if (!t) { SYNC.downQ.delete(key); continue; }
        setSyncStatus('busy', `Bajando «${t.title}»${job.kind === 'v' ? ' (video)' : ''} · ${i} de ${total}…`);
        const b = await downloadPath(job.path);
        const file = new File([b], job.name || t.fileName || 'cancion', { type: job.type || b.type || '' });
        if (job.kind === 'a') t.blob = file; else t.videoBlob = file;
        SYNC.applying = true; try { await put('tracks', t); } finally { SYNC.applying = false; }
        SYNC.waiters.get(id)?.forEach((f) => f()); SYNC.waiters.delete(id);
      }
      SYNC.downQ.delete(key);
      if (i % 3 === 0 || i === total) { dirty(); rerender(); }
    } catch (e) {
      console.warn('sync: no bajó', key, e);
      if (/not found|404/i.test(e.message || '')) SYNC.downQ.delete(key);
    }
  }
  syncMetaSave();
}
// si tocas una canción que todavía no termina de bajar: se baja primero esa
function syncWaitFor(id) {
  return new Promise((res) => {
    const arr = SYNC.waiters.get(id) || []; arr.push(res); SYNC.waiters.set(id, arr);
    const job = SYNC.downQ.get(id);
    if (job) { SYNC.downQ.delete(id); SYNC.downQ = new Map([[id, job], ...SYNC.downQ]); }
    syncSoon(0);
  });
}

/* ---------- Todo junto ---------- */
async function syncAll() {
  if (!SYNC.user) return;
  if (SYNC.busy) { SYNC.again = true; return; }   // llegó un aviso mientras sincronizaba: se repite al terminar
  SYNC.again = false;
  if (!navigator.onLine) { setSyncStatus('error', 'Sin internet: se sincroniza cuando vuelva'); return; }
  SYNC.busy = true;
  setSyncStatus('busy', 'Sincronizando…');
  try {
    SYNC.step = 'al traer lo de la nube';
    await syncPull();                         // primero lo nuevo de la nube (y en la primera vez, se junta)
    if (SYNC.meta.tombs?.length) {           // lo que borraste mientras no había conexión
      const tombs = SYNC.meta.tombs;
      await syncPushItems(tombs.map((x) => ({ kind: x.kind, id: x.id, data: { rev: Date.now() }, deleted: true })));
      const paths = tombs.flatMap((x) => x.paths || []);
      if (paths.length) await SYNC.sb.storage.from('orbita').remove(paths).catch(() => {});
      SYNC.meta.tombs = []; syncMetaSave();
    }
    SYNC.step = 'al guardar tus listas y ajustes';
    if (!SYNC.lastSig) SYNC.lastSig = stateSig();
    if (!SYNC.meta.statePushed || (SYNC.meta.stateRev || 0) > (SYNC.meta.statePushed || 0)) {
      SYNC.meta.stateRev ||= Date.now();
      await syncPushItems([{ kind: 'state', id: 'main', data: { rev: SYNC.meta.stateRev, ...stateSnapshot() } }]);
      SYNC.meta.statePushed = SYNC.meta.stateRev; syncMetaSave();
    }
    SYNC.step = 'al subir';
    await syncUpload();                       // lo que tienes aquí y falta allá
    SYNC.step = 'al bajar';
    await syncDownloads();                    // lo que falta aquí
    SYNC.step = '';
    SYNC.meta.at = Date.now(); syncMetaSave();
    setSyncStatus('idle', 'Sincronizado');
  } catch (e) {
    console.warn('sync', e);
    const m = String(e?.message || e?.error || e || '');
    const where = SYNC.step ? ` (${SYNC.step})` : '';
    setSyncStatus('error',
      /JWT|expired|401/i.test(m) ? 'Tu sesión venció: vuelve a entrar'
      : /row-level security|violates|403|unauthorized/i.test(m) ? `Supabase no dejó guardar${where}: vuelve a correr supabase.sql completo en tu proyecto. Detalle: ${m}`
      : /bucket not found/i.test(m) ? 'Falta el espacio «orbita»: corre supabase.sql completo en este proyecto'
      : /mime|content type/i.test(m) ? `Supabase no acepta ese tipo de archivo${where}. Detalle: ${m}`
      : /failed to fetch|network|load failed/i.test(m) ? `Se cortó la conexión${where}: lo intento de nuevo en un rato`
      : `No se pudo sincronizar${where}: ${m}. Lo intento de nuevo en un rato`);
  } finally { SYNC.busy = false; }
  if (SYNC.again) syncSoon(300);
  else if (SYNC.upQ.size || SYNC.artQ.size || SYNC.downQ.size) syncSoon(20000);
}

/* ---------- Ventana: entrar con tu correo ---------- */
function syncCounts() {
  const own = [...S.tracks.values()].filter(syncable);
  const pushed = SYNC.meta.pushed || {};
  const up = own.filter((t) => (t.cloud?.a || t.cloud?.v || t.cloudSkip) && pushed[t.id] === (t.rev || 1)).length;
  return { total: own.length, up, down: SYNC.downQ.size };
}
function timeAgo(ms) {
  if (!ms) return 'todavía no';
  const s = Math.round((Date.now() - ms) / 1000);
  return s < 60 ? 'hace un momento' : s < 3600 ? `hace ${Math.round(s / 60)} min` : s < 86400 ? `hace ${Math.round(s / 3600)} h` : `hace ${Math.round(s / 86400)} días`;
}
function renderSyncDialog() {
  const d = $('#dialog');
  const step = d.dataset.step || 'email';
  let body;
  if (!SYNC.cfg) {
    body = `<h3>Sincronizar tus dispositivos</h3>
      <p>Para que lo que tienes aquí aparezca en tu celular (y al revés), Órbita usa tu propio proyecto gratis de Supabase. Pega su dirección y su clave pública:</p>
      <label class="fld"><span>Project URL</span><input id="sbUrl" placeholder="https://xxxx.supabase.co" autocomplete="off" spellcheck="false"></label>
      <label class="fld"><span>Clave pública (anon / publishable)</span><input id="sbKey" placeholder="eyJ… o sb_publishable_…" autocomplete="off" spellcheck="false"></label>
      <p class="hint">Nunca pongas la clave «service_role» o «secret». Los pasos completos están en el README.</p>
      <div class="dlg-actions"><button class="btn grad" data-sync="save-cfg">Guardar</button><button class="btn" value="cancel">Cerrar</button></div>`;
  } else if (!SYNC.user) {
    body = step === 'link'
      ? `<h3>Revisa tu correo</h3><p>Te mandé un enlace a <b>${esc(d.dataset.email || '')}</b>. Ábrelo <b>en este mismo navegador</b> y quedarás dentro. Después ponle una contraseña a tu cuenta para entrar fácil en tus otros dispositivos.</p>
        <div class="dlg-actions"><button class="btn" data-sync="back">Volver</button></div>`
      : `<h3>Sincronizar tus dispositivos</h3><p>Entra con tu correo y tu contraseña aquí y en tu celular (solo una vez en cada uno). Todo lo que tengas en uno aparecerá en el otro.</p>
        <label class="fld"><span>Correo</span><input id="sbEmail" type="email" autocomplete="username" placeholder="tu@correo.com" value="${esc(d.dataset.email || '')}"></label>
        <label class="fld"><span>Contraseña</span><input id="sbPass" type="password" autocomplete="current-password" placeholder="Mínimo 6 caracteres"></label>
        <p class="err" id="sbErr"></p>
        <div class="dlg-actions"><button class="btn grad" data-sync="login">Entrar</button><button class="btn" data-sync="signup">Crear cuenta</button><button class="btn" value="cancel">Cerrar</button></div>
        <p class="hint sync-alt">¿Entraste antes con el enlace del correo y no tienes contraseña? <button class="linkbtn" data-sync="send">Mándame un enlace</button></p>`;  } else {
    const c = syncCounts();
    body = `<h3>${SYNC.status === 'error' ? 'Falta un paso' : SYNC.status === 'busy' ? 'Sincronizando…' : 'Sincronizado con tu cuenta'}</h3>
      <p class="sync-who">${esc(SYNC.user.email || '')}</p>
      <div class="sync-stats">
        <div><b>${c.up}/${c.total}</b><span>canciones en la nube</span></div>
        <div><b>${c.down}</b><span>por bajar aquí</span></div>
        <div><b>${timeAgo(SYNC.meta.at)}</b><span>última vez</span></div>
      </div>
      <p class="sync-msg" data-state="${SYNC.status}">${esc(SYNC.msg || '')}${SYNC.live ? ' <span class="live-dot">● En vivo</span>' : ''}</p>
      <details class="sync-pw"${localStorage.getItem(SYNC_KEY + ':pw') ? '' : ' open'}><summary>Contraseña para tus otros dispositivos</summary>
        <label class="fld"><span>Nueva contraseña</span><input id="sbNewPass" type="password" autocomplete="new-password" placeholder="Mínimo 6 caracteres"></label>
        <p class="err" id="sbErr"></p>
        <button class="btn" data-sync="setpw">Guardar contraseña</button>
      </details>
      <div class="dlg-actions"><button class="btn grad" data-sync="now">Sincronizar ahora</button><button class="btn" data-sync="logout">Cerrar sesión</button><button class="btn" value="cancel">Cerrar</button></div>`;
  }
  d.querySelector('form').innerHTML = body;
}
function openSync() {
  const d = $('#dialog');
  d.className = 'dialog sync-dlg';
  d.dataset.step = 'email';
  d.innerHTML = '<form method="dialog"></form>';
  d.querySelector('form').onsubmit = (e) => { if (e.submitter?.value !== 'cancel') e.preventDefault(); };
  renderSyncDialog();
  d.onclick = async (e) => {
    const b = e.target.closest('[data-sync]');
    if (!b) return;
    e.preventDefault();
    const err = (m) => { const x = $('#sbErr'); if (x) x.textContent = m; };
    const a = b.dataset.sync;
    if (a === 'save-cfg') {
      const url = $('#sbUrl').value.trim(), key = $('#sbKey').value.trim();
      if (!/^https:\/\/[^/]+\.supabase\.(co|in|net)(\/.*)?$/i.test(url) || key.length < 20) { toast('Revisa la dirección y la clave'); return; }
      let payload = ''; try { payload = atob((key.split('.')[1] || '').replace(/-/g, '+').replace(/_/g, '/')); } catch { /* no es JWT */ }
      if (/sb_secret_/i.test(key) || /service_role/.test(payload)) { toast('Esa es la clave secreta: usa la pública (anon / publishable)', 5000); return; }
      localStorage.setItem(SYNC_KEY + ':cfg', JSON.stringify({ url, key }));
      await syncInit(); renderSyncDialog();
    } else if (a === 'login' || a === 'signup') {
      const email = $('#sbEmail').value.trim(), password = $('#sbPass').value;
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { err('Escribe un correo válido'); return; }
      if (password.length < 6) { err('La contraseña necesita al menos 6 caracteres'); return; }
      d.dataset.email = email;
      b.disabled = true;
      if (a === 'login') {
        const { error } = await SYNC.sb.auth.signInWithPassword({ email, password });
        b.disabled = false;
        if (error) {
          err(/not confirmed/i.test(error.message) ? 'Primero confirma tu correo: abre el enlace que te llegó y vuelve a entrar.'
            : /invalid/i.test(error.message) ? 'Correo o contraseña incorrectos. Si aún no le pusiste contraseña a tu cuenta, toca «Mándame un enlace».'
            : 'No se pudo entrar: ' + error.message);
          return;
        }
        localStorage.setItem(SYNC_KEY + ':pw', '1');
      } else {
        const { data, error } = await SYNC.sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
        b.disabled = false;
        if (error) { err(/already|registered/i.test(error.message) ? 'Ese correo ya tiene cuenta: toca «Entrar».' : /signups? not allowed/i.test(error.message) ? 'Este proyecto no permite crear cuentas nuevas.' : 'No se pudo crear: ' + error.message); return; }
        if (!data.session) {
          err(data.user && !data.user.identities?.length ? 'Ese correo ya tiene cuenta. Si no tiene contraseña, toca «Mándame un enlace».' : 'Te llegó un correo para confirmar tu cuenta: ábrelo en este navegador y luego toca «Entrar».');
          return;
        }
        localStorage.setItem(SYNC_KEY + ':pw', '1');
      }
      toast('Listo: empezando a sincronizar', 2500);
      setTimeout(renderSyncDialog, 300);
    } else if (a === 'send') {
      const email = $('#sbEmail').value.trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { err('Escribe tu correo arriba'); return; }
      b.disabled = true;
      const { error } = await SYNC.sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
      b.disabled = false;
      if (error) { err(/rate|seconds/i.test(error.message) ? 'Espera un minuto antes de pedir otro enlace' : /signups? not allowed|not found/i.test(error.message) ? 'Ese correo no tiene cuenta: usa «Crear cuenta».' : 'No se pudo enviar: ' + error.message); return; }
      d.dataset.step = 'link'; d.dataset.email = email; renderSyncDialog();
    } else if (a === 'setpw') {
      const password = $('#sbNewPass').value;
      if (password.length < 6) { err('La contraseña necesita al menos 6 caracteres'); return; }
      b.disabled = true;
      const { error } = await SYNC.sb.auth.updateUser({ password });
      b.disabled = false;
      if (error && !/different|same/i.test(error.message)) { err('No se pudo guardar: ' + error.message); return; }
      localStorage.setItem(SYNC_KEY + ':pw', '1');
      toast('Contraseña guardada: úsala en tu celular', 3000);
      renderSyncDialog();
    } else if (a === 'back') { d.dataset.step = 'email'; renderSyncDialog(); }
    else if (a === 'now') syncAll();
    else if (a === 'logout') {
      const ok = confirm('¿Cerrar sesión en este dispositivo? Tu música se queda aquí; solo deja de sincronizarse.');
      if (!ok) return;
      await SYNC.sb.auth.signOut(); SYNC.user = null; SYNC.member = false; setSyncStatus('off', 'Sin sesión'); renderSyncDialog();
    }
  };
  d.onclose = () => { d.onclick = null; };
  d.showModal();
}

/* =========================================================
   Arranque
   ========================================================= */
async function boot() {
  const st = loadState();
  try {
    const [tracks, arts] = await Promise.all([getAll('tracks'), getAll('art')]);
    for (const a of arts) S.artUrls.set(a.id, URL.createObjectURL(a.blob));
    for (const t of tracks) S.tracks.set(t.id, t);
  } catch (e) {
    console.error(e);
    toast('No se pudo abrir el almacenamiento local de este navegador', 5000);
  }
  await loadRemote();
  dirty();
  // antes los artistas se «ocultaban»: ahora se eliminan y sus canciones quedan sueltas
  if (S.oldHiddenArtists?.length) { looseArtists(S.oldHiddenArtists); S.oldHiddenArtists = []; }
  if (S.migrateLoose) {
    for (const id of S.looseIds) { const t = S.tracks.get(id); if (t) S.removedArtists.set(artistKey(t), primaryArtist(t.albumArtist || t.artist)); }
    S.migrateLoose = false; dirty(); save();
  }

  S.queue = S.queue.filter((id) => S.tracks.has(id));
  S.origQueue = S.origQueue?.filter((id) => S.tracks.has(id)) || null;
  S.qi = Math.min(S.qi, S.queue.length - 1);

  renderPlaylistsNav();
  render();
  syncControls();
  audio.dispatchEvent(new Event('volumechange'));
  if (S.qi >= 0) loadCurrent(false, st.time || 0); else updateNow();
  setTimeout(enrichMissing, 2500);
  setTimeout(refreshArtistPhotos, 1200);
  syncInit();
  addEventListener('online', () => { enrichMissing(); refreshArtistPhotos(); });
  addEventListener('hashchange', () => { if (npOpen) closeNP(); render(); });

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}
boot();
