# IziNote

IziNote est une web app gratuite pour corriger les copies PDF de ses étudiants sur une tablette (stylet Samsung S Pen), avec grilles d'évaluation, commentaires dictés et envoi des corrections par e-mail.

![IziNote](assets/logo-complet.png)

Charte graphique : noir `#141414`, orange `#FF7828`, beige `#F5EDE0` · typographie Montserrat.

## Ce que fait l'appli

- **Rangement** : École › Classe › Devoir / projet › Étudiant. Tout s'ajoute à la main (bouton « + »). Les étudiants peuvent aussi être collés depuis un tableur.
- **Copies** : import un par un (📎) ou en lot. Fichiers acceptés : PDF, Word (.docx) et photos ; les fichiers Word et les photos sont convertis en PDF dans la tablette. L'appli devine l'étudiant d'après le nom du fichier, et vous vérifiez avant de valider. Plusieurs documents pour un même élève sont assemblés à la suite, et « 📎 Ajouter un document » dans l'écran de correction en ajoute d'autres sans perdre les annotations.
- **Correction au stylet** : stylo (4 couleurs + vos couleurs avec « ＋ », 4 épaisseurs qui restent les mêmes à l'écran quand on zoome), tampons 🏷️ (✓, ✗, ★, « Très bien », « À revoir »… vos propres tampons texte, et des tampons image comme un logo, importés avec « ＋ Tampon » › « Importer une image » ; touchez un tampon posé pour l'agrandir, le réduire ou le supprimer), surligneur, texte, gomme, annuler/rétablir, zoom. Avec « Stylet seul », le doigt sert à défiler et à zoomer (pincer) sans laisser de trace.
- **Vidéos dans les corrections** : outil 🎬 dans la barre d'outils, puis touchez l'endroit de la page où placer la vidéo. Trois choix : « 🎥 Filmer maintenant » (caméra avant ou arrière de la tablette, 10 min au maximum, qualité réduite pour un fichier léger, environ 8 Mo par minute), « 📁 Choisir une vidéo » (fichier déjà sur la tablette) ou « 🔗 Lien » (YouTube, Drive, ENT…). Une pastille orange « ▶ Vidéo 1 » apparaît sur la page : touchez-la pour regarder la vidéo, lui donner un titre ou la supprimer, faites-la glisser pour la déplacer. Marche pour les copies notées comme pour les corrections libres.
  - *Côté élève* : un PDF ne peut pas lire une vidéo. À l'envoi (ou au téléchargement du PDF corrigé), IziNote dépose donc chaque vidéo filmée ou importée dans le Google Drive du Gmail dédié, dossier « IziNote – vidéos », en accès « toute personne ayant le lien » (le lien n'est donné qu'à l'élève). Dans le PDF corrigé, la pastille « ▶ Vidéo 1 » est cliquable à l'endroit où vous l'avez posée, et la fiche d'évaluation (ou la page de commentaire) liste les vidéos avec un **QR code** à scanner si la copie est imprimée. Le mail rappelle aussi les liens.
  - *Sans Google Drive* (Gmail pas relié, API Drive pas activée…) : la vidéo est jointe au PDF lui-même (pièce jointe, à ouvrir avec Adobe Acrobat Reader, icône trombone), jusqu'à 18 Mo de vidéo par copie.
  - Il faut l'**API Google Drive** activée dans votre projet Google Cloud (comme pour la synchronisation) ; Google demande une fois d'autoriser IziNote à créer ses propres fichiers dans le Drive (IziNote ne voit pas le reste du Drive).
