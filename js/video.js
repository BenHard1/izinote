// Vidéos dans les corrections : le prof pose une vidéo (filmée, importée ou un lien) sur une page de la copie.
//  - annotation : { t: 'video', x, y, label, v: id de la vidéo (fichier) } ou { t: 'video', x, y, label, url } (lien) ;
//  - sans page (oral, travail de groupe sans document, ou vidéo générale) : copy.looseVideos = [même objet sans x, y] ;
//  - fichiers : copy.videos = [{ id, name, type, size, blob, driveId, url }] (le Blob reste hors des annotations,
//    qui sont copiées en JSON pour annuler / rétablir).
// Un PDF ne lit pas de vidéo : à l'envoi, chaque vidéo filmée ou importée est publiée dans le Google Drive du Gmail
// dédié (dossier « IziNote – vidéos », lisible par toute personne ayant le lien). Le PDF corrigé porte alors, sur la
// page, une pastille « ▶ Vidéo 1 » cliquable et, sur la fiche, un QR code et le lien. Sans Drive, la vidéo est jointe
// au PDF (pièce jointe du PDF) si elle n'est pas trop lourde.
import * as gmail from './gmail.js';
import { esc, $, modal, toast, pickFiles } from './util.js';
import { uid } from './db.js';

export const DRIVE_FILE = 'https://www.googleapis.com/auth/drive.file';
// au-delà, la vidéo n'est pas jointe au PDF (Gmail refuse les mails de plus de 25 Mo)
export const MAX_EMBED = 18 * 1024 * 1024;

export const isVideo = it => it && it.t === 'video';
// .mov (iPhone, iPad, Mac) : souvent sans type reconnu par Android, d'où les extensions explicites
export const VIDEO_ACCEPT = 'video/*,.mov,.qt,.mp4,.m4v,.webm,.3gp,.mkv,.avi,video/quicktime';
const EXT_TYPES = { mov: 'video/quicktime', qt: 'video/quicktime', mp4: 'video/mp4', m4v: 'video/x-m4v', webm: 'video/webm', '3gp': 'video/3gpp', mkv: 'video/x-matroska', avi: 'video/x-msvideo' };
const extOf = name => (String(name).match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
export const fmtSize = n => (n >= 1048576 ? (n / 1048576).toFixed(n >= 10485760 ? 0 : 1).replace('.', ',') + ' Mo' : Math.max(1, Math.round(n / 1024)) + ' ko');

// Vidéos posées sur la copie, numérotées dans l'ordre de lecture (page, puis de haut en bas).
export function listVideos(copy) {
  const out = [];
  for (const [key, items] of Object.entries(copy.annotations || {}))
    for (const it of items || [])
      if (isVideo(it)) {
        const file = it.v ? (copy.videos || []).find(v => v.id === it.v) || null : null;
        out.push({ it, page: +key, file, url: it.url || (file && file.url) || '' });
      }
  out.sort((a, b) => a.page - b.page || a.it.y - b.it.y || a.it.x - b.it.x);
  for (const it of copy.looseVideos || []) {
    const file = it.v ? (copy.videos || []).find(v => v.id === it.v) || null : null;
    out.push({ it, page: -1, file, url: it.url || (file && file.url) || '' });
  }
  out.forEach((x, k) => (x.n = k + 1));
  return out;
}

// Retire les fichiers vidéo qui ne sont plus posés sur aucune page.
export function pruneVideos(copy) {
  if (!copy.videos || !copy.videos.length) return false;
  const used = new Set(listVideos(copy).map(x => x.it.v).filter(Boolean));
  const keep = copy.videos.filter(v => used.has(v.id));
  if (keep.length === copy.videos.length) return false;
  copy.videos = keep;
  return true;
}

const ytId = url => {
  const m = String(url).match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/);
  return m ? m[1] : null;
};
export const isUrl = s => /^https?:\/\/[^\s]+\.[^\s]+/i.test(String(s || '').trim());

// ---------- Ajouter une vidéo ----------
// Ajoute une vidéo « sans page » à la copie (jointe comme un document)
export function addLooseVideo(copy, r) {
  const item = { t: 'video', label: '' };
  if (r.file) {
    (copy.videos = copy.videos || []).push(r.file);
    item.v = r.file.id;
  } else item.url = r.url;
  (copy.looseVideos = copy.looseVideos || []).push(item);
  return item;
}

