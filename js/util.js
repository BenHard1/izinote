// Petits outils partagés : échappement HTML, fenêtres, dictée vocale, calcul des notes.

export const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export const fmtNum = n => {
  if (n == null || isNaN(n)) return '–';
  return (Math.round(n * 100) / 100).toString().replace('.', ',');
};
export const parseNum = s => {
  if (s === '' || s == null) return null;
  const n = parseFloat(String(s).replace(',', '.'));
  return isNaN(n) ? null : n;
};
export const fmtDate = ts => (ts ? new Date(ts).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

// Affichage unique d'un élève, partout dans l'appli : « NOM Prénom » (nom de famille en majuscules d'abord),
// pour repérer les élèves d'un coup d'œil dans des listes triées par nom (voir db.sortStudents).
export const studentName = s => [(s.lastName || '').trim().toLocaleUpperCase('fr'), (s.firstName || '').trim()].filter(Boolean).join(' ') || 'Sans nom';
// Membres d'un groupe, dans l'ordre de la liste d'élèves (déjà triée par nom).
export const membersOf = (ids, students) => students.filter(s => (ids || []).includes(s.id));

export function normalize(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// ---------- Toast ----------
export function toast(msg, type = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  t.textContent = msg;
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => {
    t.classList.remove('show');
    setTimeout(() => t.remove(), 300);
  }, type === 'error' ? 5000 : 2600);
}

// ---------- Écran d'attente (bonhomme animé) ----------
// const b = busy('Conversion…'); b.set('Page 2…'); b.done();
export function busy(msg = 'Un instant…') {
  const w = document.createElement('div');
  w.className = 'busy-wrap';
  w.innerHTML = `<div class="busy"><img src="assets/chargement.gif" alt=""><p></p></div>`;
  const p = w.querySelector('p');
  p.textContent = msg;
  document.body.appendChild(w);
  requestAnimationFrame(() => w.classList.add('show'));
  return {
    set: m => (p.textContent = m),
    done: () => w.remove(),
  };
}

// ---------- Fenêtre modale ----------
// actions: [{label, value, cls}] ; renvoie la valeur du bouton cliqué (ou null si fermé).
// onOpen(root, close) permet de brancher des événements ; validate(value, root) peut empêcher la fermeture.
export function modal({ title, body = '', actions = [{ label: 'OK', value: true, cls: 'primary' }], onOpen, validate, wide }) {
  return new Promise(resolve => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `
      <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
        <div class="modal-head"><h2>${esc(title)}</h2><button class="icon-btn close" aria-label="Fermer">✕</button></div>
        <div class="modal-body">${body}</div>
        <div class="modal-actions">${actions
          .map((a, i) => `<button class="btn ${a.cls || ''}" data-i="${i}">${esc(a.label)}</button>`)
          .join('')}</div>
      </div>`;
    document.body.appendChild(wrap);
    const close = v => {
      wrap.remove();
      resolve(v);
    };
    wrap.querySelector('.close').onclick = () => close(null);
    wrap.addEventListener('pointerdown', e => {
      if (e.target === wrap) wrap.dataset.down = '1';
    });
    wrap.addEventListener('click', e => {
      if (e.target === wrap && wrap.dataset.down) close(null);
      delete wrap.dataset.down;
    });
    wrap.querySelectorAll('.modal-actions .btn').forEach(b => {
      b.onclick = async () => {
        const a = actions[+b.dataset.i];
        if (validate && a.value && !(await validate(a.value, wrap))) return;
        close(a.value);
      };
    });
    onOpen && onOpen(wrap, close);
    addListSearch(wrap);
    const first = wrap.querySelector('input:not([type=checkbox]):not([type=file]), textarea, select');
    if (first) setTimeout(() => !wrap.contains(document.activeElement) && first.focus(), 50);
  });
}

// Barre de recherche au-dessus des listes d'élèves à cocher (groupes, envois…).
function addListSearch(root) {
  root.querySelectorAll('.send-list').forEach(list => {
    if (list.previousElementSibling && list.previousElementSibling.classList.contains('list-search')) return;
    if (list.querySelectorAll('.send-row').length < 6) return;
    const inp = document.createElement('input');
    inp.type = 'search';
    inp.className = 'input list-search';
    inp.placeholder = '🔍 Rechercher un élève…';
    inp.setAttribute('autocomplete', 'off');
    list.before(inp);
    inp.addEventListener('input', () => {
      const q = normalize(inp.value.trim());
      list.querySelectorAll('.send-row').forEach(r => (r.style.display = !q || normalize(r.textContent).includes(q) ? '' : 'none'));
    });
  });
}

