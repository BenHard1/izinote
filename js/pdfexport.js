// Fabrique le PDF corrigé : la copie d'origine + les annotations au stylet + une page « Fiche d'évaluation ».
import { computeResult, studentName, fmtDate, fullComment, gridExtras } from './util.js';
import { drawStampPdf } from './stamps.js';
import { blocks, toPlain } from './richtext.js';
import { listVideos, MAX_EMBED } from './video.js';

const { PDFDocument, StandardFonts, rgb, LineCapStyle, PageSizes, PDFString } = window.PDFLib;
const ORANGE = rgb(1, 0.47, 0.16);

// Zone cliquable qui ouvre une adresse web (lecteurs PDF du téléphone, de l'ordinateur…)
function addLink(doc, page, [x1, y1, x2, y2], url) {
  const annot = doc.context.obj({
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)],
    Border: [0, 0, 0],
    A: { Type: 'Action', S: 'URI', URI: PDFString.of(url) },
  });
  page.node.addAnnot(doc.context.register(annot));
}

// Rectangle à coins arrondis (x, y = coin haut gauche en coordonnées PDF)
function roundRectPath(x, y, w, h, r) {
  const P = (a, b) => `${a.toFixed(2)},${(-b).toFixed(2)}`;
  return `M${P(x + r, y)} L${P(x + w - r, y)} Q${P(x + w, y)} ${P(x + w, y - r)} L${P(x + w, y - h + r)} Q${P(x + w, y - h)} ${P(x + w - r, y - h)} L${P(x + r, y - h)} Q${P(x, y - h)} ${P(x, y - h + r)} L${P(x, y - r)} Q${P(x, y)} ${P(x + r, y)} Z`;
}

// Pastille « ▶ Vidéo 2 – titre » posée sur la page (cliquable si la vidéo est en ligne)
function drawVideoBadge(doc, page, { x, y, size, n, label, url, bold, safe }) {
  const h = size;
  const fs = h * 0.48;
  const text = safe(`Vidéo ${n}${label ? ' – ' + (label.length > 40 ? label.slice(0, 39) + '…' : label) : ''}`);
  const w = h * 1.05 + bold.widthOfTextAtSize(text, fs) + h * 0.45;
  page.drawSvgPath(roundRectPath(x, y, w, h, h * 0.3), { x: 0, y: 0, color: ORANGE, borderColor: rgb(1, 1, 1), borderWidth: h * 0.05 });
  const cx = x + h * 0.55,
    cy = y - h / 2,
    t = h * 0.2;
  page.drawSvgPath(`M${(cx - t * 0.8).toFixed(2)},${(-(cy + t)).toFixed(2)} L${(cx + t * 1.1).toFixed(2)},${(-cy).toFixed(2)} L${(cx - t * 0.8).toFixed(2)},${(-(cy - t)).toFixed(2)} Z`, { x: 0, y: 0, color: rgb(1, 1, 1) });
  page.drawText(text, { x: x + h * 1.05, y: y - h / 2 - fs * 0.35, size: fs, font: bold, color: rgb(1, 1, 1) });
  if (url) addLink(doc, page, [x, y - h, x + w, y], url);
}

// QR code dessiné en carrés (coin haut gauche x, y)
function drawQr(page, url, x, y, size) {
  if (!window.qrcode) return false;
  const qr = window.qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const n = qr.getModuleCount();
  const m = size / (n + 2);
  page.drawRectangle({ x, y: y - size, width: size, height: size, color: rgb(1, 1, 1) });
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) if (qr.isDark(r, c)) page.drawRectangle({ x: x + (c + 1) * m, y: y - (r + 2) * m, width: m + 0.02, height: m + 0.02, color: rgb(0, 0, 0) });
  return true;
}