// Renvoie { file: { id, name, type, size, blob } } ou { url } ou null.
// only : 'record' ou 'link' pour aller directement à ce choix
export async function addVideoDialog(only) {
  const canRecord = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && window.MediaRecorder);
  const choice = only || await modal({
    title: 'Ajouter une vidéo',
    body: `<p class="muted small">L’élève la regarde depuis son PDF corrigé (pastille ▶ cliquable et QR code sur la fiche).</p>
      <div class="vid-choices">
        <button class="btn" data-vc="record">🎥 Filmer maintenant</button>
        <button class="btn" data-vc="file">📁 Choisir une vidéo</button>
        <button class="btn" data-vc="link">🔗 Lien (YouTube, Drive…)</button>
      </div>`,
    actions: [{ label: 'Annuler', value: null }],
    onOpen: (w, close) => w.querySelectorAll('[data-vc]').forEach(b => (b.onclick = () => close(b.dataset.vc))),
  });
  if (choice === 'record') {
    if (canRecord) return recordVideo();
    const files = await pickFiles({ accept: VIDEO_ACCEPT, capture: true });
    return files.length ? fromFile(files[0]) : null;
  }
  if (choice === 'file') {
    const files = await pickFiles({ accept: VIDEO_ACCEPT });
    return files.length ? fromFile(files[0]) : null;
  }
  if (choice === 'link') {
    let url = '';
    const ok = await modal({
      title: 'Lien vers une vidéo',
      body: `<label class="field"><span>Adresse de la vidéo</span><input class="input" id="vurl" type="url" placeholder="https://www.youtube.com/watch?v=…"></label>
        <p class="muted small">YouTube, Google Drive, Vimeo, l’ENT… L’élève devra pouvoir ouvrir ce lien.</p>`,
      actions: [
        { label: 'Annuler', value: null },
        { label: 'Ajouter', value: 'ok', cls: 'primary' },
      ],
      validate: (v, w) => {
        url = $('#vurl', w).value.trim();
        if (!/^https?:\/\//i.test(url) && isUrl('https://' + url)) url = 'https://' + url;
        if (!isUrl(url)) {
          toast('Adresse invalide : elle doit commencer par https://', 'error');
          return false;
        }
        return true;
      },
    });
    return ok ? { url } : null;
  }
  return null;
}

function fromFile(f) {
  try {
    return { file: videoRecord(f) };
  } catch (e) {
    toast(e.message, 'error');
    return null;
  }
}

