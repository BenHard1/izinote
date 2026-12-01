// Code du relais Google Apps Script, à coller dans script.google.com (compte Gmail dédié).
// Le code secret est inséré par l'appli.
// Version 4 : espaces de dépôt des copies (page de dépôt sans compte Google, fichiers rangés dans le Drive).
export const relayScript = secret => `// IziNote – relais d'envoi programmé et espaces de dépôt des copies.
// Garde les mails programmés dans Google Drive (dossier « IziNote – envois programmés »)
// et les envoie depuis ce compte Gmail à l'heure prévue, même si la tablette est éteinte.
// Sert aussi la page où les élèves déposent leur copie (dossier « IziNote – dépôts »).
const SECRET = '${secret}';
const DOSSIER = 'IziNote – envois programmés';
const VERSION = 4; // 2 : copie cachée et plusieurs pièces jointes (devoirs et rappels) ; 3 : mails mis en forme (gras, listes) ; 4 : espaces de dépôt

// 1) Exécutez cette fonction une fois (bouton ▶ Exécuter) et acceptez les autorisations.
function installer() {
  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('envoyerProgrammes').timeBased().everyMinutes(5).create();
  dossier_();
  Logger.log('Relais installé ✓ (vérification toutes les 5 minutes)');
}

// 2) Déployez ensuite en « Application Web » (Exécuter en tant que : moi ; Accès : tout le monde).
function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (d.secret !== SECRET) return json_({ ok: false, error: 'code secret incorrect' });
    const racine = dossier_();
    if (d.action === 'ping') return json_({ ok: true, version: VERSION, quota: MailApp.getRemainingDailyQuota() });
    if (d.action === 'schedule') {
      const m = d.mail;
      supprimer_(racine, m.id + '.json');
      supprimer_(sous_('erreurs'), m.id + '.txt');
      racine.createFile(m.id + '.json', JSON.stringify(m), 'application/json');
      return json_({ ok: true });
    }
    if (d.action === 'cancel') {
      (d.ids || []).forEach(id => supprimer_(racine, id + '.json'));
      return json_({ ok: true });
    }
    if (d.action === 'status') return json_({ ok: true, sent: lire_(sous_('envoyes')), errors: lire_(sous_('erreurs')) });
    if (d.action === 'ack') {
      (d.ids || []).forEach(id => supprimer_(sous_('envoyes'), id + '.txt'));
      return json_({ ok: true });
    }
    if (String(d.action).indexOf('depot_') === 0) return json_(depotAction_(d));
    return json_({ ok: false, error: 'action inconnue' });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function envoyerProgrammes() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;
  try {
    const racine = dossier_();
    const it = racine.getFilesByType('application/json');
    const now = Date.now();
    while (it.hasNext()) {
      const f = it.next();
      let m;
      try { m = JSON.parse(f.getBlob().getDataAsString()); } catch (err) { f.setTrashed(true); continue; }
      if (m.sendAt > now) continue;
      // rappel d'un espace de dépôt : inutile si l'élève a déjà déposé sa copie
      if (m.depot && dejaDepose_(m.depot)) {
        sous_('envoyes').createFile(m.id + '.txt', String(Date.now()));
        f.setTrashed(true);
        continue;
      }
      try {
        const opts = {};
        if (m.fromName) opts.name = m.fromName;
        if (m.bcc) opts.bcc = m.bcc;
        if (m.htmlBody) opts.htmlBody = m.htmlBody;
        const pj = [];
        if (m.pdf) pj.push(Utilities.newBlob(Utilities.base64Decode(m.pdf), 'application/pdf', m.fileName || 'correction.pdf'));
        (m.attachments || []).forEach(a => pj.push(Utilities.newBlob(Utilities.base64Decode(a.b64), a.type || 'application/octet-stream', a.name)));
        if (pj.length) opts.attachments = pj;
        // envoi groupé en copie cachée : le mail est adressé au compte lui-même
        // (adresse lue via Drive, déjà autorisé : pas de nouvelle autorisation à donner)
        GmailApp.sendEmail(m.to || DriveApp.getRootFolder().getOwner().getEmail(), m.subject, m.body, opts);
        sous_('envoyes').createFile(m.id + '.txt', String(Date.now()));
        f.setTrashed(true);
      } catch (err) {
        m.essais = (m.essais || 0) + 1;
        if (m.essais >= 3) {
          sous_('erreurs').createFile(m.id + '.txt', String(err));
          f.setTrashed(true);
        } else {
          f.setContent(JSON.stringify(m));
        }
      }
    }
  } finally {
    lock.releaseLock();
  }
}

function dossier_() {
  const it = DriveApp.getFoldersByName(DOSSIER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(DOSSIER);
}
function sous_(nom) {
  const r = dossier_();
  const it = r.getFoldersByName(nom);
  return it.hasNext() ? it.next() : r.createFolder(nom);
}
function supprimer_(dossier, nom) {
  const it = dossier.getFilesByName(nom);
  while (it.hasNext()) it.next().setTrashed(true);
}
function lire_(dossier) {
  const out = {};
  const it = dossier.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const v = f.getBlob().getDataAsString();
    out[f.getName().replace(/\\.txt$/, '')] = /^\\d+$/.test(v) ? Number(v) : v;
  }
  return out;
}
function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
${DEPOT_CODE}
const PAGE = ${JSON.stringify(DEPOT_PAGE)};
`;

