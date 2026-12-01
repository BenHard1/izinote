// Devoirs à rendre : date de rendu, consignes, documents de travail, envoi aux élèves
// et rappels automatiques (1 semaine avant et le jour du rendu).
//
// Données ajoutées à l'évaluation :
//  - a.dueDate : date de rendu (AAAA-MM-JJ, la même que la « Date » de l'évaluation) ;
//  - a.brief   : { text, remind: ['j7', 'j0'], remindHour: '08:00', docsInReminders } ;
//  - a.docs    : documents de travail [{ id, name, type, size, blob }] (synchronisés à part, voir sync.js) ;
//  - a.handout : envoi aux élèves { recipients: [id élève], subject, body, sentAt, count, mode, calendar } ;
//    calendar false : pas d'événement d'agenda (.ics + lien Google Agenda) dans le mail aux élèves ;
//    mode 'individual' : un mail par élève (« Bonjour {prenom} », son groupe et les consignes de son groupe),
//    sinon un seul mail avec les élèves en copie cachée ;
//  - a.brief.groupText : consignes propres à chaque groupe { [id du groupe]: texte } (travail de groupe) ;
//  - a.mails   : envois programmés [{ id, kind: 'send' | 'j7' | 'j0', sendAt, via: 'relay' | 'local', sentAt, error, skipped, parts, done }].
//    parts : envoi individuel confié au relais (un identifiant par élève) ; done : élèves déjà servis (envoi local).
// Les rappels partent en un seul mail, élèves en copie cachée (comme « Envoyer un document »).
import * as db from './db.js';
import * as gmail from './gmail.js';
import * as sched from './schedule.js';
import * as depot from './depot.js';
import { attachTextTools, toHtml, toPlain } from './richtext.js';
import { esc, $, $$, modal, toast, pickFiles, attachDictation, studentName, download, confirmBox, fmtDate, busy } from './util.js';

const MAX_MB = 24; // limite Gmail : 25 Mo par mail, encodage compris
const DAY = 86400000;
const sizeLabel = n => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' Ko' : (n / 1048576).toFixed(1).replace('.', ',') + ' Mo');

export const REMINDERS = [
  { kind: 'j7', label: '1 semaine avant', days: 7 },
  { kind: 'j1', label: 'la veille', days: 1 },
  { kind: 'j0', label: 'le jour J', days: 0 },
];
// Évaluation écrite en cours (contrôle) : les rappels annoncent le contrôle et ce qu'il faut réviser.
export const isExam = a => a.kind === 'controle';
const remLabel = (a, k) => (k === 'j0' ? (isExam(a) ? 'le jour du contrôle' : 'le jour du rendu') : REMINDERS.find(r => r.kind === k).label);
const mailLabel = (a, k) => (k === 'send' ? (isExam(a) ? 'Annonce du contrôle' : 'Envoi du devoir') : 'Rappel ' + remLabel(a, k));