// Pastille d'envoi en haut à droite : « Envoi 10/30 » avec une barre de progression.
// L'envoi continue pendant qu'on fait autre chose ; à la fin, la pastille dit le résultat.
export function progressPill(label, total) {
  let stack = document.getElementById('pillStack');
  if (!stack) {
    stack = document.createElement('div');
    stack.id = 'pillStack';
    document.body.appendChild(stack);
  }
  const el = document.createElement('div');
  el.className = 'send-pill';
  stack.appendChild(el);
  let ok = 0;
  const errors = [];
  const draw = () => {
    const n = ok + errors.length;
    el.innerHTML = `<div class="pill-top"><span class="pill-ico">✉</span><span class="pill-txt">${esc(label)} <b>${n}/${total}</b></span>${
      errors.length ? `<span class="pill-err">${errors.length} ✗</span>` : ''
    }</div><div class="pill-bar"><span style="width:${total ? Math.round((n / total) * 100) : 0}%"></span></div>`;
  };
  draw();
  const showErrors = () =>
    modal({
      title: 'Envois en échec',
      body: `<ul class="steps">${errors.map(e => `<li><b>${esc(e.who)}</b> : ${esc(e.msg)}</li>`).join('')}</ul>`,
      actions: [{ label: 'Fermer', value: true, cls: 'primary' }],
    });
  return {
    ok() {
      ok++;
      draw();
    },
    fail(who, msg) {
      errors.push({ who, msg });
      draw();
    },
    done(doneLabel) {
      el.classList.add(errors.length ? 'has-err' : 'done');
      el.innerHTML = `<div class="pill-top"><span class="pill-ico">${errors.length ? '⚠' : '✓'}</span><span class="pill-txt">${esc(doneLabel || label)} <b>${ok}/${total}</b>${
        errors.length ? ` · ${errors.length} échec${errors.length > 1 ? 's' : ''} (voir)` : ''
      }</span><button class="pill-x" aria-label="Fermer">✕</button></div>`;
      const remove = () => el.remove();
      el.querySelector('.pill-x').onclick = e => (e.stopPropagation(), remove());
      if (errors.length) el.onclick = showErrors;
      else setTimeout(remove, 6000);
    },
  };
}

export async function confirmBox(title, text, okLabel = 'Confirmer', danger = false) {
  return (
    (await modal({
      title,
      body: `<p>${esc(text)}</p>`,
      actions: [
        { label: 'Annuler', value: false },
        { label: okLabel, value: true, cls: danger ? 'danger' : 'primary' },
      ],
    })) === true
  );
}

// Confirmation forte : il faut retaper le nom.
export async function confirmTyped(title, text, expected) {
  return (
    (await modal({
      title,
      body: `<p>${esc(text)}</p><p>Pour confirmer, tapez <b>${esc(expected)}</b> :</p><input class="input" id="typed" autocomplete="off">`,
      actions: [
        { label: 'Annuler', value: false },
        { label: 'Supprimer définitivement', value: true, cls: 'danger' },
      ],
      validate: (v, root) => {
        const ok = normalize(root.querySelector('#typed').value.trim()) === normalize(expected.trim());
        if (!ok) toast('Le nom ne correspond pas.', 'error');
        return ok;
      },
    })) === true
  );
}

// Formulaire simple : fields = [{name, label, value, type, placeholder, required}]
export async function form(title, fields, okLabel = 'Enregistrer') {
  let values = null;
  const body = fields
    .map(
      f => `<label class="field"><span>${esc(f.label)}</span>${
        f.type === 'textarea'
          ? `<textarea class="input" name="${f.name}" rows="${f.rows || 4}" placeholder="${esc(f.placeholder || '')}">${esc(f.value || '')}</textarea>`
          : f.type === 'select'
          ? `<select class="input" name="${f.name}">${f.options.map(o => `<option value="${esc(o.value)}" ${o.value === f.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
          : `<input class="input" name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder || '')}" ${f.type === 'email' ? 'inputmode="email" autocapitalize="off"' : ''} ${f.datalist ? `list="dl-${f.name}"` : ''}>${
              f.datalist ? `<datalist id="dl-${f.name}">${f.datalist.map(v => `<option value="${esc(v)}">`).join('')}</datalist>` : ''
            }`
      }${f.help ? `<small class="muted">${esc(f.help)}</small>` : ''}</label>`
    )
    .join('');
  const r = await modal({
    title,
    body: `<form onsubmit="return false">${body}</form>`,
    actions: [
      { label: 'Annuler', value: false },
      { label: okLabel, value: true, cls: 'primary' },
    ],
    validate: (v, root) => {
      values = {};
      for (const f of fields) {
        values[f.name] = root.querySelector(`[name="${f.name}"]`).value.trim();
        if (f.required && !values[f.name]) {
          toast(`« ${f.label} » est obligatoire.`, 'error');
          return false;
        }
      }
      return true;
    },
    onOpen: (root, close) => {
      root.querySelectorAll('input').forEach(i =>
        i.addEventListener('keydown', e => {
          if (e.key === 'Enter') root.querySelector('.modal-actions .primary').click();
        })
      );
    },
  });
  return r ? values : null;
}