// ---------- Espaces de dépôt des copies (relais version 4) ----------
// Chaque espace est un dossier de « IziNote – dépôts » avec un fichier _izinote.json
// { id, titre, classe, rendu, prof, ouvert, eleves: { jeton: nom } }. Chaque élève a un lien personnel
// (…/exec?d=<espace>&t=<jeton>) : pas de compte Google, et le fichier est rangé à son nom.
// Description de chaque fichier déposé : { t: jeton, at: date, nom: nom d'origine, importe: récupéré par IziNote }.
const DEPOT_CODE = String.raw`
// ---------- Espaces de dépôt des copies ----------
const DEPOTS = 'IziNote – dépôts';
const META = '_izinote.json';
const MAX_MO = 20;

// Page de dépôt pour l'élève (lien personnel reçu par mail)
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (!p.d || !p.t) return HtmlService.createHtmlOutput('<p style="font-family:sans-serif">Relais IziNote actif.</p>');
  let info = { ok: false };
  try {
    const esp = espace_(p.d);
    const nom = esp && esp.meta.eleves[p.t];
    if (nom) info = { ok: true, d: p.d, t: p.t, eleve: nom, titre: esp.meta.titre, classe: esp.meta.classe || '', rendu: esp.meta.rendu || '', prof: esp.meta.prof || '', ouvert: esp.meta.ouvert !== false, max: MAX_MO, fichiers: fichiersEleve_(esp, p.t) };
  } catch (err) {
    info = { ok: false, erreur: String(err) };
  }
  return HtmlService.createHtmlOutput(PAGE.split('%%INFO%%').join(h_(JSON.stringify(info))))
    .setTitle(info.ok ? 'Dépôt – ' + info.titre : 'Dépôt de copie')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// Appelé par la page (google.script.run) : dépose un fichier pour l'élève du lien
function deposer(d, t, nom, type, b64) {
  const esp = espaceEleve_(d, t);
  const octets = Utilities.base64Decode(b64);
  if (octets.length > MAX_MO * 1048576) throw new Error('Fichier trop lourd (' + MAX_MO + ' Mo maximum).');
  nom = String(nom || 'copie').slice(0, 120);
  const f = esp.dossier.createFile(Utilities.newBlob(octets, type || 'application/octet-stream', esp.meta.eleves[t] + ' – ' + nom));
  f.setDescription(JSON.stringify({ t: t, at: Date.now(), nom: nom }));
  return fichiersEleve_(esp, t);
}
// Retire un fichier déposé par erreur (tant que le professeur ne l'a pas récupéré)
function retirer(d, t, id) {
  const esp = espaceEleve_(d, t);
  const f = fichiersEleve_(esp, t).filter(function (x) { return x.id === id; })[0];
  if (!f) throw new Error('Fichier introuvable.');
  if (f.importe) throw new Error('Votre professeur a déjà récupéré ce fichier : il ne peut plus être retiré.');
  DriveApp.getFileById(id).setTrashed(true);
  return fichiersEleve_(esp, t);
}

function depotAction_(d) {
  if (d.action === 'depot_open') {
    const m = d.espace;
    let esp = espace_(m.id);
    if (!esp) {
      const it = DriveApp.getFoldersByName(DEPOTS);
      const racine = it.hasNext() ? it.next() : DriveApp.createFolder(DEPOTS);
      const dossier = racine.createFolder(nomDossier_(m));
      dossier.createFile(META, JSON.stringify(m), 'application/json');
      PropertiesService.getScriptProperties().setProperty('depot_' + m.id, dossier.getId());
      esp = espace_(m.id);
    } else {
      esp.fichier.setContent(JSON.stringify(m));
      if (esp.dossier.getName() !== nomDossier_(m)) esp.dossier.setName(nomDossier_(m));
    }
    return { ok: true, dossier: esp.dossier.getUrl() };
  }
  const esp = espace_(d.id);
  if (!esp) return { ok: false, error: 'espace de dépôt introuvable dans le Drive' };
  if (d.action === 'depot_list') return { ok: true, fichiers: fichiers_(esp) };
  if (d.action === 'depot_get') {
    const f = fichiers_(esp).filter(function (x) { return x.id === d.fichier; })[0];
    if (!f) return { ok: false, error: 'fichier introuvable' };
    const blob = DriveApp.getFileById(f.id).getBlob();
    return { ok: true, nom: f.nom, type: blob.getContentType(), b64: Utilities.base64Encode(blob.getBytes()) };
  }
  if (d.action === 'depot_ack') {
    (d.fichiers || []).forEach(function (id) {
      const f = DriveApp.getFileById(id);
      const x = desc_(f);
      if (!x) return;
      x.importe = Date.now();
      f.setDescription(JSON.stringify(x));
    });
    return { ok: true };
  }
  return { ok: false, error: 'action inconnue' };
}

function espace_(id) {
  const fid = PropertiesService.getScriptProperties().getProperty('depot_' + id);
  if (!fid) return null;
  let dossier;
  try {
    dossier = DriveApp.getFolderById(fid);
    if (dossier.isTrashed()) return null;
  } catch (err) {
    return null;
  }
  const it = dossier.getFilesByName(META);
  if (!it.hasNext()) return null;
  const f = it.next();
  return { dossier: dossier, fichier: f, meta: JSON.parse(f.getBlob().getDataAsString()) };
}
function espaceEleve_(d, t) {
  const esp = espace_(d);
  if (!esp || !esp.meta.eleves[t]) throw new Error('Ce lien de dépôt n’est plus valide : demandez-le à votre professeur.');
  if (esp.meta.ouvert === false) throw new Error('Le dépôt est fermé : contactez votre professeur.');
  return esp;
}
function nomDossier_(m) {
  return [m.titre, m.classe].filter(String).join(' – ').slice(0, 100) + ' (' + String(m.id).slice(-6) + ')';
}
function desc_(f) {
  try {
    const x = JSON.parse(f.getDescription() || '');
    return x && x.t ? x : null;
  } catch (err) {
    return null;
  }
}
// Tous les fichiers déposés : [{ id, t, nom, taille, at, importe }]
function fichiers_(esp) {
  const out = [];
  const it = esp.dossier.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    if (f.isTrashed() || f.getName() === META) continue;
    const x = desc_(f);
    if (!x) continue;
    out.push({ id: f.getId(), t: x.t, nom: x.nom || f.getName(), taille: f.getSize(), at: x.at, importe: x.importe || 0 });
  }
  return out.sort(function (a, b) { return a.at - b.at; });
}
function fichiersEleve_(esp, t) {
  const tz = Session.getScriptTimeZone();
  return fichiers_(esp)
    .filter(function (x) { return x.t === t; })
    .map(function (x) { return { id: x.id, nom: x.nom, quand: Utilities.formatDate(new Date(x.at), tz, "dd/MM/yyyy 'à' HH:mm"), importe: !!x.importe }; });
}
function dejaDepose_(dep) {
  try {
    const esp = espace_(dep.id);
    return !!esp && fichiers_(esp).some(function (x) { return x.t === dep.t; });
  } catch (err) {
    return false;
  }
}
function h_(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
`;