const pad = n => String(n).padStart(2, '0');
const longDate = ymd => new Date(ymd + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const hourLabel = hm => {
  const [h, m] = (hm || '08:00').split(':');
  return `${+h} h${m && m !== '00' ? ' ' + m : ''}`;
};
const toLocalInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const startOfDay = ts => {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const dueStart = a => new Date(a.dueDate + 'T00:00:00').getTime();

export const hasBrief = a => !!(a.brief || (a.docs && a.docs.length) || a.handout);
const briefOf = a => ({ text: '', remind: isExam(a) ? ['j7', 'j1'] : ['j7', 'j0'], remindHour: '08:00', docsInReminders: true, ...(a.brief || {}) });

export function reminderTime(a, kind) {
  const r = REMINDERS.find(x => x.kind === kind);
  const [h, m] = (briefOf(a).remindHour || '08:00').split(':').map(Number);
  const d = new Date(a.dueDate + 'T00:00:00');
  d.setDate(d.getDate() - r.days);
  d.setHours(h || 0, m || 0, 0, 0);
  return d.getTime();
}

// « aujourd'hui », « demain », « dans une semaine, le mardi 18 novembre »… selon le moment de l'envoi
function whenText(a, at) {
  const n = Math.round((dueStart(a) - startOfDay(at)) / DAY);
  const d = longDate(a.dueDate);
  if (n <= 0) return `aujourd’hui (${d})`;
  if (n === 1) return `demain (${d})`;
  return `${n === 7 ? 'dans une semaine' : `dans ${n} jours`}, le ${d}`;
}

export function defaultSubject(a) {
  if (isExam(a)) return `Contrôle : ${a.title} – le ${longDate(a.dueDate)}`;
  if (a.kind === 'oral') return `Oral : ${a.title} – le ${longDate(a.dueDate)}`;
  return `${a.kind === 'projet' ? 'Projet' : a.kind === 'groupe' ? 'Travail de groupe' : 'Devoir'} : ${a.title} – à rendre le ${longDate(a.dueDate)}`;
}
export function defaultBody(a, settings) {
  const b = briefOf(a);
  const n = (a.docs || []).length;
  if (isExam(a))
    return [
      'Bonjour à tous,',
      `Le contrôle « ${a.title} » aura lieu le ${longDate(a.dueDate)}.`,
      b.text ? `À réviser :\n${b.text}` : '',
      n ? `Vous trouverez en pièce jointe le cours et les exercices à refaire.` : '',
      'Vous recevrez un rappel par mail avant le contrôle.',
      settings.teacherName ? `Bon courage,\n${settings.teacherName}` : 'Bon courage !',
    ]
      .filter(Boolean)
      .join('\n\n');
  return [
    'Bonjour à tous,',
    `Voici ${a.kind === 'oral' ? 'les consignes de l’oral ' : ''}« ${a.title} », ${dueWhat(a)}.`,
    b.text ? `Consignes :\n${b.text}` : '',
    n ? `Vous trouverez ${n > 1 ? 'les documents de travail' : 'le document de travail'} en pièce jointe.` : '',
    'Vous recevrez un rappel par mail avant la date de rendu.',
    settings.teacherName ? `Bon travail,\n${settings.teacherName}` : 'Bon travail !',
  ]
    .filter(Boolean)
    .join('\n\n');
}
// ---------- Envoi individuel ----------
export const isIndividual = a => a.handout?.mode === 'individual';
const joinNames = l => (l.length <= 1 ? l.join('') : l.slice(0, -1).join(', ') + ' et ' + l[l.length - 1]);
// Champs remplacés dans le mail de chaque élève
export function studentVars(a, s, students) {
  const g = a.kind === 'groupe' ? (a.groups || []).find(x => x.studentIds.includes(s.id)) : null;
  const others = g ? g.studentIds.filter(id => id !== s.id).map(id => students.find(x => x.id === id)).filter(Boolean).map(studentName) : [];
  const gt = g && ((a.brief && a.brief.groupText) || {})[g.id];
  return {
    prenom: s.firstName || studentName(s),
    nom: s.lastName || '',
    groupe: g ? g.name : '',
    membres: joinNames(others),
    groupe_info: g ? `Vous faites partie du groupe « ${g.name} »${others.length ? ` avec ${joinNames(others)}` : ''}.` : '',
    consignes_groupe: gt ? `Consignes de votre groupe :\n${gt}` : '',
  };
}
export const fillStudent = (tpl, vars) =>
  gmail
    .fillTemplate(tpl, vars)
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
function dueWhat(a) {
  return a.kind === 'oral' ? `prévu le ${longDate(a.dueDate)}` : `à rendre pour le ${longDate(a.dueDate)}`;
}
export function defaultIndividualBody(a, settings) {
  const b = briefOf(a);
  const n = (a.docs || []).length;
  const grp = a.kind === 'groupe';
  return [
    'Bonjour {prenom},',
    `Voici ${a.kind === 'oral' ? 'les consignes de l’oral ' : ''}« ${a.title} », ${dueWhat(a)}.`,
    grp ? '{groupe_info}' : '',
    b.text ? `Consignes :\n${b.text}` : '',
    grp ? '{consignes_groupe}' : '',
    n ? `Vous trouverez ${n > 1 ? 'les documents de travail' : 'le document de travail'} en pièce jointe.` : '',
    b.remind.length ? `Vous recevrez un rappel par mail avant ${a.kind === 'oral' ? 'l’oral' : 'la date de rendu'}.` : '',
    settings.teacherName ? `Bon travail,\n${settings.teacherName}` : 'Bon travail !',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function reminderMail(a, kind, at, settings) {
  const b = briefOf(a);
  const docs = b.docsInReminders ? a.docs || [] : [];
  if (isExam(a)) {
    const n = Math.round((dueStart(a) - startOfDay(at)) / DAY);
    return {
      subject: `Rappel : contrôle « ${a.title} » ${n <= 0 ? 'aujourd’hui' : n === 1 ? 'demain' : 'le ' + longDate(a.dueDate)}`,
      body: [
        'Bonjour à tous,',
        `Petit rappel : le contrôle « ${a.title} » a lieu ${whenText(a, at)}.`,
        b.text ? `À réviser :\n${b.text}` : '',
        docs.length ? `Vous trouverez en pièce jointe le cours et les exercices à refaire.` : '',
        'Bon courage pour vos révisions !',
        settings.teacherName || '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      docs,
    };
  }
  return {
    subject: `Rappel : « ${a.title} » à rendre ${kind === 'j0' ? 'aujourd’hui' : 'le ' + longDate(a.dueDate)}`,
    body: [
      'Bonjour à tous,',
      `Petit rappel : « ${a.title} » est à rendre ${whenText(a, at)}.`,
      b.text ? `Consignes :\n${b.text}` : '',
      docs.length ? `Les documents de travail sont de nouveau joints à ce mail.` : '',
      'Si vous l’avez déjà rendu, ne tenez pas compte de ce message.',
      settings.teacherName || '',
    ]
      .filter(Boolean)
      .join('\n\n'),
    docs,
  };
}

async function recipientsBcc(a) {
  const ids = a.handout?.recipients || [];
  const students = await db.by('students', 'classId', a.classId);
  return students
    .filter(s => ids.includes(s.id) && s.email)
    .map(s => s.email.trim())
    .join(', ');
}
async function docsAttachments(docs) {
  const out = [];
  for (const d of docs) {
    if (!(d.blob instanceof Blob)) throw Object.assign(new Error(`le document « ${d.name} » n’est pas encore arrivé sur cet appareil`), { final: true });
    out.push({ name: d.name, type: d.type || 'application/octet-stream', bytes: new Uint8Array(await d.blob.arrayBuffer()) });
  }
  return out;
}
// Mails de l'envoi individuel : un par élève coché ayant une adresse [{ sid, who, to, subject, body, attachments }]
async function individualMails(a) {
  const ids = a.handout?.recipients || [];
  const students = await db.by('students', 'classId', a.classId);
  const list = students.filter(s => ids.includes(s.id) && s.email);
  if (!list.length) throw Object.assign(new Error('aucun destinataire avec une adresse e-mail'), { final: true });
  const attachments = await docsAttachments(a.docs || []);
  return list.map(s => {
    const v = studentVars(a, s, students);
    return withCalendar(a, { sid: s.id, who: studentName(s), to: s.email.trim(), subject: fillStudent(a.handout.subject, v), body: fillStudent(a.handout.body, v), attachments });
  });
}
// Espace de dépôt ouvert : un mail par élève, avec son lien de dépôt personnel. Les rappels ne partent
// qu'aux élèves qui n'ont pas encore déposé (le relais revérifie au moment d'envoyer, grâce à « depot »).
async function depotMails(a, kind, at, settings) {
  const ids = a.handout?.recipients || [];
  const students = await db.by('students', 'classId', a.classId);
  const list = students.filter(s => ids.includes(s.id) && s.email);
  if (!list.length) throw Object.assign(new Error('aucun destinataire avec une adresse e-mail'), { final: true });
  if (!sched.hasRelay(settings)) throw Object.assign(new Error('l’espace de dépôt demande le relais Google (Réglages)'), { final: true });
  await depot.syncSpace(a, students, settings); // élèves ajoutés depuis : leur lien est créé
  const done = kind === 'send' ? new Set() : await depot.depositedIds(a, settings);
  const r = kind === 'send' ? null : reminderMail(a, kind, at, settings);
  const attachments = await docsAttachments(kind === 'send' ? a.docs || [] : r.docs);
  return list
    .filter(s => !done.has(s.id))
    .map(s => {
      const v = studentVars(a, s, students);
      const line = depot.depotMailLine(a, settings, s.id);
      if (kind === 'send') {
        const body = isIndividual(a) ? fillStudent(a.handout.body, v) : a.handout.body;
        const subject = isIndividual(a) ? fillStudent(a.handout.subject, v) : a.handout.subject;
        return withCalendar(a, { sid: s.id, who: studentName(s), to: s.email.trim(), subject, body: `${body.trimEnd()}\n\n${line}`, attachments });
      }
      const body = r.body.replace(/^Bonjour à tous,/, `Bonjour ${v.prenom},`).replace('\n\nSi vous l’avez déjà rendu, ne tenez pas compte de ce message.', '');
      return { sid: s.id, who: studentName(s), to: s.email.trim(), subject: r.subject, body: `${body.trimEnd()}\n\n${line}`, attachments, depot: { id: a.depot.id, t: a.depot.tokens[s.id] } };
    });
}

// Tous les mails d'un envoi : plusieurs pour l'envoi individuel du devoir, sinon un seul
async function buildMails(a, kind, at, settings) {
  if (depot.hasDepot(a) && !isExam(a)) return depotMails(a, kind, at, settings);
  if (kind === 'send' && isIndividual(a)) return individualMails(a);
  return [await buildMail(a, kind, at, settings)];
}
// Envoie les mails un par un ; ceux déjà partis (done) sont sautés. Renvoie les échecs.
async function sendEach(clientId, mails, done = [], onStep = () => {}) {
  const failed = [];
  for (const m of mails) {
    if (m.sid && done.includes(m.sid)) continue;
    try {
      const { sid, who, ...msg } = m;
      await gmail.sendMail(clientId, msg);
      if (sid) done.push(sid);
    } catch (e) {
      if (mails.length === 1) throw e;
      failed.push({ who: m.who, msg: e.message });
    }
    onStep();
  }
  return failed;
}

// Mail complet d'un envoi (devoir ou rappel), prêt pour Gmail ou le relais
async function buildMail(a, kind, at, settings) {
  const bcc = await recipientsBcc(a);
  if (!bcc) throw Object.assign(new Error('aucun destinataire avec une adresse e-mail'), { final: true });
  if (kind === 'send') return withCalendar(a, { bcc, subject: a.handout.subject, body: a.handout.body, attachments: await docsAttachments(a.docs || []) });
  const r = reminderMail(a, kind, at, settings);
  const mail = { bcc, subject: r.subject, body: r.body, attachments: await docsAttachments(r.docs) };
  // contrôle sans annonce : l'événement d'agenda arrive avec les rappels
  return isExam(a) && !a.handout.sentAt ? withCalendar(a, mail) : mail;
}

async function logMailing(a, at) {
  const cls = await db.get('classes', a.classId);
  if (!cls) return;
  cls.mailings = [{ at, subject: a.handout.subject, files: (a.docs || []).map(d => d.name), count: a.handout.count || 0 }, ...(cls.mailings || [])].slice(0, 50);
  await db.put('classes', cls);
}
function markSent(a, m, at) {
  m.sentAt = at;
  delete m.error;
  if (m.kind === 'send') a.handout.sentAt = at;
}

// ---------- Programmation des envois ----------
const pendingMails = a => (a.mails || []).filter(m => !m.sentAt && !m.skipped);

// Annule les envois pas encore partis (y compris chez le relais).
export async function cancelPending(a, { keepSend = false } = {}) {
  const list = pendingMails(a).filter(m => !(keepSend && m.kind === 'send'));
  const viaRelay = list.filter(m => m.via === 'relay').flatMap(m => m.parts || [m.id]);
  if (viaRelay.length) await sched.relayCancel(await db.getSettings(), viaRelay);
  a.mails = (a.mails || []).filter(m => !list.includes(m));
}

let warnedOldRelay = false;
// (Re)programme l'envoi différé éventuel et les rappels. sendAt : heure de l'envoi du devoir s'il est programmé.
export async function planMails(a, settings, { sendAt = null } = {}) {
  const keep = sendAt == null ? pendingMails(a).find(m => m.kind === 'send') : null;
  await cancelPending(a);
  const firstAt = sendAt || keep?.sendAt || 0;
  const plan = [];
  if (firstAt) plan.push({ kind: 'send', sendAt: firstAt });
  for (const kind of briefOf(a).remind) {
    const t = reminderTime(a, kind);
    if (t > Math.max(Date.now() + 60000, firstAt + 60000)) plan.push({ kind, sendAt: t });
  }
  let relay = false;
  try {
    relay = await sched.relaySupportsBcc(settings);
    if (!relay && sched.hasRelay(settings) && !warnedOldRelay) {
      warnedOldRelay = true;
      toast('Votre relais d’envoi programmé date d’avant les rappels : recopiez son code (Réglages) pour qu’ils partent même tablette éteinte. En attendant, IziNote les enverra lui-même.', 'error');
    }
  } catch (e) {
    console.warn(e);
  }
  a.mails = (a.mails || []).filter(m => m.sentAt || m.skipped);
  for (const p of plan) {
    const m = { id: `hw_${a.id}_${p.kind}_${db.uid()}`, kind: p.kind, sendAt: p.sendAt, via: 'local' };
    if (relay) {
      const parts = [];
      try {
        const mails = await buildMails(a, p.kind, p.sendAt, settings);
        if (!mails.length) {
          // espace de dépôt : tous les élèves ont déjà déposé, le rappel est inutile
          m.skipped = true;
          m.allIn = true;
          a.mails.push(m);
          continue;
        }
        if (mails.length === 1 && !mails[0].sid) await sched.relayScheduleMail(settings, { id: m.id, sendAt: m.sendAt, ...mails[0] });
        else
          for (const [i, { sid, who, ...mail }] of mails.entries()) {
            const id = `${m.id}_${i}`;
            await sched.relayScheduleMail(settings, { id, sendAt: m.sendAt, ...mail });
            parts.push(id);
          }
        if (parts.length) m.parts = parts;
        m.via = 'relay';
      } catch (e) {
        console.warn(e);
        if (parts.length) await sched.relayCancel(settings, parts).catch(() => {});
        toast('Relais injoignable : cet envoi partira depuis IziNote. ' + e.message, 'error');
      }
    }
    a.mails.push(m);
  }
  return plan;
}

// Envoi du devoir tout de suite (le clic a déjà autorisé Gmail). onStep(n, total) : progression de l'envoi individuel.
export async function sendNow(a, settings, onStep = () => {}) {
  const at = Date.now();
  const mails = await buildMails(a, 'send', at, settings);
  let n = 0;
  const failed = await sendEach(settings.googleClientId, mails, [], () => onStep(++n, mails.length));
  if (failed.length === mails.length) throw new Error(failed[0].msg);
  a.handout.count = mails.length - failed.length;
  a.handout.sentAt = at;
  a.mails = (a.mails || []).filter(m => m.kind !== 'send' || m.sentAt);
  a.mails.push({ id: `hw_${a.id}_send_${db.uid()}`, kind: 'send', sendAt: at, via: 'now', sentAt: at });
  await logMailing(a, at);
  return failed;
}

// ---------- Branché sur le planificateur (schedule.js) ----------
async function withMails() {
  return (await db.all('assignments')).filter(a => a.mails && a.mails.length && a.dueDate && a.handout);
}

sched.registerSource({
  relayIds: async () => (await withMails()).flatMap(a => pendingMails(a).filter(m => m.via === 'relay').flatMap(m => m.parts || [m.id])),
  applyRelay: async data => {
    let n = 0;
    const ack = [];
    for (const a of await withMails()) {
      let changed = false;
      for (const m of pendingMails(a).filter(m => m.via === 'relay')) {
        const ids = m.parts || [m.id];
        const err = ids.map(id => data.errors && data.errors[id]).find(Boolean);
        if (ids.every(id => (data.sent && data.sent[id]) || (data.errors && data.errors[id])) && ids.some(id => data.sent && data.sent[id])) {
          // envoi individuel : il est fait quand chaque élève est servi (ou en échec définitif)
          markSent(a, m, Math.max(...ids.map(id => (data.sent && data.sent[id]) || 0)));
          if (err) m.error = err;
          if (m.kind === 'send') await logMailing(a, m.sentAt);
          ack.push(...ids);
          changed = true;
          n++;
        } else if (err && m.error !== err) {
          m.error = err;
          changed = true;
        }
      }
      if (changed) await db.put('assignments', a);
    }
    return { n, ack };
  },
  due: async () => {
    const now = Date.now();
    const tasks = [];
    for (const a of await withMails()) {
      const due = pendingMails(a).filter(m => m.via === 'local' && !m.error && m.sendAt <= now);
      if (!due.length) continue;
      // IziNote fermé longtemps : on n'envoie pas un rappel dépassé (date passée, ou rappel plus récent aussi dû)
      let skipped = false;
      for (const m of due) {
        const late = m.kind !== 'send' && (now >= dueStart(a) + DAY || due.some(o => o.kind !== 'send' && o !== m && o.sendAt > m.sendAt));
        if (late) {
          m.skipped = true;
          skipped = true;
        }
      }
      if (skipped) await db.put('assignments', a);
      for (const m of due.filter(m => !m.skipped)) {
        tasks.push({
          send: async st => {
            const fresh = await db.get('assignments', a.id);
            const fm = fresh && (fresh.mails || []).find(x => x.id === m.id);
            if (!fm || fm.sentAt || fm.skipped) return;
            const at = Date.now();
            const mails = await buildMails(fresh, fm.kind, at, st);
            fm.done = fm.done || [];
            const failed = await sendEach(st.googleClientId, mails, fm.done);
            if (failed.length) {
              await db.put('assignments', fresh); // les élèves déjà servis ne recevront pas le mail deux fois
              throw new Error(failed.map(f => `${f.who} : ${f.msg}`).join(' ; '));
            }
            delete fm.done;
            markSent(fresh, fm, at);
            if (fm.kind === 'send') await logMailing(fresh, at);
            await db.put('assignments', fresh);
          },
          fail: async msg => {
            const fresh = await db.get('assignments', a.id);
            const fm = fresh && (fresh.mails || []).find(x => x.id === m.id);
            if (!fm) return;
            fm.error = msg;
            await db.put('assignments', fresh);
          },
        });
      }
    }
    return tasks;
  },
});

// ---------- Agenda : événement .ics (avec les rappels en alarmes) et lien Google Agenda ----------
const ymdCompact = ymd => ymd.replace(/-/g, '');
const nextDay = ymd => {
  const d = new Date(ymd + 'T12:00:00');
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
};
const calTitle = a => `${isExam(a) ? 'Contrôle' : a.kind === 'oral' ? 'Oral' : 'À rendre'} : ${a.title}`;
const calText = a => {
  const b = briefOf(a);
  return [b.text ? `${isExam(a) ? 'À réviser' : 'Consignes'} :\n${toPlain(b.text)}` : '', (a.docs || []).length ? `Documents : ${a.docs.map(d => d.name).join(', ')}` : ''].filter(Boolean).join('\n\n');
};
export const calFileName = a =>
  (calTitle(a).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'devoir') + '.ics';
const icsEsc = s => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
// lignes de 75 octets max (norme iCalendar), sans couper un caractère accentué
function icsFold(line) {
  const enc = new TextEncoder();
  const out = [];
  let cur = '';
  let n = 0;
  for (const ch of line) {
    const len = enc.encode(ch).length;
    if (n + len > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      n = 0;
    }
    cur += ch;
    n += len;
  }
  out.push(cur);
  return out.join('\r\n ');
}
// Durée iCalendar signée, ex. -P6DT16H (rappel 1 semaine avant à 8 h, pour un événement à la journée)
function icsDuration(min) {
  const sign = min < 0 ? '-' : '';
  let m = Math.abs(min);
  const d = Math.floor(m / 1440);
  m -= d * 1440;
  const h = Math.floor(m / 60);
  m -= h * 60;
  const t = (h ? h + 'H' : '') + (m ? m + 'M' : '');
  return `${sign}P${d ? d + 'D' : ''}${t ? 'T' + t : d ? '' : 'T0M'}`;
}
// Fichier .ics : événement sur la journée de rendu, une alarme par rappel choisi (même jour et même heure que les mails)
export function calendarIcs(a) {
  const b = briefOf(a);
  const [h, m] = (b.remindHour || '08:00').split(':').map(Number);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const alarms = b.remind
    .map(k => REMINDERS.find(r => r.kind === k))
    .filter(Boolean)
    .flatMap(r => ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(`Rappel : ${calTitle(a)}`)}`, `TRIGGER:${icsDuration(-r.days * 1440 + (h || 0) * 60 + (m || 0))}`, 'END:VALARM']);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//IziNote//Devoirs//FR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:izinote-${a.id}@izinote`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${ymdCompact(a.dueDate)}`,
    `DTEND;VALUE=DATE:${nextDay(a.dueDate)}`,
    `SUMMARY:${icsEsc(calTitle(a))}`,
    ...(calText(a) ? [`DESCRIPTION:${icsEsc(calText(a))}`] : []),
    'TRANSP:TRANSPARENT',
    ...alarms,
    'END:VEVENT',
    'END:VCALENDAR',
  ];
  return lines.map(icsFold).join('\r\n') + '\r\n';
}
// Lien « Ajouter à Google Agenda » (Google y met ses propres notifications par défaut)
export function googleCalendarUrl(a) {
  const p = new URLSearchParams({ action: 'TEMPLATE', text: calTitle(a), dates: `${ymdCompact(a.dueDate)}/${nextDay(a.dueDate)}` });
  const det = calText(a);
  if (det) p.set('details', det.slice(0, 1200));
  return 'https://calendar.google.com/calendar/render?' + p.toString();
}
const wantsCalendar = a => !!a.dueDate && a.handout?.calendar !== false;
const calAttachment = a => ({ name: calFileName(a), type: 'text/calendar', bytes: new TextEncoder().encode(calendarIcs(a)) });
const calLine = a =>
  `📅 Pour ajouter ${isExam(a) ? 'le contrôle' : a.kind === 'oral' ? 'l’oral' : 'la date de rendu'} et ses rappels à votre agenda, ouvrez la pièce jointe « ${calFileName(a)} » (iPhone, Outlook…) ou, avec Google Agenda, ce lien :\n${googleCalendarUrl(a)}`;
// Ajoute l'événement d'agenda (pièce jointe + phrase avec le lien) à un mail aux élèves
function withCalendar(a, mail) {
  if (!wantsCalendar(a)) return mail;
  return { ...mail, body: `${mail.body.trimEnd()}\n\n${calLine(a)}`, attachments: [...(mail.attachments || []), calAttachment(a)] };
}

// Fenêtre « Ajouter à mon agenda » pour l'enseignant
export async function calendarDialog(a) {
  if (!a.dueDate) return toast('Choisissez d’abord la date.', 'error');
  const b = briefOf(a);
  await modal({
    title: `Ajouter à mon agenda – ${a.title}`,
    body: `<p><b>${esc(calTitle(a))}</b><br><span class="muted">${esc(longDate(a.dueDate))}${b.remind.length ? ` · rappels ${esc(b.remind.map(k => remLabel(a, k)).join(' et '))}, à ${esc(hourLabel(b.remindHour))}` : ''}</span></p>
      <div class="row wrap"><button type="button" class="btn primary" id="calIcs">📥 Télécharger le fichier agenda (.ics)</button>
      <a class="btn" id="calGoogle" href="${esc(googleCalendarUrl(a))}" target="_blank" rel="noopener">Ouvrir dans Google Agenda</a></div>
      <p class="muted small">Le fichier .ics s’ouvre avec le Calendrier de l’iPad/iPhone, Outlook ou Google Agenda (import) : il contient la date et les rappels choisis. Avec le lien Google Agenda, ce sont vos notifications habituelles qui s’appliquent.</p>`,
    actions: [{ label: 'Fermer', value: null }],
    onOpen: w => {
      $('#calIcs', w).onclick = () => download(new Blob([calendarIcs(a)], { type: 'text/calendar;charset=utf-8' }), calFileName(a));
    },
  });
}

// ---------- Affichage sur la page de l'évaluation ----------
const mailLine = a => m => `<li><b>${mailLabel(a, m.kind)}</b> ${mailTag(m)}</li>`;
function mailTag(m) {
  const when = sched.fmtDateTime(m.sentAt || m.sendAt);
  let st;
  if (m.sentAt) st = `<span class="tag sent">✓ envoyé ${esc(sched.fmtDateTime(m.sentAt))}</span>`;
  else if (m.skipped) st = `<span class="tag">${m.allIn ? 'inutile : tout le monde a déposé' : 'non envoyé (date dépassée)'}</span>`;
  else if (m.error) st = `<span class="tag err" title="${esc(m.error)}">échec : ${esc(m.error)}</span>`;
  else st = `<span class="tag sched">⏰ ${esc(when)}</span><small class="muted"> ${m.via === 'relay' ? '· par le relais Google' : '· depuis IziNote'}</small>`;
  return st;
}

export function homeworkSection(a) {
  const exam = isExam(a);
  if (!hasBrief(a) && (a.kind === 'oral' || a.kind === 'groupe'))
    return `<div class="hw-box hw-empty"><div><b>📌 Consignes ${a.kind === 'oral' ? 'de l’oral' : 'du travail de groupe'}</b><p class="muted small">Ajoutez la date, les consignes${a.kind === 'groupe' ? ' (communes et propres à chaque groupe)' : ''} et les documents, puis envoyez-les à toute la classe ou à chaque élève individuellement, avec des rappels automatiques.</p></div>
      <button class="btn" id="hwEdit">Préparer les consignes</button></div>`;
  if (!hasBrief(a) && exam)
    return `<div class="hw-box hw-empty"><div><b>📝 Contrôle à préparer</b><p class="muted small">Indiquez la date du contrôle, le cours à réviser et joignez le cours et les exercices à refaire : les élèves recevront un rappel une semaine avant et la veille.</p></div>
      <button class="btn" id="hwEdit">Préparer les rappels</button></div>`;
  if (!hasBrief(a))
    return `<div class="hw-box hw-empty"><div><b>📌 Devoir à rendre</b><p class="muted small">Ajoutez la date de rendu, les consignes et les documents de travail, puis envoyez-les aux élèves avec des rappels automatiques (1 semaine avant et le jour J).</p></div>
      <button class="btn" id="hwEdit">Préparer le devoir</button></div>`;
  const b = briefOf(a);
  const h = a.handout;
  const mails = (a.mails || []).filter(m => !(m.kind === 'send' && m.sentAt));
  const planned = pendingMails(a);
  const remindTxt = b.remind.length ? `Rappels : ${b.remind.map(k => remLabel(a, k)).join(' et ')}, à ${hourLabel(b.remindHour)}` : 'Pas de rappel';
  return `<div class="hw-box">
    <div class="hw-head"><div><b>${exam ? '📝 ' + (a.dueDate ? 'Contrôle le ' + esc(longDate(a.dueDate)) : 'Date du contrôle à choisir') : '📌 ' + (a.dueDate ? 'À rendre le ' + esc(longDate(a.dueDate)) : 'Date de rendu à choisir')}</b><small class="muted">${esc(remindTxt)}</small></div>
      <div class="row wrap"><button class="btn small" id="hwEdit">✎ Modifier</button>${a.dueDate ? '<button class="btn small" id="hwCal" title="Ajouter la date et les rappels à mon agenda">📅 Mon agenda</button>' : ''}${
        exam
          ? `<button class="btn small ${h ? '' : 'primary'}" id="hwSend">🔔 ${h ? 'Reprogrammer les rappels' : 'Programmer les rappels'}</button>`
          : `<button class="btn small ${h && h.sentAt ? '' : 'primary'}" id="hwSend">✉ ${h && h.sentAt ? 'Renvoyer' : 'Envoyer aux élèves'}</button>`
      }</div></div>
    ${b.text ? `<div class="hw-text">${toHtml(b.text)}</div>` : ''}
    ${(a.docs || []).length ? `<div class="file-chips">${a.docs.map(d => `<button type="button" class="chip file-chip" data-doc="${d.id}" title="Ouvrir">📄 ${esc(d.name)} <small>${sizeLabel(d.size || 0)}</small></button>`).join('')}</div>` : ''}
    <ul class="hw-status">
      ${exam ? (h && h.sentAt ? `<li><b>Annonce envoyée</b> <span class="tag sent">✓ ${esc(fmtDate(h.sentAt))} · ${h.count} élève${h.count > 1 ? 's' : ''}</span></li>` : !h ? '<li class="muted">Rappels pas encore programmés.</li>' : '') : h && h.sentAt ? `<li><b>${a.kind === 'oral' || a.kind === 'groupe' ? 'Consignes envoyées' : 'Devoir envoyé'}</b> <span class="tag sent">✓ ${esc(fmtDate(h.sentAt))} · ${h.count} élève${h.count > 1 ? 's' : ''}${h.mode === 'individual' ? ' · un mail chacun' : ''}</span></li>` : !planned.some(m => m.kind === 'send') ? '<li class="muted">Pas encore envoyé aux élèves.</li>' : ''}
      ${mails.map(mailLine(a)).join('')}
    </ul>
    ${planned.length ? '<button type="button" class="linkbtn" id="hwCancel">Annuler les envois programmés</button>' : ''}
  </div>`;
}

export function bindHomework(a, students, refresh) {
  const edit = $('#hwEdit');
  if (edit) edit.onclick = () => editBrief(a, students, refresh);
  const send = $('#hwSend');
  if (send) send.onclick = () => sendDialog(a, students, refresh);
  const cal = $('#hwCal');
  if (cal) cal.onclick = () => calendarDialog(a);
  $$('[data-doc]').forEach(b => {
    b.onclick = () => {
      const d = a.docs.find(x => x.id === b.dataset.doc);
      if (d && d.blob instanceof Blob) download(d.blob, d.name);
      else toast('Ce document n’est pas encore arrivé sur cet appareil (synchronisation en cours).', 'error');
    };
  });
  const cancel = $('#hwCancel');
  if (cancel)
    cancel.onclick = async () => {
      if (!(await confirmBox('Annuler les envois programmés', 'Le devoir et les rappels qui ne sont pas encore partis ne seront pas envoyés.', 'Annuler les envois', true))) return;
      try {
        await cancelPending(a);
        await db.put('assignments', a);
        toast('Envois programmés annulés');
      } catch (e) {
        toast(e.message, 'error');
      }
      refresh();
    };
}

// ---------- Préparer le devoir ----------
export async function editBrief(a, students, refresh) {
  const b = briefOf(a);
  const docs = [...(a.docs || [])];
  const ok = await modal({
    title: `${isExam(a) ? 'Contrôle' : a.kind === 'oral' || a.kind === 'groupe' ? 'Consignes' : 'Devoir à rendre'} – ${a.title}`,
    wide: true,
    body: `
      <label class="field"><span>${isExam(a) ? 'Date du contrôle' : a.kind === 'oral' ? 'Date de l’oral' : 'Date de rendu'}</span><input class="input" type="date" id="hwDue" value="${esc(a.dueDate || '')}" style="max-width:220px"></label>
      <label class="field"><span>${isExam(a) ? 'À réviser' : 'Consignes'} <small class="muted">(repris dans les mails aux élèves)</small></span><textarea class="input" id="hwText" rows="5" placeholder="${isExam(a) ? 'Ex. Chapitre 3 (les fonctions affines), refaire les exercices 2, 5 et 8 page 64.' : 'Ex. Faire les exercices 1 à 4 page 52. Rendre un PDF ou une photo lisible.'}">${esc(b.text)}</textarea></label>
      <div class="row wrap"><button type="button" class="btn small" id="hwMic">🎙 Dicter</button></div>
      ${
        a.kind === 'groupe' && (a.groups || []).length
          ? `<div class="field"><span>Consignes propres à chaque groupe <small class="muted">(facultatif, ex. le sujet de l’exposé ; envoyées avec l’envoi individuel)</small></span>
        ${a.groups
          .map(
            g => `<div class="hw-group"><span>👥 <b>${esc(g.name)}</b> <small class="muted">${g.studentIds.map(id => students.find(s => s.id === id)).filter(Boolean).map(studentName).map(esc).join(', ')}</small></span>
          <textarea class="input" rows="2" data-gtext="${g.id}" placeholder="Ex. Sujet : la révolution industrielle">${esc((b.groupText || {})[g.id] || '')}</textarea>
          <button type="button" class="btn small" data-gmic="${g.id}">🎙 Dicter</button></div>`
          )
          .join('')}</div>`
          : a.kind === 'groupe'
          ? '<p class="muted small">Créez les groupes pour pouvoir ajouter des consignes propres à chacun.</p>'
          : ''
      }
      <div class="field"><span>${isExam(a) ? 'Cours et exercices à refaire' : 'Documents de travail'}</span>
        <div id="hwFiles" class="file-chips"></div>
        <div class="row wrap"><button type="button" class="btn" id="hwAdd">📎 Ajouter des fichiers</button><span class="muted small" id="hwSize"></span></div>
      </div>
      <div class="field"><span>Rappels par mail aux élèves</span>
        ${REMINDERS.map(r => `<label class="check"><input type="checkbox" data-rem="${r.kind}" ${b.remind.includes(r.kind) ? 'checked' : ''}> ${remLabel(a, r.kind)}</label>`).join('')}
        <label class="field inline"><span>à</span><input class="input" type="time" id="hwHour" value="${esc(b.remindHour)}" style="max-width:140px"></label>
        <label class="check"><input type="checkbox" id="hwDocsRem" ${b.docsInReminders ? 'checked' : ''}> Joindre de nouveau les documents aux rappels</label>
      </div>`,
    actions: [{ label: 'Annuler', value: null }, { label: 'Enregistrer', value: 'save', cls: 'primary' }],
    onOpen: w => {
      attachDictation($('#hwMic', w), $('#hwText', w));
      attachTextTools($('#hwText', w));
      $$('[data-gmic]', w).forEach(btn => attachDictation(btn, $(`[data-gtext="${btn.dataset.gmic}"]`, w)));
      $$('[data-gtext]', w).forEach(t => attachTextTools(t));
      const render = () => {
        $('#hwFiles', w).innerHTML = docs
          .map((d, i) => `<span class="chip file-chip">📄 ${esc(d.name)} <small>${sizeLabel(d.size)}</small><button type="button" class="linkbtn" data-rm="${i}" title="Retirer">✕</button></span>`)
          .join('');
        const t = docs.reduce((n, d) => n + (d.size || 0), 0);
        const el = $('#hwSize', w);
        el.textContent = docs.length ? `Total : ${sizeLabel(t)}${t > MAX_MB * 1048576 ? ` – trop lourd pour un mail (max. ${MAX_MB} Mo)` : ''}` : 'Aucun document pour l’instant.';
        el.classList.toggle('warn', t > MAX_MB * 1048576);
        $$('[data-rm]', w).forEach(x => (x.onclick = () => (docs.splice(+x.dataset.rm, 1), render())));
      };
      render();
      $('#hwAdd', w).onclick = async () => {
        for (const f of await pickFiles({ accept: '', multiple: true })) docs.push({ id: db.uid(), name: f.name, type: f.type || 'application/octet-stream', size: f.size, blob: f });
        render();
      };
    },
    validate: (v, w) => {
      const due = $('#hwDue', w).value;
      if (!due) return toast('Choisissez la date de rendu.', 'error'), false;
      if (docs.reduce((n, d) => n + (d.size || 0), 0) > MAX_MB * 1048576) return toast(`Les documents dépassent ${MAX_MB} Mo : un mail ne peut pas les contenir.`, 'error'), false;
      a.dueDate = due;
      a.brief = {
        text: $('#hwText', w).value.trim(),
        remind: $$('[data-rem]:checked', w).map(i => i.dataset.rem),
        remindHour: $('#hwHour', w).value || '08:00',
        docsInReminders: $('#hwDocsRem', w).checked,
      };
      const gt = {};
      $$('[data-gtext]', w).forEach(t => t.value.trim() && (gt[t.dataset.gtext] = t.value.trim()));
      if (Object.keys(gt).length) a.brief.groupText = gt;
      return true;
    },
  });
  if (!ok) return;
  // les fichiers choisis deviennent des Blob simples (stockables dans IndexedDB)
  a.docs = docs.map(d => ({ ...d, blob: d.blob instanceof File ? new Blob([d.blob], { type: d.type }) : d.blob }));
  if (a.depot) {
    // date de rendu affichée sur la page de dépôt
    const st = await db.getSettings();
    if (sched.hasRelay(st)) await depot.syncSpace(a, students, st).catch(e => console.warn(e));
  }
  if (a.handout) {
    const b2 = busy('Mise à jour des rappels…');
    try {
      await planMails(a, await db.getSettings());
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      b2.done();
    }
  }
  await db.put('assignments', a);
  toast(isExam(a) ? 'Contrôle enregistré ✓' : a.kind === 'oral' || a.kind === 'groupe' ? 'Consignes enregistrées ✓' : 'Devoir enregistré ✓', 'success');
  refresh();
}

// ---------- Envoyer aux élèves ----------
export async function sendDialog(a, students, refresh) {
  if (!a.dueDate || !a.brief) return editBrief(a, students, refresh);
  const settings = await db.getSettings();
  if (!settings.googleClientId) return toast('Reliez d’abord votre Gmail dédié dans les Réglages.', 'error');
  gmail.loadGis().catch(e => toast(e.message, 'error'));
  const withMail = students.filter(s => s.email);
  const without = students.filter(s => !s.email);
  const prev = a.handout?.recipients;
  const docs = a.docs || [];
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);
  const b = briefOf(a);
  const remLines = b.remind.length
    ? b.remind
        .map(k => {
          const t = reminderTime(a, k);
          return `<li>${remLabel(a, k)} : <b>${esc(sched.fmtDateTime(t))}</b>${t <= Date.now() ? ' <small class="muted">(déjà passé, pas envoyé)</small>' : ''}</li>`;
        })
        .join('')
    : '<li class="muted">Aucun rappel (modifiable avec « ✎ Modifier »).</li>';

  const exam = isExam(a);
  // envoi individuel : un mail par élève ; proposé d'office pour les oraux et travaux de groupe
  const indivFirst = a.handout ? a.handout.mode === 'individual' : a.kind === 'oral' || a.kind === 'groupe';
  const drafts = {
    group: defaultBody(a, settings),
    individual: defaultIndividualBody(a, settings),
  };
  await modal({
    title: `${exam ? 'Rappels du contrôle' : a.kind === 'oral' || a.kind === 'groupe' ? 'Envoyer les consignes' : 'Envoyer le devoir'} – ${a.title}`,
    wide: true,
    body: `
      ${
        exam
          ? '<p class="muted">Les rappels partent aux élèves cochés, en <b>copie cachée</b>, avec ce qu’il faut réviser et les documents.</p>'
          : `<div class="field"><span>Mode d’envoi</span>
        <label class="check"><input type="radio" name="hsMode" value="group" ${indivFirst ? '' : 'checked'}> Un seul mail à tous, élèves en copie cachée</label>
        <label class="check"><input type="radio" name="hsMode" value="individual" ${indivFirst ? 'checked' : ''}> Un mail individuel à chaque élève${a.kind === 'groupe' ? ', avec son groupe et les consignes de son groupe' : ' (« Bonjour Léa, »)'}</label>
        <small class="muted">${depot.hasDepot(a) ? '' : 'Les rappels partent ensuite aux mêmes élèves, en un seul mail en copie cachée.'}</small></div>`
      }
      ${depot.hasDepot(a) && !exam ? '<p class="banner info">📥 <b>Espace de dépôt ouvert</b> : chaque élève reçoit son propre mail, avec son lien de dépôt personnel ajouté à la fin du message. Les rappels ne partent qu’aux élèves qui n’ont pas encore déposé.</p>' : ''}
      ${exam ? `<label class="check"><input type="checkbox" id="hsNow"> ✉ Envoyer aussi une annonce maintenant</label>` : ''}
      <div id="hsAnn" ${exam ? 'hidden' : ''}>
      <label class="field"><span>Objet</span><input class="input" id="hsSubject" value="${esc(a.handout?.subject || defaultSubject(a))}"></label>
      <label class="field"><span>Message</span><textarea class="input" id="hsBody" rows="9">${esc(exam ? defaultBody(a, settings) : drafts[indivFirst ? 'individual' : 'group'])}</textarea></label>
      <div class="row wrap"><button type="button" class="btn small" id="hsMic">🎙 Dicter</button></div>
      <div id="hsIndiv" hidden>
        <p class="muted small">Remplacés pour chaque élève : {prenom} {nom}${a.kind === 'groupe' ? ' {groupe} {membres} {groupe_info} {consignes_groupe}' : ''}</p>
        <div class="hs-prev"><small class="muted" id="hsPrevWho"></small><div id="hsPrev"></div></div>
      </div>
      </div>
      <div class="field"><span>Pièces jointes</span>${
        docs.length
          ? `<div class="file-chips">${docs.map(d => `<span class="chip file-chip">📄 ${esc(d.name)} <small>${sizeLabel(d.size || 0)}</small></span>`).join('')}</div>`
          : '<span class="muted small">Aucun document de travail (ajoutez-en avec « ✎ Modifier »).</span>'
      }</div>
      <label class="check"><input type="checkbox" id="hsCal" ${a.handout?.calendar === false ? '' : 'checked'}> 📅 Permettre aux élèves d’ajouter ${exam ? 'le contrôle' : a.kind === 'oral' ? 'l’oral' : 'la date de rendu'} et les rappels à leur agenda <small class="muted">(fichier agenda joint au mail${exam ? ' d’annonce, ou au rappel s’il n’y a pas d’annonce' : ''} et lien Google Agenda ajouté à la fin du message)</small></label>
      <div class="field"><span>Destinataires <small class="muted" id="hsCount"></small></span>
        <div class="row wrap"><button type="button" class="linkbtn" id="hsAll">tout cocher</button> · <button type="button" class="linkbtn" id="hsNone">tout décocher</button></div>
        <div class="send-list">${withMail
          .map(s => `<label class="send-row"><input type="checkbox" data-s="${s.id}" ${!prev || prev.includes(s.id) ? 'checked' : ''}><span class="sr-name">${esc(studentName(s))}<small>${esc(s.email)}</small></span></label>`)
          .join('')}${without.map(s => `<label class="send-row disabled"><input type="checkbox" disabled><span class="sr-name">${esc(studentName(s))}<small>pas d’e-mail</small></span></label>`).join('')}</div>
      </div>
      <div class="sched-box">
        <b>🔔 Rappels automatiques</b>
        <ul class="hw-status">${remLines}</ul>
        <p class="muted small">${
          sched.hasRelay(settings)
            ? 'Ils partent de votre Gmail par le relais Google, même si la tablette est éteinte.'
            : 'Ils partent si IziNote est ouvert à ce moment-là, sinon à la prochaine ouverture. Pour qu’ils partent même tablette éteinte, activez le « relais d’envoi programmé » dans les Réglages.'
        }</p>
        ${exam ? '' : `<label class="check"><input type="checkbox" id="schedOn"> ⏰ Programmer aussi l’envoi du devoir pour plus tard</label>`}
        <div id="schedFields" hidden><input class="input" type="datetime-local" id="schedAt" value="${toLocalInput(tomorrow)}"></div>
      </div>`,
    actions: [{ label: 'Annuler', value: null }, { label: exam ? 'Programmer les rappels' : 'Envoyer', value: 'send', cls: 'primary' }],
    onOpen: (w, close) => {
      attachDictation($('#hsMic', w), $('#hsBody', w));
      attachTextTools($('#hsBody', w));
      const modeOf = () => ($('input[name=hsMode]:checked', w) || {}).value || 'group';
      let mode = modeOf();
      // aperçu du mail du premier élève coché
      const preview = () => {
        $('#hsIndiv', w).hidden = mode !== 'individual';
        if (mode !== 'individual') return;
        const sid = ($('input[data-s]:checked', w) || {}).dataset?.s;
        const s = students.find(x => x.id === sid);
        if (!s) {
          $('#hsPrevWho', w).textContent = 'Cochez un élève pour voir l’aperçu.';
          $('#hsPrev', w).textContent = '';
          return;
        }
        const v = studentVars(a, s, students);
        $('#hsPrevWho', w).textContent = `Aperçu pour ${studentName(s)} :`;
        $('#hsPrev', w).innerHTML = `${esc(`Objet : ${fillStudent($('#hsSubject', w).value, v)}`)}<br><br>${toHtml(fillStudent($('#hsBody', w).value, v))}`;
      };
      $$('input[name=hsMode]', w).forEach(r =>
        r.addEventListener('change', () => {
          drafts[mode] = $('#hsBody', w).value;
          mode = modeOf();
          $('#hsBody', w).value = drafts[mode];
          preview();
        })
      );
      w.addEventListener('input', e => e.target.matches('#hsBody, #hsSubject') && preview());
      w.addEventListener('change', e => e.target.matches('input[data-s]') && preview());
      preview();
      const nowBox = $('#hsNow', w);
      if (nowBox)
        nowBox.onchange = () => {
          $('#hsAnn', w).hidden = !nowBox.checked;
          $('.modal-actions .primary', w).textContent = nowBox.checked ? 'Envoyer et programmer' : 'Programmer les rappels';
        };
      const count = () => ($('#hsCount', w).textContent = `(${$$('input[data-s]:checked', w).length} / ${withMail.length})`);
      count();
      w.addEventListener('change', e => e.target.matches('input[data-s]') && count());
      $('#hsAll', w).onclick = () => ($$('input[data-s]', w).forEach(i => (i.checked = true)), count());
      $('#hsNone', w).onclick = () => ($$('input[data-s]', w).forEach(i => (i.checked = false)), count());
      const sendBtn = $('.modal-actions .primary', w);
      const schedOn = $('#schedOn', w) || { checked: false };
      schedOn.onchange = () => {
        $('#schedFields', w).hidden = !schedOn.checked;
        sendBtn.textContent = schedOn.checked ? 'Programmer' : 'Envoyer';
      };
      sendBtn.onclick = async () => {
        const subject = $('#hsSubject', w).value.trim();
        const body = $('#hsBody', w).value;
        const ids = $$('input[data-s]:checked', w).map(i => i.dataset.s);
        if (!subject) return toast('Indiquez un objet.', 'error');
        if (!ids.length) return toast('Aucun destinataire coché.', 'error');
        if (docs.some(d => !(d.blob instanceof Blob))) return toast('Un document n’est pas encore arrivé sur cet appareil : attendez la synchronisation.', 'error');
        const later = schedOn.checked;
        const announce = !exam || nowBox.checked; // contrôle : l'annonce immédiate est facultative
        if (exam && !announce && !b.remind.some(k => reminderTime(a, k) > Date.now() + 60000))
          return toast('Aucun rappel à venir : vérifiez la date du contrôle et les rappels cochés (« ✎ Modifier »).', 'error');
        let when = 0;
        if (later) {
          when = new Date($('#schedAt', w).value).getTime();
          if (!when || isNaN(when)) return toast('Choisissez une date et une heure.', 'error');
          if (when < Date.now() + 60000) return toast('Choisissez un moment dans le futur.', 'error');
        }
        sendBtn.disabled = true;
        if (!later && announce) {
          try {
            await gmail.authorize(settings.googleClientId); // dans le clic : la fenêtre Google peut s'ouvrir
          } catch (e) {
            sendBtn.disabled = false;
            return toast(e.message, 'error');
          }
        }
        const label0 = sendBtn.textContent;
        sendBtn.textContent = later || !announce ? 'Programmation…' : 'Envoi…';
        try {
          const prevSent = a.handout?.sentAt || null;
          a.handout = { recipients: ids, subject, body, sentAt: null, count: ids.length };
          if (!exam && modeOf() === 'individual') a.handout.mode = 'individual';
          if (!$('#hsCal', w).checked) a.handout.calendar = false;
          let failed = [];
          if (later) {
            await planMails(a, settings, { sendAt: when });
          } else if (!announce) {
            if (a.handout && prevSent) a.handout.sentAt = prevSent;
            await planMails(a, settings);
          } else {
            failed = await sendNow(a, settings, (n, t) => t > 1 && (sendBtn.textContent = `Envoi ${n}/${t}…`));
            await db.put('assignments', a); // le mail est parti : on l'enregistre avant de programmer les rappels
            try {
              await planMails(a, settings);
            } catch (e) {
              toast('Rappels non programmés : ' + e.message, 'error');
            }
          }
          await db.put('assignments', a);
          const n = pendingMails(a).filter(m => m.kind !== 'send').length;
          toast(
            !announce
              ? `${n} rappel${n > 1 ? 's' : ''} programmé${n > 1 ? 's' : ''} pour ${ids.length} élève${ids.length > 1 ? 's' : ''} ✓`
              : `${later ? `Envoi programmé pour ${sched.fmtDateTime(when)}` : `Envoyé à ${a.handout.count} élève${a.handout.count > 1 ? 's' : ''}${a.handout.mode === 'individual' ? ' (un mail chacun)' : ''}`}${n ? ` · ${n} rappel${n > 1 ? 's' : ''} programmé${n > 1 ? 's' : ''}` : ''} ✓`,
            'success'
          );
          if (failed.length) toast(`Non envoyé à : ${failed.map(f => `${f.who} (${f.msg})`).join(', ')}`, 'error');
          close(true);
        } catch (e) {
          console.error(e);
          toast(e.message, 'error');
          sendBtn.disabled = false;
          sendBtn.textContent = label0;
        }
      };
    },
  });
  refresh();
}