- **Mise en forme** : au-dessus des commentaires, des consignes et des messages aux élèves, les boutons **G** (gras), *I* (italique), S (souligné), « • Liste » et « 1. Liste ». Sélectionnez le texte puis touchez un bouton (touchez de nouveau pour enlever). Un aperçu s'affiche dessous. Les mails partent mis en forme, et la fiche PDF reprend le gras, l'italique, le souligné et les listes.
- **Correcteur d'orthographe** : pendant que vous écrivez (ou après une dictée), IziNote vérifie le texte et propose les corrections sous la zone : touchez une correction pour l'appliquer, ou « Tout corriger ». Le bouton « ✓ Orthographe » vérifie à la demande ; la case « auto » coupe la vérification automatique. La correction passe par LanguageTool, un correcteur en ligne gratuit (il faut internet) : le texte vérifié lui est envoyé, sans le nom de l'élève sauf s'il figure dans le texte.
- **Commentaire oral** : bouton 🎙 pour dicter, retranscrit en texte (dictée gratuite de Chrome, il faut internet). Dites « virgule », « point » ou « à la ligne » pour la ponctuation.
- **Grilles d'évaluation** propres à chaque devoir :
  - *Notation* : critères avec un nombre de points, note ramenée sur 20 (ou autre) si vous le souhaitez, et des malus facultatifs (ex. « Excès d'IA » − 1) à cocher en corrigeant, retirés de la note finale ;
  - *Acquis / non acquis* : compétences avec des niveaux que vous choisissez (par défaut Non acquis / En cours d'acquisition / Acquis).
  - *Parties* : « + Partie » range les critères en sous-parties (ex. « Partie 1 : Présentation de l'entreprise » avec Date de création 1 pt, Gamme produit 2 pts, Concurrence 2 pts ; « Partie 2 : Animation » avec Justification 2 pts…). Chaque partie affiche son sous-total en corrigeant, sur la fiche PDF et dans le mail. Une grille importée en photo ou en PDF repère les titres de partie : écrits en gras ou plus gros, commençant par « Partie 1 : … », ou une ligne sans points juste avant des critères notés. Dans la fenêtre de vérification, ils apparaissent précédés de « ## ».
  - *Échelle de niveaux* (facultative, dans la grille) : « Échelle de niveaux pour chaque critère : Abs · Ins · AB · B · TB ». En évaluant, un niveau touché remplit la note du critère (Abs 0, Ins ¼, AB ½, B ¾, TB tous les points), modifiable ensuite ; le niveau figure sur la fiche et dans le mail.
  - *Écran de notation des oraux et travaux de groupe* (et des grilles avec échelle) : titre de partie souligné d'un trait avec son sous-total, puis une ligne par critère : nom et niveaux à gauche, case de note au milieu, commentaire à droite.
  - *Commentaire par critère* : en évaluant, « 💬 Ajouter un commentaire » sous un critère (ex. « Présentation du produit : 3/4 – support clair »). Il apparaît sous le critère sur la fiche PDF et dans le mail.
  - Les grilles modèles (« Grilles ») se réutilisent d'un devoir à l'autre.
- **Envoi** : quand la classe est corrigée, l'appli le signale et propose d'envoyer. Chaque étudiant reçoit sur son e-mail son PDF corrigé (annotations + une page « Fiche d'évaluation » avec la grille et votre commentaire). L'envoi passe par votre Gmail dédié.
- **Envoyer un document à la classe** : bouton « ✉ Envoyer un document » sur la page de la classe. Écrivez un objet et un message (ou dictez-le), joignez un ou plusieurs fichiers (25 Mo au total maximum), puis cochez les élèves. Un seul mail part, avec les élèves en copie cachée. Les envois sont listés en bas de la page de la classe.
- **Envois programmés** : dans la fenêtre d'envoi, cochez « ⏰ Programmer l'envoi » et choisissez la date et l'heure. Sans rien installer, IziNote envoie à l'heure prévue s'il est ouvert, sinon à la prochaine ouverture. Pour un envoi même tablette éteinte, installez une fois le « relais d'envoi programmé » (Réglages, environ 5 minutes) : un petit script Google gratuit dans votre Gmail dédié.
- **Devoirs à rendre et rappels** : sur la page d'un devoir, « Préparer le devoir ». Choisissez la date de rendu, écrivez (ou dictez) les consignes et ajoutez les documents de travail. Ensuite, « ✉ Envoyer aux élèves » envoie un seul mail avec les élèves en copie cachée, tout de suite ou à une date choisie. IziNote envoie aussi des rappels **1 semaine avant** et **le jour du rendu**, à l'heure choisie (8 h par défaut), avec les documents s'ils sont cochés. Si vous changez la date de rendu, les rappels suivent. Sans relais, les rappels partent quand IziNote est ouvert ; avec le relais, ils partent même tablette éteinte. Si vous avez installé le relais avant cette version, recopiez son code (Réglages), relancez la fonction « installer » (▶ Exécuter) puis, dans script.google.com, « Déployer › Gérer les déploiements › ✎ › Nouvelle version ».
- **Espace de dépôt des copies** : sur la page d'un devoir ou d'un projet, « Créer un espace de dépôt » (seulement pour les devoirs que vous choisissez). IziNote crée un dossier dans le Google Drive du Gmail dédié (« IziNote – dépôts »). Chaque élève reçoit alors, dans le mail du devoir et dans les rappels, **son lien de dépôt personnel** : une petite page où il dépose son PDF (ou une photo, ou un fichier Word), **sans compte Google**, et voit ce qu'il a déposé (il peut retirer un fichier envoyé par erreur tant que vous ne l'avez pas récupéré). Les rappels ne partent qu'aux élèves qui n'ont pas encore déposé. Sur la page du devoir, « 📥 Récupérer les copies » importe d'un coup tous les fichiers déposés, chacun dans la copie du bon élève, prêts à corriger (un dépôt en plus arrive à la suite, sans perdre les annotations). « 👀 Suivi et liens » montre qui a déposé, quand (dépôts en retard signalés) et permet de copier le lien d'un élève ; « ✉ Envoyer les liens » l'envoie tout de suite à ceux qui n'ont pas encore déposé ; « Fermer le dépôt » bloque les nouveaux dépôts. Cela passe par le relais Google (Réglages), à jour (version 4) : recopiez son code, relancez « installer », puis « Déployer › Gérer les déploiements › ✎ › Nouvelle version ».
- **Ajouter à l'agenda** : à l'envoi d'un devoir, d'un oral ou d'un contrôle, la case « 📅 Permettre aux élèves d'ajouter… à leur agenda » (cochée par défaut) joint au mail un fichier agenda (.ics) avec la date et une alarme pour chaque rappel choisi, et ajoute à la fin du message un lien « Google Agenda ». Pour un contrôle sans annonce, le fichier part avec les rappels. Pour vous, le bouton « 📅 Mon agenda » sur la page de l'évaluation télécharge le même fichier ou ouvre Google Agenda.
- **Évaluation écrite en cours (contrôle)** : type « Évaluation écrite » à la création. Pas de grille à construire (une note sur 20 est prête, modifiable) ni de PDF obligatoire (« Joindre la copie scannée » reste possible). La note est obligatoire pour valider ; l'envoi des notes par mail est facultatif, la copie étant rendue en main propre. Sur la page du contrôle, « Préparer les rappels » : date du contrôle, ce qu'il faut réviser, le cours et les exercices à refaire en pièces jointes, puis « 🔔 Programmer les rappels » : les élèves reçoivent un mail **une semaine avant** et **la veille** (le jour J en option), avec une annonce immédiate en option.
- **Saisie des notes en liste** : sur la page d'une évaluation notée par une simple note (évaluation écrite en cours, ou toute grille à un seul critère en points), « 📝 Saisir les notes en liste » affiche tous les élèves avec une case pour la note, et « Absent » / « Non rendu ». Entrée passe à l'élève suivant ; plus besoin d'ouvrir la fiche de chacun.
- **Évaluation écrite en plusieurs parties** : sur la page d'une évaluation écrite en cours, « ✂ Décomposer en parties » remplace la note unique par une note par partie (ex. Partie 1 sur 10, Partie 2 sur 10, renommables, autant de parties que voulu). La note finale est au choix la **somme** des parties (éventuellement ramenée sur 20) ou leur **moyenne**. La saisie en liste affiche alors une case par partie et la note finale calculée en direct ; la fiche de l'élève montre le détail des parties. « Revenir à une note unique » annule la décomposition.
- **Photographier une liste de notes** : dans cette même fenêtre, « 📸 Photographier une liste » (ou « Importer une photo ou un PDF »). IziNote lit la liste (nom puis note sur chaque ligne, « abs » pour un absent, « 7/10 » converti si besoin), reconnaît les élèves même avec une petite faute, et pré-remplit les notes. Les lignes lues sont surlignées (en orange si le nom est incertain) et les lignes non attribuées sont listées : vérifiez puis « Enregistrer les notes ». La lecture se fait dans la tablette, sans internet ; elle marche bien avec une liste imprimée ou écrite lisiblement, moins avec une écriture rapide.
- **Copier une évaluation dans une autre classe** : menu ⋮ de l'évaluation › « Copier dans une autre classe ». Cochez une ou plusieurs classes et choisissez la date : la grille, les consignes, les documents et les rappels choisis sont repris. Les notes, copies, groupes et envois restent dans la classe d'origine.
- **Logo des écoles** : touchez le carré à gauche du nom de l'école. Vous pouvez choisir une image, ou donner l'adresse du site de l'école pour qu'IziNote récupère son logo. Le logo apparaît aussi sur les fiches PDF.
- **Grilles par matière** : chaque grille et chaque évaluation peut avoir une matière. Dans « Grilles », les modèles sont rangés par matière.
- **Importer une grille existante** : depuis un PDF ou une photo (bouton « Photographier »). IziNote lit le texte (aussi sans internet) et propose les critères avec leurs points. Vous les vérifiez avant de valider.
- **Oraux et travaux de groupe** : à la création d'une évaluation, choisissez le type « Oral » ou « Travail de groupe ».
  - Pour un groupe : créez les groupes, puis évaluez chaque groupe une seule fois. La note et le commentaire sont reportés sur la fiche de chaque membre.
  - Un membre absent ou qui n'a pas rendu : sur l'écran d'évaluation du groupe, « 🚫 Absent » ou « 📭 Non rendu » sous son nom (en bas). Il ne reçoit pas la note du groupe (absent : hors moyenne ; non rendu : 0). Touchez de nouveau pour annuler : sa fiche reprend la note du groupe.
  - Pour individualiser la note d'un élève, ouvrez sa ligne : il garde alors sa propre note.
  - **Chronomètre** : bouton « ⏱ Chronomètre » sur la page de l'oral, ou ⏱ en haut de l'écran d'évaluation. Démarrer, pause, remise à zéro, et ⚑ « Tour » pour noter le temps de chaque passage. Il reste affiché quand on passe d'un groupe à l'autre.
  - **Écran d'évaluation d'un groupe** : « Questions et notes » et « Commentaire » côte à côte, puis les commentaires individuels de chaque membre à la fin.
  - **Roue du hasard** : bouton « 🎡 Roue du hasard » sur la page d'un oral ou d'un travail de groupe. La roue tire le groupe (ou l'élève) qui passe ; « Relancer » tourne sans ceux déjà passés. Touchez un nom pour écarter un absent. L'ordre de passage est gardé et affiché sur la page.
  - **Consignes** : « Préparer les consignes » sur la page de l'oral ou du travail de groupe (date, consignes communes, documents, et pour un travail de groupe des consignes propres à chaque groupe, par exemple le sujet de l'exposé). À l'envoi, choisissez « Un seul mail à tous » (copie cachée) ou « Un mail individuel à chaque élève » : chacun reçoit « Bonjour {prenom}, », son groupe avec ses coéquipiers et les consignes de son groupe. Un aperçu montre le mail d'un élève avant l'envoi. L'envoi individuel peut aussi être programmé ; les rappels partent ensuite en un seul mail en copie cachée.
- **Récap par étudiant** : bouton « Récap » dans la liste des étudiants. On y trouve les notes, la moyenne sur 20, les compétences et les commentaires, par période ou sur toute l'année. Le récap s'exporte en PDF pour remplir le livret scolaire.
- **Corrections libres (hors note)** : sur la fiche d'un élève (« Récap »), « + Corriger un document » : donnez un titre (ex. « Brouillon de rapport »), choisissez le document (PDF, Word ou photo) et corrigez-le avec tous les outils habituels (stylo, tampons, texte…) et un commentaire. Pas de grille ni de note : la correction ne compte dans aucune moyenne ni dans l'export Excel. Depuis l'écran de correction, « ⬇ Télécharger le PDF corrigé » ou « ✉ Envoyer à l'élève » (son PDF annoté, avec votre commentaire). Les corrections libres sont listées en bas de la fiche de l'élève (renommer ✎, supprimer 🗑).
- **Export Excel** : bouton « Exporter les notes » sur la page de la classe. Le fichier contient une ligne par élève : nom, prénom, puis une colonne par évaluation (titre et date) avec la note, et la moyenne. Une 2ᵉ feuille donne les compétences.
- **Semestres** : menu ⋮ de la classe › « Clôturer … ». La période en cours passe dans les archives de la classe et une nouvelle commence.
- **Clôturer une évaluation** : menu ⋮ de l'évaluation › « Clôturer et archiver ». Elle quitte la liste « Évaluations en cours » de la classe (les rappels pas encore partis sont annulés). « Rouvrir » la remet en cours.
- **Archives de la classe** : bouton « 🗄 Archives » à côté de « + Évaluation ». On y trouve les évaluations clôturées et celles des périodes terminées, rangées par période, avec une recherche. Ouvrez-en une pour revoir les notes et la grille, ou pour la copier dans une autre classe (menu ⋮).
- **📚 Tous les devoirs** (page d'accueil) : la bibliothèque des devoirs, d'une année sur l'autre. Chaque évaluation clôturée y est gardée, rangée par classe, année et école, avec son titre, son type, sa matière, ses consignes, ses documents et sa grille, **sans aucune note ni donnée d'élève**. Quand vous supprimez une classe, toutes ses évaluations y sont gardées de la même façon : vous restez conforme au RGPD sans perdre votre travail. « Réutiliser » recrée l'évaluation dans une classe, avec la date choisie. « + Dossier » crée des dossiers de rangement à votre guise (renommer, supprimer) et 📁 range un devoir dans un dossier. 🗑 retire un devoir de la bibliothèque.
- **Fin d'année** : sur la page de la classe, menu ⋮ › « Supprimer la classe ». Cela supprime ses étudiants, devoirs et copies ; les consignes et grilles restent dans « 📚 Tous les devoirs ». Pour confirmer, il faut retaper le nom de la classe.
- **Tablette en portrait** : l'écran de correction s'adapte. La barre d'outils passe sur deux lignes et le panneau d'évaluation se place sous la copie au lieu de la recouvrir.
- **Synchronisation entre appareils** : Réglages › « Synchronisation entre appareils ». Les données (classes, copies et leurs PDF, corrections, grilles, réglages) sont copiées dans un dossier caché du Google Drive du Gmail dédié. Vous les retrouvez ainsi sur la tablette et sur l'ordinateur. Ensuite, tout se fait seul pendant que l'appli est ouverte. Quand Google demande de reconfirmer la connexion (toutes les heures), le nuage en haut à droite a un point orange : touchez-le.
- **Sauvegarde** : Réglages › Exporter / Restaurer (un fichier .json à ranger dans Google Drive, par exemple).

Les données sont stockées dans le navigateur de chaque appareil. Rien n'est envoyé ailleurs, sauf les mails et, si vous l'activez, la synchronisation vers votre propre Google Drive. Pensez à exporter une sauvegarde de temps en temps.

## Synchronisation entre appareils (une fois, 2 minutes)

1. Dans le projet Google Cloud de la connexion Gmail, activez l'**API Google Drive** : <https://console.cloud.google.com/apis/library/drive.googleapis.com>, puis « Activer ».
2. Sur chaque appareil (tablette, ordinateur) : ouvrez IziNote à la même adresse, collez l'ID client dans Réglages, puis cochez « Synchroniser cet appareil ». Google demande d'autoriser l'accès au Drive : acceptez.

IziNote n'a accès qu'à son propre dossier caché (`appDataFolder`) et aux fichiers qu'il crée lui-même (vidéos de correction), pas au reste de votre Drive. Si vous travaillez sur deux appareils sans connexion, tout est rassemblé à la synchronisation suivante : pour un même élément, la version modifiée en dernier l'emporte.

## Mise en ligne (gratuite, avec GitHub Pages)

1. Dans ce dépôt GitHub : **Settings › Pages**, puis « Source : Deploy from a branch », branche `main`, dossier `/ (root)`, et **Save**.
2. Au bout d'une minute, l'appli est en ligne à l'adresse `https://<votre-identifiant>.github.io/<nom-du-dépôt>/`.

## Installation sur la tablette Samsung

1. Ouvrez l'adresse ci-dessus dans **Chrome**.
2. Menu ⋮ › **Ajouter à l'écran d'accueil** (ou « Installer l'application »).
3. L'appli s'ouvre alors en plein écran, comme une vraie application, et fonctionne même hors connexion (sauf la dictée et l'envoi des mails).

Utilisez toujours la même adresse et le même navigateur : les données sont liées à l'adresse de l'appli.

## Connexion Gmail (une seule fois, environ 10 minutes)

À faire de préférence sur un ordinateur, en étant connecté avec le **Gmail dédié** :

1. Ouvrez <https://console.cloud.google.com/projectcreate> et créez un projet, par exemple « Correction ».
2. Activez l'**API Gmail** : <https://console.cloud.google.com/apis/library/gmail.googleapis.com>, puis « Activer ».
3. Menu **Google Auth Platform** (anciennement « Écran de consentement OAuth ») › Commencer :
   - nom de l'application au choix, e-mail d'assistance = le Gmail dédié ;
   - audience : **Externe** ;
   - dans **Audience › Utilisateurs test**, ajoutez le Gmail dédié.
4. Menu **Clients** › **Créer un client** :
   - type : **Application Web** ;
   - « Origines JavaScript autorisées » : `https://<votre-identifiant>.github.io` (sans le nom du dépôt ni de `/` final).
5. Copiez l'**ID client** (il finit par `.apps.googleusercontent.com`).
6. Dans l'appli, ouvrez **Réglages**, collez l'ID client, enregistrez, puis cliquez sur « Envoyer un mail de test ».

Au premier envoi, Google affiche « Google n'a pas validé cette application ». C'est normal pour une application personnelle : cliquez sur « Continuer ». L'autorisation dure une heure ; après, Google redemande simplement de confirmer d'un clic.

C'est gratuit : un compte Gmail peut envoyer environ 500 mails par jour.

## Notes techniques

- HTML/CSS/JavaScript sans framework ni étape de compilation. Les bibliothèques sont incluses dans `lib/` : [pdf.js](https://mozilla.github.io/pdf.js/) 3.11 (affichage), [pdf-lib](https://pdf-lib.js.org/) 1.17 (PDF corrigés et récaps), [SheetJS](https://sheetjs.com/) 0.18 (export Excel) et [Tesseract.js](https://tesseract.projectnaptha.com/) 5.1 avec le français (lecture des grilles en photo).
- Données dans IndexedDB ; `sw.js` met l'appli en cache pour qu'elle fonctionne hors ligne.
- Envoi par l'API Gmail (`gmail.send`) avec Google Identity Services, directement depuis le navigateur, sans serveur.
- Vidéos (`js/video.js`) : fichiers gardés dans la copie (IndexedDB), publiés avec l'API Google Drive (`drive.file`, envoi « reprenable » puis partage par lien) ; QR codes par [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator) 1.4.4 (licence MIT, `lib/qrcode.js`).
- Synchronisation (`js/sync.js`) par l'API Google Drive (`drive.appdata`) : un fichier `izinote-donnees.json` et un fichier par PDF de copie. Les suppressions sont gardées dans le magasin IndexedDB `tombstones` pour être reportées sur les autres appareils.
- Pour tester en local : `python3 -m http.server` dans ce dossier, puis <http://localhost:8000>.
