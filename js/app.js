import * as db from './db.js';
import {
  esc, $, $$, modal, form, toast, progressPill, confirmBox, confirmTyped, pickFiles, download, normalize, studentName, membersOf,
  computeResult, resultText, newGrid, fmtNum, parseNum, fmtDate, DEFAULT_LEVELS, LEVEL_SCALE, E6_SCALE, FASUP_BANDS, critName, partMode, critMode, critPts, isScored,
  KINDS, kindLabel, noCopyKind, noteGrid, imageToDataUrl, dateOf, shortDate,
  busy, gridSections, isAverage, averageTop, noteOn20, markOf, lateDays, lateLabel,
} from './util.js';
import { mountEditor } from './editor.js';
import { buildCorrectedPdf, correctedFileName } from './pdfexport.js';
import { DRIVE_FILE, listVideos, videoRecord, addLooseVideo } from './video.js';
import * as gmail from './gmail.js';
import * as sched from './schedule.js';
import { distributeDialog, mailingsSection } from './distribute.js';
import * as hw from './homework.js';
import * as depot from './depot.js';
import { canListGrades, openGradeList, isSplit } from './gradelist.js';
import { wheelDialog } from './wheel.js';
import { openTimer } from './timer.js';
import { toPlain } from './richtext.js';
import * as lib from './library.js';
import { relayScript } from './relayscript.js';
import { classData, average, semesterOf, exportClassXlsx, studentRecapPdf } from './reports.js';
import { readGridFile } from './gridimport.js';
import { ACCEPT_DOCS, checkSupported, filesToPdf, isVideoFile } from './convert.js';
import { ensureParts } from './parts.js';
import * as sync from './sync.js';

window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';

const view = $('#view');
let cleanup = null;

// ---------------- Routeur ----------------
const routes = [
  [/^$/, home],
  [/^ecole\/(\w+)$/, schoolView],
  [/^classe\/(\w+)$/, classView],
  [/^etudiant\/(\w+)(?:\/(\w+))?$/, studentView],
  [/^devoir\/(\w+)$/, assignmentView],
  [/^archives\/(\w+)$/, archivesView],
  [/^bibliotheque$/, libraryView],
  [/^corriger\/(\w+)\/(\w+)$/, correctView],
  [/^libre\/(\w+)$/, freeView],
  [/^grille\/(devoir|modele)\/(\w+)$/, gridView],
  [/^grilles$/, gridsView],
  [/^reglages$/, settingsView],
];