// Vidéos non publiées : jointes au PDF tant qu'elles ne dépassent pas MAX_EMBED au total
function videosToEmbed(vids) {
  const out = new Set();
  let total = 0;
  for (const x of vids) {
    if (x.url || !x.file || !(x.file.blob instanceof Blob) || out.has(x.file.id)) continue;
    if (total + x.file.blob.size > MAX_EMBED) continue;
    total += x.file.blob.size;
    out.add(x.file.id);
  }
  return out;
}

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, c => c + c) : h, 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

// Les polices standard du PDF ne gèrent pas tous les caractères (emojis…) : on remplace ceux qui manquent.
function makeSafe(font) {
  const cache = new Map();
  const ok = ch => {
    if (!cache.has(ch)) {
      try {
        font.encodeText(ch);
        cache.set(ch, true);
      } catch {
        cache.set(ch, false);
      }
    }
    return cache.get(ch);
  };
  const subs = { '→': '->', '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-', ' ': ' ', ' ': ' ', '\t': '  ' };
  return s =>
    [...String(s || '')]
      .map(ch => (ok(ch) ? ch : subs[ch] && ok(subs[ch]) ? subs[ch] : ch.normalize('NFD')[0] && ok(ch.normalize('NFD')[0]) ? ch.normalize('NFD')[0] : '?'))
      .join('');
}

function wrapText(text, font, size, maxWidth) {
  const out = [];
  for (const para of String(text || '').split('\n')) {
    const words = para.split(/ +/);
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (font.widthOfTextAtSize(test, size) <= maxWidth) line = test;
      else {
        if (line) out.push(line);
        // mot trop long : on le coupe
        let rest = w;
        while (font.widthOfTextAtSize(rest, size) > maxWidth && rest.length > 1) {
          let i = rest.length;
          while (i > 1 && font.widthOfTextAtSize(rest.slice(0, i), size) > maxWidth) i--;
          out.push(rest.slice(0, i));
          rest = rest.slice(i);
        }
        line = rest;
      }
    }
    out.push(line);
  }
  return out;
}

