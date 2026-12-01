// Espace de dépôt des copies : pour un devoir choisi, les élèves déposent leur copie (PDF, photo ou Word)
// sur une petite page, grâce à un lien personnel reçu par mail (sans compte Google). Les fichiers sont rangés
// dans le Google Drive du Gmail dédié (dossier « IziNote – dépôts »), et IziNote les récupère d'un clic,
// chacun dans la copie du bon élève. La page et le rangement sont servis par le relais Google (version 4).
//
// Données ajoutées à l'évaluation :
//  - a.depot = { id, open, createdAt, tokens: { [id élève]: jeton }, imported: { [id fichier Drive]: date }, folderUrl }
//    open false : dépôt fermé (la page refuse les fichiers, les mails ne contiennent plus de lien).
import * as db from './db.js';
import * as gmail from './gmail.js';
import * as sched from './schedule.js';
import { esc, $, $$, modal, toast, busy, confirmBox, studentName } from './util.js';

const VERSION = 4; // version du relais qui gère les dépôts
const DAY = 86400000;

export const canDepot = a => a.kind === 'devoir' || a.kind === 'projet';
export const hasDepot = a => !!(a.depot && a.depot.open !== false && canDepot(a));

const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), b => b.toString(16).padStart(2, '0')).join('');
const longDate = ymd => new Date(ymd + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const sizeLabel = n => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' Ko' : (n / 1048576).toFixed(1).replace('.', ',') + ' Mo');
const fmtWhen = ts => new Date(ts).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
// déposé après la fin du jour de rendu
const isLate = (a, at) => !!a.dueDate && at >= new Date(a.dueDate + 'T00:00:00').getTime() + DAY;

export const depotLink = (st, a, sid) => `${st.relayUrl}?d=${encodeURIComponent(a.depot.id)}&t=${a.depot.tokens[sid]}`;

// Phrase ajoutée aux mails des élèves (devoir et rappels)
export function depotMailLine(a, st, sid) {
  return `📥 Pour rendre votre travail, déposez votre fichier (PDF de préférence) sur votre page de dépôt personnelle${a.dueDate ? `, avant la fin du ${longDate(a.dueDate)}` : ''} :\n${depotLink(st, a, sid)}\nCe lien est à vous seul : ne le partagez pas.`;
}

// Le relais est-il installé et assez récent ? Sinon, explique quoi faire.
async function relayReady(st, { force = false, quiet = false } = {}) {
  if (!sched.hasRelay(st)) {
    if (!quiet) await needRelay('L’espace de dépôt passe par le relais Google (le même que pour les envois programmés), qui n’est pas encore installé.');
    return false;
  }
  let v = 0;
  try {
    v = await sched.getRelayVersion(st, force);
  } catch (e) {
    if (!quiet) toast(e.message, 'error');
    return false;
  }
  if (v < VERSION) {
    if (!quiet) await needRelay('Votre relais Google date d’avant l’espace de dépôt : il faut mettre à jour son code (2 minutes).');
    return false;
  }
  return true;
}
async function needRelay(why) {
  const go = await modal({
    title: 'Relais Google à installer ou mettre à jour',
    body: `<p>${esc(why)}</p>
      <ol class="steps">
        <li>Dans IziNote, ouvrez <b>Réglages › Relais d’envoi programmé</b> et touchez « 📋 Copier le code du relais ».</li>
        <li>Sur script.google.com (Gmail dédié), dans le projet « IziNote relais », remplacez tout le code par celui copié, puis 💾 Enregistrer.</li>
        <li>Choisissez la fonction <b>installer</b> puis <b>▶ Exécuter</b>, et acceptez les autorisations si Google les demande.</li>
        <li><b>Déployer › Gérer les déploiements › ✎ Modifier › Version : Nouvelle version › Déployer</b>. L’URL ne change pas.</li>
        <li>Revenez ici et touchez de nouveau « Créer un espace de dépôt ».</li>
      </ol>
      <p class="muted small">Pas encore de relais ? Les mêmes Réglages expliquent comment l’installer (environ 5 minutes).</p>`,
    actions: [
      { label: 'Plus tard', value: null },
      { label: 'Ouvrir les Réglages', value: true, cls: 'primary' },
    ],
  });
  if (go) location.hash = '#/reglages';
}