export function pickFiles({ accept = 'application/pdf', multiple = false, capture = false } = {}) {
  return new Promise(resolve => {
    const i = document.createElement('input');
    i.type = 'file';
    i.accept = accept;
    i.multiple = multiple;
    if (capture) i.setAttribute('capture', 'environment');
    i.onchange = () => resolve([...i.files]);
    i.click();
  });
}

export function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
}

export const safeFileName = s =>
  normalize(s).replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').slice(0, 80) || 'document';

// ---------- Dictée vocale (Web Speech API de Chrome, gratuite) ----------
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const speechSupported = !!SR;
let active = null;

// Pendant la dictée, on empêche l'écran de se mettre en veille (et la tablette de se verrouiller) :
// parler ne compte pas comme une utilisation de l'écran pour Android.
let wakeLock = null;
async function keepAwake(on) {
  if (!('wakeLock' in navigator)) return;
  try {
    if (on && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    } else if (!on && wakeLock) {
      const w = wakeLock;
      wakeLock = null;
      await w.release();
    }
  } catch (e) {
    console.warn('Mise en veille non bloquée :', e.message);
  }
}
// le verrou saute quand l'appli passe en arrière-plan : on le reprend au retour si la dictée continue
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && active) keepAwake(true);
});

// Branche un bouton micro sur une zone de texte. Le texte dicté est ajouté à la fin.
export function attachDictation(button, textarea, onChange) {
  if (!SR) {
    button.disabled = true;
    button.title = "La dictée n'est pas disponible dans ce navigateur (utilisez Chrome).";
    return;
  }
  button.addEventListener('click', () => {
    if (active && active.button === button) return active.stop();
    if (active) active.stop();
    start();
  });

  function start() {
    let stopped = false;
    let rec = null;
    const base = () => textarea.value;
    const interim = document.createElement('div');
    interim.className = 'interim';
    textarea.insertAdjacentElement('afterend', interim);

    const run = () => {
      rec = new SR();
      rec.lang = 'fr-FR';
      rec.interimResults = true;
      rec.continuous = false; // plus fiable sur Android : on relance à chaque pause
      rec.onresult = e => {
        let fin = '',
          tmp = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i];
          if (r.isFinal) fin += r[0].transcript;
          else tmp += r[0].transcript;
        }
        interim.textContent = tmp ? '🎙 ' + tmp : '';
        if (fin) {
          fin = punctuate(fin.trim());
          const cur = base();
          const sep = !cur || /[\s\n]$/.test(cur) ? '' : ' ';
          textarea.value = cur + sep + capitalizeIfNeeded(cur, fin);
          textarea.dispatchEvent(new Event('input', { bubbles: true }));
          onChange && onChange(textarea.value);
        }
      };
      rec.onerror = e => {
        if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
          toast("Accès au micro refusé. Autorisez le micro pour ce site dans Chrome.", 'error');
          stop();
        } else if (e.error === 'network') {
          toast('La dictée nécessite une connexion internet.', 'error');
          stop();
        }
      };
      rec.onend = () => {
        // écran quitté (copie suivante…) : on arrête la dictée et on rend la mise en veille
        if (!stopped && !button.isConnected) return stop();
        if (!stopped) {
          try {
            run();
          } catch {
            stop();
          }
        }
      };
      rec.start();
    };
    const stop = () => {
      stopped = true;
      try {
        rec && rec.stop();
      } catch {}
      button.classList.remove('rec');
      interim.remove();
      if (active && active.button === button) {
        active = null;
        keepAwake(false);
      }
    };
    active = { button, stop };
    button.classList.add('rec');
    keepAwake(true);
    run();
  }
}