// Dernière page affichée : quand on réaffiche la même page (après une modification), on garde la position.
let lastPath = null;
async function router() {
  const path = location.hash.replace(/^#\/?/, '');
  const samePage = path === lastPath;
  const keepY = samePage ? window.scrollY : 0;
  lastPath = path;
  if (cleanup) {
    const c = cleanup;
    cleanup = null;
    try {
      await c();
    } catch (e) {
      console.error(e);
    }
  }
  document.body.classList.remove('fullscreen');
  const sec = path.split('/')[0];
  const navOn = sec === 'reglages' ? '#/reglages' : sec === 'grilles' || (sec === 'grille' && path.includes('modele')) ? '#/grilles' : '#/';
  $$('.nav a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === navOn));
  for (const [re, fn] of routes) {
    const m = path.match(re);
    if (m) {
      try {
        await fn(...m.slice(1));
      } catch (e) {
        console.error(e);
        view.innerHTML = `<div class="page-wrap"><p class="error">Erreur : ${esc(e.message)}</p><a class="btn" href="#/">Retour à l'accueil</a></div>`;
      }
      window.scrollTo(0, keepY);
      hideSplash();
      return;
    }
  }
  location.hash = '#/';
}
window.addEventListener('hashchange', router);

// Écran de démarrage : on le garde au moins un tour d'animation (~1,6 s) puis il s'efface.
const splashStart = performance.now();
let splashGone = false;
function hideSplash() {
  if (splashGone) return;
  splashGone = true;
  const el = document.getElementById('splash');
  if (!el) return;
  setTimeout(() => {
    el.classList.add('hide');
    setTimeout(() => el.remove(), 450);
  }, Math.max(0, 1600 - (performance.now() - splashStart)));
}
const go = h => (location.hash = h);

function crumbs(items) {
  return `<nav class="crumbs">${items
    .map((it, i) => (i < items.length - 1 ? `<a href="${it.href}">${esc(it.label)}</a><span>›</span>` : `<b>${esc(it.label)}</b>`))
    .join('')}</nav>`;
}

async function chain({ school, cls }) {
  const out = [{ label: 'Écoles', href: '#/' }];
  if (cls && !school) school = await db.get('schools', cls.schoolId);
  if (school) out.push({ label: school.name, href: '#/ecole/' + school.id });
  if (cls) out.push({ label: cls.name, href: '#/classe/' + cls.id });
  return out;
}

function menuButton(items) {
  // items: [{label, act, danger}]
  return `<div class="menu"><button class="icon-btn" data-menu aria-label="Options">⋮</button><div class="menu-pop">${items
    .map(i => `<button data-act="${i.act}" class="${i.danger ? 'danger' : ''}">${esc(i.label)}</button>`)
    .join('')}</div></div>`;
}
document.addEventListener('click', e => {
  const m = e.target.closest('[data-menu]');
  $$('.menu.open').forEach(x => x !== (m && m.parentElement) && x.classList.remove('open'));
  if (m) {
    e.preventDefault();
    e.stopPropagation();
    m.parentElement.classList.toggle('open');
  }
});

// ---------------- Accueil : écoles ----------------
const schoolLogo = s => (s.logo || s.logoUrl ? `<img class="school-logo" src="${esc(s.logo || s.logoUrl)}" alt="">` : '🏫');

async function home() {
  const schools = (await db.all('schools')).sort(db.sortByName);
  const classes = await db.all('classes');
  view.innerHTML = `<div class="page-wrap">
    <div class="hero">
      <img src="assets/logo-complet.png" alt="IziNote">
      <div><h1>Corriger, <span class="accent">tranquillement.</span></h1>
      <p>Annotez les copies au stylet, évaluez avec vos grilles, dictez vos commentaires, puis envoyez tout aux étudiants en un geste.</p></div>
    </div>
    <div class="page-head"><h2>Mes écoles</h2><div class="row"><a class="btn" href="#/bibliotheque">📚 Tous les devoirs</a><button class="btn primary" id="add">+ École</button></div></div>
    ${
      schools.length
        ? `<div class="cards">${schools
            .map(s => {
              const n = classes.filter(c => c.schoolId === s.id).length;
              return `<a class="card" href="#/ecole/${s.id}"><div class="card-icon">${schoolLogo(s)}</div><div><h3>${esc(s.name)}</h3><p>${n} classe${n > 1 ? 's' : ''}</p></div></a>`;
            })
            .join('')}</div>`
        : `<div class="empty"><div class="empty-icon">🏫</div><h2>Bienvenue !</h2><p>Commencez par ajouter votre école (ou votre établissement).<br>Vous y ajouterez ensuite vos classes, vos étudiants et vos devoirs.</p></div>`
    }
  </div>`;
  $('#add').onclick = async () => {
    const v = await form('Nouvelle école', [{ name: 'name', label: "Nom de l'école", required: true, placeholder: 'Ex. Lycée Jean Moulin' }], 'Ajouter');
    if (v) {
      const s = await db.put('schools', { name: v.name });
      go('#/ecole/' + s.id);
      setTimeout(() => editSchoolLogo(s), 300);
    }
  };
}

// Logo d'une école : depuis une image de la tablette, ou depuis le site web de l'école.
async function editSchoolLogo(school) {
  let chosen = school.logo || school.logoUrl || null;
  let chosenIsUrl = !school.logo && !!school.logoUrl;
  const r = await modal({
    title: `Logo – ${school.name}`,
    body: `
      <div class="logo-preview" id="lp">${chosen ? `<img src="${esc(chosen)}" alt="">` : '<span class="muted">Pas de logo</span>'}</div>
      <div class="row wrap"><button class="btn" id="lfile">🖼 Choisir une image</button><button class="btn ghost" id="lnone">Retirer le logo</button></div>
      <h3 style="margin-top:18px">Ou le chercher sur internet</h3>
      <p class="muted small">Indiquez l'adresse du site de l'école : IziNote récupère son logo.
      <a href="https://www.google.com/search?q=${encodeURIComponent(school.name + ' site officiel')}" target="_blank" rel="noopener">Trouver le site de « ${esc(school.name)} »</a></p>
      <div class="row"><input class="input" id="lsite" placeholder="ex. lycee-jean-moulin.fr" autocapitalize="off" spellcheck="false"><button class="btn" id="lsearch">Chercher</button></div>
      <div class="logo-choices" id="lchoices"></div>`,
    actions: [
      { label: 'Annuler', value: false },
      { label: 'Enregistrer', value: true, cls: 'primary' },
    ],
    onOpen: w => {
      const show = (src, isUrl) => {
        chosen = src;
        chosenIsUrl = isUrl;
        $('#lp', w).innerHTML = src ? `<img src="${esc(src)}" alt="">` : '<span class="muted">Pas de logo</span>';
      };
      $('#lfile', w).onclick = async () => {
        const [f] = await pickFiles({ accept: 'image/*' });
        if (!f) return;
        try {
          show(await imageToDataUrl(f, 300), false);
        } catch (e) {
          toast('Image illisible.', 'error');
        }
      };
      $('#lnone', w).onclick = () => show(null, false);
      $('#lsearch', w).onclick = () => {
        let site = $('#lsite', w).value.trim();
        if (!site) return toast("Indiquez l'adresse du site.", 'error');
        let domain;
        try {
          domain = new URL(/^https?:/i.test(site) ? site : 'https://' + site).hostname;
        } catch {
          return toast('Adresse invalide.', 'error');
        }
        const cands = [
          `https://www.google.com/s2/favicons?domain=${domain}&sz=256`,
          `https://icons.duckduckgo.com/ip3/${domain}.ico`,
          `https://${domain}/apple-touch-icon.png`,
        ];
        const box = $('#lchoices', w);
        box.innerHTML = '<p class="muted small">Touchez le logo à garder :</p>';
        cands.forEach(u => {
          const img = new Image();
          img.onload = () => {
            if (img.naturalWidth < 24) return;
            const b = document.createElement('button');
            b.className = 'logo-choice';
            b.appendChild(img);
            b.onclick = async () => {
              try {
                show(await imageToDataUrl(u, 300), false);
              } catch {
                show(u, true); // le site interdit la copie : on garde le lien
              }
            };
            box.appendChild(b);
          };
          img.src = u;
        });
        setTimeout(() => {
          if (!box.querySelector('.logo-choice')) box.innerHTML = '<p class="muted small">Aucun logo trouvé pour ce site. Vous pouvez enregistrer une image du logo sur la tablette puis la choisir ci-dessus.</p>';
        }, 4000);
      };
    },
  });
  if (!r) return;
  school.logo = chosen && !chosenIsUrl ? chosen : null;
  school.logoUrl = chosen && chosenIsUrl ? chosen : null;
  await db.put('schools', school);
  router();
}

// ---------------- École : classes ----------------
async function schoolView(id) {
  const school = await db.get('schools', id);
  if (!school) return go('#/');
  const classes = (await db.by('classes', 'schoolId', id)).sort(db.sortByName);
  const counts = {};
  for (const c of classes) counts[c.id] = (await db.by('students', 'classId', c.id)).length;
  view.innerHTML = `<div class="page-wrap">
    ${crumbs(await chain({ school }))}
    <div class="page-head"><div class="title-logo"><button class="school-logo-btn" id="logo" title="Changer le logo">${schoolLogo(school)}</button><h1>${esc(school.name)}</h1></div>
      <div class="row"><button class="btn primary" id="add">+ Classe</button>${menuButton([
        { label: "Logo de l'école", act: 'logo' },
        { label: "Renommer l'école", act: 'rename' },
        { label: "Supprimer l'école", act: 'delete', danger: true },
      ])}</div></div>
    ${
      classes.length
        ? `<div class="cards">${classes
            .map(c => `<a class="card" href="#/classe/${c.id}"><div class="card-icon">👥</div><div><h3>${esc(c.name)}</h3><p>${counts[c.id]} étudiant${counts[c.id] > 1 ? 's' : ''}${c.year ? ' · ' + esc(c.year) : ''}</p></div></a>`)
            .join('')}</div>`
        : `<div class="empty"><div class="empty-icon">👥</div><p>Aucune classe pour l'instant.</p></div>`
    }</div>`;
  $('#logo').onclick = view.querySelector('[data-act=logo]').onclick = () => editSchoolLogo(school);
  $('#add').onclick = async () => {
    const v = await form('Nouvelle classe', [
      { name: 'name', label: 'Nom de la classe', required: true, placeholder: 'Ex. BTS SIO 1A' },
      { name: 'year', label: 'Année scolaire (facultatif)', placeholder: 'Ex. 2026-2027' },
      { name: 'sem', label: 'Nom de la première période', value: 'Semestre 1', help: 'Vous pourrez la clôturer plus tard pour passer à la suivante.' },
    ], 'Ajouter');
    if (v) {
      const sem = { id: db.uid(), name: v.sem || 'Semestre 1', startedAt: Date.now() };
      const c = await db.put('classes', { schoolId: id, name: v.name, year: v.year, semesters: [sem], currentSemesterId: sem.id, createdAt: Date.now() });
      go('#/classe/' + c.id);
    }
  };
  view.querySelector('[data-act=rename]').onclick = async () => {
    const v = await form("Renommer l'école", [{ name: 'name', label: 'Nom', value: school.name, required: true }]);
    if (v) {
      school.name = v.name;
      await db.put('schools', school);
      router();
    }
  };
  view.querySelector('[data-act=delete]').onclick = async () => {
    if (await confirmTyped("Supprimer l'école", `Toutes les classes, étudiants, devoirs et copies de « ${school.name} » seront supprimés. Les consignes et grilles des devoirs restent dans « 📚 Tous les devoirs » (sans notes ni élèves).`, school.name)) {
      for (const c of await db.by('classes', 'schoolId', id)) await lib.saveClassToLibrary(c);
      await db.deleteSchool(id);
      toast('École supprimée');
      go('#/');
    }
  };
}

// ---------------- Semestres ----------------
// Les classes créées avant l'ajout des semestres reçoivent un « Semestre 1 » qui contient leurs devoirs existants.
async function ensureSemesters(cls) {
  if (!cls.semesters || !cls.semesters.length) {
    const sem = { id: db.uid(), name: 'Semestre 1', startedAt: cls.createdAt || Date.now() };
    cls.semesters = [sem];
    cls.currentSemesterId = sem.id;
    await db.put('classes', cls);
  }
  return cls.semesters.find(s => s.id === cls.currentSemesterId) || cls.semesters[cls.semesters.length - 1];
}

async function closeSemester(cls, current) {
  const n = cls.semesters.length + 1;
  let v = null;
  const ok = await modal({
    title: 'Clôturer la période',
    body: `<p>« ${esc(current.name)} » sera archivée : ses devoirs restent consultables dans les archives de la classe, et les nouveaux devoirs iront dans la nouvelle période.</p>
      <p class="muted small">Conseil : exportez d'abord les notes en Excel pour vos bulletins.</p>
      <div class="row wrap"><button class="btn" id="xl">📊 Exporter les notes de « ${esc(current.name)} »</button></div>
      <label class="field"><span>Nom de la période qui se termine</span><input class="input" id="oldName" value="${esc(current.name)}"></label>
      <label class="field"><span>Nom de la nouvelle période</span><input class="input" id="newName" value="Semestre ${n}"></label>`,
    actions: [
      { label: 'Annuler', value: false },
      { label: 'Clôturer et démarrer la nouvelle période', value: true, cls: 'primary' },
    ],
    onOpen: w => {
      $('#xl', w).onclick = () => exportClassXlsx(cls.id, current.id, current.name).catch(e => toast(e.message, 'error'));
    },
    validate: (x, w) => {
      v = { oldName: $('#oldName', w).value.trim() || current.name, newName: $('#newName', w).value.trim() };
      if (!v.newName) {
        toast('Donnez un nom à la nouvelle période.', 'error');
        return false;
      }
      return true;
    },
  });
  if (!ok) return;
  current.name = v.oldName;
  current.closedAt = Date.now();
  const sem = { id: db.uid(), name: v.newName, startedAt: Date.now() };
  cls.semesters.push(sem);
  cls.currentSemesterId = sem.id;
  await db.put('classes', cls);
  toast(`« ${current.name} » archivée. Bonne rentrée dans « ${sem.name} » !`, 'success');
  router();
}

async function chooseSemester(cls, title) {
  if (cls.semesters.length < 2) return { id: cls.semesters[0].id, name: cls.semesters[0].name };
  const v = await form(title, [
    {
      name: 'sem',
      label: 'Période',
      type: 'select',
      value: cls.currentSemesterId,
      options: [...cls.semesters.map(s => ({ value: s.id, label: s.name + (s.closedAt ? ' (archivée)' : ' (en cours)') })), { value: 'all', label: 'Toute l’année' }],
    },
  ], 'Exporter');
  if (!v) return null;
  const s = cls.semesters.find(x => x.id === v.sem);
  return { id: v.sem, name: s ? s.name : 'Année' };
}

// ---------------- Classe : devoirs + étudiants ----------------
function assignmentItem(a, s, nStudents) {
  const pct = nStudents ? Math.round((s.done / nStudents) * 100) : 0;
  return `<a class="list-item" href="#/devoir/${a.id}">
    <div class="li-main"><b>${esc(a.title)}</b><small>${kindLabel(a.kind)}${a.subject ? ' · ' + esc(a.subject) : ''}${a.dueDate ? ' · ' + esc(fmtDate(dateOf(a).getTime())) : ''} · ${a.grid && a.grid.criteria.length ? (a.grid.mode === 'note' ? 'Notation' : 'Acquis / non acquis') : 'Pas de grille'}</small></div>
    <div class="li-side"><div class="progress"><span style="width:${pct}%"></span></div><small>${s.done}/${nStudents} évalués${s.sent ? ` · ${s.sent} envoyés` : ''}</small></div>
  </a>`;
}

async function classView(id) {
  const cls = await db.get('classes', id);
  if (!cls) return go('#/');
  const current = await ensureSemesters(cls);
  const students = (await db.by('students', 'classId', id)).sort(db.sortStudents);
  const all = (await db.by('assignments', 'classId', id)).sort((a, b) => dateOf(b) - dateOf(a) || (b.createdAt || 0) - (a.createdAt || 0));
  const stats = {};
  for (const a of all) {
    const copies = await db.by('copies', 'assignmentId', a.id);
    stats[a.id] = {
      done: copies.filter(c => c.status === 'done' && students.some(s => s.id === c.studentId)).length,
      sent: copies.filter(c => c.sentAt && students.some(s => s.id === c.studentId)).length,
    };
  }
  const inSem = semId => all.filter(a => semesterOf(cls, a) === semId);
  // en cours : évaluations de la période actuelle pas encore clôturées ; le reste est dans les archives
  const open = inSem(current.id).filter(a => !a.closedAt);
  const nArchived = all.length - open.length;
  view.innerHTML = `<div class="page-wrap">
    ${crumbs(await chain({ cls }))}
    <div class="page-head"><h1>${esc(cls.name)}${cls.year ? ` <small>${esc(cls.year)}</small>` : ''}</h1>
      <div class="row">
        <button class="btn" id="dist">✉ Envoyer un document</button>
        <button class="btn" id="xls">📊 Exporter les notes</button>
        ${menuButton([
          { label: 'Renommer la classe', act: 'rename' },
          { label: `Clôturer « ${current.name} » et démarrer une nouvelle période`, act: 'close' },
          { label: 'Supprimer la classe (fin d’année)', act: 'delete', danger: true },
        ])}</div></div>

    <section>
      <div class="sec-head"><h2>Évaluations en cours <span class="chip">${esc(current.name)}</span></h2>
        <div class="row"><a class="btn" href="#/archives/${id}">🗄 Archives${nArchived ? ` (${nArchived})` : ''}</a><button class="btn primary" id="addA">+ Évaluation</button></div></div>
      ${
        open.length
          ? `<div class="list">${open.map(a => assignmentItem(a, stats[a.id], students.length)).join('')}</div>`
          : `<p class="muted">Aucune évaluation en cours. Ajoutez un devoir, un projet, un oral ou un travail de groupe${nArchived ? ', ou retrouvez les évaluations clôturées dans les archives' : ''}.</p>`
      }
      <p class="muted small">Une évaluation terminée se clôture depuis son menu ⋮ : elle passe dans les archives, et ses consignes et sa grille sont gardées dans « 📚 Tous les devoirs ».</p>
    </section>

    <section>
      <div class="sec-head"><h2>Étudiants <small>(${students.length})</small></h2>
        <div class="row"><button class="btn" id="importS">Coller une liste</button><button class="btn primary" id="addS">+ Étudiant</button></div></div>
      ${
        students.length
          ? `<div class="list">${students
              .map(
                s => `<div class="list-item">
                <a class="li-main" href="#/etudiant/${s.id}"><b>${esc(studentName(s))}</b><small>${s.email ? esc(s.email) : '<span class="warn">pas d’e-mail</span>'}</small></a>
                <div class="row"><a class="btn small ghost" href="#/etudiant/${s.id}">Récap</a><button class="icon-btn" data-edit="${s.id}" title="Modifier">✎</button><button class="icon-btn" data-del="${s.id}" title="Supprimer">🗑</button></div>
              </div>`
              )
              .join('')}</div>`
          : `<p class="muted">Aucun étudiant. Ajoutez-les un par un ou collez une liste.</p>`
      }
      ${mailingsSection(cls)}
    </section>
  </div>`;

  $('#dist').onclick = () => {
    if (!students.some(s => s.email)) return toast('Aucun élève de cette classe n’a d’adresse e-mail.', 'error');
    distributeDialog(cls, students, () => router());
  };

  $('#addA').onclick = async () => {
    const subjects = [...new Set([...all.map(a => a.subject), ...(await db.all('grids')).map(g => g.subject)].filter(Boolean))].sort();
    const v = await form('Nouvelle évaluation', [
      { name: 'title', label: 'Titre', required: true, placeholder: 'Ex. Exercice 3 – Les fonctions' },
      { name: 'kind', label: 'Type', type: 'select', value: 'devoir', options: KINDS },
      { name: 'subject', label: 'Matière (facultatif)', datalist: subjects, placeholder: 'Ex. Mathématiques' },
      { name: 'dueDate', label: 'Date (de rendu pour un devoir)', type: 'date', value: new Date().toISOString().slice(0, 10), help: 'Ensuite, sur la page du devoir : consignes, documents de travail, envoi aux élèves et rappels.' },
    ], 'Créer');
    if (!v) return;
    const a = await db.put('assignments', { classId: id, semesterId: current.id, title: v.title, kind: v.kind, subject: v.subject, dueDate: v.dueDate, grid: v.kind === 'controle' ? noteGrid() : newGrid('note'), groups: [], createdAt: Date.now() });
    go('#/devoir/' + a.id);
  };
  $('#xls').onclick = async () => {
    const sem = await chooseSemester(cls, 'Exporter les notes (Excel)');
    if (!sem) return;
    try {
      await exportClassXlsx(id, sem.id, sem.name);
    } catch (e) {
      console.error(e);
      toast(e.message, 'error');
    }
  };
  $('#addS').onclick = () => editStudent(null, id);
  $('#importS').onclick = () => importStudents(id);
  $$('[data-edit]').forEach(b => (b.onclick = () => editStudent(students.find(s => s.id === b.dataset.edit), id)));
  $$('[data-del]').forEach(
    b =>
      (b.onclick = async () => {
        const s = students.find(x => x.id === b.dataset.del);
        if (await confirmBox('Supprimer l’étudiant', `Supprimer ${studentName(s)} et toutes ses copies ?`, 'Supprimer', true)) {
          await db.deleteStudent(s.id);
          router();
        }
      })
  );
  view.querySelector('[data-act=close]').onclick = () => closeSemester(cls, current);
  view.querySelector('[data-act=rename]').onclick = async () => {
    const v = await form('Modifier la classe', [
      { name: 'name', label: 'Nom', value: cls.name, required: true },
      { name: 'year', label: 'Année scolaire', value: cls.year || '' },
      { name: 'sem', label: 'Nom de la période en cours', value: current.name, required: true },
    ]);
    if (v) {
      cls.name = v.name;
      cls.year = v.year;
      current.name = v.sem;
      await db.put('classes', cls);
      router();
    }
  };
  view.querySelector('[data-act=delete]').onclick = async () => {
    if (
      await confirmTyped(
        'Supprimer la classe',
        `La classe « ${cls.name} », ses ${students.length} étudiants, ses ${all.length} évaluations et toutes les copies seront définitivement supprimés. Pensez à exporter les notes et à faire une sauvegarde avant (Réglages). Les consignes, documents et grilles des évaluations sont gardés dans « 📚 Tous les devoirs », sans aucune note ni donnée d’élève.`,
        cls.name
      )
    ) {
      for (const a of all) await hw.cancelPending(a).catch(e => console.warn(e));
      await lib.saveClassToLibrary(cls);
      await db.deleteClass(id);
      toast('Classe supprimée');
      go('#/ecole/' + cls.schoolId);
    }
  };
}

async function editStudent(s, classId) {
  const v = await form(s ? 'Modifier l’étudiant' : 'Nouvel étudiant', [
    { name: 'firstName', label: 'Prénom', value: s?.firstName, required: true },
    { name: 'lastName', label: 'Nom', value: s?.lastName },
    { name: 'email', label: 'E-mail', type: 'email', value: s?.email, placeholder: 'prenom.nom@exemple.fr' },
  ], s ? 'Enregistrer' : 'Ajouter');
  if (!v) return;
  if (v.email && !/^\S+@\S+\.\S+$/.test(v.email)) return toast('Adresse e-mail invalide.', 'error');
  await db.put('students', { ...(s || {}), classId, ...v });
  router();
}

async function importStudents(classId) {
  const res = {};
  const ok = await modal({
    title: 'Coller une liste d’étudiants',
    wide: true,
    body: `<p>Une ligne par étudiant : <code>Prénom Nom, e-mail</code> ou <code>Nom;Prénom;e-mail</code> (copié depuis un tableur, ça marche aussi).</p>
      <textarea class="input" id="list" rows="10" placeholder="Marie Dupont, marie.dupont@mail.fr&#10;Lucas Martin, lucas.martin@mail.fr"></textarea>
      <label class="check"><input type="checkbox" id="lastFirst"> La première colonne est le NOM (puis le prénom)</label>`,
    actions: [
      { label: 'Annuler', value: false },
      { label: 'Importer', value: true, cls: 'primary' },
    ],
    validate: (v, w) => {
      res.text = $('#list', w).value;
      res.lastFirst = $('#lastFirst', w).checked;
      return true;
    },
  });
  if (!ok) return;
  let n = 0;
  for (const line of res.text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const emailM = line.match(/[^\s,;\t<>]+@[^\s,;\t<>]+\.[^\s,;\t<>]+/);
    const email = emailM ? emailM[0] : '';
    const rest = line.replace(email, '').replace(/[<>]/g, ' ');
    const parts = rest.split(/[;,\t]/).map(x => x.trim()).filter(Boolean);
    let firstName = '',
      lastName = '';
    if (parts.length >= 2) {
      [firstName, lastName] = res.lastFirst ? [parts[1], parts[0]] : [parts[0], parts[1]];
    } else if (parts.length === 1) {
      const w = parts[0].split(/\s+/);
      if (res.lastFirst) {
        lastName = w[0];
        firstName = w.slice(1).join(' ');
      } else {
        firstName = w[0];
        lastName = w.slice(1).join(' ');
      }
    }
    if (!firstName && !lastName) continue;
    await db.put('students', { classId, firstName, lastName, email });
    n++;
  }
  toast(`${n} étudiant${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''}`, 'success');
  router();
}

// ---------------- Étudiant : récapitulatif (livret scolaire) ----------------
async function studentView(id, semParam) {
  const s = await db.get('students', id);
  if (!s) return go('#/');
  const cls = await db.get('classes', s.classId);
  const current = await ensureSemesters(cls);
  const semId = semParam || current.id;
  const { assignments, copyOf } = await classData(s.classId, semId);
  assignments.reverse();
  const avg = average(assignments, copyOf, s);
  const semName = semId === 'all' ? 'Toute l’année' : (cls.semesters.find(x => x.id === semId) || current).name;
  const comps = {};
  for (const a of assignments) {
    const c = copyOf(a, s);
    if (!c || c.status !== 'done' || !a.grid || a.grid.mode !== 'acquis') continue;
    for (const cr of a.grid.criteria) {
      const v = c.evaluation[cr.id];
      if (v == null) continue;
      (comps[cr.label] = comps[cr.label] || []).push({ a, level: a.grid.levels[v], top: v === a.grid.levels.length - 1, idx: v, n: a.grid.levels.length });
    }
  }
  const groupName = a => (a.groups || []).find(g => g.studentIds.includes(id))?.name;
  const frees = (await db.by('copies', 'studentId', id)).filter(c => c.free).sort((x, y) => (y.date || '').localeCompare(x.date || '') || (y.createdAt || 0) - (x.createdAt || 0));
  view.innerHTML = `<div class="page-wrap">
    ${crumbs([...(await chain({ cls })), { label: studentName(s) }])}
    <div class="page-head"><h1>${esc(studentName(s))}</h1>
      <div class="row"><button class="btn primary" id="pdf">⬇ Récap PDF</button><button class="btn" id="edit">✎ Modifier</button></div></div>
    <p class="muted">${s.email ? esc(s.email) : 'Pas d’adresse e-mail'}</p>
    <div class="seg">${[...cls.semesters.map(x => ({ id: x.id, name: x.name })), { id: 'all', name: 'Toute l’année' }]
      .map(x => `<a class="${x.id === semId ? 'on' : ''}" href="#/etudiant/${id}/${x.id}">${esc(x.name)}</a>`)
      .join('')}</div>
    <div class="summary" style="margin-top:12px">
      <div class="sum-box"><b>${avg == null ? '–' : fmtNum(avg)}</b><span>moyenne /20</span></div>
      <div class="sum-box"><b>${assignments.filter(a => copyOf(a, s)?.status === 'done').length}/${assignments.length}</b><span>évaluations faites</span></div>
    </div>
    <h2>Évaluations · ${esc(semName)}</h2>
    <div class="list">${
      assignments
        .map(a => {
          const c = copyOf(a, s);
          const r = c ? computeResult(a.grid, c.evaluation) : null;
          const g = groupName(a);
          return `<a class="list-item" href="#/corriger/${a.id}/${id}"><div class="li-main"><b>${esc(a.title)}</b>
            <small>${kindLabel(a.kind)}${g ? ' · ' + esc(g) : ''}${a.subject ? ' · ' + esc(a.subject) : ''} · ${esc(shortDate(dateOf(a)))} · ${statusLabel(c, a)}</small>
            ${c && c.status === 'done' && c.comment ? `<small class="comment-snip">« ${esc(toPlain(c.comment).slice(0, 140))}${c.comment.length > 140 ? '…' : ''} »</small>` : ''}</div>
            <div class="li-side">${r && r.short && c.status === 'done' ? `<span class="score">${esc(r.short)}</span>` : ''}</div></a>`;
        })
        .join('') || '<p class="muted" style="padding:14px">Aucune évaluation sur cette période.</p>'
    }</div>
    ${
      Object.keys(comps).length
        ? `<h2>Compétences</h2><div class="list">${Object.entries(comps)
            .map(
              ([label, list]) => `<div class="list-item"><div class="li-main"><b>${esc(label)}</b><small>${list.map(x => esc(x.a.title)).join(' · ')}</small></div>
              <div class="li-side row">${list.map(x => `<span class="lvl on lvl-${Math.round((x.idx / Math.max(1, x.n - 1)) * 2)}">${esc(x.level)}</span>`).join('')}</div></div>`
            )
            .join('')}</div>`
        : ''
    }
    <div class="sec-head" style="margin-top:24px"><h2>Corrections libres <small>(hors note)</small></h2><button class="btn primary" id="addFree">+ Corriger un document</button></div>
    <p class="muted small">Un document à annoter pour cet élève sans le rattacher à une évaluation : pas de grille ni de note, il ne compte dans aucune moyenne.</p>
    ${
      frees.length
        ? `<div class="list">${frees
            .map(
              c => `<div class="list-item"><a class="li-main" href="#/libre/${c.id}"><b>${esc(c.title || 'Document')}</b>
              <small>${c.date ? esc(shortDate(new Date(c.date))) + ' · ' : ''}${c.sentAt ? 'envoyée le ' + esc(fmtDate(c.sentAt)) : c.status === 'done' ? 'corrigée' : c.pdf ? 'à corriger' : 'pas de document'}</small>
              ${c.comment ? `<small class="comment-snip">« ${esc(toPlain(c.comment).slice(0, 140))}${c.comment.length > 140 ? '…' : ''} »</small>` : ''}</a>
              <div class="row"><button class="icon-btn" data-free-edit="${c.id}" title="Renommer">✎</button><button class="icon-btn" data-free-del="${c.id}" title="Supprimer">🗑</button></div></div>`
            )
            .join('')}</div>`
        : '<p class="muted">Aucune correction libre pour le moment.</p>'
    }
  </div>`;
  $('#addFree').onclick = () => addFreeCorrection(s);
  $$('[data-free-edit]').forEach(
    b =>
      (b.onclick = async () => {
        const c = frees.find(x => x.id === b.dataset.freeEdit);
        const v = await form('Modifier la correction libre', [
          { name: 'title', label: 'Titre', value: c.title, required: true },
          { name: 'date', label: 'Date', type: 'date', value: c.date || '' },
        ]);
        if (!v) return;
        Object.assign(c, v);
        await db.put('copies', c);
        router();
      })
  );
  $$('[data-free-del]').forEach(
    b =>
      (b.onclick = async () => {
        const c = frees.find(x => x.id === b.dataset.freeDel);
        if (await confirmBox('Supprimer la correction', `Supprimer « ${c.title || 'Document'} » et ses annotations ?`, 'Supprimer', true)) {
          await db.del('copies', c.id);
          router();
        }
      })
  );
  $('#edit').onclick = () => editStudent(s, s.classId);
  $('#pdf').onclick = () => {
    const b = busy('Création du récap PDF…');
    studentRecapPdf(s, semId, semName).catch(e => toast(e.message, 'error')).finally(b.done);
  };
}

// copie commencée (annotations, critères ou commentaire) mais pas encore terminée
// ---------- Évaluation écrite décomposée en parties ----------
// Uniquement pour l'évaluation écrite à note directe : la note unique est remplacée par une note par
// partie (Partie 1 /10, Partie 2 /10…) et la note finale est leur somme ou leur moyenne.
const canSplitParts = a => a.kind === 'controle' && !!a.grid && a.grid.mode === 'note' && !(a.grid.parts || []).length && (a.grid.criteria.length === 1 || isSplit(a));

async function partsDialog(a, copies) {
  const grid = a.grid;
  const split = isSplit(a);
  let parts = split
    ? grid.criteria.map(c => ({ id: c.id, label: c.label, max: c.max }))
    : [
        { id: grid.criteria[0].id, label: 'Partie 1', max: +grid.criteria[0].max || 20 },
        { id: db.uid(), label: 'Partie 2', max: +grid.criteria[0].max || 20 },
      ];
  let combine = grid.combine === 'moyenne' ? 'moyenne' : 'somme';
  let scale = split ? grid.scaleTo ?? '' : '';
  const graded = copies.filter(c => c.evaluation && grid.criteria.some(cr => c.evaluation[cr.id] != null)).length;
  const ok = await modal({
    title: 'Décomposer le devoir en parties',
    wide: true,
    body: `<p class="muted small">Une note par partie pour chaque élève (ex. Partie 1 sur 10, Partie 2 sur 10). IziNote calcule la note finale.</p>
      ${!split && graded ? `<div class="banner warn small">${graded} élève${graded > 1 ? 's ont' : ' a'} déjà une note : elle devient la note de la Partie 1, à compléter avec les autres parties.</div>` : ''}
      <div id="ptRows"></div>
      <button type="button" class="btn small" id="ptAdd">+ Partie</button>
      <h3 style="margin-top:16px">Note finale</h3>
      <div class="seg" id="ptComb"><button type="button" data-v="somme">Somme des parties</button><button type="button" data-v="moyenne">Moyenne des parties</button></div>
      <label class="field inline"><span id="ptScaleLbl"></span><input class="input num" id="ptScale" inputmode="numeric" placeholder="(auto)"></label>
      <p class="muted small" id="ptPreview"></p>
      ${split ? '<p class="small"><button type="button" class="btn ghost small" id="ptUndo">Revenir à une note unique</button></p>' : ''}`,
    actions: [
      { label: 'Annuler', value: null },
      { label: 'Enregistrer', value: 'save', cls: 'primary' },
    ],
    onOpen: w => {
      const read = () => {
        parts = $$('.pt-row', w).map((r, i) => ({ id: parts[i].id, label: $('[data-l]', r).value, max: $('[data-m]', r).value }));
        scale = $('#ptScale', w).value.trim();
      };
      const preview = () => {
        const maxes = parts.map(p => parseNum(String(p.max)) || 0);
        const sum = maxes.reduce((t, m) => t + m, 0);
        const sc = parseNum(String(scale));
        $('#ptScaleLbl', w).textContent = combine === 'moyenne' ? 'Note finale sur' : 'Ramener la note sur';
        $('#ptScale', w).placeholder = combine === 'moyenne' ? `(${fmtNum(new Set(maxes).size === 1 && maxes[0] ? maxes[0] : 20)})` : '(non)';
        $('#ptPreview', w).textContent =
          combine === 'moyenne'
            ? `Note finale = moyenne des ${parts.length} parties, sur ${fmtNum(sc > 0 ? sc : new Set(maxes).size === 1 && maxes[0] ? maxes[0] : 20)}${new Set(maxes).size > 1 ? ' (chaque partie est d’abord ramenée sur cette échelle)' : ''}.`
            : `Note finale = ${parts.map(p => p.label || '…').join(' + ')}, sur ${fmtNum(sum)}${sc > 0 && sc !== sum ? `, ramenée sur ${fmtNum(sc)}` : ''}.`;
        $$('#ptComb button', w).forEach(b => b.classList.toggle('on', b.dataset.v === combine));
      };
      const draw = () => {
        $('#ptRows', w).innerHTML = parts
          .map(
            (p, i) => `<div class="pt-row row" style="gap:8px;margin-bottom:8px;align-items:center">
            <input class="input" data-l value="${esc(p.label)}" placeholder="Partie ${i + 1}" aria-label="Nom de la partie ${i + 1}" style="flex:1;min-width:0">
            <span class="muted">sur</span><input class="input num" data-m inputmode="decimal" value="${esc(fmtNum(p.max))}" aria-label="Points de la partie ${i + 1}" style="width:70px">
            <button type="button" class="icon-btn" data-del="${i}" title="Supprimer cette partie" ${parts.length <= 2 ? 'disabled' : ''}>🗑</button></div>`
          )
          .join('');
        $('#ptScale', w).value = scale;
        preview();
      };
      draw();
      w.addEventListener('input', () => (read(), preview()));
      w.addEventListener('click', e => {
        const del = e.target.closest('[data-del]');
        if (del && parts.length > 2) {
          read();
          parts.splice(+del.dataset.del, 1);
          draw();
        }
        const cb = e.target.closest('#ptComb button');
        if (cb) {
          read();
          combine = cb.dataset.v;
          preview();
        }
      });
      $('#ptAdd', w).onclick = () => {
        read();
        parts.push({ id: db.uid(), label: `Partie ${parts.length + 1}`, max: parts[parts.length - 1].max });
        draw();
        $$('.pt-row [data-l]', w).pop().focus();
      };
      if ($('#ptUndo', w))
        $('#ptUndo', w).onclick = () => {
          parts = parts.slice(0, 1);
          w.dataset.undo = '1';
          $('.modal-actions .btn.primary', w).click();
        };
    },
    validate: (v, w) => {
      if (w.dataset.undo) return true;
      parts = $$('.pt-row', w).map((r, i) => ({ id: parts[i].id, label: $('[data-l]', r).value.trim() || `Partie ${i + 1}`, max: parseNum($('[data-m]', r).value) }));
      const bad = parts.findIndex(p => !(p.max > 0));
      if (bad >= 0) {
        toast(`Indiquez sur combien de points est notée la ${parts[bad].label}.`, 'error');
        return false;
      }
      const sc = $('#ptScale', w).value.trim();
      if (sc && !(parseNum(sc) > 0)) {
        toast('La note finale doit être un nombre positif.', 'error');
        return false;
      }
      scale = sc ? parseNum(sc) : null;
      return true;
    },
  });
  if (ok !== 'save') return;
  const removed = grid.criteria.filter(c => !parts.some(p => p.id === c.id)).map(c => c.id);
  const lost = copies.filter(c => c.evaluation && removed.some(id => c.evaluation[id] != null)).length;
  if (lost && !(await confirmBox('Supprimer des parties', `${lost} élève${lost > 1 ? 's ont' : ' a'} déjà une note dans ${removed.length > 1 ? 'les parties supprimées' : 'la partie supprimée'} : ${lost > 1 ? 'ces notes ne compteront plus' : 'cette note ne comptera plus'}. Continuer ?`, 'Continuer', true))) return;
  if (parts.length === 1) {
    // retour à une note unique
    grid.criteria = [{ id: parts[0].id, label: 'Note', max: +parts[0].max || 20 }];
    delete grid.split;
    delete grid.combine;
    grid.scaleTo = null;
  } else {
    grid.criteria = parts.map(p => ({ id: p.id, label: p.label, max: p.max }));
    grid.split = true;
    if (combine === 'moyenne') grid.combine = 'moyenne';
    else delete grid.combine;
    grid.scaleTo = scale;
  }
  await db.put('assignments', a);
  // fiches déjà validées : une note qui n'a plus toutes ses parties repasse « à noter »
  for (const c of copies) {
    if (c.status !== 'done' || !c.evaluation || c.evaluation._mark) continue;
    if (grid.criteria.every(cr => c.evaluation[cr.id] != null)) continue;
    c.status = 'todo';
    await db.put('copies', c);
  }
  toast(parts.length === 1 ? 'Note unique rétablie ✓' : `Devoir en ${parts.length} parties ✓`, 'success');
  router();
}

function inProgress(c) {
  if (!c || c.status === 'done') return false;
  const ev = c.evaluation || {};
  if (ev._mark) return false;
  const hasEval = Object.keys(ev).some(k => !k.startsWith('_'));
  const hasNotes = Object.values(c.annotations || {}).some(l => Array.isArray(l) && l.length);
  return !!(hasEval || hasNotes || (c.comment && toPlain(c.comment).trim()));
}

function statusLabel(c, a) {
  const noCopy = a && noCopyKind(a.kind);
  if (inProgress(c)) return '<span class="tag doing">✎ En cours de correction</span>';
  if (!c || (!c.pdf && c.status !== 'done')) return noCopy ? '<span class="tag todo">À évaluer</span>' : '<span class="tag">Pas de copie</span>';
  const mk = c.evaluation && c.evaluation._mark;
  if (mk === 'absent') return '<span class="tag">🚫 Absent</span>';
  if (mk === 'missing' && !c.sentAt) return '<span class="tag err">📭 Non rendu</span>';
  if (c.sentAt) return `<span class="tag sent">Envoyée le ${fmtDate(c.sentAt)}</span>`;
  if (c.status === 'done') return `<span class="tag done">${noCopy ? 'Évalué' : 'Corrigée'}</span>${sched.scheduleTag(c)}`;
  return '<span class="tag todo">À corriger</span>';
}

// ---------------- Devoir / oral / groupe ----------------
async function assignmentView(id) {
  const a = await db.get('assignments', id);
  if (!a) return go('#/');
  const cls = await db.get('classes', a.classId);
  const students = (await db.by('students', 'classId', a.classId)).sort(db.sortStudents);
  const copies = await db.by('copies', 'assignmentId', id);
  const copyOf = sid => copies.find(c => c.studentId === sid);
  const done = students.filter(s => copyOf(s.id)?.status === 'done').length;
  const sent = students.filter(s => copyOf(s.id)?.sentAt).length;
  const allDone = students.length > 0 && done === students.length;
  const grid = a.grid || newGrid();
  const isGroup = a.kind === 'groupe';
  const isOral = a.kind === 'oral';
  const isExam = a.kind === 'controle';
  const groups = a.groups || [];
  const groupOf = sid => groups.find(g => g.studentIds.includes(sid));

  // Moyenne de la classe pour ce devoir : notes des fiches terminées, absents exclus, non rendus comptés 0
  // (mêmes règles que la moyenne de l'élève). Affichée sur l'échelle du devoir.
  const top = isScored(grid) ? (isAverage(grid) ? averageTop(grid) : +grid.scaleTo || grid.criteria.reduce((t, c) => t + critPts(grid, c), 0)) : 0;
  const notes = top
    ? students
        .map(s => copyOf(s.id))
        .filter(c => c && c.status === 'done')
        .map(c => noteOn20(grid, c.evaluation))
        .filter(v => v != null)
        .map(v => (v * top) / 20)
    : [];
  const nAbsent = students.filter(s => markOf(copyOf(s.id)?.evaluation) === 'absent').length;
  const classAvg = notes.length ? notes.reduce((t, v) => t + v, 0) / notes.length : null;
  const r2 = v => Math.round(v * 100) / 100;
  const avgBox = top
    ? `<div class="sum-box avg-box"><span>Moyenne de la classe</span><b>${classAvg == null ? '–' : fmtNum(r2(classAvg))}<small> / ${fmtNum(top)}</small></b>
        <span class="small">${
          notes.length
            ? `${top !== 20 ? `soit ${fmtNum(r2((classAvg * 20) / top))}/20 · ` : ''}min ${fmtNum(r2(Math.min(...notes)))} · max ${fmtNum(r2(Math.max(...notes)))} · ${notes.length} note${notes.length > 1 ? 's' : ''}`
            : 'aucune note pour l’instant'
        }${nAbsent ? ` · ${nAbsent} absent${nAbsent > 1 ? 's' : ''} (hors moyenne)` : ''}</span></div>`
    : '';

  const studentRow = s => {
    const c = copyOf(s.id);
    const r = c ? computeResult(grid, c.evaluation) : null;
    const g = groupOf(s.id);
    const absent = !!(c && c.evaluation && c.evaluation._mark === 'absent');
    return `<div class="list-item${inProgress(c) ? ' doing' : ''}${absent ? ' absent' : ''}">
      <a class="li-main" href="#/corriger/${id}/${s.id}"><b>${esc(studentName(s))}</b><small>${statusLabel(c, a)}${!absent && c && lateDays(c.evaluation) ? ' · <span class="late-tag">⏰ ' + lateLabel(lateDays(c.evaluation)) + '</span>' : ''}${g ? ' · 👥 ' + esc(g.name) + (c && c.override ? ' (note individualisée)' : '') : ''}${c && c.fileName ? ' · ' + esc(c.fileName) : ''}</small></a>
      <div class="li-side row">
        ${!absent && r && r.short && (c.status === 'done' || Object.keys(c.evaluation || {}).length) ? `<span class="score ${c.status === 'done' ? '' : 'partial'}">${esc(r.short)}</span>` : ''}
        <button class="btn small abs-btn${absent ? ' on' : ''}" data-abs="${s.id}" aria-pressed="${absent}" title="${absent ? 'Retirer « Absent »' : 'Marquer absent : pas de note, hors moyenne'}">🚫 Absent</button>
        ${isOral || isGroup ? '' : `<button class="icon-btn" data-up="${s.id}" title="${c && c.pdf ? 'Remplacer le PDF' : 'Importer le PDF'}">📎</button>`}
        <a class="btn small ${c && c.status === 'done' ? '' : (c && c.pdf) || isOral || isExam ? 'primary' : ''}" href="#/corriger/${id}/${s.id}">${c && c.status === 'done' ? 'Revoir' : inProgress(c) ? 'Reprendre' : isExam ? 'Noter' : isOral || isGroup ? 'Évaluer' : 'Corriger'}</a>
      </div></div>`;
  };

  view.innerHTML = `<div class="page-wrap">
    ${crumbs([...(await chain({ cls })), { label: a.title }])}
    <div class="page-head"><div><h1>${esc(a.title)}</h1><p class="muted" style="margin:4px 0 0">${kindLabel(a.kind)}${a.subject ? ' · ' + esc(a.subject) : ''} · ${esc(shortDate(dateOf(a)))}</p></div>${menuButton([
      { label: 'Modifier (titre, type, matière, date)', act: 'rename' },
      { label: 'Copier dans une autre classe', act: 'copy' },
      a.closedAt ? { label: 'Rouvrir (remettre en cours)', act: 'reopen' } : { label: 'Clôturer et archiver', act: 'closeA' },
      { label: 'Supprimer cette évaluation', act: 'delete', danger: true },
    ])}</div>

    <div class="summary">
      ${avgBox}
      <div class="sum-box"><b>${done}/${students.length}</b><span>${isOral || isGroup || isExam ? 'évalués' : 'corrigées'}</span></div>
      <div class="sum-box"><b>${sent}</b><span>envoyées</span></div>
      <div class="sum-box grow"><span>${isSplit(a) ? `Note en ${grid.criteria.length} parties (${grid.criteria.map(c => `${esc(c.label)} /${fmtNum(c.max)}`).join(', ')}) : ${isAverage(grid) ? `moyenne sur ${fmtNum(averageTop(grid))}` : `somme${grid.scaleTo ? ' ramenée sur ' + grid.scaleTo : ''}`}` : `Grille : ${grid.criteria.length ? `${grid.mode === 'note' ? 'notation' + (grid.scaleTo ? ' sur ' + grid.scaleTo : '') : 'acquis / non acquis'}, ${grid.criteria.length} critère${grid.criteria.length > 1 ? 's' : ''}` : '<span class="warn">à créer</span>'}`}</span>
        <a class="btn small" href="#/grille/devoir/${id}">${grid.criteria.length ? 'Modifier la grille' : 'Créer la grille'}</a></div>
    </div>

    ${a.closedAt ? `<div class="banner warn row wrap" style="justify-content:space-between">🗄 Évaluation clôturée le ${esc(fmtDate(a.closedAt))} : elle est dans les archives de la classe.<button class="btn small" id="reopen">Rouvrir</button></div>` : ''}
    ${hw.homeworkSection(a)}
    ${depot.depotSection(a)}

    ${allDone && sent < students.length ? `<div class="banner success">✓ Toute la classe est évaluée.${isExam ? ' Les notes sont enregistrées (l’envoi par mail est facultatif).' : ' Vous pouvez envoyer les résultats.'}</div>` : ''}

    <div class="row wrap actions-bar">
      ${canListGrades(a) ? `<button class="btn ${isExam ? 'primary' : ''}" id="gradeList">📝 Saisir les notes en liste</button>` : ''}
      ${canSplitParts(a) ? `<button class="btn" id="splitParts">✂ ${isSplit(a) ? `Parties du devoir (${grid.criteria.length})` : 'Décomposer en parties'}</button>` : ''}
      ${isOral || isGroup ? `<button class="btn" id="wheel">🎡 Roue du hasard (ordre de passage)</button><button class="btn" id="timer">⏱ Chronomètre</button>` : ''}
      ${isOral || isGroup ? '' : `<button class="btn" id="remind" title="Mail aux élèves qui n’ont encore aucun document (ni déposé, ni importé)">📭 Relancer les élèves sans copie</button>`}
      ${isOral || isGroup ? '' : `<button class="btn" id="import">📄 Importer des copies (PDF${isExam ? ', facultatif' : ''})</button>`}
      <button class="btn ${isExam ? '' : 'primary'}" id="send" ${done ? '' : 'disabled'}>✉ Envoyer ${isExam ? 'les notes (facultatif)' : isOral || isGroup ? 'les résultats' : 'les corrections'}</button>
      <button class="btn ghost" id="dlAll" ${done ? '' : 'disabled'}>⬇ Télécharger les fiches</button>
    </div>

    ${
      isGroup
        ? `<section><div class="sec-head"><h2>Groupes <small>(${groups.length})</small></h2><button class="btn primary" id="addG">+ Groupe</button></div>
          ${
            (a.passOrder || []).length
              ? `<p class="small pass-order">🎡 Ordre de passage : ${a.passOrder
                  .map(gid => groups.find(g => g.id === gid))
                  .filter(Boolean)
                  .map((g, i) => `<b>${i + 1}.</b> ${esc(g.name)}`)
                  .join(' · ')}</p>`
              : ''
          }
          <p class="muted small">Évaluez le groupe une fois : la note, la grille et le commentaire sont reportés automatiquement sur la fiche de chaque membre. Pour individualiser la note d'un élève, ouvrez sa ligne plus bas.</p>
          ${
            groups.length
              ? `<div class="list">${groups
                  .map(g => {
                    const gc = copyOf('g_' + g.id);
                    const r = gc ? computeResult(grid, gc.evaluation) : null;
                    return `<div class="list-item"><a class="li-main" href="#/corriger/${id}/g_${g.id}"><b>👥 ${esc(g.name)}${g.title ? ` · ${esc(g.title)}` : ''}</b><small>${membersOf(g.studentIds, students).map(studentName).map(esc).join(', ') || 'Aucun membre'}</small></a>
                    <div class="li-side row">${r && r.short && gc.status === 'done' ? `<span class="score">${esc(r.short)}</span>` : ''}
                      <button class="icon-btn" data-editg="${g.id}" title="Modifier le groupe">✎</button><button class="icon-btn" data-delg="${g.id}" title="Supprimer le groupe">🗑</button>
                      <a class="btn small ${gc && gc.status === 'done' ? '' : 'primary'}" href="#/corriger/${id}/g_${g.id}">${gc && gc.status === 'done' ? 'Revoir' : 'Évaluer'}</a></div></div>`;
                  })
                  .join('')}</div>`
              : '<p class="muted">Aucun groupe. Créez les groupes puis évaluez-les.</p>'
          }</section><h2>Élèves</h2>`
        : ''
    }

    <div class="list">${students.map(studentRow).join('') || `<p class="muted" style="padding:14px">Aucun étudiant dans cette classe. <a href="#/classe/${cls.id}">Ajoutez-les ici.</a></p>`}</div></div>`;

  hw.bindHomework(a, students, () => router());
  depot.bindDepot(a, {
    students,
    refresh: () => router(),
    // copies déposées : ajoutées à la suite de la copie de l'élève (ses annotations sont gardées)
    attach: async (sid, files) => attachPdf(copyOf(sid) || (await getOrCreateCopy(a.id, sid)), files, true),
  });
  if ($('#import')) $('#import').onclick = () => bulkImport(a, students, copies);
  if ($('#remind')) $('#remind').onclick = () => remindMissing(a, cls, students, copyOf);
  if ($('#wheel')) $('#wheel').onclick = () => wheelDialog(a, students, () => router());
  if ($('#timer')) $('#timer').onclick = () => openTimer();
  if ($('#gradeList')) $('#gradeList').onclick = () => openGradeList(a, students, copies, () => router());
  if ($('#splitParts')) $('#splitParts').onclick = () => partsDialog(a, copies);
  $$('[data-abs]').forEach(b => (b.onclick = () => toggleAbsent(a, students.find(s => s.id === b.dataset.abs), copyOf(b.dataset.abs), groupOf(b.dataset.abs))));
  $$('[data-up]').forEach(b => (b.onclick = () => uploadFor(a, students.find(s => s.id === b.dataset.up), copyOf(b.dataset.up))));
  $('#send').onclick = () => sendDialog(a, cls, students, copies);
  $('#dlAll').onclick = () => downloadAll(a, cls, students, copies);
  if ($('#addG')) $('#addG').onclick = () => editGroup(a, students, null);
  $$('[data-editg]').forEach(b => (b.onclick = () => editGroup(a, students, groups.find(g => g.id === b.dataset.editg))));
  $$('[data-delg]').forEach(
    b =>
      (b.onclick = async () => {
        const g = groups.find(x => x.id === b.dataset.delg);
        if (!(await confirmBox('Supprimer le groupe', `Supprimer « ${g.name} » ? Les notes déjà reportées sur les fiches des élèves sont conservées.`, 'Supprimer', true))) return;
        a.groups = groups.filter(x => x !== g);
        const gc = copyOf('g_' + g.id);
        if (gc) await db.del('copies', gc.id);
        await db.put('assignments', a);
        router();
      })
  );
  view.querySelector('[data-act=rename]').onclick = async () => {
    const subjects = [...new Set((await db.all('assignments')).map(x => x.subject).filter(Boolean))].sort();
    const v = await form('Modifier l’évaluation', [
      { name: 'title', label: 'Titre', value: a.title, required: true },
      { name: 'kind', label: 'Type', type: 'select', value: a.kind || 'devoir', options: KINDS },
      { name: 'subject', label: 'Matière', value: a.subject || '', datalist: subjects },
      { name: 'dueDate', label: 'Date', type: 'date', value: a.dueDate || '' },
    ]);
    if (v) {
      const moved = v.dueDate !== a.dueDate;
      Object.assign(a, v);
      // passage en « Évaluation écrite » sans grille : une simple note sur 20
      if (a.kind === 'controle' && !(a.grid && a.grid.criteria && a.grid.criteria.length)) a.grid = noteGrid();
      // date de rendu changée : les rappels déjà programmés suivent
      if (moved && a.dueDate && a.handout) await hw.planMails(a, await db.getSettings()).catch(e => toast(e.message, 'error'));
      await db.put('assignments', a);
      router();
    }
  };
  view.querySelector('[data-act=copy]').onclick = () => copyToClasses(a, cls);
  const reopen = async () => {
    delete a.closedAt;
    await db.put('assignments', a);
    toast('Évaluation remise en cours ✓', 'success');
    router();
  };
  if (view.querySelector('[data-act=reopen]')) view.querySelector('[data-act=reopen]').onclick = reopen;
  if ($('#reopen')) $('#reopen').onclick = reopen;
  if (view.querySelector('[data-act=closeA]'))
    view.querySelector('[data-act=closeA]').onclick = async () => {
      const pending = (a.mails || []).some(m => !m.sentAt && !m.skipped);
      if (
        !(await confirmBox(
          'Clôturer l’évaluation',
          `« ${a.title} » quitte la liste des évaluations en cours et passe dans les archives de la classe (notes et grille toujours consultables, et vous pouvez la rouvrir). Ses consignes, documents et grille sont gardés dans « 📚 Tous les devoirs ».${pending ? ' Les rappels pas encore partis sont annulés.' : ''}`,
          'Clôturer'
        ))
      )
        return;
      if (pending) await hw.cancelPending(a).catch(e => console.warn(e));
      a.closedAt = Date.now();
      await db.put('assignments', a);
      await lib.saveToLibrary(a, cls, await db.get('schools', cls.schoolId));
      toast('Évaluation clôturée et archivée ✓', 'success');
      go('#/classe/' + cls.id);
    };
  view.querySelector('[data-act=delete]').onclick = async () => {
    if (await confirmTyped('Supprimer l’évaluation', 'Toutes les copies et évaluations liées seront supprimées.', a.title)) {
      await hw.cancelPending(a).catch(e => console.warn(e)); // devoir et rappels pas encore partis
      await db.deleteAssignment(id);
      go('#/classe/' + cls.id);
    }
  };
}

// Bascule « Absent » depuis la liste du devoir, sans ouvrir la fiche : même statut que le bouton
// 🚫 Absent de la fiche (evaluation._mark), donc pas de note et hors moyenne. La saisie déjà faite est gardée.
async function toggleAbsent(a, s, existing, g) {
  if (!s) return;
  const c = existing || (await getOrCreateCopy(a.id, s.id));
  c.evaluation = c.evaluation || {};
  const on = c.evaluation._mark !== 'absent';
  if (on) {
    c.evaluation._mark = 'absent';
    if (g) c.memberMark = 'absent'; // membre d'un groupe : la note du groupe ne lui est plus reportée
    if (c.status !== 'done') {
      c.status = 'done';
      c.correctedAt = Date.now();
      c.markedDone = true;
    }
  } else {
    delete c.evaluation._mark;
    if (c.status === 'done' && (c.markedDone || c.memberMark)) c.status = 'todo';
    delete c.markedDone;
    delete c.memberMark;
  }
  await db.put('copies', c);
  // membre d'un groupe qui n'est plus absent : il reprend l'évaluation du groupe
  if (!on && g) {
    const gc = (await db.by('copies', 'assignmentId', a.id)).find(x => x.studentId === 'g_' + g.id);
    if (gc) await propagateGroup(a, gc);
  }
  toast(on ? `${studentName(s)} : absent ✓` : `${studentName(s)} : n’est plus absent`, on ? 'success' : '');
  router();
}

// Copie d'une évaluation dans d'autres classes : titre, type, matière, date, grille, consignes, documents
// et rappels choisis. Ni les copies, ni les notes, ni les groupes, ni les envois ne sont copiés.
async function copyToClasses(a, cls) {
  const schools = (await db.all('schools')).sort(db.sortByName);
  const classes = (await db.all('classes')).filter(c => c.id !== cls.id).sort(db.sortByName);
  if (!classes.length) return toast('Aucune autre classe : créez-la d’abord.', 'error');
  let chosen = null;
  const bySchool = [...schools.map(sc => [sc, classes.filter(c => c.schoolId === sc.id)]), [{ name: 'Autres' }, classes.filter(c => !schools.some(sc => sc.id === c.schoolId))]].filter(([, l]) => l.length);
  const ok = await modal({
    title: `Copier « ${a.title} »`,
    body: `<p class="muted small">L’évaluation est copiée avec sa grille${a.brief || (a.docs || []).length ? ', ses consignes, ses documents et ses rappels' : ''}. Les notes, copies, groupes et envois restent dans la classe d’origine.</p>
      ${bySchool
        .map(([sc, list]) => `<div class="field"><span>${esc(sc.name)}</span><div class="send-list">${list.map(c => `<label class="send-row"><input type="checkbox" value="${c.id}"><span class="sr-name">${esc(c.name)}</span></label>`).join('')}</div></div>`)
        .join('')}
      <label class="field"><span>Date ${a.kind === 'controle' ? 'du contrôle' : a.kind === 'devoir' || a.kind === 'projet' ? 'de rendu' : ''} dans la nouvelle classe</span><input class="input" type="date" id="cpDate" value="${esc(a.dueDate || '')}" style="max-width:220px"></label>`,
    actions: [{ label: 'Annuler', value: false }, { label: 'Copier', value: true, cls: 'primary' }],
    validate: (v, w) => {
      chosen = { ids: $$('input[type=checkbox]:checked', w).map(i => i.value), date: $('#cpDate', w).value };
      if (!chosen.ids.length) return toast('Cochez au moins une classe.', 'error'), false;
      return true;
    },
  });
  if (!ok) return;
  const made = [];
  for (const cid of chosen.ids) {
    const target = classes.find(c => c.id === cid);
    const sem = await ensureSemesters(target);
    const copy = {
      classId: cid,
      semesterId: sem.id,
      title: a.title,
      kind: a.kind,
      subject: a.subject || '',
      dueDate: chosen.date || a.dueDate || '',
      grid: JSON.parse(JSON.stringify(a.grid || newGrid())),
      groups: [],
      createdAt: Date.now(),
    };
    if (a.brief) {
      copy.brief = JSON.parse(JSON.stringify(a.brief));
      delete copy.brief.groupText; // les groupes de l'autre classe ne sont pas les mêmes
    }
    if ((a.docs || []).length) copy.docs = a.docs.map(d => ({ ...d, id: db.uid() }));
    made.push([target, await db.put('assignments', copy)]);
  }
  if (made.length === 1) {
    toast(`Copié dans ${made[0][0].name} ✓`, 'success');
    go('#/devoir/' + made[0][1].id);
  } else toast(`Copié dans ${made.length} classes : ${made.map(([c]) => c.name).join(', ')} ✓`, 'success');
}

// ---------------- Archives d'une classe ----------------
// Évaluations clôturées et celles des périodes terminées, rangées par période, avec une recherche.
async function archivesView(id) {
  const cls = await db.get('classes', id);
  if (!cls) return go('#/');
  const current = await ensureSemesters(cls);
  const students = (await db.by('students', 'classId', id)).sort(db.sortStudents);
  const all = (await db.by('assignments', 'classId', id)).sort((a, b) => dateOf(b) - dateOf(a) || (b.createdAt || 0) - (a.createdAt || 0));
  const archived = all.filter(a => a.closedAt || semesterOf(cls, a) !== current.id);
  const stats = {};
  for (const a of archived) {
    const copies = await db.by('copies', 'assignmentId', a.id);
    stats[a.id] = { done: copies.filter(c => c.status === 'done' && students.some(s => s.id === c.studentId)).length, sent: copies.filter(c => c.sentAt && students.some(s => s.id === c.studentId)).length };
  }
  const sems = [...cls.semesters].reverse();
  view.innerHTML = `<div class="page-wrap">
    ${crumbs([...(await chain({ cls })), { label: 'Archives' }])}
    <div class="page-head"><h1>🗄 Archives – ${esc(cls.name)}</h1><a class="btn" href="#/classe/${id}">← Évaluations en cours</a></div>
    <p class="muted">Évaluations clôturées et celles des périodes terminées. Ouvrez-en une pour revoir les notes et la grille, la copier dans une autre classe (menu ⋮) ou la rouvrir.</p>
    ${archived.length > 4 ? '<input type="search" class="input" id="arSearch" placeholder="🔍 Rechercher (titre, matière, type)…" style="margin:8px 0 4px">' : ''}
    ${
      archived.length
        ? sems
            .map(sem => {
              const list = archived.filter(a => semesterOf(cls, a) === sem.id);
              if (!list.length) return '';
              return `<section class="ar-sem"><h2>${esc(sem.name)} <small class="muted">${sem.id === current.id ? 'période en cours' : 'terminée' + (sem.closedAt ? ' le ' + fmtDate(sem.closedAt) : '')} · ${list.length}</small></h2>
              <div class="list">${list.map(a => assignmentItem(a, stats[a.id], students.length).replace('<a class="list-item"', `<a class="list-item" data-q="${esc(normalize([a.title, a.subject, kindLabel(a.kind)].join(' ')))}"`)).join('')}</div></section>`;
            })
            .join('')
        : '<p class="muted">Rien dans les archives pour l’instant. Clôturez une évaluation terminée depuis son menu ⋮.</p>'
    }</div>`;
  const q = $('#arSearch');
  if (q)
    q.oninput = () => {
      const t = normalize(q.value.trim());
      $$('[data-q]').forEach(x => (x.style.display = !t || x.dataset.q.includes(t) ? '' : 'none'));
      $$('.ar-sem').forEach(s => (s.style.display = [...s.querySelectorAll('[data-q]')].some(x => x.style.display !== 'none') ? '' : 'none'));
    };
}

// ---------------- Bibliothèque : tous les devoirs ----------------
let libFolder = 'all'; // dossier affiché (all | none | id)
async function libraryView() {
  const entries = (await db.all('library')).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.savedAt || 0) - (a.savedAt || 0));
  const folders = (await db.all('folders')).sort(db.sortByName);
  if (libFolder !== 'all' && libFolder !== 'none' && !folders.some(f => f.id === libFolder)) libFolder = 'all';
  const shown = entries.filter(e => libFolder === 'all' || (libFolder === 'none' ? !folders.some(f => f.id === e.folderId) : e.folderId === libFolder));
  // regroupées par classe (et année)
  const byClass = {};
  for (const e of shown) {
    const k = [e.className || 'Sans classe', e.year, e.schoolName].filter(Boolean).join(' · ');
    (byClass[k] = byClass[k] || []).push(e);
  }
  const folderOf = e => folders.find(f => f.id === e.folderId);
  const item = e => `<div class="list-item" data-q="${esc(normalize([e.title, e.subject, e.className, kindLabel(e.kind)].join(' ')))}">
      <button type="button" class="li-main linkish" data-view="${e.id}"><b>${esc(e.title)}</b><small>${kindLabel(e.kind)}${e.subject ? ' · ' + esc(e.subject) : ''}${e.date ? ' · ' + esc(shortDate(new Date(e.date + 'T12:00:00'))) : ''} · ${e.grid && e.grid.criteria && e.grid.criteria.length ? `grille de ${e.grid.criteria.length} critère${e.grid.criteria.length > 1 ? 's' : ''}` : 'pas de grille'}${e.brief && e.brief.text ? ' · consignes' : ''}${(e.docs || []).length ? ` · ${e.docs.length} document${e.docs.length > 1 ? 's' : ''}` : ''}${folderOf(e) ? ' · 📁 ' + esc(folderOf(e).name) : ''}</small></button>
      <div class="li-side row"><button class="btn small" data-use="${e.id}">Réutiliser</button><button class="icon-btn" data-move="${e.id}" title="Ranger dans un dossier">📁</button><button class="icon-btn" data-dellib="${e.id}" title="Supprimer de la bibliothèque">🗑</button></div></div>`;
  view.innerHTML = `<div class="page-wrap">
    ${crumbs([{ label: 'Écoles', href: '#/' }, { label: 'Tous les devoirs' }])}
    <div class="page-head"><h1>📚 Tous les devoirs</h1><button class="btn" id="addF">+ Dossier</button></div>
    <p class="muted">Les devoirs clôturés et ceux des classes supprimées, avec leurs consignes, documents et grilles, <b>sans aucune note ni donnée d’élève</b>. Ils restent ici d’une année sur l’autre, même après la suppression de la classe. « Réutiliser » les recopie dans une classe.</p>
    <div class="chips lib-folders">
      <button class="chip ${libFolder === 'all' ? 'on' : ''}" data-f="all">Tout <small>${entries.length}</small></button>
      ${folders.map(f => `<button class="chip ${libFolder === f.id ? 'on' : ''}" data-f="${f.id}">📁 ${esc(f.name)} <small>${entries.filter(e => e.folderId === f.id).length}</small></button>`).join('')}
      ${folders.length ? `<button class="chip ${libFolder === 'none' ? 'on' : ''}" data-f="none">Non rangés <small>${entries.filter(e => !folderOf(e)).length}</small></button>` : ''}
    </div>
    ${
      libFolder !== 'all' && libFolder !== 'none'
        ? `<div class="row wrap" style="margin-bottom:8px"><button class="btn small" id="renF">✎ Renommer le dossier</button><button class="btn small ghost" id="delF">🗑 Supprimer le dossier</button></div>`
        : ''
    }
    ${entries.length > 4 ? '<input type="search" class="input" id="libSearch" placeholder="🔍 Rechercher (titre, matière, classe)…" style="margin:4px 0 8px">' : ''}
    ${
      shown.length
        ? Object.entries(byClass)
            .map(([k, list]) => `<section class="lib-class"><h2>${esc(k)} <small class="muted">${list.length}</small></h2><div class="list">${list.map(item).join('')}</div></section>`)
            .join('')
        : `<p class="muted">${entries.length ? 'Aucun devoir dans ce dossier.' : 'La bibliothèque est vide. Elle se remplit quand vous clôturez une évaluation (menu ⋮ de l’évaluation) ou quand vous supprimez une classe en fin d’année.'}</p>`
    }</div>`;
  $$('[data-f]').forEach(b => (b.onclick = () => ((libFolder = b.dataset.f), libraryView())));
  $('#addF').onclick = async () => {
    const v = await form('Nouveau dossier', [{ name: 'name', label: 'Nom du dossier', required: true, placeholder: 'Ex. Marketing – 1re année' }], 'Créer');
    if (!v) return;
    const f = await db.put('folders', { name: v.name });
    libFolder = f.id;
    libraryView();
  };
  if ($('#renF'))
    $('#renF').onclick = async () => {
      const f = folders.find(x => x.id === libFolder);
      const v = await form('Renommer le dossier', [{ name: 'name', label: 'Nom', value: f.name, required: true }]);
      if (!v) return;
      f.name = v.name;
      await db.put('folders', f);
      libraryView();
    };
  if ($('#delF'))
    $('#delF').onclick = async () => {
      const f = folders.find(x => x.id === libFolder);
      if (!(await confirmBox('Supprimer le dossier', `Le dossier « ${f.name} » est supprimé. Les devoirs qu’il contient ne sont pas supprimés : ils deviennent « non rangés ».`, 'Supprimer', true))) return;
      for (const e of entries.filter(e => e.folderId === f.id)) {
        e.folderId = null;
        await db.put('library', e);
      }
      await db.del('folders', f.id);
      libFolder = 'all';
      libraryView();
    };
  const q = $('#libSearch');
  if (q)
    q.oninput = () => {
      const t = normalize(q.value.trim());
      $$('[data-q]').forEach(x => (x.style.display = !t || x.dataset.q.includes(t) ? '' : 'none'));
      $$('.lib-class').forEach(s => (s.style.display = [...s.querySelectorAll('[data-q]')].some(x => x.style.display !== 'none') ? '' : 'none'));
    };
  const entryOf = id => entries.find(e => e.id === id);
  $$('[data-view]').forEach(b => (b.onclick = () => viewLibEntry(entryOf(b.dataset.view))));
  $$('[data-use]').forEach(b => (b.onclick = () => useLibEntry(entryOf(b.dataset.use))));
  $$('[data-move]').forEach(
    b =>
      (b.onclick = async () => {
        const e = entryOf(b.dataset.move);
        if (!folders.length) return toast('Créez d’abord un dossier avec « + Dossier ».');
        const v = await form('Ranger dans un dossier', [
          { name: 'f', label: 'Dossier', type: 'select', value: e.folderId || '', options: [{ value: '', label: '(non rangé)' }, ...folders.map(f => ({ value: f.id, label: f.name }))] },
        ]);
        if (!v) return;
        e.folderId = v.f || null;
        await db.put('library', e);
        libraryView();
      })
  );
  $$('[data-dellib]').forEach(
    b =>
      (b.onclick = async () => {
        const e = entryOf(b.dataset.dellib);
        if (!(await confirmBox('Supprimer de la bibliothèque', `« ${e.title} » (${e.className || 'sans classe'}) est retiré de la bibliothèque. Les évaluations encore présentes dans les classes ne changent pas.`, 'Supprimer', true))) return;
        await db.del('library', e.id);
        libraryView();
      })
  );
}

// Aperçu d'un devoir de la bibliothèque : consignes, documents, grille
async function viewLibEntry(e) {
  const g = e.grid || { criteria: [] };
  const sections = gridSections(g);
  const r = await modal({
    title: e.title,
    wide: true,
    body: `<p class="muted">${kindLabel(e.kind)}${e.subject ? ' · ' + esc(e.subject) : ''}${e.className ? ' · ' + esc(e.className) : ''}${e.year ? ' · ' + esc(e.year) : ''}</p>
      ${e.brief && e.brief.text ? `<h3>Consignes</h3><div class="hw-text">${toHtmlSafe(e.brief.text)}</div>` : ''}
      ${(e.docs || []).length ? `<h3>Documents</h3><div class="file-chips">${e.docs.map((d, i) => `<button type="button" class="chip file-chip" data-doc="${i}">📄 ${esc(d.name)}</button>`).join('')}</div>` : ''}
      <h3>Grille ${g.mode === 'acquis' ? '(acquis / non acquis)' : g.scaleTo ? `(notation, ramenée sur ${g.scaleTo})` : '(notation)'}</h3>
      ${
        g.criteria && g.criteria.length
          ? sections
              .map(
                sec =>
                  `${sec.part ? `<h4 class="lib-part">${esc(sec.part.label)}</h4>` : ''}<ul class="lib-crits">${sec.criteria
                    .map(c => `<li>${esc(c.label)}${g.mode === 'note' ? ` <b>${fmtNum(c.max)} pt${+c.max > 1 ? 's' : ''}</b>` : ''}</li>`)
                    .join('')}</ul>`
              )
              .join('')
          : '<p class="muted">Pas de grille.</p>'
      }`,
    actions: [{ label: 'Fermer', value: null }, { label: 'Réutiliser dans une classe', value: 'use', cls: 'primary' }],
    onOpen: w =>
      $$('[data-doc]', w).forEach(
        b =>
          (b.onclick = () => {
            const d = e.docs[+b.dataset.doc];
            if (d.blob instanceof Blob) download(d.blob, d.name);
            else toast('Ce document n’est pas encore arrivé sur cet appareil (synchronisation en cours).', 'error');
          })
      ),
  });
  if (r === 'use') useLibEntry(e);
}
const toHtmlSafe = t => esc(t).replace(/\n/g, '<br>');

// Recopie un devoir de la bibliothèque dans une classe (nouvelle évaluation, sans élèves ni notes)
async function useLibEntry(e) {
  const schools = (await db.all('schools')).sort(db.sortByName);
  const classes = (await db.all('classes')).sort(db.sortByName);
  if (!classes.length) return toast('Créez d’abord une classe.', 'error');
  let chosen = null;
  const ok = await modal({
    title: `Réutiliser « ${e.title} »`,
    body: `<p class="muted small">Une nouvelle évaluation est créée avec la même grille${e.brief ? ', les mêmes consignes' : ''}${(e.docs || []).length ? ' et les mêmes documents' : ''}.</p>
      <label class="field"><span>Classe</span><select class="input" id="ulClass">${schools
        .map(sc => {
          const l = classes.filter(c => c.schoolId === sc.id);
          return l.length ? `<optgroup label="${esc(sc.name)}">${l.map(c => `<option value="${c.id}">${esc(c.name)}${c.year ? ' (' + esc(c.year) + ')' : ''}</option>`).join('')}</optgroup>` : '';
        })
        .join('')}</select></label>
      <label class="field"><span>Date</span><input class="input" type="date" id="ulDate" value="${new Date().toISOString().slice(0, 10)}" style="max-width:220px"></label>`,
    actions: [{ label: 'Annuler', value: false }, { label: 'Créer l’évaluation', value: true, cls: 'primary' }],
    validate: (v, w) => {
      chosen = { cid: $('#ulClass', w).value, date: $('#ulDate', w).value };
      return !!chosen.cid;
    },
  });
  if (!ok) return;
  const cls = classes.find(c => c.id === chosen.cid);
  const sem = await ensureSemesters(cls);
  const a = await lib.useInClass(e, cls, sem.id, chosen.date);
  toast(`« ${e.title} » ajouté à ${cls.name} ✓`, 'success');
  go('#/devoir/' + a.id);
}

async function editGroup(a, students, g) {
  const others = (a.groups || []).filter(x => x !== g);
  const taken = sid => others.find(x => x.studentIds.includes(sid));
  let v = null;
  const ok = await modal({
    title: g ? 'Modifier le groupe' : 'Nouveau groupe',
    body: `<label class="field"><span>Nom du groupe</span><input class="input" id="gname" value="${esc(g ? g.name : 'Groupe ' + (others.length + 1))}"></label>
      <label class="field"><span>Titre <small class="muted">(facultatif, ex. le nom de l’entreprise choisie)</small></span><input class="input" id="gtitle" value="${esc((g && g.title) || '')}" placeholder="Ex. Décathlon"></label>
      <div class="field"><span>Membres</span><div class="send-list">${students
        .map(s => {
          const t = taken(s.id);
          return `<label class="send-row ${t ? 'disabled' : ''}"><input type="checkbox" value="${s.id}" ${g && g.studentIds.includes(s.id) ? 'checked' : ''} ${t ? 'disabled' : ''}><span class="sr-name">${esc(studentName(s))}</span><span class="sr-status">${t ? esc(t.name) : ''}</span></label>`;
        })
        .join('')}</div></div>`,
    actions: [
      { label: 'Annuler', value: false },
      { label: 'Enregistrer', value: true, cls: 'primary' },
    ],
    validate: (x, w) => {
      v = { name: $('#gname', w).value.trim(), title: $('#gtitle', w).value.trim(), ids: $$('input[type=checkbox]:checked', w).map(i => i.value) };
      if (!v.name) return toast('Donnez un nom au groupe.', 'error'), false;
      if (!v.ids.length) return toast('Choisissez au moins un membre.', 'error'), false;
      return true;
    },
  });
  if (!ok) return;
  if (g) Object.assign(g, { name: v.name, title: v.title, studentIds: v.ids });
  else (a.groups = a.groups || []).push({ id: db.uid(), name: v.name, title: v.title, studentIds: v.ids });
  await db.put('assignments', a);
  // si le groupe était déjà évalué, on reporte sur les (nouveaux) membres
  const gid = (g || a.groups[a.groups.length - 1]).id;
  const gc = (await db.by('copies', 'assignmentId', a.id)).find(c => c.studentId === 'g_' + gid);
  if (gc) await propagateGroup(a, gc);
  router();
}

// Reporte l'évaluation d'un groupe sur la fiche de chacun de ses membres (sauf note individualisée).
async function propagateGroup(a, gc) {
  const g = (a.groups || []).find(x => 'g_' + x.id === gc.studentId);
  if (!g) return;
  const copies = await db.by('copies', 'assignmentId', a.id);
  for (const sid of g.studentIds) {
    const mc = copies.find(c => c.studentId === sid) || { assignmentId: a.id, studentId: sid };
    // note individualisée, ou membre marqué absent / non rendu : il garde sa propre fiche
    if (mc.override || mc.memberMark) continue;
    // la participation individuelle de l'élève est gardée
    const evaluation = JSON.parse(JSON.stringify(gc.evaluation || {}));
    delete evaluation._part;
    delete evaluation._bonus;
    if (mc.evaluation && mc.evaluation._part) evaluation._part = mc.evaluation._part;
    if (mc.evaluation && mc.evaluation._bonus && mc.evaluation._bonus.length) evaluation._bonus = mc.evaluation._bonus;
    Object.assign(mc, {
      evaluation,
      comment: gc.comment || '',
      status: gc.status,
      correctedAt: gc.correctedAt,
      annotations: JSON.parse(JSON.stringify(gc.annotations || {})),
      videos: (gc.videos || []).map(v => ({ ...v })),
      looseVideos: JSON.parse(JSON.stringify(gc.looseVideos || [])),
      pdf: gc.pdf || null,
      pdfRev: gc.pdf ? gc.pdfRev || null : null,
      fileName: gc.fileName || null,
      parts: JSON.parse(JSON.stringify(gc.parts || [])),
      fromGroup: g.id,
    });
    await db.put('copies', mc);
  }
}

async function getOrCreateCopy(assignmentId, studentId) {
  const list = await db.by('copies', 'assignmentId', assignmentId);
  return list.find(c => c.studentId === studentId) || { assignmentId, studentId, annotations: {}, evaluation: {}, comment: '', status: 'todo' };
}

// Ajoute un ou plusieurs documents (PDF, Word .docx, photos) à une copie.
// append = true : les pages sont ajoutées à la suite (les annotations existantes sont gardées).
// Les vidéos (dont .mov) sont jointes à la copie comme vidéos de correction, à côté du document.
async function attachPdf(copy, files, append = false) {
  files = Array.isArray(files) ? files : [files];
  const videos = files.filter(isVideoFile).map(videoRecord);
  files = files.filter(f => !isVideoFile(f));
  for (const f of files) {
    const err = checkSupported(f);
    if (err) throw new Error(err);
  }
  for (const file of videos) addLooseVideo(copy, { file });
  if (!files.length) {
    if (videos.length) await db.put('copies', copy);
    return;
  }
  const b = busy('Préparation du document…');
  try {
    const keep = append && copy.pdf instanceof Blob;
    // liste des documents (pour changer l'ordre ou en supprimer un) : ceux déjà là, puis les nouveaux
    const before = keep ? await ensureParts(copy) : [];
    const { blob, counts } = await filesToPdf(files, keep ? copy.pdf : null, b.set);
    copy.pdf = blob;
    copy.pdfRev = null; // nouveau PDF : il sera renvoyé aux autres appareils
    copy.parts = [...before, ...files.map((f, i) => ({ id: db.uid(), name: f.name, pages: counts[i] }))];
    copy.fileName = copy.parts.map(p => p.name).join(' + ');
    if (!keep) copy.annotations = {};
    copy.sentAt = null;
    await db.put('copies', copy);
  } finally {
    b.done();
  }
}

// Demande « ajouter à la suite » ou « remplacer » quand la copie a déjà un document.
async function askAppend(who) {
  return modal({
    title: 'Cet élève a déjà une copie',
    body: `<p>Que faire des nouveaux documents de ${esc(who)} ?</p>`,
    actions: [
      { label: 'Annuler', value: null },
      { label: 'Remplacer la copie', value: 'replace', cls: 'danger' },
      { label: 'Ajouter à la suite', value: 'append', cls: 'primary' },
    ],
  });
}

async function uploadFor(a, s, existing) {
  let append = false;
  if (existing && existing.pdf) {
    const r = await askAppend(studentName(s));
    if (!r) return;
    append = r === 'append';
  }
  const files = await pickFiles({ accept: ACCEPT_DOCS, multiple: true });
  if (!files.length) return;
  try {
    await attachPdf(existing || (await getOrCreateCopy(a.id, s.id)), files, append);
    toast(files.length > 1 ? `${files.length} documents ajoutés` : isVideoFile(files[0]) ? 'Vidéo ajoutée' : 'Copie importée', 'success');
    router();
  } catch (e) {
    console.error(e);
    toast(e.message, 'error');
  }
}

// Import groupé : on devine l'étudiant d'après le nom du fichier.
function guessStudent(fileName, students) {
  const n = ' ' + normalize(fileName.replace(/\.[a-z0-9]+$/i, '')).replace(/[^a-z0-9]+/g, ' ') + ' ';
  const has = w => w && n.includes(' ' + normalize(w).replace(/[^a-z0-9]+/g, ' ').trim() + ' ');
  const both = students.filter(s => has(s.lastName) && has(s.firstName));
  if (both.length === 1) return both[0];
  const last = students.filter(s => has(s.lastName));
  if (last.length === 1) return last[0];
  const first = students.filter(s => has(s.firstName));
  if (first.length === 1) return first[0];
  return null;
}

async function bulkImport(a, students, copies) {
  const files = (await pickFiles({ accept: ACCEPT_DOCS, multiple: true })).sort((x, y) => x.name.localeCompare(y.name, 'fr', { numeric: true }));
  if (!files.length) return;
  const rows = files.map(f => ({ f, s: guessStudent(f.name, students) }));
  // champ de recherche (avec suggestions) plutôt qu'une longue liste déroulante
  const names = new Map(students.map(x => [normalize(studentName(x)), x.id]));
  const pick = s => `<input class="input" type="search" list="dl-import-students" value="${s ? esc(studentName(s)) : ''}" placeholder="🔍 Élève (vide = ne pas importer)" autocomplete="off">`;
  const icon = f => (isVideoFile(f) ? '🎬' : /\.docx$/i.test(f.name) ? '📝' : /^image\//.test(f.type) ? '🖼' : '📄');
  let mapping = null,
    append = true;
  const hasExisting = copies.some(c => c.pdf);
  const ok = await modal({
    title: `Importer ${files.length} document${files.length > 1 ? 's' : ''}`,
    wide: true,
    body: `<p class="muted">Vérifiez à quel étudiant correspond chaque fichier (deviné d'après son nom). Plusieurs fichiers pour un même étudiant sont assemblés en une seule copie. Les fichiers Word et les photos sont convertis en PDF.</p>
      <div class="map-list">${rows
        .map(r => `<div class="map-row"><span class="fname">${icon(r.f)} ${esc(r.f.name)}</span>${pick(r.s)}</div>`)
        .join('')}</div>
      <datalist id="dl-import-students">${students.map(x => `<option value="${esc(studentName(x))}">`).join('')}</datalist>
      ${hasExisting ? '<label class="check"><input type="checkbox" id="append" checked> Si l’élève a déjà une copie, ajouter ces documents à la suite (sinon, la remplacer)</label>' : ''}`,
    actions: [
      { label: 'Annuler', value: false },
      { label: 'Importer', value: true, cls: 'primary' },
    ],
    validate: (v, w) => {
      const inputs = $$('.map-row input', w);
      mapping = inputs.map(i => (i.value.trim() ? names.get(normalize(i.value.trim())) || null : ''));
      const bad = inputs.find((i, k) => mapping[k] === null);
      if (bad) {
        bad.focus();
        toast(`Élève introuvable : « ${bad.value.trim()} ». Choisissez un nom dans la liste.`, 'error');
        return false;
      }
      if ($('#append', w)) append = $('#append', w).checked;
      return true;
    },
  });
  if (!ok) return;
  const byStudent = new Map();
  rows.forEach((r, i) => mapping[i] && byStudent.set(mapping[i], [...(byStudent.get(mapping[i]) || []), r.f]));
  let n = 0;
  for (const [sid, list] of byStudent) {
    const copy = copies.find(c => c.studentId === sid) || (await getOrCreateCopy(a.id, sid));
    try {
      await attachPdf(copy, list, append);
      n++;
    } catch (e) {
      console.error(e);
      toast(e.message, 'error');
    }
  }
  toast(`${n} copie${n > 1 ? 's' : ''} importée${n > 1 ? 's' : ''}`, 'success');
  router();
}

async function downloadAll(a, cls, students, copies) {
  const settings = await db.getSettings();
  const list = students.map(s => ({ s, c: copies.find(c => c.studentId === s.id) })).filter(x => x.c && x.c.status === 'done');
  const b = busy(`Préparation de ${list.length} PDF…`);
  let n = 0;
  for (const { s, c } of list) {
    b.set(`PDF ${++n} / ${list.length} : ${studentName(s)}`);
    try {
      const bytes = await buildCorrectedPdf({ copy: c, student: s, assignment: a, cls, settings });
      download(new Blob([bytes], { type: 'application/pdf' }), correctedFileName(s, a));
      await new Promise(r => setTimeout(r, 400));
    } catch (e) {
      toast(`${studentName(s)} : ${e.message}`, 'error');
    }
  }
  b.done();
}

// ---------------- Relance des élèves sans copie ----------------
// Cochés : les élèves sans aucun document (ni copie importée par le professeur, ni fichier déposé dans
// l'espace de dépôt pas encore récupéré), hors absents et hors copies déjà notées. Le professeur relit la liste et le message.
async function remindMissing(a, cls, students, copyOf) {
  const st = await db.getSettings();
  if (!st.googleClientId) return toast('Reliez d’abord votre Gmail dédié dans les Réglages.', 'error');
  let deposited = new Set();
  let depotNote = '';
  if (a.depot && sched.hasRelay(st)) {
    const b = busy('Vérification des dépôts…');
    try {
      deposited = await depot.depositedIds(a, st);
    } catch (e) {
      console.warn(e);
      depotNote = ' <span class="warn">(espace de dépôt injoignable : les dépôts pas encore récupérés n’ont pas pu être vérifiés)</span>';
    } finally {
      b.done();
    }
  }
  const notes = {};
  const missing = new Set();
  for (const s of students) {
    const c = copyOf(s.id);
    const mk = c && c.evaluation && c.evaluation._mark;
    if (mk === 'absent') notes[s.id] = '🚫 absent';
    else if (c && c.pdf) notes[s.id] = 'copie reçue';
    else if (deposited.has(s.id)) notes[s.id] = 'fichier déposé (pas encore récupéré)';
    else if (c && c.status === 'done' && mk !== 'missing') notes[s.id] = 'déjà évalué';
    else {
      notes[s.id] = '📭 aucun document';
      missing.add(s.id);
    }
  }
  if (!missing.size) return toast('Tous les élèves ont un document pour ce devoir ✓', 'success');
  const withMail = students.filter(s => missing.has(s.id) && s.email).length;
  const due = a.dueDate ? new Date(a.dueDate + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  const open = depot.hasDepot(a);
  distributeDialog(cls, students, () => router(), {
    title: `Relancer les élèves sans copie – ${a.title}`,
    intro: `<b>${missing.size} élève${missing.size > 1 ? 's' : ''}</b> n’${missing.size > 1 ? 'ont' : 'a'} encore aucun document pour ce devoir${withMail < missing.size ? ` (dont ${missing.size - withMail} sans adresse e-mail)` : ''} : ${missing.size > 1 ? 'ils sont cochés' : 'il est coché'}. Vérifiez la liste et le message avant d’envoyer.${depotNote}`,
    subject: `Relance : ${a.title}`,
    body: `Bonjour,\n\nJe n’ai pas encore reçu votre travail « ${a.title} »${due ? `, à rendre pour le ${due}` : ''}. Merci de me le rendre au plus vite${open ? ', en le déposant sur votre page de dépôt personnelle (lien reçu dans le mail du devoir)' : ''}.\n\nSi vous l’avez déjà rendu, ne tenez pas compte de ce message.`,
    checked: missing,
    notes,
  });
}

// ---------------- Envoi des corrections par Gmail ----------------
async function sendDialog(a, cls, students, copies) {
  const settings = await db.getSettings();
  if (!settings.googleClientId) {
    const r = await modal({
      title: 'Configurer Gmail',
      body: `<p>Pour envoyer les mails, il faut d'abord relier votre compte Gmail dédié (à faire une seule fois).</p><p>Allez dans <b>Réglages</b> et suivez le guide « Connexion Gmail ».</p>`,
      actions: [
        { label: 'Plus tard', value: false },
        { label: 'Aller aux réglages', value: true, cls: 'primary' },
      ],
    });
    if (r) go('#/reglages');
    return;
  }
  gmail.loadGis().catch(e => toast(e.message, 'error'));
  const relay = sched.hasRelay(settings);
  const rows = students.map(s => ({ s, c: copies.find(c => c.studentId === s.id) }));
  const notDone = rows.filter(r => !r.c || r.c.status !== 'done');
  const pad = n => String(n).padStart(2, '0');
  const toLocalInput = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(18, 0, 0, 0);
  const statusOf = (s, c) => {
    if (!s.email) return 'pas d’e-mail';
    if (!c || c.status !== 'done') return 'non corrigée';
    if (c.evaluation && c.evaluation._mark === 'absent' && !c.sentAt) return 'absent (non coché)';
    if (c.sentAt) return `déjà envoyée le ${fmtDate(c.sentAt)}`;
    if (c.scheduledAt) return c.scheduleError ? `programmation en échec : ${c.scheduleError}` : `⏰ programmée : ${sched.fmtDateTime(c.scheduledAt)}`;
    return '';
  };
  const body = `
    ${notDone.length ? `<div class="banner warn">${notDone.length} copie${notDone.length > 1 ? 's ne sont' : ' n’est'} pas encore corrigée${notDone.length > 1 ? 's' : ''} : ${notDone.map(r => esc(studentName(r.s))).join(', ')}.</div>` : `<div class="banner success">Toute la classe est corrigée.</div>`}
    <p class="muted">Chaque étudiant coché recevra un e-mail avec sa copie corrigée en PDF (annotations + fiche d’évaluation) et votre commentaire.</p>
    <div class="send-list">${rows
      .map(({ s, c }) => {
        const can = c && c.status === 'done' && s.email;
        const planned = can && !c.sentAt && c.scheduledAt;
        const absent = c && c.evaluation && c.evaluation._mark === 'absent';
        return `<label class="send-row ${can ? '' : 'disabled'}"><input type="checkbox" data-s="${s.id}" ${can && !c.sentAt && !c.scheduledAt && !absent ? 'checked' : ''} ${can ? '' : 'disabled'}>
          <span class="sr-name">${esc(studentName(s))}<small>${esc(s.email || '')}</small></span><span class="sr-status" data-st="${s.id}">${esc(statusOf(s, c))}${planned ? ` <button type="button" class="linkbtn" data-unsched="${s.id}">annuler</button>` : ''}</span></label>`;
      })
      .join('')}</div>
    <div class="sched-box">
      <label class="check"><input type="checkbox" id="schedOn"> ⏰ Programmer l’envoi pour plus tard</label>
      <div id="schedFields" hidden>
        <input class="input" type="datetime-local" id="schedAt" value="${toLocalInput(tomorrow)}">
        <p class="muted small">${
          relay
            ? 'Les mails partiront de votre Gmail à l’heure prévue (à 5 minutes près), même si la tablette est éteinte. Les PDF sont préparés maintenant : si vous modifiez une copie ensuite, reprogrammez-la.'
            : 'Sans relais, les mails partent seulement si IziNote est ouvert à l’heure prévue, et Google peut redemander de se connecter.'
        }</p>
        ${relay ? '' : `<div class="banner warn">Pour que les envois programmés partent <b>tout seuls</b>, sans vous connecter et même tablette éteinte, installez une fois le relais gratuit (5 minutes). <a href="#/reglages" id="goRelay">Installer le relais</a></div>`}
      </div>
    </div>
    <details class="preview"><summary>Aperçu du message</summary><pre id="prev"></pre></details>`;

  await modal({
    title: `Envoyer les corrections – ${a.title}`,
    wide: true,
    body,
    actions: [{ label: 'Fermer', value: null }, { label: 'Envoyer', value: 'send', cls: 'primary' }],
    onOpen: (w, close) => {
      const first = rows.find(r => r.c && r.c.status === 'done') || rows[0];
      if (first) {
        const v = sched.mailVars(a, cls, first.s, first.c, settings);
        $('#prev', w).textContent = `À : ${first.s.email || '?'}\nObjet : ${gmail.fillTemplate(settings.mailSubject, v)}\n\n${gmail.fillTemplate(settings.mailBody, v)}\n\n📎 ${correctedFileName(first.s, a)}`;
      }
      const sendBtn = $('.modal-actions .primary', w);
      if ($('#goRelay', w)) $('#goRelay', w).onclick = () => close(null);
      const schedOn = $('#schedOn', w);
      schedOn.onchange = () => {
        $('#schedFields', w).hidden = !schedOn.checked;
        sendBtn.textContent = schedOn.checked ? 'Programmer' : 'Envoyer';
      };
      const setStatus = (sid, text, cls = '') => {
        const st = $(`[data-st="${sid}"]`, w);
        st.textContent = text;
        st.className = 'sr-status ' + cls;
      };
      w.addEventListener('click', async e => {
        const b = e.target.closest('[data-unsched]');
        if (!b) return;
        e.preventDefault();
        const sid = b.dataset.unsched;
        const { c } = rows.find(r => r.s.id === sid);
        try {
          if (c.scheduledVia === 'relay') await sched.relayCancel(await db.getSettings(), [c.id]);
          sched.clearSchedule(c);
          await db.put('copies', c);
          setStatus(sid, 'programmation annulée');
        } catch (err) {
          toast(err.message, 'error');
        }
      });
      sendBtn.onclick = async () => {
        const ids = $$('input[data-s]:checked', w).map(i => i.dataset.s);
        if (!ids.length) return toast('Aucun étudiant sélectionné.', 'error');
        const later = schedOn.checked;
        let when = 0;
        if (later) {
          when = new Date($('#schedAt', w).value).getTime();
          if (!when || isNaN(when)) return toast('Choisissez une date et une heure.', 'error');
          if (when < Date.now() + 60000) return toast('Choisissez un moment dans le futur.', 'error');
        }
        sendBtn.disabled = true;
        if (!later) {
          try {
            // dans le clic : la fenêtre Google peut s'ouvrir (Drive : vidéos de correction)
            await gmail.authorize(settings.googleClientId, { scope: DRIVE_FILE });
          } catch (e) {
            sendBtn.disabled = false;
            return toast(e.message, 'error');
          }
          // l'envoi continue en arrière-plan, avec une pastille de progression en haut à droite
          close(null);
          const pill = progressPill('Envoi', ids.length);
          for (const sid of ids) {
            const { s, c } = rows.find(r => r.s.id === sid);
            try {
              await sched.sendNow(a, cls, s, c, settings);
              pill.ok();
            } catch (e) {
              console.error(e);
              pill.fail(studentName(s), e.message);
            }
            if (/^#\/devoir\//.test(location.hash) && !document.querySelector('.modal-wrap')) router();
          }
          pill.done(`Corrections envoyées – ${a.title}`);
          return;
        }
        let ok = 0;
        for (const sid of ids) {
          const { s, c } = rows.find(r => r.s.id === sid);
          setStatus(sid, 'programmation…', 'busy');
          try {
            {
              if (relay) await sched.relaySchedule(settings, c, await sched.prepareMail(a, cls, s, c, settings), when);
              else if (c.scheduledVia === 'relay') await sched.relayCancel(settings, [c.id]).catch(() => {});
              sched.clearSchedule(c);
              c.scheduledAt = when;
              c.scheduledVia = relay ? 'relay' : 'local';
              await db.put('copies', c);
              setStatus(sid, `⏰ programmée : ${sched.fmtDateTime(when)}`, 'ok');
            }
            $(`input[data-s="${sid}"]`, w).checked = false;
            ok++;
          } catch (e) {
            console.error(e);
            setStatus(sid, '✗ ' + e.message, 'err');
          }
        }
        sendBtn.disabled = false;
        const n = ids.length;
        if (later && !relay) toast('Astuce : installez le relais d’envoi programmé (Réglages) pour que ces mails partent tout seuls, sans vous reconnecter.');
        if (later) toast(`${ok}/${n} envoi${n > 1 ? 's' : ''} programmé${ok > 1 ? 's' : ''} pour ${sched.fmtDateTime(when)}`, ok === n ? 'success' : 'error');
        else toast(`${ok}/${n} mail${n > 1 ? 's' : ''} envoyé${ok > 1 ? 's' : ''}`, ok === n ? 'success' : 'error');
      };
    },
  });
  router();
}