// Fichier vidéo -> { id, name, type, size, blob } (lance une erreur si ce n'est pas une vidéo ou si elle est trop lourde)
export function videoRecord(f) {
  const ext = extOf(f.name);
  if (!/^video\//.test(f.type) && !EXT_TYPES[ext]) throw new Error(`« ${f.name} » n’est pas une vidéo.`);
  if (f.size > 500 * 1048576) throw new Error(`« ${f.name} » : vidéo trop lourde (plus de 500 Mo). Raccourcissez-la ou filmez-la depuis IziNote.`);
  // type d'après l'extension si le navigateur ne le donne pas (cas fréquent des .mov sur Android)
  const type = /^video\//.test(f.type) ? f.type : EXT_TYPES[ext] || 'video/mp4';
  const blob = f.type === type ? f : new Blob([f], { type });
  return { id: uid(), name: f.name || 'video.' + (ext || 'mp4'), type, size: f.size, blob };
}

// Enregistrement avec la caméra de la tablette, en qualité réduite (720p, ~1 Mbit/s : environ 8 Mo par minute)
// pour que la vidéo parte vite et tienne dans un mail si besoin.
function recordVideo() {
  const MAX_SEC = 600;
  const mime = ['video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find(t => MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(t)) || '';
  let stream = null,
    rec = null,
    chunks = [],
    result = null,
    facing = 'user',
    timer = null,
    t0 = 0,
    playUrl = null;
  const stopStream = () => {
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
  };
  return modal({
    title: 'Filmer une vidéo',
    wide: true,
    body: `<div class="vid-rec">
        <video class="vid-live" autoplay muted playsinline></video>
        <div class="vid-rec-bar">
          <button class="btn" data-r="flip" title="Changer de caméra">🔄 Caméra</button>
          <button class="btn primary" data-r="start">⏺ Démarrer</button>
          <button class="btn danger" data-r="stop" style="display:none">⏹ Arrêter</button>
          <button class="btn" data-r="again" style="display:none">↺ Recommencer</button>
          <span class="vid-rec-time"></span>
        </div>
        <p class="muted small vid-rec-msg">Autorisez l’accès à la caméra et au micro si la tablette le demande. 10 minutes au maximum.</p>
      </div>`,
    actions: [
      { label: 'Annuler', value: null },
      { label: 'Utiliser cette vidéo', value: 'ok', cls: 'primary' },
    ],
    onOpen: (w, close) => {
      const live = $('.vid-live', w);
      const time = $('.vid-rec-time', w);
      const msg = $('.vid-rec-msg', w);
      const btn = r => $(`[data-r=${r}]`, w);
      const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
      // (l'attribut hidden ne suffit pas : .btn impose son affichage)
      const show = (...on) => ['flip', 'start', 'stop', 'again'].forEach(r => (btn(r).style.display = on.includes(r) ? '' : 'none'));
      async function openCam() {
        stopStream();
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: { echoCancellation: true, noiseSuppression: true },
          });
        } catch (e) {
          msg.textContent = 'Caméra inaccessible (' + (e.name === 'NotAllowedError' ? 'autorisation refusée' : e.message || e.name) + '). Vous pouvez aussi « Choisir une vidéo ».';
          btn('start').disabled = true;
          return;
        }
        if (!w.isConnected) return stopStream();
        btn('start').disabled = false;
        live.srcObject = stream;
        live.muted = true;
        live.controls = false;
        live.style.transform = facing === 'user' ? 'scaleX(-1)' : '';
      }
      btn('flip').onclick = () => {
        facing = facing === 'user' ? 'environment' : 'user';
        openCam();
      };
      btn('start').onclick = () => {
        if (!stream) return;
        chunks = [];
        result = null;
        try {
          rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 1000000, audioBitsPerSecond: 64000 });
        } catch {
          rec = new MediaRecorder(stream);
        }
        rec.ondataavailable = e => e.data && e.data.size && chunks.push(e.data);
        rec.onstop = () => {
          clearInterval(timer);
          const type = (rec.mimeType || mime || 'video/webm').split(';')[0];
          const blob = new Blob(chunks, { type });
          const ext = type.includes('mp4') ? 'mp4' : 'webm';
          const d = new Date();
          const name = `video-${d.toISOString().slice(0, 10)}-${String(d.getHours()).padStart(2, '0')}h${String(d.getMinutes()).padStart(2, '0')}.${ext}`;
          result = { file: { id: uid(), name, type, size: blob.size, blob } };
          stopStream();
          playUrl && URL.revokeObjectURL(playUrl);
          playUrl = URL.createObjectURL(blob);
          live.srcObject = null;
          live.style.transform = '';
          live.src = playUrl;
          live.muted = false;
          live.controls = true;
          time.textContent = `${fmt((Date.now() - t0) / 1000)} · ${fmtSize(blob.size)}`;
          msg.textContent = 'Regardez la vidéo, puis « Utiliser cette vidéo » ou « Recommencer ».';
          show('again');
        };
        rec.start(1000);
        t0 = Date.now();
        time.textContent = '● 0:00';
        timer = setInterval(() => {
          const s = (Date.now() - t0) / 1000;
          time.textContent = '● ' + fmt(s);
          if (s >= MAX_SEC) btn('stop').click();
        }, 500);
        show('stop');
      };
      btn('stop').onclick = () => rec && rec.state !== 'inactive' && rec.stop();
      btn('again').onclick = () => {
        result = null;
        live.removeAttribute('src');
        live.load();
        time.textContent = '';
        msg.textContent = '';
        show('flip', 'start');
        openCam();
      };
      openCam();
    },
    validate: () => {
      if (rec && rec.state === 'recording') {
        toast('Arrêtez d’abord l’enregistrement (⏹).', 'error');
        return false;
      }
      if (!result) {
        toast('Filmez d’abord la vidéo (⏺ Démarrer).', 'error');
        return false;
      }
      return true;
    },
  }).then(v => {
    clearInterval(timer);
    if (rec && rec.state !== 'inactive') {
      rec.onstop = null;
      rec.stop();
    }
    stopStream();
    playUrl && URL.revokeObjectURL(playUrl);
    return v ? result : null;
  });
}