// Crée ou met à jour l'espace chez le relais (titre, date, élèves). Modifie a.depot (à enregistrer ensuite).
export async function syncSpace(a, students, st) {
  const d = a.depot;
  d.tokens = d.tokens || {};
  for (const s of students) if (!d.tokens[s.id]) d.tokens[s.id] = newToken();
  const cls = await db.get('classes', a.classId);
  const eleves = {};
  for (const s of students) eleves[d.tokens[s.id]] = studentName(s);
  const r = await sched.relayCall(st, {
    action: 'depot_open',
    espace: {
      id: d.id,
      titre: a.title,
      classe: cls ? cls.name : '',
      rendu: a.dueDate ? `pour le ${longDate(a.dueDate)}` : '',
      prof: st.teacherName || '',
      ouvert: d.open !== false,
      eleves,
    },
  });
  if (r.dossier) d.folderUrl = r.dossier;
}

// Fichiers déposés, avec l'élève correspondant : [{ id, sid, nom, taille, at, importe, late }]
export async function listDeposits(a, st) {
  const r = await sched.relayCall(st, { action: 'depot_list', id: a.depot.id });
  const bySid = Object.fromEntries(Object.entries(a.depot.tokens || {}).map(([sid, t]) => [t, sid]));
  return (r.fichiers || []).map(f => ({ ...f, sid: bySid[f.t] || null, late: isLate(a, f.at) }));
}
export async function depositedIds(a, st) {
  return new Set((await listDeposits(a, st)).map(f => f.sid).filter(Boolean));
}

// ---------- Encadré sur la page du devoir ----------
export function depotSection(a) {
  if (!canDepot(a)) return '';
  const d = a.depot;
  if (!d)
    return `<div class="hw-box hw-empty depot-box"><div><b>📥 Espace de dépôt des copies</b><p class="muted small">Les élèves déposent leur copie sur une petite page, grâce à un lien personnel envoyé par mail, sans compte Google. Vous récupérez ensuite toutes les copies d’un clic, rangées par élève.</p></div>
      <button class="btn" id="depotCreate">Créer un espace de dépôt</button></div>`;
  const open = d.open !== false;
  return `<div class="hw-box depot-box">
    <div class="hw-head"><div><b>📥 Espace de dépôt ${open ? 'ouvert' : 'fermé'}</b><small class="muted" id="depotCount">Copies déposées : …</small></div>
      <div class="row wrap">
        <button class="btn small primary" id="depotImport">📥 Récupérer les copies</button>
        <button class="btn small" id="depotFollow">👀 Suivi et liens</button>
        ${open ? '<button class="btn small" id="depotMail">✉ Envoyer les liens</button>' : ''}
        ${d.folderUrl ? `<a class="btn small" href="${esc(d.folderUrl)}" target="_blank" rel="noopener">📁 Dossier Drive</a>` : ''}
      </div></div>
    <p class="muted small" style="margin:8px 0 0">${
      open
        ? 'Le mail du devoir et les rappels donnent à chaque élève son lien de dépôt personnel ; les rappels ne partent qu’à ceux qui n’ont pas encore déposé.'
        : 'Les élèves ne peuvent plus déposer de fichier. Vous pouvez toujours récupérer les copies déjà déposées.'
    } <button type="button" class="linkbtn" id="depotToggle">${open ? 'Fermer le dépôt' : 'Rouvrir le dépôt'}</button></p>
  </div>`;
}