// ---------------- Correction d'une copie ----------------
async function correctView(assignmentId, studentId) {
  const a = await db.get('assignments', assignmentId);
  if (!a) return go('#/');
  const isGroupCopy = studentId.startsWith('g_');
  const group = isGroupCopy ? (a.groups || []).find(g => 'g_' + g.id === studentId) : null;
  const s = isGroupCopy ? group && { id: studentId, firstName: '👥 ' + group.name + (group.title ? ' · ' + group.title : ''), lastName: '', isGroup: true } : await db.get('students', studentId);
  if (!s) return go('#/devoir/' + assignmentId);
  const cls = await db.get('classes', a.classId);
  const students = (await db.by('students', 'classId', a.classId)).sort(db.sortStudents);
  // copie de groupe : noms des membres affichés en haut de la page
  if (isGroupCopy) s.memberNames = membersOf(group.studentIds, students).map(studentName);
  const copy = await getOrCreateCopy(assignmentId, studentId);
  const settings = await db.getSettings();
  document.body.classList.add('fullscreen');
  // copie de groupe : sert à savoir si un membre a été individualisé
  const memberGroup = !isGroupCopy && (a.groups || []).find(g => g.studentIds.includes(studentId));
  const groupCopy = memberGroup ? await getOrCreateCopy(assignmentId, 'g_' + memberGroup.id) : null;
  // la participation individuelle (_part) ne rend pas la note « individualisée »
  const sig = c => JSON.stringify([{ ...(c.evaluation || {}), _part: undefined, _bonus: undefined }, c.comment || '', c.status || 'todo']);
  // copie de groupe : points de participation de chaque membre
  const members = [];
  if (isGroupCopy) {
    const copies = await db.by('copies', 'assignmentId', assignmentId);
    for (const st of membersOf(group.studentIds, students)) {
      const sid = st.id;
      const mc = copies.find(c => c.studentId === sid);
      const ev = (mc && mc.evaluation) || {};
      members.push({ id: sid, name: studentName(st), first: st.firstName || studentName(st), part: +ev._part || 0, bonus: [...(ev._bonus || [])], comment: (mc && mc.individualComment) || '', override: !!(mc && mc.override), mark: (mc && mc.memberMark) || null });
    }
  }
  const initialSig = sig(copy);
  const ctx = {
    copy,
    student: s,
    assignment: a,
    cls,
    settings,
    kind: a.kind || 'devoir',
    members,
    groupMember: !!memberGroup,
    // bonus, participation et commentaire individuel d'un membre du groupe
    updateMember: async m => {
      const mc = await getOrCreateCopy(assignmentId, m.id);
      mc.evaluation = mc.evaluation || {};
      if (m.part) mc.evaluation._part = m.part;
      else delete mc.evaluation._part;
      if (m.bonus.length) mc.evaluation._bonus = [...m.bonus];
      else delete mc.evaluation._bonus;
      mc.individualComment = m.comment || '';
      const wasMarked = !!mc.memberMark;
      if (m.mark) {
        // membre absent ou n'ayant pas rendu : sa fiche ne reçoit pas la note du groupe
        mc.memberMark = m.mark;
        mc.evaluation = { _mark: m.mark };
        mc.status = 'done';
        mc.correctedAt = Date.now();
      } else if (wasMarked) {
        delete mc.memberMark;
        delete mc.evaluation._mark;
        mc.status = 'todo';
      }
      await db.put('copies', mc);
      // marque retirée : la fiche reprend l'évaluation du groupe
      if (wasMarked && !m.mark && copy.id) await propagateGroup(a, copy);
    },
    // fiche d'un membre du groupe marquée absent / non rendu depuis sa propre page
    setMemberMark: k => {
      if (k) copy.memberMark = k;
      else delete copy.memberMark;
    },
    order: isGroupCopy ? (a.groups || []).map(g => 'g_' + g.id) : students.map(x => x.id),
    exit: () => go('#/devoir/' + assignmentId),
    goto: sid => go(`#/corriger/${assignmentId}/${sid}`),
    editGrid: () => go('#/grille/devoir/' + assignmentId),
    save: async c => {
      // on n'enregistre une copie vide (sans PDF ni saisie) que si quelque chose a été fait
      const touched = c.pdf || c.comment || Object.keys(c.evaluation || {}).length || c.status === 'done' || c.id;
      if (!touched) return;
      if (memberGroup && groupCopy && groupCopy.id && sig(c) !== initialSig) c.override = sig(c) !== sig(groupCopy);
      await db.put('copies', c);
      if (isGroupCopy) await propagateGroup(a, c);
    },
    reload: () => router(),
    importPdf: async (append = false) => {
      const files = await pickFiles({ accept: ACCEPT_DOCS, multiple: true });
      if (!files.length) return;
      try {
        await attachPdf(copy, files, append);
        router();
      } catch (e) {
        console.error(e);
        toast(e.message, 'error');
      }
    },
    saveSettings: st => db.saveSettings(st),
    onDone: async () => {
      const copies = await db.by('copies', 'assignmentId', assignmentId);
      const allDone = students.every(x => copies.some(c => c.studentId === x.id && c.status === 'done'));
      if (allDone) {
        const r = await modal({
          title: 'Toute la classe est corrigée 🎉',
          body: `<p>Toutes les copies de « ${esc(a.title)} » sont corrigées. Voulez-vous envoyer les corrections aux étudiants maintenant ?</p>`,
          actions: [
            { label: 'Plus tard', value: false },
            { label: 'Envoyer les corrections', value: true, cls: 'primary' },
          ],
        });
        if (r) {
          go('#/devoir/' + assignmentId);
          setTimeout(() => $('#send') && $('#send').click(), 400);
        }
      }
    },
  };
  view.innerHTML = '';
  cleanup = await mountEditor(view, ctx);
}