// ---------- Regarder / renommer / supprimer ----------
// Renvoie { label } (modifié), 'delete' ou null.
export async function openVideo(entry) {
  const { it, file, n, page } = entry;
  let src = null;
  let player = '';
  if (file && file.blob instanceof Blob) {
    src = URL.createObjectURL(file.blob);
    player = `<video class="vid-player" controls playsinline src="${src}" onerror="this.nextElementSibling.hidden=false"></video>
      <p class="muted small" hidden>⚠ Cette tablette ne sait pas lire ce format (fréquent pour les .mov d’iPhone en HEVC). La vidéo sera quand même envoyée : l’élève la regardera dans Google Drive, qui la convertit.</p>
      <p class="muted small">${esc(file.name)} · ${fmtSize(file.size || file.blob.size)}${file.url ? ` · publiée : <a href="${esc(file.url)}" target="_blank" rel="noopener">lien Drive</a>` : ' · sera publiée dans votre Google Drive à l’envoi'}</p>`;
  } else if (file) {
    player = `<p class="muted">La vidéo n’est pas encore arrivée sur cet appareil (synchronisation en cours ?).</p>`;
  } else if (it.url) {
    const y = ytId(it.url);
    player =
      (y ? `<iframe class="vid-player" src="https://www.youtube-nocookie.com/embed/${y}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>` : '') +
      `<p><a class="btn small" href="${esc(it.url)}" target="_blank" rel="noopener">↗ Ouvrir la vidéo</a> <span class="muted small">${esc(it.url)}</span></p>`;
  }
  let label = it.label || '';
  const r = await modal({
    title: `Vidéo ${n}${page >= 0 ? ` · page ${page + 1}` : ''}`,
    wide: true,
    body: `${player}
      <label class="field"><span>Titre affiché (facultatif)</span><input class="input" id="vlabel" value="${esc(label)}" placeholder="ex. Explication de l’exercice 2"></label>
      ${page >= 0 ? '<p class="muted small">Pour déplacer la pastille, faites-la glisser sur la page.</p>' : ''}`,
    actions: [
      { label: 'Supprimer', value: 'delete', cls: 'danger' },
      { label: 'Fermer', value: 'ok', cls: 'primary' },
    ],
    validate: (v, w) => {
      label = $('#vlabel', w).value.trim();
      return true;
    },
  });
  if (src) URL.revokeObjectURL(src);
  if (r === 'delete') return 'delete';
  if (r === null) return null;
  return { label };
}

// ---------- Publication dans le Google Drive du Gmail dédié ----------
const DRIVE = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const FOLDER_KEY = 'izinote-video-folder';

async function dfetch(token, url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: { Authorization: 'Bearer ' + token, ...(opts.headers || {}) } });
  if (!res.ok) {
    let detail = '';
    try {
      detail = (await res.json()).error.message;
    } catch {}
    if (res.status === 403 && /has not been used|is disabled/i.test(detail)) throw new Error('API Google Drive pas activée dans votre projet Google Cloud (voir Réglages › Synchronisation).');
    throw new Error(`Google Drive (${res.status}) ${detail}`);
  }
  return res;
}

