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