// ---------------- Correction libre (hors note) ----------------
// Un document corrigé pour un élève sans être rattaché à une évaluation : rangé avec ses copies
// (sans assignmentId), il n'apparaît dans aucune évaluation, aucune moyenne ni aucun export de notes.
async function addFreeCorrection(s) {
  const v = await form('Corriger un document (hors note)', [
    { name: 'title', label: 'Titre', required: true, placeholder: 'Ex. Brouillon de rapport, exercice d’entraînement' },
    { name: 'date', label: 'Date', type: 'date', value: new Date().toISOString().slice(0, 10) },
  ], 'Choisir le document');
  if (!v) return;
  const files = await pickFiles({ accept: ACCEPT_DOCS, multiple: true });
  if (!files.length) return;
  const copy = { studentId: s.id, free: true, title: v.title, date: v.date, annotations: {}, evaluation: {}, comment: '', status: 'todo', createdAt: Date.now() };
  try {
    await attachPdf(copy, files);
    go('#/libre/' + copy.id);
  } catch (e) {
    console.error(e);
    toast(e.message, 'error');
  }
}

async function freeView(copyId) {
  const copy = await db.get('copies', copyId);
  if (!copy || !copy.free) return go('#/');
  const s = await db.get('students', copy.studentId);
  if (!s) return go('#/');
  const cls = await db.get('classes', s.classId);
  const settings = await db.getSettings();
  // évaluation « fictive » sans grille : on réutilise l'écran de correction et l'export PDF
  const a = { id: 'libre', title: copy.title || 'Document', kind: 'libre', free: true, grid: null, classId: s.classId };
  document.body.classList.add('fullscreen');
  const ctx = {
    copy,
    student: s,
    assignment: a,
    cls,
    settings,
    kind: 'libre',
    free: true,
    members: [],
    order: [s.id],
    exit: () => go('#/etudiant/' + s.id),
    goto: () => {},
    editGrid: () => {},
    save: c => db.put('copies', c),
    reload: () => router(),
    importPdf: async (append = false) => {
      const files = await pickFiles({ accept: ACCEPT_DOCS, multiple: true });
      if (!files.length) return;
      try {
        await attachPdf(copy, files, append);
        router();
      } catch (e) {
        console.error(e);
        toast(e.message, 'error');
      }
    },
    saveSettings: st => db.saveSettings(st),
    sendMail: async c => {
      if (!s.email) return toast(`${studentName(s)} n’a pas d’adresse e-mail.`, 'error');
      const st = await db.getSettings();
      if (!st.googleClientId) return toast('Reliez d’abord votre Gmail dédié (Réglages › Connexion Gmail).', 'error');
      if (c.sentAt && !(await confirmBox('Déjà envoyée', `Cette correction a déjà été envoyée le ${fmtDate(c.sentAt)}. L’envoyer de nouveau ?`, 'Renvoyer'))) return;
      try {
        await gmail.authorize(st.googleClientId, { scope: DRIVE_FILE });
        const b = busy(listVideos(c).some(x => x.file && !x.url) ? 'Envoi de la vidéo dans votre Google Drive, puis du mail…' : 'Envoi du mail…');
        try {
          await sched.sendNow(a, cls, s, c, st);
        } finally {
          b.done();
        }
        toast(`Correction envoyée à ${studentName(s)}`, 'success');
      } catch (e) {
        console.error(e);
        toast(e.message, 'error');
      }
    },
  };
  gmail.loadGis().catch(() => {});
  view.innerHTML = '';
  cleanup = await mountEditor(view, ctx);
}

