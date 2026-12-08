// Documents d'une copie : les fichiers joints sont assemblés en un seul PDF (copy.pdf), mais on garde la liste
// des documents dans l'ordre, avec leur nombre de pages : copy.parts = [{ id, name, pages }].
// On peut ainsi changer leur ordre ou en supprimer un : le PDF est reconstruit et les annotations suivent leurs pages.
import { uid } from './db.js';
import { pruneVideos } from './video.js';

const { PDFDocument } = window.PDFLib;

const total = parts => (parts || []).reduce((t, p) => t + (p.pages || 0), 0);

// Liste des documents ; pour une copie importée avant cette version, un seul document (tout le PDF).
export async function ensureParts(copy, pageCount) {
  if (!(copy.pdf instanceof Blob)) return (copy.parts = []);
  if (pageCount == null) {
    const doc = await PDFDocument.load(new Uint8Array(await copy.pdf.arrayBuffer()), { ignoreEncryption: true });
    pageCount = doc.getPageCount();
  }
  if (!copy.parts || !copy.parts.length || total(copy.parts) !== pageCount) copy.parts = [{ id: uid(), name: copy.fileName || 'Document', pages: pageCount }];
  return copy.parts;
}

// Reconstruit le PDF avec ces documents (sous-ensemble de copy.parts, dans le nouvel ordre).
export async function applyParts(copy, next) {
  const parts = await ensureParts(copy);
  const start = new Map();
  let k = 0;
  for (const p of parts) {
    start.set(p.id, k);
    k += p.pages;
  }
  const oldAnn = copy.annotations || {};
  const ann = {};
  if (!next.length) {
    copy.pdf = null;
    copy.annotations = {};
  } else {
    const src = await PDFDocument.load(new Uint8Array(await copy.pdf.arrayBuffer()), { ignoreEncryption: true });
    const out = await PDFDocument.create();
    let n = 0;
    for (const p of next) {
      const s = start.get(p.id);
      const idx = Array.from({ length: p.pages }, (_, i) => s + i);
      (await out.copyPages(src, idx)).forEach(pg => out.addPage(pg));
      idx.forEach(old => {
        if (oldAnn[old] && oldAnn[old].length) ann[n] = oldAnn[old];
        n++;
      });
    }
    copy.pdf = new Blob([await out.save()], { type: 'application/pdf' });
    copy.annotations = ann;
  }
  copy.pdfRev = null; // nouveau PDF : il sera renvoyé aux autres appareils
  copy.parts = next.map(p => ({ ...p }));
  copy.fileName = next.length ? next.map(p => p.name).join(' + ') : null;
  // vidéos posées sur des pages supprimées
  pruneVideos(copy);
  return copy;
}

export const moveItem = (list, i, d) => {
  const j = i + d;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
};

// ---------- Copies importées avant la liste des documents : retrouver où commence chaque fichier ----------
// Le nom de la copie garde les fichiers assemblés (« a.pdf + b.pdf + … ») mais pas leur nombre de pages.
// On devine le début de chaque fichier en cherchant, page par page, les mots de son nom dans le haut de la page,
// puis le prof vérifie (un extrait de chaque page de début est affiché) avant d'enregistrer.
const norm = s =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
const nameWords = name =>
  norm(String(name).replace(/\.[a-z0-9]+$/i, '').replace(/\(\d+\)/g, ''))
    .split(' ')
    .filter(w => w.length > 1 || /\d/.test(w));

export const splitNames = part => String(part.name || '').split(' + ').map(s => s.trim()).filter(Boolean);

async function pageTexts(blob) {
  const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const out = [];
  try {
    for (let i = 1; i <= pdf.numPages; i++) {
      const pg = await pdf.getPage(i);
      const vp = pg.getViewport({ scale: 1 });
      const tc = await pg.getTextContent();
      // texte du haut de la page (titre), puis toute la page
      const items = tc.items.filter(t => t.str && t.str.trim());
      const top = items.filter(t => t.transform[5] > vp.height * 0.6).map(t => t.str).join(' ');
      out.push({ top: norm(top), all: norm(items.map(t => t.str).join(' ')), snip: items.map(t => t.str).join(' ').replace(/\s+/g, ' ').trim().slice(0, 90), w: Math.round(vp.width), h: Math.round(vp.height) });
    }
  } finally {
    pdf.destroy();
  }
  return out;
}