// Mots dictés « virgule », « point », « à la ligne » transformés en ponctuation.
function punctuate(t) {
  return t
    .replace(/\s*\bvirgule\b/gi, ',')
    .replace(/\s*\bpoint d'interrogation\b/gi, ' ?')
    .replace(/\s*\bpoint d'exclamation\b/gi, ' !')
    .replace(/\s*\bdeux points\b/gi, ' :')
    .replace(/\s*\bpoint à la ligne\b\s*/gi, '.\n')
    .replace(/\s*\b(à la ligne|nouvelle ligne)\b\s*/gi, '\n')
    .replace(/\s*\bpoint\b(?!\s*(de|d'))/gi, '.');
}
function capitalizeIfNeeded(prev, t) {
  if (!prev.trim() || /[.!?\n]\s*$/.test(prev)) return t.charAt(0).toUpperCase() + t.slice(1);
  return t;
}

// ---------- Grilles d'évaluation ----------
export const DEFAULT_LEVELS = ['Non acquis', "En cours d'acquisition", 'Acquis'];

export function newGrid(mode = 'note') {
  return {
    mode,
    scaleTo: mode === 'note' ? 20 : null,
    levels: [...DEFAULT_LEVELS],
    criteria: [],
  };
}

// Parties d'une grille (ex. « Partie 1 : Présentation de l'entreprise ») : grid.parts = [{ id, label }],
// chaque critère porte l'id de sa partie dans c.part (sans partie : critère « libre », placé avant les parties).
// Renvoie les blocs dans l'ordre d'affichage : [{ part: null | { id, label }, criteria: [...] }].
export function gridSections(grid) {
  const parts = (grid && grid.parts) || [];
  const crits = (grid && grid.criteria) || [];
  const known = c => c.part && parts.some(p => p.id === c.part);
  const out = [];
  const free = crits.filter(c => !known(c));
  if (free.length || !parts.length) out.push({ part: null, criteria: free });
  for (const p of parts) out.push({ part: p, criteria: crits.filter(c => c.part === p.id) });
  return out;
}
// Mode d'une partie (part.mode = 'note' | 'acquis', sinon celui de la grille) et d'un critère (celui de sa partie).
// Ex. grille notée avec une partie « validation d'acquis » sans points, ou l'inverse.
export const partMode = (grid, part) => (part && (part.mode === 'note' || part.mode === 'acquis') ? part.mode : (grid && grid.mode) || 'note');
export const critMode = (grid, c) => partMode(grid, c && c.part ? ((grid && grid.parts) || []).find(p => p.id === c.part) : null);
export const isNoteCrit = (grid, c) => critMode(grid, c) === 'note';
// points d'un critère (0 pour une compétence acquis / non acquis) et critères notés
export const critPts = (grid, c) => (isNoteCrit(grid, c) ? +c.max || 0 : 0);
export const noteCrits = grid => ((grid && grid.criteria) || []).filter(c => isNoteCrit(grid, c));
// La grille donne-t-elle une note ? (au moins un critère noté)
export const isScored = grid => noteCrits(grid).length > 0;
export const levelsOf = grid => (grid && grid.levels && grid.levels.length ? grid.levels : DEFAULT_LEVELS);
export const hasParts = grid => !!(grid && grid.parts && grid.parts.length && grid.criteria && grid.criteria.some(c => c.part && grid.parts.some(p => p.id === c.part)));

// Bonus cochés pour une copie (evaluation._bonus = liste d'identifiants).
export function appliedBonus(grid, evaluation = {}) {
  const ids = (evaluation && evaluation._bonus) || [];
  return ((grid && grid.mode === 'note' && grid.bonuses) || []).filter(b => ids.includes(b.id));
}

// Commentaire envoyé à l'élève : celui de la copie (ou du groupe), puis son commentaire individuel.
export const fullComment = c => [c && c.comment, c && c.individualComment].map(x => (x || '').trim()).filter(Boolean).join('\n\n');

// Malus cochés pour une copie (evaluation[id du malus] = true).
export function appliedMalus(grid, evaluation = {}) {
  return ((grid && grid.mode === 'note' && grid.maluses) || []).filter(m => evaluation && evaluation[m.id]);
}

// Jours de retard d'un devoir à rendre (evaluation._late) : chaque jour retire LATE_PTS point de la note finale.
export const LATE_PTS = 1;
export const lateDays = evaluation => Math.max(0, Math.round(+(evaluation && evaluation._late) || 0));
export const lateLabel = n => `${n} jour${n > 1 ? 's' : ''} de retard`;

// Résultat d'une évaluation : { complete, total, max, scaled, text, short }
// Élève absent (pas de note, hors moyenne) ou devoir non rendu (0) : evaluation._mark = 'absent' | 'missing'.
export const MARKS = { absent: 'Absent', missing: 'Non rendu' };
export const markOf = evaluation => (evaluation && MARKS[evaluation._mark] ? evaluation._mark : null);

// Échelle de niveaux facultative d'une grille en points (grid.levelScale) : un clic sur un niveau
// remplit la note du critère (Abs 0, Ins 25 %, AB 50 %, B 75 %, TB 100 % des points), modifiable ensuite.
// Le niveau choisi est gardé dans evaluation._lv = { [id du critère]: 'b' }.
export const LEVEL_SCALE = [
  { k: 'abs', label: 'Abs', title: 'Absent / non traité', pct: 0 },
  { k: 'ins', label: 'Ins', title: 'Insuffisant', pct: 0.25 },
  { k: 'ab', label: 'AB', title: 'Assez bien', pct: 0.5 },
  { k: 'b', label: 'B', title: 'Bien', pct: 0.75 },
  { k: 'tb', label: 'TB', title: 'Très bien', pct: 1 },
];
// Échelle personnalisée : grid.levelScale = [{ k, label, title, pct }] (ex. grille officielle E6 :
// NE 0 %, NM 15 %, MP 45 %, BM 75 %, EM 100 %). true = échelle par défaut ci-dessus.
export const E6_SCALE = [
  { k: 'ne', label: 'NE', title: 'Non évaluable', pct: 0 },
  { k: 'nm', label: 'NM', title: 'Non maîtrisé', pct: 0.15 },
  { k: 'mp', label: 'MP', title: 'Maîtrise partielle', pct: 0.45 },
  { k: 'bm', label: 'BM', title: 'Bonne maîtrise', pct: 0.75 },
  { k: 'em', label: 'EM', title: 'Excellente maîtrise', pct: 1 },
];
export const scaleOf = grid => (!grid || !grid.levelScale ? [] : Array.isArray(grid.levelScale) && grid.levelScale.length ? grid.levelScale : LEVEL_SCALE);
export const levelOf = (grid, evaluation, id) => scaleOf(grid).find(l => l.k === ((evaluation && evaluation._lv) || {})[id]) || null;

// Arrondi de la note finale (grid.round : 0.5 = au demi-point, 1 = au point, 0.25 = au quart de point)
export const roundNote = (v, step) => (+step > 0 ? Math.round(v / step) * step : Math.round(v * 100) / 100);

// Niveau global d'après la note finale (grid.bands = [{ from, label }], ex. 0 Non maîtrisé, 6 Maîtrise partielle…)
export const FASUP_BANDS = [
  { from: 0, label: 'Non maîtrisé' },
  { from: 6, label: 'Maîtrise partielle' },
  { from: 12, label: 'Bonne maîtrise' },
  { from: 16, label: 'Excellente maîtrise' },
];
export function bandOf(grid, note) {
  if (note == null || !grid || !(grid.bands || []).length) return null;
  const b = [...grid.bands].filter(x => x.label).sort((x, y) => x.from - y.from).filter(x => note >= +x.from - 1e-9).pop();
  return b ? b.label : null;
}

// Sous-notes (grid.reports = [{ id, label, from, to, scaleTo }]) : critères de « from » à « to » (dans l'ordre de la grille),
// leur total ramené sur scaleTo. Ex. report vers la grille officielle : « Développer les performances… » critères 2.1 à 7.2 sur 20.
export function reportCriteria(grid, rp) {
  const cs = (grid && grid.criteria) || [];
  let i = cs.findIndex(c => c.id === rp.from),
    j = cs.findIndex(c => c.id === rp.to);
  if (i < 0) i = 0;
  if (j < 0) j = cs.length - 1;
  if (i > j) [i, j] = [j, i];
  return cs.slice(i, j + 1);
}
export function reportValues(grid, evaluation = {}) {
  if (!grid || !isScored(grid)) return [];
  return (grid.reports || []).map(rp => {
    const cs = reportCriteria(grid, rp).filter(c => isNoteCrit(grid, c));
    const max = cs.reduce((t, c) => t + (+c.max || 0), 0);
    const filled = cs.filter(c => evaluation[c.id] != null);
    const pts = filled.reduce((t, c) => t + evaluation[c.id], 0);
    const top = +rp.scaleTo > 0 ? +rp.scaleTo : max;
    const v = filled.length && max ? roundNote((pts / max) * top, grid.round) : null;
    const range = cs.length ? `critères ${critName(cs[0])} à ${critName(cs[cs.length - 1])}` : '';
    return { ...rp, value: v, top, range, text: v == null ? `– / ${fmtNum(top)}` : `${fmtNum(v)} / ${fmtNum(top)}` };
  });
}
// nom court d'un critère : son numéro s'il en a un (« 2.1 »), sinon son début
export const critName = c => {
  const m = (c.label || '').match(/^\s*(\d+(?:\.\d+)*)[.)]?\s/);
  return m ? m[1] : `« ${(c.label || '').slice(0, 24)}${(c.label || '').length > 24 ? '…' : ''} »`;
};

// Informations à remplir sur chaque copie (grid.fields = [{ id, label }]) : evaluation._f = { [id]: texte }
// Points de vigilance non notés (grid.flags = [{ id, label }]) : evaluation._fl = [ids cochés]
// Check-list (grid.checks = [{ id, label, head? }], head = titre de section) : evaluation._ck = { [id]: statut }, evaluation._ckr = { [id]: remarque }
export const CHECK_STATUSES = [
  { k: 'ok', label: 'Présente et conforme', short: 'Conforme' },
  { k: 'inc', label: 'Présente mais incomplète', short: 'Incomplète' },
  { k: 'abs', label: 'Absente', short: 'Absente' },
  { k: 'nc', label: 'Non concernée', short: 'Non concernée' },
];
export function checkSummary(grid, evaluation = {}) {
  const items = ((grid && grid.checks) || []).filter(x => !x.head);
  if (!items.length) return null;
  const ck = (evaluation && evaluation._ck) || {};
  const n = k => items.filter(x => ck[x.id] === k).length;
  const ok = n('ok'),
    inc = n('inc'),
    abs = n('abs'),
    nc = n('nc');
  const base = items.length - nc;
  const rate = base ? Math.round((ok / base) * 100) : 0;
  return { ok, inc, abs, nc, todo: items.length - ok - inc - abs - nc, total: items.length, rate, text: `${ok} conforme${ok > 1 ? 's' : ''} · ${inc} incomplète${inc > 1 ? 's' : ''} · ${abs} absente${abs > 1 ? 's' : ''} · taux de complétude : ${rate} %` };
}
// Ce qui accompagne la note : informations, points de vigilance cochés, check-list (pour la fiche PDF et le mail)
export function gridExtras(grid, evaluation = {}) {
  const ev = evaluation || {};
  const f = ev._f || {};
  const fields = ((grid && grid.fields) || []).map(x => ({ label: x.label, value: (f[x.id] || '').trim() })).filter(x => x.value);
  const fl = ev._fl || [];
  const flags = ((grid && grid.flags) || []).filter(x => fl.includes(x.id)).map(x => x.label);
  const ck = ev._ck || {},
    ckr = ev._ckr || {};
  const checks = ((grid && grid.checks) || []).map(x => (x.head ? { head: true, label: x.label } : { label: x.label, status: (CHECK_STATUSES.find(s => s.k === ck[x.id]) || {}).label || '', remark: (ckr[x.id] || '').trim() }));
  return { fields, flags, checks: checks.some(x => !x.head) ? checks : [], summary: checkSummary(grid, ev) };
}

// Commentaire écrit sur un critère (evaluation._cc = { [id du critère]: texte })
const ccOf = (evaluation, id) => ((evaluation && evaluation._cc && evaluation._cc[id]) || '').trim();

// Évaluation écrite décomposée en parties (grid.split) : la note finale est la somme des parties
// (comportement par défaut d'une grille en points) ou leur moyenne (grid.combine === 'moyenne').
// Moyenne : chaque partie est ramenée sur la même échelle, puis on fait la moyenne. La note finale est
// sur grid.scaleTo si elle est fixée, sinon sur le barème commun des parties (ou sur 20 s'ils diffèrent).
export const isAverage = grid => !!(grid && grid.mode === 'note' && grid.combine === 'moyenne' && grid.criteria && grid.criteria.length > 1);
export function averageTop(grid) {
  if (+grid.scaleTo > 0) return +grid.scaleTo;
  const maxes = [...new Set(grid.criteria.map(c => +c.max || 0))];
  return maxes.length === 1 && maxes[0] > 0 ? maxes[0] : 20;
}

export function computeResult(grid, evaluation = {}) {
  const mark = markOf(evaluation);
  if (mark === 'absent') return { complete: true, short: 'Absent', lines: [], totalLine: 'Absent : pas de note pour cette évaluation.', mark };
  if (mark === 'missing') {
    if (grid && isScored(grid)) {
      const max = isAverage(grid) ? averageTop(grid) : grid.criteria.reduce((t, c) => t + critPts(grid, c), 0);
      const top = isAverage(grid) ? max : grid.scaleTo || max;
      return { complete: true, total: 0, max, scaled: grid.scaleTo ? 0 : null, short: `0/${fmtNum(top)}`, lines: [], totalLine: `Devoir non rendu : 0 / ${fmtNum(top)}`, mark };
    }
    return { complete: true, short: 'Non rendu', lines: [], totalLine: 'Devoir non rendu.', mark };
  }
  if (!grid || !grid.criteria || !grid.criteria.length) return { complete: true, short: '', lines: [] };
  const lines = [];
  if (isScored(grid)) {
    let total = 0,
      max = 0,
      complete = true,
      acqN = 0,
      acqOk = 0;
    const levels = levelsOf(grid);
    const sub = hasParts(grid);
    for (const sec of gridSections(grid)) {
      // partie en acquis / non acquis : pas de points, chaque compétence avec son niveau
      if (partMode(grid, sec.part) === 'acquis') {
        if (sub && sec.part) {
          const ok = sec.criteria.filter(c => evaluation[c.id] === levels.length - 1).length;
          lines.push({ label: sec.part.label, value: `${ok} / ${sec.criteria.length} acquis`, part: true });
        }
        for (const c of sec.criteria) {
          const v = evaluation[c.id];
          acqN++;
          if (v == null) complete = false;
          else if (v === levels.length - 1) acqOk++;
          lines.push({ label: c.label, value: v == null ? '–' : levels[v] || '–', sub: !!(sub && sec.part), comment: ccOf(evaluation, c.id) });
        }
        continue;
      }
      // ligne de la partie avec son sous-total (« Partie 1 : 5 / 7 »)
      if (sub && sec.part) {
        const pm = sec.criteria.reduce((t, c) => t + (+c.max || 0), 0);
        const filled = sec.criteria.filter(c => evaluation[c.id] != null);
        const pt = filled.reduce((t, c) => t + evaluation[c.id], 0);
        lines.push({ label: sec.part.label, value: filled.length ? `${fmtNum(pt)} / ${fmtNum(pm)}` : `– / ${fmtNum(pm)}`, part: true });
      }
      for (const c of sec.criteria) {
        const v = evaluation[c.id];
        max += +c.max || 0;
        if (v == null) complete = false;
        else total += v;
        const lv = levelOf(grid, evaluation, c.id);
        lines.push({ label: c.label, value: (v == null ? '–' : `${fmtNum(v)} / ${fmtNum(c.max)}`) + (lv ? ` (${lv.title})` : ''), sub: !!(sub && sec.part), comment: ccOf(evaluation, c.id) });
      }
    }
    const avg = isAverage(grid);
    if (avg) {
      // moyenne des parties notées, chacune ramenée sur la note finale
      const top = averageTop(grid);
      const filled = noteCrits(grid).filter(c => evaluation[c.id] != null && +c.max > 0);
      total = filled.length ? Math.round((filled.reduce((t, c) => t + evaluation[c.id] / +c.max, 0) / filled.length) * top * 100) / 100 : 0;
      max = top;
    }
    let scaled = !avg && grid.scaleTo && max ? (total / max) * grid.scaleTo : null;
    // Malus (ex. « Excès d'IA : −1 ») : retirés de la note finale (sur 20 si la note est ramenée sur 20).
    const malus = appliedMalus(grid, evaluation);
    const malusPts = malus.reduce((t, m) => t + (+m.pts || 0), 0);
    for (const m of malus) lines.push({ label: m.label, value: `− ${fmtNum(+m.pts || 0)}`, malus: true });
    // Retard (evaluation._late = nombre de jours) : un jour de retard, un point en moins.
    const late = lateDays(evaluation);
    const latePts = late * LATE_PTS;
    if (late) lines.push({ label: `Retard : ${late} jour${late > 1 ? "s" : ""}`, value: `− ${fmtNum(latePts)}`, malus: true, late: true });
    const minus = malusPts + latePts;
    // Bonus cochés (evaluation._bonus = ids) et participation individuelle (± points, travail de groupe).
    const bonus = appliedBonus(grid, evaluation);
    for (const bn of bonus) lines.push({ label: bn.label, value: `+ ${fmtNum(+bn.pts || 0)}`, bonus: true });
    const partOnly = +(evaluation && evaluation._part) || 0;
    if (partOnly) lines.push({ label: 'Participation individuelle', value: `${partOnly > 0 ? '+' : '−'} ${fmtNum(Math.abs(partOnly))}` });
    const part = partOnly + bonus.reduce((t, bn) => t + (+bn.pts || 0), 0);
    const rawTotal = total;
    if (minus || part) {
      const top = scaled != null ? +grid.scaleTo : max;
      if (scaled != null) scaled = Math.min(top, Math.max(0, scaled - minus + part));
      else total = Math.min(top, Math.max(0, total - minus + part));
    }
    if (grid.round) {
      if (scaled != null) scaled = roundNote(scaled, grid.round);
      else total = roundNote(total, grid.round);
    }
    const short = scaled != null ? `${fmtNum(scaled)}/${grid.scaleTo}` : `${fmtNum(total)}/${fmtNum(max)}`;
    const extras = [malusPts ? `malus − ${fmtNum(malusPts)}` : '', latePts ? `retard − ${fmtNum(latePts)}` : '', part ? `bonus ${part > 0 ? '+' : '−'} ${fmtNum(Math.abs(part))}` : ''].filter(Boolean).join(', ');
    const detail = extras ? `${fmtNum(rawTotal)} / ${fmtNum(max)} points, ${extras}` : `${fmtNum(total)} / ${fmtNum(max)} points`;
    const totalLine = avg
      ? `Note : ${fmtNum(total)} / ${fmtNum(max)} (moyenne des ${noteCrits(grid).length} parties${extras ? ', ' + extras : ''})`
      : scaled != null && (max !== grid.scaleTo || extras)
        ? `Note : ${fmtNum(scaled)} / ${grid.scaleTo} (${detail})`
        : scaled != null
        ? `Note : ${fmtNum(scaled)} / ${grid.scaleTo}`
        : `Note : ${fmtNum(total)} / ${fmtNum(max)}${extras ? ` (${extras})` : ''}`;
    // critères notés (« 9 / 14 critères notés »), niveau global et sous-notes
    const scored = noteCrits(grid).filter(c => evaluation[c.id] != null).length;
    const level = scored ? bandOf(grid, scaled != null ? scaled : total) : null;
    const reports = scored ? reportValues(grid, evaluation) : [];
    const acqLine = acqN ? ` · compétences acquises : ${acqOk} / ${acqN}` : '';
    return { complete, total, max, scaled, short, lines, totalLine: totalLine + (grid.round === 0.5 ? ' (arrondie au demi-point)' : grid.round === 1 ? ' (arrondie au point)' : '') + acqLine, minus, part, late, latePts, scored, level, reports, acqN, acqOk };
  } else {
    const levels = levelsOf(grid);
    let complete = true,
      acquired = 0;
    const sub = hasParts(grid);
    for (const sec of gridSections(grid)) {
      if (sub && sec.part) lines.push({ label: sec.part.label, value: '', part: true });
      for (const c of sec.criteria) {
        const v = evaluation[c.id];
        if (v == null) complete = false;
        else if (v === levels.length - 1) acquired++;
        lines.push({ label: c.label, value: v == null ? '–' : levels[v] || '–', sub: !!(sub && sec.part), comment: ccOf(evaluation, c.id) });
      }
    }
    const short = `${acquired}/${grid.criteria.length} acquis`;
    return { complete, short, lines, totalLine: `Compétences acquises : ${acquired} / ${grid.criteria.length}` };
  }
}

export function resultText(grid, evaluation) {
  const r = computeResult(grid, evaluation);
  if (r.mark) return r.totalLine;
  if (!r.lines.length) return '';
  const x = gridExtras(grid, evaluation);
  const out = [];
  if (x.fields.length) out.push(...x.fields.map(f => `${f.label} : ${f.value}`), '');
  out.push('Évaluation :', ...r.lines.map(l => (l.part ? `\n${l.label}${l.value ? ' : ' + l.value : ''}` : `${l.sub ? '   ' : ''}- ${l.label} : ${l.value}${l.comment ? `\n${l.sub ? '   ' : ''}  ${l.comment.replace(/\n/g, ' ')}` : ''}`)), r.totalLine);
  if (r.level) out.push(`Niveau global : ${r.level}`);
  for (const rp of r.reports || []) out.push(`${rp.label} : ${rp.text}`);
  if (x.flags.length) out.push('', 'Points de vigilance :', ...x.flags.map(f => `- ${f}`));
  if (x.summary && x.summary.todo < x.summary.total) {
    out.push('', `Check-list : ${x.summary.text}`);
    for (const c of x.checks) if (!c.head && c.status && c.status !== 'Présente et conforme' && c.status !== 'Non concernée') out.push(`- ${c.label} : ${c.status.toLowerCase()}${c.remark ? ' (' + c.remark.replace(/\n/g, ' ') + ')' : ''}`);
  }
  return out.join('\n');
}

// Note ramenée sur 20 (grilles en points seulement), ou null.
export function noteOn20(grid, evaluation = {}) {
  if (!grid || !isScored(grid)) return null;
  if (markOf(evaluation) === 'absent') return null;
  if (markOf(evaluation) === 'missing') return 0;
  const r = computeResult(grid, evaluation);
  if (!r.max || !Object.keys(evaluation || {}).some(k => noteCrits(grid).some(c => c.id === k))) return null;
  if (r.scaled != null) return (r.scaled / grid.scaleTo) * 20;
  return (r.total / r.max) * 20;
}

// Valeur affichée dans un tableur : nombre (note) ou texte (acquis).
export function resultCell(grid, evaluation = {}) {
  if (!grid || !grid.criteria || !grid.criteria.length) return '';
  const r = computeResult(grid, evaluation);
  if (markOf(evaluation) === 'absent') return 'ABS';
  if (isScored(grid)) {
    if (!Object.keys(evaluation || {}).length) return '';
    const v = r.scaled != null ? r.scaled : r.total;
    return Math.round(v * 100) / 100;
  }
  return r.short;
}

export const KINDS = [
  { value: 'devoir', label: 'Devoir (copie PDF)' },
  { value: 'projet', label: 'Projet (copie PDF)' },
  { value: 'oral', label: 'Oral (sans copie)' },
  { value: 'groupe', label: 'Travail de groupe' },
  { value: 'controle', label: 'Évaluation écrite en cours (note directe, copie rendue en main propre)' },
];
export const kindLabel = k => ({ devoir: 'Devoir', projet: 'Projet', oral: 'Oral', groupe: 'Travail de groupe', controle: 'Évaluation écrite' })[k] || 'Devoir';
// Sans copie PDF obligatoire : on évalue directement
export const noCopyKind = k => k === 'oral' || k === 'groupe' || k === 'controle';
// Évaluation écrite en cours : pas besoin de construire une grille, une simple note sur 20 suffit (modifiable).
export function noteGrid() {
  return { ...newGrid('note'), scaleTo: null, criteria: [{ id: 'note', label: 'Note', max: 20 }] };
}

export function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Chargement impossible (connexion internet ?)'));
    document.head.appendChild(s);
  });
}

// Image (fichier ou URL) -> PNG en data URL, réduit à max px.
export function imageToDataUrl(src, max = 256) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.naturalWidth * k));
      c.height = Math.max(1, Math.round(img.naturalHeight * k));
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      try {
        resolve(c.toDataURL('image/png'));
      } catch (e) {
        reject(e);
      }
    };
    img.onerror = () => reject(new Error("Image introuvable"));
    img.src = src instanceof Blob ? URL.createObjectURL(src) : src;
  });
}

export const dateOf = a => (a.dueDate ? new Date(a.dueDate + 'T12:00:00') : new Date(a.createdAt || Date.now()));
export const shortDate = d => d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