// ---------------- Grilles d'évaluation ----------------
async function gridView(kind, id) {
  let owner, grid, title, back;
  if (kind === 'devoir') {
    owner = await db.get('assignments', id);
    if (!owner) return go('#/');
    grid = owner.grid ? JSON.parse(JSON.stringify(owner.grid)) : newGrid();
    title = `Grille – ${owner.title}`;
    back = '#/devoir/' + id;
  } else {
    owner = id === 'new' ? { name: '', grid: newGrid() } : await db.get('grids', id);
    if (!owner) return go('#/grilles');
    grid = JSON.parse(JSON.stringify(owner.grid));
    title = id === 'new' ? 'Nouvelle grille modèle' : 'Grille modèle';
    back = '#/grilles';
  }
  grid.levels = grid.levels && grid.levels.length ? grid.levels : [...DEFAULT_LEVELS];
  const allSubjects = [...new Set([...(await db.all('grids')).map(g => g.subject), ...(await db.all('assignments')).map(x => x.subject)].filter(Boolean))].sort((x, y) => x.localeCompare(y, 'fr'));
  let crumbsHtml = '';
  if (kind === 'devoir') {
    const cls = await db.get('classes', owner.classId);
    crumbsHtml = crumbs([...(await chain({ cls })), { label: owner.title, href: back }, { label: 'Grille' }]);
  } else crumbsHtml = crumbs([{ label: 'Mes grilles', href: '#/grilles' }, { label: owner.name || 'Nouvelle' }]);

  grid.parts = grid.parts || [];
  if (grid.levelScale === true) grid.levelScale = LEVEL_SCALE.map(l => ({ ...l }));
  const descOpen = new Set();
  // une ligne de critère (i : sa place dans grid.criteria), avec ses indicateurs (« ce que je vérifie ») en dessous
  const critRow = (c, i, first) => `<div class="crit-block"><div class="crit-edit">
          <input class="input" data-label="${i}" value="${esc(c.label)}" placeholder="${grid.mode === 'note' ? 'Ex. 1.1 Qualité de la rédaction' : 'Ex. Savoir argumenter'}">
          ${critMode(grid, c) === 'note' ? `<input class="input num" data-max="${i}" inputmode="decimal" value="${fmtNum(c.max)}" title="Points"> <span class="muted">pts</span>` : ''}
          <button class="icon-btn ${c.desc ? 'on' : ''}" data-desc="${i}" title="Indicateurs : ce que je vérifie (facultatif)">📝</button>
          <button class="icon-btn" data-up="${i}" ${first ? 'disabled' : ''} title="Monter">↑</button>
          <button class="icon-btn" data-del="${i}" title="Supprimer">✕</button></div>
          ${c.desc || descOpen.has(c.id) ? `<textarea class="input crit-desc-edit" data-dtext="${i}" rows="${Math.min(8, Math.max(2, (c.desc || '').split('\n').length))}" placeholder="Ce que je vérifie (facultatif) : un indicateur par ligne">${esc(c.desc || '')}</textarea>` : ''}</div>`;
  // éditeurs de petites listes (libellé + ✕)
  const listRows = (arr, key, ph) => (arr || []).map((x, i) => `<div class="crit-edit"><input class="input" data-${key}="${i}" value="${esc(x.label)}" placeholder="${ph}"><button class="icon-btn" data-${key}del="${i}" title="Supprimer">✕</button></div>`).join('');
  const critOpts = sel => grid.criteria.filter(c => c.label.trim()).map(c => `<option value="${c.id}" ${c.id === sel ? 'selected' : ''}>${esc(critName(c).replace(/[«»]/g, '').trim())}</option>`).join('');
  const checksText = () => (grid.checks || []).map(x => (x.head ? '## ' : '') + x.label).join('\n');
  const critsEditor = () =>
    gridSections(grid)
      .map(sec => {
        const rows = sec.criteria.map((c, k) => critRow(c, grid.criteria.indexOf(c), !k)).join('');
        if (!sec.part) return rows;
        const pi = grid.parts.indexOf(sec.part);
        const pts = sec.criteria.reduce((t, c) => t + (+c.max || 0), 0);
        const pm = partMode(grid, sec.part);
        return `<div class="part-edit ${pm === 'acquis' ? 'part-acq' : ''}">
          <div class="crit-edit part-head"><input class="input" data-plabel="${pi}" value="${esc(sec.part.label)}" placeholder="Ex. Partie 1 : Présentation de l’entreprise">
            ${pm === 'note' ? `<span class="muted small nowrap">${fmtNum(pts)} pts</span>` : ''}
            <select class="input part-mode" data-pmode="${pi}" title="Cette partie est-elle notée ou en validation d’acquis ?"><option value="note" ${pm === 'note' ? 'selected' : ''}>Notée (points)</option><option value="acquis" ${pm === 'acquis' ? 'selected' : ''}>Acquis / non acquis</option></select>
            <button class="icon-btn" data-pup="${pi}" ${pi ? '' : 'disabled'} title="Monter la partie">↑</button>
            <button class="icon-btn" data-pdel="${pi}" title="Supprimer la partie (ses critères sont gardés)">✕</button></div>
          ${rows || '<p class="muted small">Aucun critère dans cette partie.</p>'}
          <button class="btn small" data-addin="${sec.part.id}">+ ${pm === 'note' ? 'Critère' : 'Compétence'} dans cette partie</button></div>`;
      })
      .join('');
  const render = () => {
    view.innerHTML = `<div class="page-wrap narrow">
      ${crumbsHtml}
      <div class="page-head"><h1>${esc(title)}</h1></div>
      ${kind === 'modele' ? `<label class="field"><span>Nom de la grille</span><input class="input" id="gname" value="${esc(owner.name)}" placeholder="Ex. Grille exposé oral"></label>` : ''}
      <label class="field"><span>Matière</span><input class="input" id="gsubject" list="dl-subj" value="${esc(owner.subject || '')}" placeholder="Ex. Mathématiques"><datalist id="dl-subj">${allSubjects.map(x => `<option value="${esc(x)}">`).join('')}</datalist></label>
      <div class="import-box"><div><b>📷 Votre grille existe déjà sur papier ou en PDF ?</b><p class="muted small">IziNote la lit et remplit les critères pour vous (vous vérifiez ensuite).</p></div>
        <div class="row wrap"><button class="btn" id="impGrid">Importer un PDF ou une photo</button><button class="btn ghost" id="camGrid">📸 Photographier</button></div></div>
      <div class="seg">
        <button class="${grid.mode === 'note' ? 'on' : ''}" data-mode="note">Notation (points)</button>
        <button class="${grid.mode === 'acquis' ? 'on' : ''}" data-mode="acquis">Acquis / non acquis</button>
      </div>
      ${
        grid.mode === 'note'
          ? `<label class="field inline"><span>Ramener la note sur</span><input class="input num" id="scale" inputmode="numeric" value="${grid.scaleTo ?? ''}" placeholder="(non)"><small class="muted">Laissez vide pour garder le total des points.</small></label>
      <label class="check"><input type="checkbox" id="lvlScale" ${grid.levelScale ? 'checked' : ''}> Échelle de niveaux pour chaque critère${grid.levelScale ? '' : ' (ex. Abs · Ins · AB · B · TB, ou NE · NM · MP · BM · EM)'}</label>
      ${
        grid.levelScale
          ? `<div class="scale-edit"><p class="muted small">En évaluant, touchez un niveau : la note du critère se remplit avec ce pourcentage des points, vous pouvez l’ajuster. Le niveau est repris sur la fiche et dans le mail.</p>
        <div class="scale-cols muted small"><span>Sigle</span><span>Niveau</span><span>% des points</span></div>
        ${grid.levelScale
          .map(
            (l, i) => `<div class="crit-edit scale-row"><input class="input short" data-slab="${i}" value="${esc(l.label)}" placeholder="Ex. BM"><input class="input" data-stit="${i}" value="${esc(l.title)}" placeholder="Ex. Bonne maîtrise"><input class="input num" data-spct="${i}" inputmode="decimal" value="${fmtNum(Math.round(l.pct * 1000) / 10)}" title="Pourcentage des points"><span class="muted">%</span><button class="icon-btn" data-sdel="${i}" ${grid.levelScale.length <= 2 ? 'disabled' : ''} title="Supprimer">✕</button></div>`
          )
          .join('')}
        <div class="row wrap"><button class="btn small" id="addSl">+ Niveau</button><button class="btn small ghost" data-spreset="std">Abs · Ins · AB · B · TB</button><button class="btn small ghost" data-spreset="e6">NE · NM · MP · BM · EM (E6 : 0, 15, 45, 75, 100 %)</button></div></div>`
          : ''
      }`
          : ''
      }
      ${
        grid.mode === 'acquis' || (grid.parts || []).some(p => partMode(grid, p) === 'acquis')
          ? `<div class="field"><span>Niveaux ${grid.mode === 'note' ? 'des parties en acquis / non acquis ' : ''}(du plus faible au plus fort)</span><div id="levels">${grid.levels
              .map((l, i) => `<div class="crit-edit"><input class="input" data-lvl="${i}" value="${esc(l)}"><button class="icon-btn" data-dellvl="${i}" ${grid.levels.length <= 2 ? 'disabled' : ''}>✕</button></div>`)
              .join('')}</div><button class="btn small" id="addLvl">+ Niveau</button></div>`
          : ''
      }
      <h2>${grid.mode === 'note' ? 'Critères' : 'Compétences évaluées'}</h2>
      <p class="muted small">Pour une grille en plusieurs parties (ex. « Partie 1 : Présentation de l’entreprise »), ajoutez une partie puis ses critères${grid.mode === 'note' ? ' : le sous-total de chaque partie est calculé' : ''}. Chaque partie peut être <b>notée (points)</b> ou en <b>acquis / non acquis</b> (choix à droite de son titre), quel que soit le choix du haut.</p>
      <p class="muted small">📝 ajoute sous un critère ce que vous vérifiez (indicateurs observables) : vous les voyez en corrigeant. Pour une longue grille, « ✍ Saisir en texte » permet de tout taper ou coller d’un coup.</p>
      <div id="crits">${critsEditor()}</div>
      <div class="row wrap"><button class="btn" id="addC">+ ${grid.mode === 'note' ? 'Critère' : 'Compétence'}${(grid.parts || []).length ? ' sans partie' : ''}</button><button class="btn" id="addP">+ Partie</button><button class="btn ghost" id="txtGrid">✍ Saisir en texte</button></div>
      ${isScored(grid) ? `<p class="muted">Total : ${fmtNum(grid.criteria.reduce((t, c) => t + critPts(grid, c), 0))} points · ${grid.criteria.filter(c => critMode(grid, c) === 'note').length} critère${grid.criteria.filter(c => critMode(grid, c) === 'note').length > 1 ? 's' : ''} notés${grid.criteria.some(c => critMode(grid, c) === 'acquis') ? ` · ${grid.criteria.filter(c => critMode(grid, c) === 'acquis').length} en acquis / non acquis` : ''}</p>` : ''}
      ${
        grid.mode === 'note'
          ? `<h2>Note finale</h2>
      <label class="field inline"><span>Arrondir la note finale</span><select class="input" id="round">${[['', 'Non (au centième)'], ['0.25', 'Au quart de point'], ['0.5', 'Au demi-point'], ['1', 'Au point']]
        .map(([v, t]) => `<option value="${v}" ${String(grid.round || '') === v ? 'selected' : ''}>${t}</option>`)
        .join('')}</select></label>
      <h3>Niveau global <small>(facultatif)</small></h3>
      <p class="muted small">Affiché à côté de la note : le dernier niveau dont le seuil est atteint (note sur ${fmtNum(grid.scaleTo || grid.criteria.reduce((t, c) => t + critPts(grid, c), 0) || 20)}).</p>
      <div id="bands">${(grid.bands || [])
        .map(
          (b, i) => `<div class="crit-edit"><span class="muted small nowrap">À partir de</span><input class="input num" data-bfrom="${i}" inputmode="decimal" value="${fmtNum(b.from)}"><input class="input" data-bandl="${i}" value="${esc(b.label)}" placeholder="Ex. Bonne maîtrise"><button class="icon-btn" data-banddel="${i}" title="Supprimer">✕</button></div>`
        )
        .join('')}</div>
      <div class="row wrap"><button class="btn small" id="addBand">+ Seuil</button>${(grid.bands || []).length ? '' : '<button class="btn small ghost" id="fasup">Seuils 0 · 6 · 12 · 16 (NM, MP, BM, EM)</button>'}</div>
      <h3>Sous-notes <small>(facultatif)</small></h3>
      <p class="muted small">Le total d’une suite de critères ramené sur une autre échelle, affiché avec la note. Ex. report vers la grille officielle : « Développer les performances… », critères 2.1 à 7.2, sur 20.</p>
      <div id="reports">${(grid.reports || [])
        .map(
          (rp, i) => `<div class="report-edit"><div class="crit-edit"><input class="input" data-rlabel="${i}" value="${esc(rp.label)}" placeholder="Ex. Développer les performances de l’espace commercial"><button class="icon-btn" data-rdel="${i}" title="Supprimer">✕</button></div>
          <div class="crit-edit"><span class="muted small">Critères</span><select class="input" data-rfrom="${i}">${critOpts(rp.from)}</select><span class="muted small">à</span><select class="input" data-rto="${i}">${critOpts(rp.to)}</select><span class="muted small">sur</span><input class="input num" data-rsc="${i}" inputmode="decimal" value="${rp.scaleTo ?? ''}" placeholder="pts"></div></div>`
        )
        .join('')}</div>
      <button class="btn small" id="addR" ${grid.criteria.some(c => c.label.trim()) ? '' : 'disabled'}>+ Sous-note</button>`
          : ''
      }
      ${
        grid.mode === 'note'
          ? `<h2>Malus <small>(facultatif)</small></h2>
      <p class="muted small">Points retirés de la note finale${grid.scaleTo ? ' (sur ' + grid.scaleTo + ')' : ''} quand vous cochez le malus en corrigeant. Ex. « Excès d'IA » − 1, « Retard » − 2.</p>
      <div id="maluses">${(grid.maluses || [])
        .map(
          (m, i) => `<div class="crit-edit">
          <input class="input" data-mlabel="${i}" value="${esc(m.label)}" placeholder="Ex. Excès d'IA">
          <span class="muted">−</span><input class="input num" data-mpts="${i}" inputmode="decimal" value="${fmtNum(m.pts)}" title="Points retirés"> <span class="muted">pt${+m.pts > 1 ? 's' : ''}</span>
          <button class="icon-btn" data-mdel="${i}" title="Supprimer">✕</button></div>`
        )
        .join('')}</div>
      <button class="btn" id="addM">+ Malus</button>
      <h2>Bonus <small>(facultatif)</small></h2>
      <p class="muted small">Points ajoutés à la note finale quand vous cochez le bonus, pour un élève ou pour chaque membre d'un groupe. Ex. « Participation active » + 1.</p>
      <div id="bonuses">${(grid.bonuses || [])
        .map(
          (m, i) => `<div class="crit-edit">
          <input class="input" data-blabel="${i}" value="${esc(m.label)}" placeholder="Ex. Participation active">
          <span class="muted">+</span><input class="input num" data-bpts="${i}" inputmode="decimal" value="${fmtNum(m.pts)}" title="Points ajoutés"> <span class="muted">pt${+m.pts > 1 ? 's' : ''}</span>
          <button class="icon-btn" data-bdel="${i}" title="Supprimer">✕</button></div>`
        )
        .join('')}</div>
      <button class="btn" id="addB">+ Bonus</button>`
          : ''
      }
      <h2>Sur chaque copie <small>(facultatif)</small></h2>
      <h3>Informations à remplir</h3>
      <p class="muted small">Des cases à remplir en corrigeant, reprises en haut de la fiche. Ex. « Entreprise / UC », « Titre de l’activité ». Le nom de l’élève, la date et votre nom y sont déjà.</p>
      <div id="fields">${listRows(grid.fields, 'fl', 'Ex. Entreprise / UC')}</div>
      <button class="btn small" id="addF">+ Information</button>
      <h3>Points de vigilance <small>(non notés)</small></h3>
      <p class="muted small">À cocher en corrigeant : ils sont signalés à l’élève sur la fiche et dans le mail, sans changer la note.</p>
      <div id="flags">${listRows(grid.flags, 'vg', 'Ex. Annexes illisibles ou non légendées')}</div>
      <button class="btn small" id="addV">+ Point de vigilance</button>
      <h3>Check-list <small>(ex. annexes attendues)</small></h3>
      <p class="muted small">Un élément par ligne ; une ligne qui commence par « ## » est un titre de section. En corrigeant, chaque élément reçoit un statut : présente et conforme, présente mais incomplète, absente ou non concernée. Le taux de complétude est calculé.</p>
      <label class="field"><span>Titre</span><input class="input" id="cktitle" value="${esc(grid.checksTitle || '')}" placeholder="Check-list des annexes attendues"></label>
      <textarea class="input" id="checks" rows="${Math.min(16, Math.max(4, (grid.checks || []).length + 1))}" placeholder="## Analyser la situation avant l’action&#10;Présentation de l’espace commercial concerné&#10;Problème ou opportunité détectée">${esc(checksText())}</textarea>
      <div class="row wrap actions-bar">
        <button class="btn primary" id="save">Enregistrer</button>
        ${kind === 'devoir' ? `<button class="btn" id="load">Utiliser une grille modèle</button><button class="btn ghost" id="saveTpl">Enregistrer comme modèle</button>` : ''}
        <a class="btn ghost" href="${back}">Annuler</a>
      </div></div>`;
    bind();
  };
  const read = () => {
    $$('[data-label]').forEach(i => (grid.criteria[+i.dataset.label].label = i.value));
    $$('[data-plabel]').forEach(i => (grid.parts[+i.dataset.plabel].label = i.value));
    $$('[data-pmode]').forEach(i => (grid.parts[+i.dataset.pmode].mode = i.value));
    $$('[data-max]').forEach(i => (grid.criteria[+i.dataset.max].max = parseNum(i.value) ?? 0));
    $$('[data-lvl]').forEach(i => (grid.levels[+i.dataset.lvl] = i.value));
    $$('[data-mlabel]').forEach(i => (grid.maluses[+i.dataset.mlabel].label = i.value));
    $$('[data-mpts]').forEach(i => (grid.maluses[+i.dataset.mpts].pts = Math.abs(parseNum(i.value) ?? 0)));
    $$('[data-blabel]').forEach(i => (grid.bonuses[+i.dataset.blabel].label = i.value));
    $$('[data-bpts]').forEach(i => (grid.bonuses[+i.dataset.bpts].pts = Math.abs(parseNum(i.value) ?? 0)));
    if ($('#scale')) grid.scaleTo = parseNum($('#scale').value);
    $$('[data-dtext]').forEach(i => (grid.criteria[+i.dataset.dtext].desc = i.value.replace(/\s+$/, '')));
    $$('[data-slab]').forEach(i => (grid.levelScale[+i.dataset.slab].label = i.value));
    $$('[data-stit]').forEach(i => (grid.levelScale[+i.dataset.stit].title = i.value));
    $$('[data-spct]').forEach(i => (grid.levelScale[+i.dataset.spct].pct = Math.min(100, Math.max(0, parseNum(i.value) ?? 0)) / 100));
    if ($('#lvlScale')) {
      if (!$('#lvlScale').checked) delete grid.levelScale;
      else if (!Array.isArray(grid.levelScale)) grid.levelScale = LEVEL_SCALE.map(l => ({ ...l }));
    }
    if ($('#round')) {
      const r = parseNum($('#round').value);
      if (r) grid.round = r;
      else delete grid.round;
    }
    $$('[data-bfrom]').forEach(i => (grid.bands[+i.dataset.bfrom].from = parseNum(i.value) ?? 0));
    $$('[data-bandl]').forEach(i => (grid.bands[+i.dataset.bandl].label = i.value));
    $$('[data-rlabel]').forEach(i => (grid.reports[+i.dataset.rlabel].label = i.value));
    $$('[data-rfrom]').forEach(i => (grid.reports[+i.dataset.rfrom].from = i.value));
    $$('[data-rto]').forEach(i => (grid.reports[+i.dataset.rto].to = i.value));
    $$('[data-rsc]').forEach(i => (grid.reports[+i.dataset.rsc].scaleTo = parseNum(i.value)));
    $$('[data-fl]').forEach(i => (grid.fields[+i.dataset.fl].label = i.value));
    $$('[data-vg]').forEach(i => (grid.flags[+i.dataset.vg].label = i.value));
    if ($('#cktitle')) grid.checksTitle = $('#cktitle').value.trim();
    if ($('#checks')) {
      // les éléments gardent leur identifiant (et donc les statuts déjà saisis) tant que leur texte ne change pas
      const old = grid.checks || [];
      const used = new Set();
      grid.checks = $('#checks')
        .value.split('\n')
        .map(l => l.trim())
        .filter(Boolean)
        .map(l => {
          const head = /^#/.test(l);
          const label = l.replace(/^#+\s*/, '').replace(/^[-•*]\s*/, '').trim();
          const prev = old.find(x => !used.has(x.id) && !!x.head === head && x.label === label);
          const id = prev ? prev.id : db.uid();
          used.add(id);
          return head ? { id, label, head: true } : { id, label };
        })
        .filter(x => x.label);
    }
    if ($('#gname')) owner.name = $('#gname').value.trim();
    if ($('#gsubject')) owner.subject = $('#gsubject').value.trim();
  };
  // Grille écrite en texte : « ## Partie », « Critère | points », « - indicateur » (sous le critère)
  const parseGridText = (text, reuse = []) => {
    const crits = [];
    const parts = [];
    let cur = null;
    const usedC = new Set(),
      usedP = new Set();
    for (const raw of text.split('\n')) {
      const l = raw.trim();
      if (!l) continue;
      if (l.startsWith('#')) {
        const label = l.replace(/^#+\s*/, '').trim();
        const prev = (grid.parts || []).find(p => !usedP.has(p.id) && p.label === label);
        if (label) parts.push((cur = { id: prev && reuse.length ? prev.id : db.uid(), label, ...(prev && prev.mode ? { mode: prev.mode } : {}) }));
        if (prev) usedP.add(prev.id);
        continue;
      }
      if (/^[-•*–]\s*/.test(l) && crits.length) {
        const last = crits[crits.length - 1];
        last.desc = (last.desc ? last.desc + '\n' : '') + l.replace(/^[-•*–]\s*/, '').trim();
        continue;
      }
      const k = l.lastIndexOf('|');
      const label = (k >= 0 ? l.slice(0, k) : l).trim();
      const pts = k >= 0 ? l.slice(k + 1).trim() : '';
      // un critère qui garde son texte garde son identifiant (notes déjà saisies, sous-notes)
      const prev = reuse.find(c => !usedC.has(c.id) && c.label.trim() === label);
      if (prev) usedC.add(prev.id);
      crits.push({ id: prev ? prev.id : db.uid(), label, max: parseNum(pts) ?? (prev ? prev.max : 2), ...(cur ? { part: cur.id } : {}) });
    }
    return { crits, parts };
  };
  const gridToText = () =>
    gridSections(grid)
      .map(sec =>
        [sec.part && hasPartsNow() ? `## ${sec.part.label}` : '', ...sec.criteria.filter(c => c.label.trim()).map(c => c.label + (critMode(grid, c) === 'note' ? ' | ' + fmtNum(c.max) : '') + (c.desc ? '\n' + c.desc.split('\n').filter(x => x.trim()).map(x => '- ' + x.trim()).join('\n') : ''))]
          .filter(Boolean)
          .join('\n')
      )
      .filter(Boolean)
      .join('\n\n');
  const hasPartsNow = () => (grid.parts || []).some(p => grid.criteria.some(c => c.part === p.id));
  const textEntry = async () => {
    read();
    let text = null;
    const ok = await modal({
      title: 'Saisir la grille en texte',
      wide: true,
      body: `<p class="muted small">Une ligne par critère${grid.mode === 'note' ? ', terminée par « | points »' : ''}. Une ligne qui commence par « ## » est le titre d’une partie, une ligne qui commence par « - » est un indicateur (ce que je vérifie) du critère juste au-dessus. Vous pouvez coller une grille depuis Word ou un PDF puis la retoucher.</p>
        <pre class="muted small txt-ex">## 1. Conformité de la fiche d’activité
1.1 Rubriques obligatoires renseignées | 1
- Date et durée de l’activité
- Contexte professionnel
1.2 Compétences cochées et cohérentes | 1</pre>
        <textarea class="input" id="gtext" rows="16">${esc(gridToText())}</textarea>`,
      actions: [{ label: 'Annuler', value: false }, { label: 'Remplacer les critères', value: true, cls: 'primary' }],
      validate: (x, w) => {
        text = $('#gtext', w).value;
        return true;
      },
    });
    if (!ok) return;
    const { crits, parts } = parseGridText(text, grid.criteria);
    grid.criteria = crits;
    grid.parts = parts;
    render();
    toast(`${crits.length} critère${crits.length > 1 ? 's' : ''}${parts.length ? ` en ${parts.length} partie${parts.length > 1 ? 's' : ''}` : ''} : vérifiez puis enregistrez.`, 'success');
  };
  const bind = () => {
    $('#txtGrid').onclick = textEntry;
    $$('[data-pmode]').forEach(sel => (sel.onchange = () => (read(), render())));
    $$('[data-desc]').forEach(
      b =>
        (b.onclick = () => {
          read();
          const c = grid.criteria[+b.dataset.desc];
          if (c.desc || descOpen.has(c.id)) {
            if (!c.desc) descOpen.delete(c.id);
            else return $(`[data-dtext="${b.dataset.desc}"]`).focus();
          } else descOpen.add(c.id);
          render();
          const t = $(`[data-dtext="${b.dataset.desc}"]`);
          if (t) t.focus();
        })
    );
    if ($('#lvlScale')) $('#lvlScale').onchange = () => (read(), render());
    if ($('#addSl')) $('#addSl').onclick = () => (read(), grid.levelScale.push({ k: db.uid(), label: '', title: '', pct: 0.5 }), render());
    $$('[data-sdel]').forEach(b => (b.onclick = () => (read(), grid.levelScale.splice(+b.dataset.sdel, 1), render())));
    $$('[data-spreset]').forEach(b => (b.onclick = () => (read(), (grid.levelScale = (b.dataset.spreset === 'e6' ? E6_SCALE : LEVEL_SCALE).map(l => ({ ...l }))), render())));
    if ($('#addBand')) $('#addBand').onclick = () => (read(), (grid.bands = grid.bands || []).push({ from: 0, label: '' }), render());
    if ($('#fasup')) $('#fasup').onclick = () => (read(), (grid.bands = FASUP_BANDS.map(b => ({ ...b }))), render());
    $$('[data-banddel]').forEach(b => (b.onclick = () => (read(), grid.bands.splice(+b.dataset.banddel, 1), render())));
    if ($('#addR'))
      $('#addR').onclick = () => {
        read();
        const cs = grid.criteria.filter(c => c.label.trim());
        (grid.reports = grid.reports || []).push({ id: db.uid(), label: '', from: cs[0].id, to: cs[cs.length - 1].id, scaleTo: 20 });
        render();
      };
    $$('[data-rdel]').forEach(b => (b.onclick = () => (read(), grid.reports.splice(+b.dataset.rdel, 1), render())));
    const addItem = (key, attr) => {
      read();
      (grid[key] = grid[key] || []).push({ id: db.uid(), label: '' });
      render();
      const ins = $$(`[data-${attr}]`);
      ins[ins.length - 1].focus();
    };
    $('#addF').onclick = () => addItem('fields', 'fl');
    $('#addV').onclick = () => addItem('flags', 'vg');
    $$('[data-fldel]').forEach(b => (b.onclick = () => (read(), grid.fields.splice(+b.dataset.fldel, 1), render())));
    $$('[data-vgdel]').forEach(b => (b.onclick = () => (read(), grid.flags.splice(+b.dataset.vgdel, 1), render())));
    $$('[data-mode]').forEach(
      b =>
        (b.onclick = () => {
          read();
          grid.mode = b.dataset.mode;
          if (grid.mode === 'note' && grid.scaleTo == null) grid.scaleTo = 20;
          render();
        })
    );
    const importGrid = async capture => {
      read();
      const files = await pickFiles({ accept: capture ? 'image/*' : 'application/pdf,image/*', capture });
      if (!files.length) return;
      const prog = busy('Lecture de la grille…');
      let res;
      try {
        res = await readGridFile(files[0], prog.set);
      } catch (e) {
        console.error(e);
        prog.done();
        return toast('Lecture impossible : ' + e.message, 'error');
      }
      prog.done();
      if (!res.criteria.length) return toast('Aucun critère reconnu. Essayez une photo plus nette et bien droite, ou saisissez la grille à la main.', 'error');
      let lines = null,
        mode = res.mode;
      const ok = await modal({
        title: 'Vérifiez la grille lue',
        wide: true,
        body: `<p class="muted small">Une ligne par critère. Pour les points, terminez la ligne par « | nombre ». Une ligne qui commence par « ## » est le titre d’une partie (ex. « ## Partie 1 : Présentation »), une ligne qui commence par « - » un indicateur du critère au-dessus. Corrigez ce qui a été mal lu et supprimez les lignes inutiles.</p>
          <div class="seg"><button data-m="note" class="${mode === 'note' ? 'on' : ''}">Notation (points)</button><button data-m="acquis" class="${mode === 'acquis' ? 'on' : ''}">Acquis / non acquis</button></div>
          <textarea class="input" id="glines" rows="12">${esc(
            res.criteria
              .map((c, i) => (c.part && c.part !== (res.criteria[i - 1] || {}).part ? `## ${c.part}\n` : '') + c.label + (c.max != null ? ' | ' + fmtNum(c.max) : ''))
              .join('\n')
          )}</textarea>
          <label class="check"><input type="checkbox" id="greplace" ${grid.criteria.length ? '' : 'checked'}> Remplacer les critères actuels (sinon ils sont ajoutés à la suite)</label>`,
        actions: [{ label: 'Annuler', value: false }, { label: 'Utiliser cette grille', value: true, cls: 'primary' }],
        onOpen: w =>
          $$('[data-m]', w).forEach(
            b =>
              (b.onclick = () => {
                mode = b.dataset.m;
                $$('[data-m]', w).forEach(x => x.classList.toggle('on', x === b));
              })
          ),
        validate: (x, w) => {
          lines = { text: $('#glines', w).value, replace: $('#greplace', w).checked };
          return true;
        },
      });
      if (!ok) return;
      const { crits, parts } = parseGridText(lines.text);
      grid.mode = mode;
      if (mode === 'note' && grid.scaleTo == null) grid.scaleTo = 20;
      grid.criteria = lines.replace ? crits : [...grid.criteria, ...crits];
      grid.parts = [...(lines.replace ? [] : grid.parts || []), ...parts];
      render();
      toast(`${crits.length} critère${crits.length > 1 ? 's' : ''} importé${crits.length > 1 ? 's' : ''} : vérifiez puis enregistrez.`, 'success');
    };
    $('#impGrid').onclick = () => importGrid(false);
    $('#camGrid').onclick = () => importGrid(true);
    // ajoute un critère (dans une partie ou sans partie) et met le curseur dessus
    const addCrit = part => {
      read();
      const c = { id: db.uid(), label: '', max: 4 };
      if (part) c.part = part;
      grid.criteria.push(c);
      render();
      const inp = $(`[data-label="${grid.criteria.indexOf(c)}"]`);
      if (inp) inp.focus();
    };
    $('#addC').onclick = () => addCrit(null);
    $$('[data-addin]').forEach(b => (b.onclick = () => addCrit(b.dataset.addin)));
    $('#addP').onclick = () => {
      read();
      const p = { id: db.uid(), label: `Partie ${grid.parts.length + 1} : ` };
      grid.parts.push(p);
      grid.criteria.push({ id: db.uid(), label: '', max: 2, part: p.id });
      render();
      const inp = $(`[data-plabel="${grid.parts.length - 1}"]`);
      inp.focus();
      inp.setSelectionRange(inp.value.length, inp.value.length);
    };
    $$('[data-pup]').forEach(
      b =>
        (b.onclick = () => {
          read();
          const i = +b.dataset.pup;
          [grid.parts[i - 1], grid.parts[i]] = [grid.parts[i], grid.parts[i - 1]];
          render();
        })
    );
    $$('[data-pdel]').forEach(
      b =>
        (b.onclick = () => {
          read();
          const [p] = grid.parts.splice(+b.dataset.pdel, 1);
          const kept = grid.criteria.filter(c => c.part === p.id && c.label.trim());
          grid.criteria = grid.criteria.filter(c => c.part !== p.id || c.label.trim());
          kept.forEach(c => delete c.part);
          render();
          if (kept.length) toast(`Partie supprimée : ses ${kept.length} critère${kept.length > 1 ? 's sont gardés' : ' est gardé'}, sans partie.`);
        })
    );
    $$('[data-del]').forEach(b => (b.onclick = () => (read(), grid.criteria.splice(+b.dataset.del, 1), render())));
    if ($('#addM'))
      $('#addM').onclick = () => {
        read();
        (grid.maluses = grid.maluses || []).push({ id: db.uid(), label: '', pts: 1 });
        render();
        const inputs = $$('[data-mlabel]');
        inputs[inputs.length - 1].focus();
      };
    $$('[data-mdel]').forEach(b => (b.onclick = () => (read(), grid.maluses.splice(+b.dataset.mdel, 1), render())));
    if ($('#addB'))
      $('#addB').onclick = () => {
        read();
        (grid.bonuses = grid.bonuses || []).push({ id: db.uid(), label: '', pts: 1 });
        render();
        const inputs = $$('[data-blabel]');
        inputs[inputs.length - 1].focus();
      };
    $$('[data-bdel]').forEach(b => (b.onclick = () => (read(), grid.bonuses.splice(+b.dataset.bdel, 1), render())));
    $$('[data-up]').forEach(
      b =>
        (b.onclick = () => {
          read();
          // échange avec le critère précédent de la même partie
          const i = +b.dataset.up;
          const sec = gridSections(grid).find(x => x.criteria.includes(grid.criteria[i]));
          const k = sec.criteria.indexOf(grid.criteria[i]);
          if (k < 1) return;
          const j = grid.criteria.indexOf(sec.criteria[k - 1]);
          [grid.criteria[j], grid.criteria[i]] = [grid.criteria[i], grid.criteria[j]];
          render();
        })
    );
    if ($('#addLvl')) $('#addLvl').onclick = () => (read(), grid.levels.push('Nouveau niveau'), render());
    $$('[data-dellvl]').forEach(b => (b.onclick = () => (read(), grid.levels.splice(+b.dataset.dellvl, 1), render())));
    $('#save').onclick = async () => {
      read();
      grid.criteria = grid.criteria.filter(c => c.label.trim());
      // parties : sans critère, elles disparaissent ; les critères sont rangés dans l'ordre des parties
      grid.parts = grid.parts.filter(p => grid.criteria.some(c => c.part === p.id));
      grid.parts.forEach((p, i) => (p.label = p.label.trim().replace(/[:\s]+$/, '') || `Partie ${i + 1}`));
      grid.criteria = gridSections(grid).flatMap(x => x.criteria);
      if (!grid.parts.length) delete grid.parts;
      grid.maluses = (grid.maluses || []).filter(m => m.label.trim() && +m.pts);
      grid.bonuses = (grid.bonuses || []).filter(m => m.label.trim() && +m.pts);
      grid.levels = grid.levels.map(l => l.trim()).filter(Boolean);
      (grid.parts || []).forEach(p => p.mode === grid.mode && delete p.mode);
      if ((grid.mode === 'acquis' || (grid.parts || []).some(p => p.mode === 'acquis')) && grid.levels.length < 2) return toast('Il faut au moins 2 niveaux.', 'error');
      grid.criteria.forEach(c => {
        c.desc = (c.desc || '').split('\n').map(x => x.trim()).filter(Boolean).join('\n');
        if (!c.desc) delete c.desc;
      });
      if (Array.isArray(grid.levelScale)) {
        grid.levelScale = grid.levelScale.filter(l => l.label.trim() || l.title.trim()).map(l => ({ ...l, label: l.label.trim() || l.title.trim().slice(0, 3), title: l.title.trim() || l.label.trim() }));
        if (grid.levelScale.length < 2) return toast('L’échelle de niveaux doit avoir au moins 2 niveaux.', 'error');
      }
      const tidy = key => {
        grid[key] = (grid[key] || []).filter(x => (x.label || '').trim());
        grid[key].forEach(x => (x.label = x.label.trim()));
        if (!grid[key].length) delete grid[key];
      };
      ['bands', 'reports', 'fields', 'flags', 'checks'].forEach(tidy);
      if (grid.bands) grid.bands.sort((x, y) => x.from - y.from);
      if (grid.reports) grid.reports = grid.reports.filter(rp => grid.criteria.some(c => c.id === rp.from) && grid.criteria.some(c => c.id === rp.to));
      if (!grid.checksTitle) delete grid.checksTitle;
      if (!isScored(grid)) ['bands', 'reports', 'round', 'levelScale'].forEach(k => delete grid[k]);
      if (kind === 'devoir') {
        owner.grid = grid;
        await db.put('assignments', owner);
      } else {
        if (!owner.name) return toast('Donnez un nom à la grille.', 'error');
        owner.grid = grid;
        await db.put('grids', owner);
      }
      toast('Grille enregistrée', 'success');
      go(back);
    };
    if ($('#load'))
      $('#load').onclick = async () => {
        const grids = (await db.all('grids')).sort(db.sortByName);
        if (!grids.length) return toast('Aucune grille modèle. Créez-en dans « Mes grilles ».');
        let chosen = null;
        const ok = await modal({
          title: 'Choisir une grille modèle',
          body: `${groupBySubject(grids)
            .sort(([x], [y]) => (y === owner.subject) - (x === owner.subject))
            .map(([subj, list]) => `<h3 class="subj-title">📚 ${esc(subj)}</h3><div class="list">${list.map(g => `<label class="list-item check"><input type="radio" name="g" value="${g.id}"> <b>${esc(g.name)}</b> <small>${g.grid.criteria.length} critères · ${g.grid.mode === 'note' ? 'notation' : 'acquis'}</small></label>`).join('')}</div>`)
            .join('')}
            <p class="muted small">La grille actuelle de ce devoir sera remplacée par une copie du modèle.</p>`,
          actions: [{ label: 'Annuler', value: false }, { label: 'Utiliser', value: true, cls: 'primary' }],
          validate: (v, w) => {
            const r = $('input[name=g]:checked', w);
            if (!r) return false;
            chosen = grids.find(g => g.id === r.value);
            return true;
          },
        });
        if (ok && chosen) {
          grid = JSON.parse(JSON.stringify(chosen.grid));
          const ids = {};
          grid.criteria.forEach(c => (c.id = ids[c.id] = db.uid()));
          (grid.reports || []).forEach(rp => ((rp.from = ids[rp.from]), (rp.to = ids[rp.to])));
          if (grid.levelScale === true) grid.levelScale = LEVEL_SCALE.map(l => ({ ...l }));
          grid.parts = grid.parts || [];
          grid.levels = grid.levels && grid.levels.length ? grid.levels : [...DEFAULT_LEVELS];
          render();
          toast('Grille chargée : pensez à enregistrer.');
        }
      };
    if ($('#saveTpl'))
      $('#saveTpl').onclick = async () => {
        read();
        const v = await form('Enregistrer comme grille modèle', [{ name: 'name', label: 'Nom de la grille', value: owner.title, required: true }]);
        if (!v) return;
        await db.put('grids', { name: v.name, subject: owner.subject || '', grid: JSON.parse(JSON.stringify({ ...grid, criteria: grid.criteria.filter(c => c.label.trim()) })) });
        toast('Grille modèle enregistrée', 'success');
      };
  };
  render();
}

function groupBySubject(grids) {
  const by = {};
  for (const g of grids) (by[g.subject || 'Sans matière'] = by[g.subject || 'Sans matière'] || []).push(g);
  return Object.entries(by).sort(([x], [y]) => (x === 'Sans matière') - (y === 'Sans matière') || x.localeCompare(y, 'fr'));
}

async function gridsView() {
  const grids = (await db.all('grids')).sort(db.sortByName);
  const groups = groupBySubject(grids);
  const item = g => `<div class="list-item"><a class="li-main" href="#/grille/modele/${g.id}"><b>${esc(g.name)}</b><small>${g.grid.criteria.length} critères · ${g.grid.mode === 'note' ? 'notation' + (g.grid.scaleTo ? ' sur ' + g.grid.scaleTo : '') : 'acquis / non acquis'}</small></a>
          <button class="icon-btn" data-del="${g.id}">🗑</button></div>`;
  view.innerHTML = `<div class="page-wrap">
    <div class="page-head"><h1>Mes grilles modèles</h1><a class="btn primary" href="#/grille/modele/new">+ Grille</a></div>
    <p class="muted">Des grilles réutilisables, rangées par matière. Dans une évaluation, « Utiliser une grille modèle » en fait une copie que vous pouvez ensuite adapter.</p>
    ${groups.length > 1 ? `<div class="chips">${groups.map(([subj, list]) => `<a class="chip" href="#subj-${encodeURIComponent(subj)}" data-jump="${esc(subj)}">${esc(subj)} <small>${list.length}</small></a>`).join('')}</div>` : ''}
    ${
      groups
        .map(([subj, list]) => `<section class="subject" id="subj-${esc(encodeURIComponent(subj))}"><h2>📚 ${esc(subj)} <small>(${list.length})</small></h2><div class="list">${list.map(item).join('')}</div></section>`)
        .join('') || '<div class="empty"><div class="empty-icon">📋</div><p>Aucune grille modèle pour l’instant.</p></div>'
    }</div>`;
  $$('[data-jump]').forEach(
    c =>
      (c.onclick = e => {
        e.preventDefault();
        document.getElementById('subj-' + encodeURIComponent(c.dataset.jump)).scrollIntoView({ behavior: 'smooth' });
      })
  );
  $$('[data-del]').forEach(
    b =>
      (b.onclick = async () => {
        if (await confirmBox('Supprimer la grille', 'Supprimer cette grille modèle ? Les évaluations qui l’utilisent gardent leur propre copie.', 'Supprimer', true)) {
          await db.del('grids', b.dataset.del);
          router();
        }
      })
  );
}

// ---------------- Réglages ----------------
async function settingsView() {
  const s = await db.getSettings();
  let usage = '';
  try {
    const est = await navigator.storage.estimate();
    usage = `${(est.usage / 1048576).toFixed(1)} Mo utilisés sur la tablette`;
  } catch {}
  const persisted = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : false;
  view.innerHTML = `<div class="page-wrap narrow">
    <div class="page-head"><h1>Réglages</h1></div>

    <section class="card-sec">
      <h2>Vous</h2>
      <label class="field"><span>Votre nom (signature des mails et fiches)</span><input class="input" id="teacherName" value="${esc(s.teacherName)}" placeholder="Ex. M. Martin"></label>
      <label class="check"><input type="checkbox" id="stylusOnly" ${s.stylusOnly ? 'checked' : ''}> Par défaut, seul le stylet écrit (le doigt fait défiler)</label>
    </section>

    <section class="card-sec">
      <h2>Connexion Gmail</h2>
      <p>Les mails partent de votre adresse Gmail dédiée, via l’API Gmail (gratuite). À configurer une seule fois :</p>
      <ol class="steps">
        <li>Sur un ordinateur, connecté avec le Gmail dédié, ouvrez <a href="https://console.cloud.google.com/projectcreate" target="_blank" rel="noopener">console.cloud.google.com</a> et créez un projet (ex. « Correction »).</li>
        <li>Activez l’<a href="https://console.cloud.google.com/apis/library/gmail.googleapis.com" target="_blank" rel="noopener">API Gmail</a> (bouton « Activer »).</li>
        <li>Menu <b>Google Auth Platform</b> (ou « Écran de consentement OAuth ») : type <b>Externe</b>, nom de l’appli au choix, votre e-mail. Dans <b>Audience</b>, ajoutez votre Gmail dédié comme <b>utilisateur test</b>.</li>
        <li>Menu <b>Clients</b> (ou « Identifiants ») → <b>Créer un client OAuth</b> → type <b>Application Web</b>. Dans « Origines JavaScript autorisées », ajoutez : <code id="origin">${esc(location.origin)}</code></li>
        <li>Copiez l’<b>ID client</b> (il finit par <code>.apps.googleusercontent.com</code>) et collez-le ci-dessous.</li>
      </ol>
      <label class="field"><span>ID client Google</span><input class="input" id="googleClientId" value="${esc(s.googleClientId)}" placeholder="123456789-xxxx.apps.googleusercontent.com" autocapitalize="off" spellcheck="false"></label>
      <div class="row wrap"><input class="input" id="testTo" type="email" placeholder="Adresse pour un mail de test" style="flex:1;min-width:200px"><button class="btn" id="test">Envoyer un mail de test</button></div>
      <p class="muted small">Au premier envoi, Google affiche « Application non validée » : c’est normal pour une appli personnelle. Cliquez sur « Continuer ». La connexion dure une heure, puis Google redemande simplement de confirmer.</p>
    </section>

    <section class="card-sec">
      <h2>Relais d’envoi programmé <span class="muted small">(facultatif)</span></h2>
      <p>Pour que les envois programmés partent <b>même si la tablette est éteinte</b>, installez une fois ce petit relais gratuit dans votre Gmail dédié. Sans relais, la programmation marche aussi, mais IziNote doit être ouvert à l’heure prévue (sinon l’envoi se fait à la prochaine ouverture).</p>
      <ol class="steps">
        <li>Sur un ordinateur, connecté avec le Gmail dédié, ouvrez <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener">script.google.com</a> (nouveau projet). Nommez-le « IziNote relais ».</li>
        <li>Effacez le code présent et collez celui-ci : <button class="btn small" id="copyRelay">📋 Copier le code du relais</button></li>
        <li>Enregistrez (💾), choisissez la fonction <b>installer</b> en haut, puis <b>▶ Exécuter</b>. Google demande des autorisations : « Examiner les autorisations », votre compte, « Paramètres avancés », « Accéder à IziNote relais », puis « Autoriser ».</li>
        <li>Bouton <b>Déployer › Nouveau déploiement</b>, type ⚙ <b>Application Web</b>. « Exécuter en tant que » : <b>Moi</b> ; « Qui a accès » : <b>Tout le monde</b>. Déployez et copiez l’<b>URL de l’application Web</b> (elle finit par <code>/exec</code>).</li>
        <li>Collez l’URL ci-dessous, enregistrez, puis testez.</li>
      </ol>
      <label class="field"><span>URL du relais</span><input class="input" id="relayUrl" value="${esc(s.relayUrl || '')}" placeholder="https://script.google.com/macros/s/…/exec" autocapitalize="off" spellcheck="false"></label>
      <div class="row wrap"><button class="btn" id="relayTest">Tester le relais</button></div>
      <p class="muted small">Le relais garde les mails programmés dans votre Google Drive (dossier « IziNote – envois programmés »), range les copies déposées par les élèves (dossier « IziNote – dépôts ») et vérifie toutes les 5 minutes s’il y a des mails à envoyer. Un compte Gmail gratuit peut envoyer environ 100 mails par jour avec ce relais.</p>
      <p class="muted small">Relais installé avant l’espace de dépôt des copies (ou avant les rappels de devoirs) ? Recopiez le code ci-dessus dans script.google.com, enregistrez, puis <b>relancez la fonction installer</b> (▶ Exécuter, et acceptez les autorisations si Google les redemande), et enfin « Déployer › Gérer les déploiements › ✎ Modifier › Version : Nouvelle version › Déployer » (l’URL ne change pas).</p>
      <p class="muted small">Message « Relais Google injoignable » ? Vérifiez dans cet ordre : 1) dans script.google.com, relancez <b>installer</b> et acceptez les autorisations ; 2) dans « Gérer les déploiements », l’accès est bien <b>Tout le monde</b> (pas « Tout utilisateur disposant d’un compte Google ») et la version est la dernière ; 3) l’URL collée ici est celle de l’application Web, finissant par <code>/exec</code> (pas <code>/dev</code>, ni l’adresse de l’éditeur).</p>
    </section>

    <section class="card-sec" id="syncSec">
      <h2>Synchronisation entre appareils</h2>
      <p>Retrouvez les mêmes données (classes, copies, corrections, grilles, réglages) sur la tablette et l’ordinateur. Elles sont rangées dans le Google Drive de votre Gmail dédié, dans un dossier caché réservé à IziNote.</p>
      <ol class="steps">
        <li>Une seule fois : dans votre projet Google Cloud (celui de la connexion Gmail), activez l’<a href="https://console.cloud.google.com/apis/library/drive.googleapis.com" target="_blank" rel="noopener">API Google Drive</a> (bouton « Activer »).</li>
        <li>Sur chaque appareil : ouvrez IziNote à la même adresse, collez l’ID client Google ci-dessous, puis cochez la case.</li>
      </ol>
      <label class="check"><input type="checkbox" id="syncOn" ${sync.isEnabled() ? 'checked' : ''}> Synchroniser cet appareil</label>
      <div class="row wrap"><button class="btn" id="syncNow" ${sync.isEnabled() ? '' : 'disabled'}>☁ Synchroniser maintenant</button><span class="muted small" id="syncInfo"></span></div>
      <p class="muted small">Ensuite, tout se fait seul pendant que l’appli est ouverte. Google demande de reconfirmer la connexion toutes les heures : touchez alors le nuage ☁ en haut de l’écran. Si vous avez travaillé sur deux appareils sans connexion, les modifications sont rassemblées (pour une même copie, la plus récente l’emporte).</p>
    </section>

    <section class="card-sec">
      <h2>Modèle de mail</h2>
      <label class="field"><span>Objet</span><input class="input" id="mailSubject" value="${esc(s.mailSubject)}"></label>
      <label class="field"><span>Message</span><textarea class="input" id="mailBody" rows="9">${esc(s.mailBody)}</textarea></label>
      <p class="muted small">Champs remplacés automatiquement : {prenom} {nom} {devoir} {classe} {note} {evaluation} {commentaire} {professeur} {videos} (liens des vidéos de correction ; sans {videos}, ils sont ajoutés avant la formule de fin)</p>
    </section>

    <div class="row"><button class="btn primary" id="save">Enregistrer les réglages</button></div>

    <section class="card-sec">
      <h2>Sauvegarde</h2>
      <p>Vos données (copies, corrections, classes) sont stockées sur cet appareil${sync.isEnabled() ? ' et copiées dans votre Google Drive par la synchronisation' : ''}. Une sauvegarde de temps en temps reste une bonne précaution.</p>
      <p class="muted small">${esc(usage)}${persisted ? ' · stockage protégé ✓' : ''}</p>
      <div class="row wrap"><button class="btn" id="export">⬇ Exporter une sauvegarde</button><button class="btn" id="import">⬆ Restaurer une sauvegarde</button></div>
    </section>
  </div>`;

  const collect = () => ({
    ...s,
    teacherName: $('#teacherName').value.trim(),
    stylusOnly: $('#stylusOnly').checked,
    googleClientId: $('#googleClientId').value.trim(),
    mailSubject: $('#mailSubject').value,
    mailBody: $('#mailBody').value,
    relayUrl: $('#relayUrl').value.trim(),
    relaySecret: s.relaySecret,
  });
  if (!s.relaySecret) {
    s.relaySecret = Array.from(crypto.getRandomValues(new Uint8Array(18)), b => b.toString(16).padStart(2, '0')).join('');
    await db.saveSettings({ ...s });
  }
  $('#copyRelay').onclick = async () => {
    const code = relayScript(s.relaySecret);
    try {
      await navigator.clipboard.writeText(code);
      toast('Code du relais copié ✓ Collez-le dans script.google.com', 'success');
    } catch {
      await modal({ title: 'Code du relais', wide: true, body: `<p class="muted small">Sélectionnez tout le texte et copiez-le.</p><textarea class="input mono" rows="16" readonly>${esc(code)}</textarea>` });
    }
  };
  $('#relayTest').onclick = async () => {
    const st = collect();
    await db.saveSettings(st);
    if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(st.relayUrl)) return toast('Collez l’URL de l’application Web (elle commence par https://script.google.com et finit par /exec).', 'error');
    const b = busy('Test du relais…');
    try {
      const r = await sched.relayTest(st);
      toast(`Relais opérationnel ✓ (encore ${r.quota} mails possibles aujourd’hui)`, 'success');
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      b.done();
    }
  };
  $('#save').onclick = async () => {
    await db.saveSettings(collect());
    toast('Réglages enregistrés', 'success');
  };
  gmail.loadGis().catch(() => {});
  $('#test').onclick = async () => {
    const st = collect();
    await db.saveSettings(st);
    const to = $('#testTo').value.trim();
    if (!st.googleClientId) return toast('Collez d’abord l’ID client Google.', 'error');
    if (!/^\S+@\S+\.\S+$/.test(to)) return toast('Indiquez une adresse e-mail pour le test.', 'error');
    try {
      await gmail.sendMail(st.googleClientId, { to, subject: 'Test – IziNote', body: 'Ça marche ! Les corrections pourront être envoyées depuis ce compte.' });
      toast('Mail de test envoyé ✓', 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  const syncInfo = () => {
    const t = sync.lastSync();
    $('#syncInfo').textContent = t ? 'Dernière synchronisation : ' + new Date(t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }) : '';
  };
  syncInfo();
  const runSync = async on => {
    try {
      const n = on === undefined ? await sync.syncNow({ interactive: true }) : await sync.enable(on);
      if (sync.isEnabled()) toast(n ? `Synchronisé ✓ (${n} élément${n > 1 ? 's' : ''} reçu${n > 1 ? 's' : ''})` : 'Synchronisé ✓', 'success');
    } catch (e) {
      toast(e.message, 'error');
    }
    syncInfo();
  };
  $('#syncOn').onchange = async e => {
    const on = e.target.checked;
    if (on) {
      const st = collect();
      if (!st.googleClientId) {
        e.target.checked = false;
        return toast('Collez d’abord l’ID client Google (section « Connexion Gmail »).', 'error');
      }
      await db.saveSettings(st);
    }
    $('#syncNow').disabled = !on;
    await runSync(on);
  };
  $('#syncNow').onclick = () => runSync();
  $('#export').onclick = async () => {
    toast('Préparation de la sauvegarde…');
    const blob = await db.exportAll();
    download(blob, `sauvegarde-correction-${new Date().toISOString().slice(0, 10)}.json`);
  };
  $('#import').onclick = async () => {
    const [f] = await pickFiles({ accept: '.json,application/json' });
    if (!f) return;
    if (!(await confirmBox('Restaurer une sauvegarde', 'Les données actuelles de la tablette seront remplacées par celles de la sauvegarde.', 'Restaurer', true))) return;
    try {
      await db.importAll(f);
      toast('Sauvegarde restaurée', 'success');
      go('#/');
    } catch (e) {
      toast(e.message, 'error');
    }
  };
}

// ---------------- Démarrage ----------------
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // Nouvelle version installée : on recharge une fois pour l'utiliser tout de suite.
  const hadController = !!navigator.serviceWorker.controller;
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloaded) return;
    reloaded = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
}
router();

// ---------------- Synchronisation ----------------
const syncBtn = $('#syncBtn');
const SYNC_TITLES = {
  ok: 'Synchronisé',
  pending: 'Modifications en attente d’envoi',
  busy: 'Synchronisation en cours…',
  auth: 'Touchez pour synchroniser avec vos autres appareils',
  error: 'Erreur de synchronisation',
};
sync.onStatus(({ state, msg }) => {
  syncBtn.hidden = state === 'off';
  syncBtn.dataset.state = state;
  syncBtn.title = msg || SYNC_TITLES[state] || '';
});
syncBtn.onclick = async () => {
  try {
    const n = await sync.syncNow({ interactive: true });
    toast(n ? `Synchronisé ✓ (${n} élément${n > 1 ? 's' : ''} reçu${n > 1 ? 's' : ''})` : 'Synchronisé ✓', 'success');
  } catch (e) {
    toast(e.message, 'error');
  }
};
// des données sont arrivées d'un autre appareil : on rafraîchit l'écran (sauf pendant une correction)
sync.onRemoteChanges(() => {
  if (/^#\/corriger\//.test(location.hash)) return;
  if (document.querySelector('.modal-wrap')) return;
  if (/^#\/(grille|reglages)/.test(location.hash) && document.activeElement && document.activeElement.matches('input, textarea')) return;
  router();
});
if (sync.isEnabled()) gmail.loadGis().catch(() => {});
sched.onScheduleChange(() => /^#\/(devoir|classe)\//.test(location.hash) && router());
sched.startScheduler();