// ctx = { students, attach(sid, files) : ajoute des fichiers à la copie de l'élève, refresh() }
export function bindDepot(a, ctx) {
  const create = $('#depotCreate');
  if (create) create.onclick = () => createDepot(a, ctx);
  if (!a.depot) return;
  $('#depotImport').onclick = () => importDeposits(a, ctx);
  $('#depotFollow').onclick = () => followDialog(a, ctx);
  if ($('#depotMail')) $('#depotMail').onclick = () => sendLinks(a, ctx);
  $('#depotToggle').onclick = () => toggleDepot(a, ctx);
  refreshCount(a, ctx).catch(e => {
    const el = $('#depotCount');
    if (el) el.textContent = 'Copies déposées : relais injoignable (' + e.message + ')';
  });
}

async function refreshCount(a, ctx) {
  const st = await db.getSettings();
  if (!sched.hasRelay(st)) return;
  const files = await listDeposits(a, st);
  const el = $('#depotCount');
  if (!el) return;
  const who = new Set(files.map(f => f.sid).filter(Boolean));
  const fresh = files.filter(f => !(a.depot.imported || {})[f.id]);
  const late = new Set(files.filter(f => f.late).map(f => f.sid)).size;
  el.textContent = `${who.size} / ${ctx.students.length} élève${who.size > 1 ? 's ont' : ' a'} déposé${late ? ` (dont ${late} en retard)` : ''}${fresh.length ? ` · ${fresh.length} fichier${fresh.length > 1 ? 's' : ''} à récupérer` : files.length ? ' · tout est récupéré ✓' : ''}`;
  const btn = $('#depotImport');
  if (btn) {
    btn.textContent = fresh.length ? `📥 Récupérer ${fresh.length} copie${fresh.length > 1 ? 's' : ''}` : '📥 Récupérer les copies';
    btn.classList.toggle('primary', fresh.length > 0);
  }
}

async function createDepot(a, ctx) {
  const st = await db.getSettings();
  if (!(await relayReady(st, { force: true }))) return;
  if (!ctx.students.length) return toast('Ajoutez d’abord les élèves de la classe.', 'error');
  const b = busy('Création de l’espace de dépôt dans votre Google Drive…');
  try {
    a.depot = { id: 'dep' + db.uid(), open: true, createdAt: Date.now(), tokens: {}, imported: {} };
    await syncSpace(a, ctx.students, st);
    await replanMails(a, st);
    await db.put('assignments', a);
  } catch (e) {
    delete a.depot;
    b.done();
    return toast(e.message, 'error');
  }
  b.done();
  const sent = a.handout && a.handout.sentAt;
  toast('Espace de dépôt créé ✓', 'success');
  if (sent && (await confirmBox('Envoyer les liens maintenant ?', 'Le devoir est déjà parti sans lien de dépôt. Voulez-vous envoyer à chaque élève son lien personnel maintenant ? Sinon, ils le recevront avec les prochains rappels.', 'Envoyer les liens')))
    return sendLinks(a, ctx, { skipConfirm: true });
  if (!sent) toast('Les liens partiront avec le mail du devoir (« ✉ Envoyer aux élèves ») et les rappels.');
  ctx.refresh();
}

// Les rappels déjà programmés sont refaits, pour contenir (ou plus) le lien de chaque élève.
async function replanMails(a, st) {
  if (!a.handout || !(a.mails || []).some(m => !m.sentAt && !m.skipped)) return;
  const hw = await import('./homework.js');
  await hw.planMails(a, st);
}

async function toggleDepot(a, ctx) {
  const st = await db.getSettings();
  const open = a.depot.open !== false;
  if (open && !(await confirmBox('Fermer le dépôt', 'Les élèves ne pourront plus déposer de fichier, et les prochains rappels ne contiendront plus de lien. Les copies déjà déposées restent à récupérer.', 'Fermer le dépôt'))) return;
  if (!(await relayReady(st))) return;
  const b = busy(open ? 'Fermeture du dépôt…' : 'Réouverture du dépôt…');
  try {
    a.depot.open = !open;
    await syncSpace(a, ctx.students, st);
    await replanMails(a, st);
    await db.put('assignments', a);
    toast(open ? 'Dépôt fermé' : 'Dépôt rouvert ✓', 'success');
  } catch (e) {
    a.depot.open = open;
    toast(e.message, 'error');
  } finally {
    b.done();
  }
  ctx.refresh();
}