async function videoFolder(token) {
  let id = localStorage.getItem(FOLDER_KEY);
  if (id) {
    try {
      const f = await (await dfetch(token, `${DRIVE}/files/${id}?fields=id,trashed`)).json();
      if (!f.trashed) return id;
    } catch {}
  }
  const q = encodeURIComponent("mimeType='application/vnd.google-apps.folder' and appProperties has { key='izinote' and value='videos' } and trashed=false");
  const found = await (await dfetch(token, `${DRIVE}/files?q=${q}&fields=files(id)&spaces=drive`)).json();
  if (found.files && found.files.length) id = found.files[0].id;
  else {
    const meta = { name: 'IziNote – vidéos', mimeType: 'application/vnd.google-apps.folder', appProperties: { izinote: 'videos' } };
    id = (await (await dfetch(token, `${DRIVE}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) })).json()).id;
  }
  localStorage.setItem(FOLDER_KEY, id);
  return id;
}

async function uploadVideo(token, v, folder) {
  // déjà envoyée (depuis un autre appareil, ou pour un autre membre du groupe) ?
  const q = encodeURIComponent(`appProperties has { key='izv' and value='${v.id}' } and trashed=false`);
  const found = await (await dfetch(token, `${DRIVE}/files?q=${q}&fields=files(id)&spaces=drive`)).json();
  if (found.files && found.files.length) return found.files[0].id;
  const meta = { name: v.name, mimeType: v.type || 'video/mp4', parents: [folder], appProperties: { izv: v.id } };
  // envoi « reprenable » (adapté aux gros fichiers) ; à défaut, envoi en une fois
  const start = await dfetch(token, `${UPLOAD}/files?uploadType=resumable&fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': meta.mimeType },
    body: JSON.stringify(meta),
  });
  const loc = start.headers.get('Location');
  if (loc) {
    const res = await dfetch(token, loc, { method: 'PUT', headers: { 'Content-Type': meta.mimeType }, body: v.blob });
    return (await res.json()).id;
  }
  const boundary = 'izv' + Math.random().toString(36).slice(2);
  const body = new Blob([`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: ${meta.mimeType}\r\n\r\n`, v.blob, `\r\n--${boundary}--`]);
  const res = await dfetch(token, `${UPLOAD}/files?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
  return (await res.json()).id;
}

// Publie les vidéos pas encore en ligne. interactive : peut ouvrir la fenêtre Google (à appeler dans un clic).
// Renvoie { published, failed: [message] } ; ne lance pas d'erreur (la vidéo sera alors jointe au PDF).
export async function publishVideos(copy, settings, { interactive = false, onStep } = {}) {
  const todo = listVideos(copy).filter(x => x.file && !x.file.url && x.file.blob instanceof Blob);
  const out = { published: 0, failed: [] };
  if (!todo.length) return out;
  if (!settings.googleClientId) {
    out.failed.push('Gmail dédié non relié (Réglages)');
    return out;
  }
  let token = gmail.tokenFor(DRIVE_FILE);
  if (!token && interactive) {
    try {
      await gmail.loadGis();
      token = await gmail.authorize(settings.googleClientId, { scope: DRIVE_FILE });
      if (!gmail.hasScope(DRIVE_FILE)) token = null;
    } catch (e) {
      out.failed.push(e.message);
      return out;
    }
  }
  if (!token) {
    out.failed.push('autorisation Google Drive manquante');
    return out;
  }
  try {
    const folder = await videoFolder(token);
    let k = 0;
    for (const x of todo) {
      onStep && onStep(++k, todo.length);
      const v = x.file;
      try {
        const id = await uploadVideo(token, v, folder);
        await dfetch(token, `${DRIVE}/files/${id}/permissions?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'reader', type: 'anyone' }) });
        v.driveId = id;
        v.url = `https://drive.google.com/file/d/${id}/view`;
        out.published++;
      } catch (e) {
        console.error(e);
        out.failed.push(e.message);
      }
    }
  } catch (e) {
    console.error(e);
    out.failed.push(e.message);
  }
  return out;
}

// Lignes à ajouter au mail de l'élève.
export function mailLines(copy) {
  const vids = listVideos(copy);
  if (!vids.length) return '';
  const lines = vids.map(x => {
    const name = `Vidéo ${x.n}${x.it.label ? ' – ' + x.it.label : ''}${x.page >= 0 ? ` (page ${x.page + 1})` : ''}`;
    if (x.url) return `• ${name} : ${x.url}`;
    if (x.file && x.file.blob instanceof Blob && x.file.blob.size <= MAX_EMBED) return `• ${name} : jointe au PDF (ouvrez-le avec Adobe Acrobat Reader, icône trombone)`;
    return `• ${name} : non jointe à ce mail, demandez-la à votre professeur`;
  });
  return `${vids.length > 1 ? 'Vidéos de correction' : 'Vidéo de correction'} :\n${lines.join('\n')}`;
}