export async function buildCorrectedPdf({ copy, student, assignment, cls, settings }) {
  let doc;
  const hasPdf = copy.pdf instanceof Blob;
  const vids = listVideos(copy).filter(x => hasPdf || x.page < 0);
  const vidOf = new Map(vids.map(x => [x.it, x]));
  const embed = videosToEmbed(vids);
  if (hasPdf) {
    const bytes = new Uint8Array(await copy.pdf.arrayBuffer());
    doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const safe = makeSafe(font);
    const boldFont = await doc.embedFont(StandardFonts.HelveticaBold);
    const safeBold = makeSafe(boldFont);
    // pdf.js sert à convertir nos coordonnées (relatives à la page affichée) en coordonnées PDF,
    // ce qui gère les pages tournées et les marges de cadrage.
    const pj = await window.pdfjsLib.getDocument({ data: bytes.slice() }).promise;
    const annots = copy.annotations || {};
    // tampons image utilisés dans cette copie
    const images = {};
    for (const items of Object.values(annots))
      for (const it of items || [])
        if (it.t === 'stamp' && it.k === 'img' && !(it.img in images)) {
          const def = ((settings && settings.imageStamps) || []).find(x => x.id === it.img);
          images[it.img] = null;
          if (def) {
            try {
              images[it.img] = await doc.embedPng(def.src);
            } catch (e) {
              console.warn('Tampon image illisible', e);
            }
          }
        }
    for (const key of Object.keys(annots)) {
      const i = +key;
      const items = annots[key];
      if (!items || !items.length || i >= doc.getPageCount()) continue;
      const page = doc.getPage(i);
      const vp = (await pj.getPage(i + 1)).getViewport({ scale: 1 });
      const toPdf = (x, y) => vp.convertToPdfPoint(x * vp.width, y * vp.height);
      for (const it of items) {
        if (it.t === 'ink' && it.p.length) {
          const pts = it.p.map(([x, y]) => toPdf(x, y));
          if (pts.length === 1) pts.push([pts[0][0] + 0.01, pts[0][1]]);
          const path = pts.map((p, k) => `${k ? 'L' : 'M'}${p[0].toFixed(2)},${(-p[1]).toFixed(2)}`).join(' ');
          page.drawSvgPath(path, {
            x: 0,
            y: 0,
            borderColor: hexToRgb(it.c),
            borderWidth: it.w * vp.width,
            borderOpacity: it.o ?? 1,
            borderLineCap: LineCapStyle.Round,
          });
        } else if (it.t === 'stamp') {
          drawStampPdf(page, it, { toPdf, vpW: vp.width, vpH: vp.height, rgbColor: hexToRgb(it.c), bold: boldFont, safe: safeBold, images });
        } else if (it.t === 'text' && it.text) {
          const size = it.s * vp.width;
          const lines = String(it.text).split('\n');
          lines.forEach((ln, k) => {
            const [px, py] = toPdf(it.x, it.y + ((k + 0.8) * size * 1.2) / vp.height);
            page.drawText(safe(ln), { x: px, y: py, size, font, color: hexToRgb(it.c) });
          });
        } else if (it.t === 'video' && vidOf.has(it)) {
          const x = vidOf.get(it);
          const [px, py] = toPdf(it.x, it.y);
          drawVideoBadge(doc, page, { x: px, y: py, size: 0.032 * vp.width, n: x.n, label: it.label, url: x.url, bold: boldFont, safe: safeBold });
        }
      }
    }
    pj.destroy();
  } else {
    doc = await PDFDocument.create();
  }

  // correction libre (hors note) : pas de fiche d'évaluation, juste une page de commentaire s'il y en a un
  if (!assignment.free || fullComment(copy) || vids.length || !doc.getPageCount()) await addEvaluationPage(doc, { copy, student, assignment, cls, settings, vids, embed });
  // vidéos pas en ligne : jointes au PDF (pièces jointes, icône trombone dans Acrobat Reader)
  for (const x of vids) {
    if (!x.file || !embed.has(x.file.id)) continue;
    embed.delete(x.file.id);
    await doc.attach(new Uint8Array(await x.file.blob.arrayBuffer()), x.file.name, {
      mimeType: x.file.type || 'video/mp4',
      description: `Vidéo ${x.n}${x.it.label ? ' – ' + x.it.label : ''}${x.page >= 0 ? ` (page ${x.page + 1})` : ''}`,
      creationDate: new Date(),
      modificationDate: new Date(),
    });
  }
  return doc.save();
}