function b64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Récupère les fichiers pas encore importés et les ajoute à la copie de chaque élève (à la suite, s'il y en a déjà une).
async function importDeposits(a, ctx) {
  const st = await db.getSettings();
  if (!(await relayReady(st))) return;
  const b = busy('Recherche des copies déposées…');
  let files;
  try {
    files = (await listDeposits(a, st)).filter(f => !(a.depot.imported || {})[f.id]);
  } catch (e) {
    b.done();
    return toast(e.message, 'error');
  }
  const unknown = files.filter(f => !f.sid || !ctx.students.some(s => s.id === f.sid));
  files = files.filter(f => !unknown.includes(f));
  if (!files.length) {
    b.done();
    return toast(unknown.length ? 'Les fichiers déposés appartiennent à des élèves qui ne sont plus dans la classe.' : 'Aucune nouvelle copie déposée pour l’instant.');
  }
  const bySid = new Map();
  let n = 0;
  try {
    for (const f of files) {
      b.set(`Téléchargement ${++n} / ${files.length} : ${f.nom}`);
      const r = await sched.relayCall(st, { action: 'depot_get', id: a.depot.id, fichier: f.id });
      const file = new File([b64ToBytes(r.b64)], r.nom || f.nom, { type: r.type || 'application/pdf' });
      bySid.set(f.sid, [...(bySid.get(f.sid) || []), { f, file }]);
    }
  } catch (e) {
    b.done();
    return toast('Téléchargement interrompu : ' + e.message, 'error');
  }
  b.done();
  const done = [];
  const errors = [];
  for (const [sid, list] of bySid) {
    const s = ctx.students.find(x => x.id === sid);
    try {
      await ctx.attach(sid, list.map(x => x.file));
      list.forEach(x => done.push(x.f));
    } catch (e) {
      errors.push(`${studentName(s)} : ${e.message}`);
    }
  }
  a.depot.imported = a.depot.imported || {};
  for (const f of done) a.depot.imported[f.id] = Date.now();
  await db.put('assignments', a);
  if (done.length) await sched.relayCall(st, { action: 'depot_ack', id: a.depot.id, fichiers: done.map(f => f.id) }).catch(e => console.warn(e));
  const nb = new Set(done.map(f => f.sid)).size;
  const late = new Set(done.filter(f => f.late).map(f => f.sid));
  if (nb)
    toast(
      `${nb} copie${nb > 1 ? 's' : ''} récupérée${nb > 1 ? 's' : ''} ✓${late.size ? ` · en retard : ${[...late].map(sid => studentName(ctx.students.find(s => s.id === sid))).join(', ')}` : ''}`,
      'success'
    );
  if (errors.length) toast('Non importé : ' + errors.join(' ; '), 'error');
  ctx.refresh();
}

// Fenêtre de suivi : qui a déposé (et quand), et le lien de chaque élève à copier.
async function followDialog(a, ctx) {
  const st = await db.getSettings();
  let files = null;
  let err = '';
  if (await relayReady(st, { quiet: true })) {
    try {
      files = await listDeposits(a, st);
    } catch (e) {
      err = e.message;
    }
  } else err = 'relais Google absent ou à mettre à jour';
  const imported = a.depot.imported || {};
  const row = s => {
    const mine = (files || []).filter(f => f.sid === s.id);
    const status = files === null ? '' : mine.length ? mine.map(f => `<span class="tag ${f.late ? 'err' : 'sent'}">✓ ${esc(fmtWhen(f.at))}${f.late ? ' · en retard' : ''}</span>${imported[f.id] ? '' : ' <span class="tag todo">à récupérer</span>'}`).join(' ') : '<span class="tag">pas encore</span>';
    const link = a.depot.tokens && a.depot.tokens[s.id] && st.relayUrl ? depotLink(st, a, s.id) : '';
    return `<div class="send-row depot-row"><span class="sr-name">${esc(studentName(s))}<small>${status}${mine.length ? ` <span class="muted">${esc(mine.map(f => `${f.nom} (${sizeLabel(f.taille || 0)})`).join(', '))}</span>` : ''}</small></span>${
      link ? `<button type="button" class="btn small" data-copy="${esc(link)}">🔗 Copier le lien</button>` : '<small class="muted">lien créé au prochain envoi</small>'
    }</div>`;
  };
  const who = new Set((files || []).map(f => f.sid).filter(Boolean));
  await modal({
    title: `Dépôt – ${a.title}`,
    wide: true,
    body: `${err ? `<p class="banner warn">Impossible de lire les dépôts : ${esc(err)}</p>` : `<p><b>${who.size} / ${ctx.students.length}</b> élève${who.size > 1 ? 's ont' : ' a'} déposé.${a.dueDate ? ` À rendre pour le ${esc(longDate(a.dueDate))}.` : ''}</p>`}
      <div class="send-list">${ctx.students.map(row).join('')}</div>
      <p class="muted small">Chaque lien est personnel : un élève qui a perdu son mail peut recevoir son lien par un autre moyen (ENT, message…). Le fichier déposé est rangé à son nom dans votre Google Drive${a.depot.folderUrl ? ` (<a href="${esc(a.depot.folderUrl)}" target="_blank" rel="noopener">ouvrir le dossier</a>)` : ''}.</p>`,
    actions: [{ label: 'Fermer', value: null }],
    onOpen: w => {
      $$('[data-copy]', w).forEach(btn => {
        btn.onclick = async () => {
          try {
            await navigator.clipboard.writeText(btn.dataset.copy);
            btn.textContent = '✓ Copié';
          } catch {
            window.prompt('Lien de dépôt :', btn.dataset.copy);
          }
        };
      });
    },
  });
}

// Envoie tout de suite, à chaque élève qui n'a pas encore déposé, un mail avec son lien.
async function sendLinks(a, ctx, { skipConfirm = false } = {}) {
  const st = await db.getSettings();
  if (!st.googleClientId) return toast('Reliez d’abord votre Gmail dédié dans les Réglages.', 'error');
  if (!(await relayReady(st))) return;
  gmail.loadGis().catch(() => {});
  let deposited;
  try {
    deposited = await depositedIds(a, st);
  } catch (e) {
    return toast(e.message, 'error');
  }
  const list = ctx.students.filter(s => s.email && !deposited.has(s.id));
  if (!list.length) return toast(deposited.size ? 'Tous les élèves avec une adresse e-mail ont déjà déposé ✓' : 'Aucun élève n’a d’adresse e-mail.');
  if (!skipConfirm && !(await confirmBox('Envoyer les liens de dépôt', `Chaque élève qui n’a pas encore déposé (${list.length}) reçoit un mail personnel avec son lien de dépôt.`, 'Envoyer'))) return;
  try {
    await gmail.authorize(st.googleClientId);
  } catch (e) {
    return toast(e.message, 'error');
  }
  const b = busy('Préparation…');
  let ok = 0;
  const failed = [];
  try {
    await syncSpace(a, ctx.students, st);
    await db.put('assignments', a);
    for (const s of list) {
      b.set(`Envoi ${ok + failed.length + 1} / ${list.length} : ${studentName(s)}`);
      try {
        await gmail.sendMail(st.googleClientId, {
          to: s.email.trim(),
          subject: `Dépôt de votre travail : ${a.title}`,
          body: [`Bonjour ${s.firstName || studentName(s)},`, depotMailLine(a, st, s.id), 'Si vous avez déjà rendu ce travail autrement, ne tenez pas compte de ce message.', st.teacherName || ''].filter(Boolean).join('\n\n'),
        });
        ok++;
      } catch (e) {
        failed.push(`${studentName(s)} (${e.message})`);
      }
    }
  } catch (e) {
    failed.push(e.message);
  } finally {
    b.done();
  }
  if (ok) toast(`Lien de dépôt envoyé à ${ok} élève${ok > 1 ? 's' : ''} ✓`, 'success');
  if (failed.length) toast('Non envoyé : ' + failed.join(', '), 'error');
  ctx.refresh();
}