// Pages de début (0-based) de chaque nom, dans l'ordre
function guessStarts(names, texts) {
  const n = texts.length;
  const starts = [0];
  for (let k = 1; k < names.length; k++) {
    const words = nameWords(names[k]);
    const prev = starts[k - 1];
    const last = n - (names.length - k); // il faut au moins une page par document restant
    let best = -1,
      bestScore = 0;
    for (let p = prev + 1; p <= last; p++) {
      const t = texts[p];
      let score = words.reduce((s, w) => s + (t.top.split(' ').includes(w) ? 2 : t.all.split(' ').slice(0, 60).includes(w) ? 1 : 0), 0);
      // changement de format de page : indice d'un nouveau fichier
      const q = texts[p - 1];
      if (q && (Math.abs(q.w - t.w) > 3 || Math.abs(q.h - t.h) > 3)) score += 1;
      if (score > bestScore) {
        bestScore = score;
        best = p;
      }
    }
    // rien de probant : répartition régulière des pages restantes
    if (best < 0) best = Math.min(last, prev + Math.max(1, Math.round((n - prev) / (names.length - k + 1))));
    starts.push(best);
  }
  return starts;
}

// Fenêtre « Séparer les documents » ; renvoie true si les documents ont été séparés.
export async function splitLegacyPart(copy, part, { modal, toast, esc, ready }) {
  const names = splitNames(part);
  const parts = await ensureParts(copy);
  const offset = parts.slice(0, parts.indexOf(part)).reduce((t, p) => t + p.pages, 0);
  const all = await pageTexts(copy.pdf);
  const texts = all.slice(offset, offset + part.pages);
  const starts = guessStarts(names, texts);
  const snip = p => (texts[p] ? esc(texts[p].snip || '(page sans texte : photo ou scan)') : '');
  let chosen = null;
  ready && ready();
  const ok = await modal({
    title: 'Séparer les documents',
    wide: true,
    body: `<p class="muted small">Cette copie a été importée avant la liste des documents : ses ${names.length} fichiers sont assemblés en un seul bloc de ${part.pages} pages. IziNote a deviné la première page de chaque fichier ; vérifiez avec l'extrait de la page, corrigez si besoin, puis enregistrez. Les annotations ne bougent pas.</p>
      <div class="split-list">${names
        .map(
          (nm, k) => `<div class="split-row"><div class="split-name">📄 ${esc(nm)}</div>
          <label class="split-page">commence page <input class="input num" type="number" min="1" max="${part.pages}" data-k="${k}" value="${offset + starts[k] + 1}" ${k ? '' : 'disabled'}></label>
          <div class="muted small split-snip" data-s="${k}">${snip(starts[k])}</div></div>`
        )
        .join('')}</div>`,
    actions: [
      { label: 'Annuler', value: null },
      { label: 'Séparer', value: 'ok', cls: 'primary' },
    ],
    onOpen: w =>
      w.querySelectorAll('input[data-k]').forEach(
        i =>
          (i.oninput = () => {
            const s = w.querySelector(`[data-s="${i.dataset.k}"]`);
            s.innerHTML = snip(+i.value - 1 - offset);
          })
      ),
    validate: (v, w) => {
      const vals = [...w.querySelectorAll('input[data-k]')].map(i => +i.value - 1 - offset);
      for (let k = 1; k < vals.length; k++)
        if (!(vals[k] > vals[k - 1]) || vals[k] >= part.pages) {
          toast(`« ${names[k]} » doit commencer après le document précédent (pages ${offset + 1} à ${offset + part.pages}).`, 'error');
          return false;
        }
      chosen = vals;
      return true;
    },
  });
  if (!ok) return false;
  const pieces = names.map((nm, k) => ({ id: uid(), name: nm, pages: (k < names.length - 1 ? chosen[k + 1] : part.pages) - chosen[k] }));
  copy.parts = parts.flatMap(p => (p === part ? pieces : [p]));
  return true;
}