async function addEvaluationPage(doc, { copy, student, assignment, cls, settings, vids = [], embed = new Set() }) {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const italic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const boldItalic = await doc.embedFont(StandardFonts.HelveticaBoldOblique);
  const safe = makeSafe(font);
  const [W, H] = PageSizes.A4;
  const M = 50;
  let page = doc.addPage([W, H]);
  let y = H - M;
  const ink = rgb(0.08, 0.08, 0.08);
  const grey = rgb(0.42, 0.37, 0.32);
  const accent = rgb(0.76, 0.34, 0.06);
  const orange = rgb(1, 0.47, 0.16);
  // filet orange en haut de la fiche (le logo IziNote n'est pas mis : la fiche part chez les élèves)
  page.drawRectangle({ x: 0, y: H - 8, width: W, height: 8, color: orange });
  // logo de l'école en haut à gauche, s'il a été ajouté
  let indent = 0;
  try {
    const school = cls ? await (await import('./db.js')).get('schools', cls.schoolId) : null;
    if (school && school.logo) {
      const img = await doc.embedPng(school.logo);
      const h = 44,
        w = (h * img.width) / img.height;
      page.drawImage(img, { x: M, y: H - M - h + 4, width: w, height: h });
      indent = w + 12;
    }
  } catch {}

  const ensure = h => {
    if (y - h < M) {
      page = doc.addPage([W, H]);
      y = H - M;
    }
  };
  const text = (s, { f = font, size = 11, color = ink, x = M, maxW = W - 2 * M, lh = 1.35 } = {}) => {
    for (const ln of wrapText(safe(s), f, size, maxW)) {
      ensure(size * lh);
      page.drawText(ln, { x, y: y - size, size, font: f, color });
      y -= size * lh;
    }
  };

  // Texte mis en forme (commentaire) : gras, italique, souligné, listes à puces et numérotées
  const rich = (s, { size = 11.5, lh = 1.45, color = ink } = {}) => {
    const fontOf = r => (r.b && r.i ? boldItalic : r.b ? bold : r.i ? italic : font);
    for (const bl of blocks(s)) {
      const indent = bl.kind === 'p' ? 0 : 18;
      const words = [];
      for (const r of bl.runs) for (const [k, w] of safe(r.t).split(/( +)/).entries()) if (w) words.push({ w, r, space: /^ +$/.test(w) });
      ensure(size * lh);
      if (bl.kind !== 'p') page.drawText(bl.kind === 'ol' ? bl.n + '.' : '•', { x: M + 4, y: y - size, size, font: bl.kind === 'ol' ? bold : font, color });
      let x = M + indent;
      const maxX = W - M;
      const newLine = () => {
        y -= size * lh;
        ensure(size * lh);
        x = M + indent;
      };
      if (!words.length) {
        y -= size * lh;
        continue;
      }
      for (const t of words) {
        const f = fontOf(t.r);
        const wd = f.widthOfTextAtSize(t.w, size);
        if (t.space) {
          if (x > M + indent) x += wd;
          continue;
        }
        if (x + wd > maxX && x > M + indent) newLine();
        page.drawText(t.w, { x, y: y - size, size, font: f, color });
        if (t.r.u) page.drawLine({ start: { x, y: y - size - 1.5 }, end: { x: x + wd, y: y - size - 1.5 }, thickness: 0.7, color });
        x += wd;
      }
      y -= size * lh;
    }
  };

  text(assignment.free ? 'Correction' : "Fiche d'évaluation", { f: bold, size: 20, color: accent, x: M + indent, maxW: W - 2 * M - indent - 120 });
  y -= 6;
  text(assignment.title || 'Devoir', { f: bold, size: 14, x: M + indent, maxW: W - 2 * M - indent - 120 });
  text(`${studentName(student)}${cls ? ' · ' + cls.name : ''}`, { size: 12, color: grey, x: M + indent });
  text(`${assignment.free ? 'Corrigé' : 'Évalué'} le ${fmtDate(copy.correctedAt || Date.now())}${settings.teacherName ? ' par ' + settings.teacherName : ''}`, { size: 10, color: grey, x: M + indent });
  y -= 14;

  const grid = assignment.grid;
  const r = computeResult(grid, copy.evaluation || {});
  const ex = assignment.free ? { fields: [], flags: [], checks: [] } : gridExtras(grid, copy.evaluation || {});
  // informations remplies sur la copie (ex. Entreprise / UC, Titre de l'activité)
  if (ex.fields.length) {
    for (const f of ex.fields) {
      const lab = safe(f.label + ' : ');
      const lw = bold.widthOfTextAtSize(lab, 10.5);
      const lines = wrapText(safe(f.value), font, 10.5, W - 2 * M - lw);
      ensure(lines.length * 14);
      page.drawText(lab, { x: M, y: y - 10.5, size: 10.5, font: bold, color: ink });
      lines.forEach((t, k) => page.drawText(t, { x: M + lw, y: y - 10.5 - k * 14, size: 10.5, font, color: ink }));
      y -= lines.length * 14 + 2;
    }
    y -= 10;
  }
  if (r.mark) {
    // absent / non rendu : une seule ligne
    text(r.totalLine, { f: bold, size: 14, color: accent });
    y -= 10;
  } else if (r.lines && r.lines.length) {
    const colW = W - 2 * M;
    const valW = 170;
    ensure(24);
    page.drawRectangle({ x: M, y: y - 22, width: colW, height: 22, color: rgb(0.96, 0.93, 0.88) });
    page.drawText(grid.mode === 'note' ? 'Critère' : 'Compétence', { x: M + 8, y: y - 15, size: 10, font: bold, color: ink });
    page.drawText(grid.mode === 'note' ? 'Points' : 'Niveau', { x: M + colW - valW + 8, y: y - 15, size: 10, font: bold, color: ink });
    y -= 22;
    for (const l of r.lines) {
      // partie (titre en gras sur fond, avec son sous-total) et ses critères en retrait
      const ind = l.sub ? 18 : 0;
      const lf = l.part ? bold : font;
      const lab = wrapText(safe(l.label), lf, 10.5, colW - valW - 16 - ind);
      const val = wrapText(safe(l.value), font, 10.5, valW - 16);
      // commentaire du critère, en italique sous son nom
      const cm = l.comment ? wrapText(safe(toPlain(l.comment)), italic, 9.5, colW - valW - 16 - ind) : [];
      const h = Math.max(lab.length, val.length) * 14 + 10 + cm.length * 12.5;
      ensure(h);
      cm.forEach((t, k) => page.drawText(t, { x: M + 8 + ind, y: y - 16 - lab.length * 14 - k * 12.5 + 2, size: 9.5, font: italic, color: grey }));
      if (l.part) page.drawRectangle({ x: M, y: y - h, width: colW, height: h, color: rgb(0.98, 0.95, 0.91) });
      lab.forEach((t, k) => page.drawText(t, { x: M + 8 + ind, y: y - 16 - k * 14, size: 10.5, font: lf, color: ink }));
      val.forEach((t, k) => page.drawText(t, { x: M + colW - valW + 8, y: y - 16 - k * 14, size: 10.5, font: bold, color: ink }));
      y -= h;
      page.drawLine({ start: { x: M, y }, end: { x: M + colW, y }, thickness: 0.5, color: rgb(0.89, 0.84, 0.76) });
    }
    y -= 12;
    text(r.totalLine, { f: bold, size: 14, color: accent });
    if (r.level) text(`Niveau global : ${r.level}`, { f: bold, size: 12, color: ink });
    for (const rp of r.reports || []) text(`${rp.label}${rp.range ? ' (' + rp.range + ')' : ''} : ${rp.text}`, { size: 11, color: ink });
    y -= 10;
  }
  if (!r.mark && ex.flags.length) {
    y -= 4;
    text('Points de vigilance', { f: bold, size: 13, color: rgb(0.75, 0.15, 0.1) });
    for (const f of ex.flags) text('• ' + f, { size: 10.5, x: M + 6, maxW: W - 2 * M - 6 });
    y -= 10;
  }

  if (fullComment(copy)) {
    y -= 6;
    text('Commentaire', { f: bold, size: 13 });
    y -= 2;
    rich(fullComment(copy), { size: 11.5, lh: 1.45 });
  }

  // Check-list (ex. annexes attendues) : statut et remarque de chaque élément
  if (!r.mark && ex.checks.length && ex.summary && ex.summary.todo < ex.summary.total) {
    y -= 12;
    ensure(60);
    text(grid.checksTitle || 'Check-list', { f: bold, size: 13 });
    text(ex.summary.text, { size: 10, color: grey });
    y -= 4;
    const colW = W - 2 * M,
      stW = 130,
      nW = 22;
    let n = 0;
    for (const c of ex.checks) {
      if (c.head) {
        ensure(34);
        y -= 4;
        page.drawRectangle({ x: M, y: y - 18, width: colW, height: 18, color: rgb(0.98, 0.95, 0.91) });
        page.drawText(wrapText(safe(c.label), bold, 10, colW - 12)[0] || '', { x: M + 6, y: y - 13, size: 10, font: bold, color: ink });
        y -= 18;
        continue;
      }
      n++;
      const lab = wrapText(safe(c.label), font, 9.5, colW - stW - nW - 12);
      const rem = c.remark ? wrapText(safe(c.remark), italic, 9, colW - stW - nW - 12) : [];
      const st = wrapText(safe(c.status || '–'), bold, 9.5, stW - 8);
      const h = Math.max(lab.length * 12 + rem.length * 11, st.length * 12) + 8;
      ensure(h);
      page.drawText(String(n), { x: M + 4, y: y - 12, size: 9.5, font: bold, color: grey });
      lab.forEach((t, k) => page.drawText(t, { x: M + nW, y: y - 12 - k * 12, size: 9.5, font, color: ink }));
      rem.forEach((t, k) => page.drawText(t, { x: M + nW, y: y - 12 - lab.length * 12 - k * 11, size: 9, font: italic, color: grey }));
      const col = c.status === 'Absente' ? rgb(0.75, 0.15, 0.1) : c.status === 'Présente mais incomplète' ? rgb(0.7, 0.42, 0) : c.status === 'Présente et conforme' ? rgb(0.1, 0.5, 0.25) : grey;
      st.forEach((t, k) => page.drawText(t, { x: M + colW - stW + 4, y: y - 12 - k * 12, size: 9.5, font: bold, color: col }));
      y -= h;
      page.drawLine({ start: { x: M, y }, end: { x: M + colW, y }, thickness: 0.4, color: rgb(0.89, 0.84, 0.76) });
    }
  }

  // Vidéos : QR code à scanner (copie imprimée) et lien cliquable
  if (vids.length) {
    y -= 10;
    ensure(40);
    text(vids.length > 1 ? 'Vidéos de correction' : 'Vidéo de correction', { f: bold, size: 13 });
    y -= 4;
    const Q = 74;
    for (const x of vids) {
      const lines = [];
      const name = `Vidéo ${x.n}${x.it.label ? ' – ' + x.it.label : ''}`;
      if (x.url) lines.push({ s: 'Scannez le QR code ou cliquez sur le lien :', c: grey }, { s: x.url, c: rgb(0.11, 0.3, 0.85), link: true });
      else if (x.file && embed.has(x.file.id)) lines.push({ s: `Jointe à ce PDF : « ${x.file.name} ». Ouvrez le PDF avec Adobe Acrobat Reader, puis l’icône trombone (pièces jointes).`, c: grey });
      else lines.push({ s: 'Vidéo non jointe à ce PDF : demandez-la à votre professeur.', c: grey });
      const tx = x.url ? M + Q + 14 : M;
      const maxW = W - M - tx;
      const wrapped = lines.map(l => ({ ...l, w: wrapText(safe(l.s), font, 10, maxW) }));
      const h = Math.max(x.url ? Q : 0, 18 + wrapped.reduce((t, l) => t + l.w.length * 13, 0)) + 12;
      ensure(h);
      if (x.url) drawQr(page, x.url, M, y, Q);
      page.drawText(safe(name), { x: tx, y: y - 13, size: 11.5, font: bold, color: ink });
      if (x.page >= 0) page.drawText(safe(`page ${x.page + 1}`), { x: tx + bold.widthOfTextAtSize(safe(name), 11.5) + 8, y: y - 13, size: 9.5, font, color: grey });
      let ly = y - 32;
      for (const l of wrapped)
        for (const ln of l.w) {
          page.drawText(ln, { x: tx, y: ly, size: 10, font, color: l.c });
          if (l.link) addLink(doc, page, [tx, ly - 3, tx + font.widthOfTextAtSize(ln, 10), ly + 10], x.url);
          ly -= 13;
        }
      y -= h;
    }
  }
}

export function correctedFileName(student, assignment) {
  const base = `${assignment.title || 'devoir'} - ${studentName(student)} - corrigé`;
  return base.replace(/[\\/:*?"<>|]+/g, '-') + '.pdf';
}