// Page de dépôt affichée à l'élève (servie par le relais). %%INFO%% est remplacé par les données de l'élève.
const DEPOT_PAGE = String.raw`<!doctype html>
<html lang="fr"><head><meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: Montserrat, Arial, Helvetica, sans-serif; background: #F5EDE0; color: #141414; }
  .c { max-width: 540px; margin: 20px auto; background: #fff; border-radius: 16px; padding: 22px 20px; box-shadow: 0 2px 12px rgba(0,0,0,.08); }
  .top { font-size: 13px; font-weight: 700; color: #FF7828; letter-spacing: .02em; }
  h1 { font-size: 21px; margin: 6px 0 4px; line-height: 1.25; }
  .m { color: #6b6257; font-size: 14px; margin: 2px 0; }
  .zone { display: block; border: 2px dashed #FF7828; border-radius: 12px; padding: 22px 14px; text-align: center; margin: 18px 0 12px; cursor: pointer; background: #fffaf5; }
  .zone b { display: block; font-size: 16px; margin-bottom: 4px; }
  .zone input { display: block; margin: 12px auto 0; max-width: 100%; }
  .b { display: block; width: 100%; background: #FF7828; color: #fff; border: 0; border-radius: 10px; padding: 14px; font-size: 16px; font-weight: 700; cursor: pointer; }
  .b:disabled { opacity: .55; cursor: default; }
  .msg { min-height: 22px; margin: 12px 0 0; font-size: 15px; }
  .ok { color: #1d7a3a; font-weight: 700; }
  .err { color: #b3261e; font-weight: 600; }
  h2 { font-size: 15px; margin: 22px 0 6px; }
  ul { list-style: none; padding: 0; margin: 0; }
  li { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 0; border-top: 1px solid #eee3d3; font-size: 14px; }
  li small { color: #6b6257; display: block; }
  .x { background: none; border: 1px solid #d9cbb5; border-radius: 8px; padding: 6px 10px; font-size: 13px; cursor: pointer; }
  .note { font-size: 12px; color: #6b6257; margin-top: 18px; }
</style></head>
<body data-info="%%INFO%%">
<div class="c" id="app"></div>
<script>
(function () {
  var info = JSON.parse(document.body.getAttribute('data-info'));
  var app = document.getElementById('app');
  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  app.appendChild(el('div', 'top', 'IziNote · Dépôt de copie'));
  if (!info.ok) {
    app.appendChild(el('h1', '', 'Lien de dépôt non valide'));
    app.appendChild(el('p', 'm', 'Ouvrez bien le lien reçu par mail, en entier. S’il ne marche toujours pas, demandez-le à votre professeur.'));
    return;
  }
  app.appendChild(el('h1', '', info.titre));
  app.appendChild(el('p', 'm', info.eleve + (info.classe ? ' · ' + info.classe : '')));
  if (info.rendu) app.appendChild(el('p', 'm', 'À rendre ' + info.rendu));
  var msg = el('p', 'msg');
  var fin = el('p', 'note', 'Ce lien est personnel : ne le partagez pas. Votre fichier est envoyé directement à ' + (info.prof || 'votre professeur') + '.');
  if (info.ouvert) {
    var zone = el('label', 'zone');
    zone.appendChild(el('b', '', '📄 Choisir mon fichier'));
    zone.appendChild(el('span', 'm', 'PDF de préférence (ou photo, ou Word) · ' + info.max + ' Mo maximum'));
    var input = el('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = '.pdf,application/pdf,image/*,.docx';
    zone.appendChild(input);
    var btn = el('button', 'b', 'Déposer ma copie');
    app.appendChild(zone);
    app.appendChild(btn);
  } else {
    msg.className = 'msg err';
    msg.textContent = 'Le dépôt est fermé. Contactez votre professeur si besoin.';
  }
  app.appendChild(msg);
  var titre = el('h2', '', 'Mes fichiers déposés');
  var ul = el('ul');
  app.appendChild(titre);
  app.appendChild(ul);
  app.appendChild(fin);

  function dire(t, cls) { msg.className = 'msg ' + (cls || ''); msg.textContent = t; }
  function erreur(e) { if (btn) btn.disabled = false; dire((e && e.message) || String(e), 'err'); }
  function liste(l) {
    ul.innerHTML = '';
    titre.style.display = l.length ? '' : 'none';
    l.forEach(function (f) {
      var li = el('li');
      var t = el('div', '', '✓ ' + f.nom);
      t.appendChild(el('small', '', 'Déposé le ' + f.quand + (f.importe ? ' · reçu par votre professeur' : '')));
      li.appendChild(t);
      if (info.ouvert && !f.importe) {
        var x = el('button', 'x', 'Retirer');
        x.onclick = function () {
          if (!confirm('Retirer « ' + f.nom + ' » ?')) return;
          x.disabled = true;
          google.script.run.withSuccessHandler(function (l2) { liste(l2); dire('Fichier retiré.'); }).withFailureHandler(erreur).retirer(info.d, info.t, f.id);
        };
        li.appendChild(x);
      }
      ul.appendChild(li);
    });
  }
  liste(info.fichiers || []);
  if (!info.ouvert) return;

  btn.onclick = function () {
    var fs = Array.prototype.slice.call(input.files || []);
    if (!fs.length) return dire('Choisissez d’abord votre fichier.', 'err');
    var trop = fs.filter(function (f) { return f.size > info.max * 1048576; })[0];
    if (trop) return dire('« ' + trop.name + ' » est trop lourd (' + info.max + ' Mo maximum).', 'err');
    btn.disabled = true;
    var i = 0;
    (function suivant() {
      if (i >= fs.length) {
        btn.disabled = false;
        input.value = '';
        return dire(fs.length > 1 ? 'Merci, vos ' + fs.length + ' fichiers sont bien déposés ✓' : 'Merci, votre copie est bien déposée ✓', 'ok');
      }
      var f = fs[i++];
      dire('Envoi de « ' + f.name + ' »' + (fs.length > 1 ? ' (' + i + '/' + fs.length + ')' : '') + '… ne fermez pas la page.');
      var r = new FileReader();
      r.onerror = function () { erreur('Impossible de lire « ' + f.name + ' ».'); };
      r.onload = function () {
        var b64 = String(r.result).split(',')[1] || '';
        google.script.run.withSuccessHandler(function (l) { liste(l); suivant(); }).withFailureHandler(erreur).deposer(info.d, info.t, f.name, f.type, b64);
      };
      r.readAsDataURL(f);
    })();
  };
})();
</script>
</body></html>`;
