import { version } from "../package.json";
import { choisirEtablissement, expliquerQr } from "./assistant.ts";
import { Client } from "./client.ts";
import { BAREME_PAR_DEFAUT, modifierBareme } from "./conversion.ts";
import { dessinerCourbe } from "./courbe.ts";
import { evolutionMoyenne, type Dossier, type Fichier } from "./modele.ts";
import {
  coffre, demanderAcces, effacerEtat, enregistrerEtablissement, enregistrerEtat, lireEtablissement, lireEtat, lireImageQr, ouvrir, transport,
  type EtablissementChoisi, type Etat,
} from "./plateforme.ts";
import { ConnexionRefusee, lireQr, type QrPronote } from "./pronote.ts";
import { adresseParents } from "./recherche.ts";
import { coefficient, modifierRegles, REGLES_PAR_DEFAUT, type ReglageRecompense } from "./recompenses.ts";
import { e, lienEtablissement, semaineAffichee, VUES, type Filtres, type Onglet } from "./vues.ts";

const app = document.querySelector<HTMLDivElement>("#app")!;
const annonce = document.querySelector<HTMLDivElement>("#annonce")!;

let etat: Etat | undefined;
let enfant = "";
let onglet: Onglet = "accueil";
let filtres: Filtres = { periode: "", recherche: "", passes: false, carnet: "", courbe: false, semaine: 0, jour: 0, demo: false };
// L'adresse fixée à la construction (voir .env.example) sert tant qu'aucun établissement n'est choisi.
let etablissement: EtablissementChoisi = { nom: "", url: import.meta.env.VITE_PRONOTE_URL ?? "" };
let qr: QrPronote | undefined;
let occupe = false;
let erreur = "";
let derniereTentative = 0;

const client = new Client(transport, coffre, demanderPin);

function message(x: unknown): string {
  const nom = x instanceof Error ? x.name : "";
  const texte = x instanceof Error ? x.message : String(x);
  if (texte.startsWith("RESEAU:")) return "Pronote est injoignable. Vérifiez votre connexion Internet.";
  if (nom === "BadCredentialsError") return "Pronote a refusé la connexion.";
  if (nom === "SuspendedIPError") return "Pronote a suspendu temporairement votre adresse IP. Attendez avant de réessayer.";
  if (nom === "RateLimitedError") return "Trop de demandes envoyées à Pronote. Réessayez dans quelques minutes.";
  if (nom === "PageUnavailableError" || nom === "BusyPageError") return "Pronote est momentanément indisponible.";
  if (nom === "SessionExpiredError") return "La session Pronote a expiré. Réessayez.";
  if (nom === "AccessDeniedError" || nom === "AccountDisabledError") return "Ce compte n'a pas accès à cette page de Pronote.";
  return texte || "Une erreur inattendue s'est produite.";
}

let minuterie: ReturnType<typeof setTimeout>;
function annoncer(texte: string): void {
  annonce.textContent = texte;
  clearTimeout(minuterie);
  minuterie = setTimeout(() => { annonce.textContent = ""; }, 7000);
}

function demanderPin(): Promise<string | null> {
  return new Promise((ok) => {
    const d = document.createElement("dialog");
    d.innerHTML = `<form method="dialog"><h2>Double authentification</h2>
      <label>Code PIN de votre compte Pronote<input name="pin" type="password" inputmode="numeric" autocomplete="off" required /></label>
      <div class="actions"><button value="non" formnovalidate class="secondaire">Annuler</button><button value="oui">Valider</button></div></form>`;
    d.addEventListener("close", () => {
      ok(d.returnValue === "oui" ? d.querySelector("input")!.value : null);
      d.remove();
    });
    document.body.append(d);
    d.showModal();
  });
}

// ---------- Connexion ----------

const ANDROID = /Android/.test(navigator.userAgent);

function afficherConnexion(): void {
  app.innerHTML = `<main class="connexion">
    <h1>Scolibri</h1><p>Les résultats, les cours et les documents Pronote de vos enfants.</p>
    ${erreur ? `<p class="erreur" role="alert">${e(erreur)}</p>` : ""}
    ${qr ? `<form id="pin" class="carte"><p><strong>QR code reconnu.</strong></p>
        <label>Code à 4 chiffres choisi dans Pronote
          <input name="pin" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" required ${occupe ? "disabled" : ""} /></label>
        <div class="actions"><button type="button" class="secondaire" data-action="autre-qr" ${occupe ? "disabled" : ""}>Autre QR code</button>
          <button ${occupe ? "disabled" : ""}>${occupe ? "Connexion…" : "Se connecter"}</button></div></form>`
      : `<section class="carte"><h2>Avec vos identifiants</h2>
        <p>${etablissement.url ? `${etablissement.nom ? `<strong>${e(etablissement.nom)}</strong> ` : ""}${lienEtablissement(etablissement.url)}` : "Indiquez d'abord l'établissement de votre enfant."}</p>
        <div class="aides"><button type="button" ${etablissement.url ? `class="secondaire"` : ""} data-action="etablissement" ${occupe ? "disabled" : ""}>${etablissement.url ? "Changer d'établissement" : "Trouver mon établissement"}</button></div>
        ${etablissement.url ? `<button type="button" class="principal" data-action="ent" ${occupe ? "disabled" : ""}>${occupe ? "Connexion en cours…" : "Se connecter avec l'ENT ou Pronote"}</button>
        <small>La page habituelle de votre ENT, d'ÉduConnect ou de Pronote s'ouvre. Scolibri ne lit pas votre mot de passe. Si l'ENT affiche son accueil, cliquez-y sur Pronote.</small>` : ""}</section>
      <section class="carte"><h2>Avec un QR code</h2>
        <ol><li>Sur un ordinateur, ouvrez Pronote${etablissement.url ? ` : ${etablissement.nom ? `<strong>${e(etablissement.nom)}</strong> ` : ""}${lienEtablissement(etablissement.url)}` : " depuis l'ENT, ou cherchez son adresse ci-dessus"}.${ANDROID && etablissement.url ? `
            <div class="aides"><button type="button" class="secondaire" data-action="copier-adresse">Copier l'adresse</button></div>` : ""}</li>
          <li>En haut de la page, cliquez sur l'icône de QR code près de votre nom et choisissez un code à 4 chiffres.
            <div class="aides"><button type="button" class="secondaire" data-action="aide-qr">Où trouver le QR code ?</button></div></li>
          <li>${ANDROID ? "Photographiez le QR code affiché à l'écran, bien de face." : "Faites une capture du QR code, puis ajoutez-la ici."}</li></ol>
        ${ANDROID ? `<label class="depot"><input type="file" accept="image/*" capture="environment" data-image ${occupe ? "disabled" : ""} /><strong>${occupe ? "Un instant…" : "Photographier le QR code"}</strong></label>` : ""}
        <label class="depot" id="depot"><input type="file" accept="image/*" data-image ${occupe ? "disabled" : ""} />
          <strong>${occupe ? "Un instant…" : "Choisir l'image du QR code"}</strong>${ANDROID ? "<small>Si vous avez déjà une photo ou une capture.</small>" : "<small>Vous pouvez aussi la déposer ou la coller ici (Ctrl + V).</small>"}</label></section>
        <button class="lien" data-action="demo" ${occupe ? "disabled" : ""}>Essayer avec le site de démonstration</button>`}
    <small>Votre accès reste sur cet appareil, dans le stockage sécurisé du système.</small></main>`;
  app.querySelector<HTMLInputElement>("input[name=pin]")?.focus();
}

async function retenirEtablissement(x: EtablissementChoisi): Promise<void> {
  etablissement = { nom: x.nom, url: x.url };
  await enregistrerEtablissement(etablissement).catch((err) => annoncer(message(err)));
}

async function chercherEtablissement(): Promise<void> {
  const choix = await choisirEtablissement(transport);
  if (!choix) return;
  await retenirEtablissement(choix);
  if (!etat && !qr && !occupe) afficherConnexion();
}

async function copierAdresse(): Promise<void> {
  try { await navigator.clipboard.writeText(etablissement.url); annoncer("Adresse copiée."); }
  catch { annoncer("Copie impossible : recopiez l'adresse affichée."); }
}

async function connecterQr(code: QrPronote, pin: string): Promise<void> {
  await client.connecterQr(code, pin);
  // Le QR code fait foi : il corrige un mauvais choix d'établissement.
  const url = adresseParents(code.url);
  if (url && url.toLowerCase() !== etablissement.url.toLowerCase()) await retenirEtablissement({ nom: "", url });
}

/** Connexion sur la page de l'ENT ou de Pronote, dans une fenêtre à part. */
async function connecterEnt(): Promise<void> {
  const { url } = etablissement;
  if (occupe || !url) return;
  occupe = true;
  erreur = "";
  afficherConnexion();
  const appareil = crypto.randomUUID();
  let acces: Awaited<ReturnType<typeof demanderAcces>> = null;
  try { acces = await demanderAcces(url, appareil); }
  catch (x) { erreur = message(x); }
  finally { occupe = false; }
  if (!acces) return afficherConnexion();
  const { login, jeton } = acces;
  await connecter(() => client.connecterJeton(url, login, jeton, appareil), false);
}

async function recevoirImage(image: Blob): Promise<void> {
  erreur = "";
  try { qr = lireQr(await lireImageQr(image)); }
  catch (x) { qr = undefined; erreur = message(x); }
  afficherConnexion();
}

async function connecter(ouverture: () => Promise<void>, demo: boolean): Promise<void> {
  if (occupe) return;
  occupe = true;
  erreur = "";
  afficherConnexion();
  try {
    await ouverture();
    const enfants = await client.enfants();
    if (!enfants.length) throw new Error("Aucun enfant n'est rattaché à ce compte.");
    etat = { enfants, dossiers: {}, demo };
    enfant = enfants[0].nom;
    qr = undefined;
    await enregistrerEtat(etat);
  } catch (x) {
    erreur = message(x);
    client.demo = false;
    // Un QR code ne sert qu'une fois ; seul un mauvais code, refusé sur place, permet de réessayer.
    if (!(x instanceof ConnexionRefusee && x.message.includes("4 chiffres"))) qr = undefined;
  } finally {
    occupe = false;
  }
  if (etat) { afficher(); void synchroniser(); } else afficherConnexion();
}

// ---------- Application ----------

function age(maj: number): string {
  const minutes = Math.round((Date.now() - maj) / 60_000);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  return new Date(maj).toLocaleString("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const prenom = (nom: string) => {
  const mots = nom.split(" ").filter((m) => m !== m.toUpperCase());
  return mots.join(" ") || nom;
};

function afficher(): void {
  if (!etat) return afficherConnexion();
  const d: Dossier | undefined = etat.dossiers[enfant];
  const vue = VUES[onglet];
  app.innerHTML = `<div class="cadre">
    <nav aria-label="Rubriques"><strong class="marque">Scolibri <small>${e(version)}</small></strong>${(Object.keys(VUES) as Onglet[]).map((o) => `
      <button data-onglet="${o}" ${o === onglet ? `aria-current="page"` : ""}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${VUES[o].icone}" /></svg><span>${VUES[o].titre}</span></button>`).join("")}</nav>
    <div class="page"><header class="entete">
        <div class="enfants" role="group" aria-label="Enfant">${etat.enfants.map((x) => `
          <button data-enfant="${e(x.nom)}" aria-pressed="${x.nom === enfant}">${e(prenom(x.nom))}<small>${e(x.classe)}</small></button>`).join("")}</div>
        <div class="outils"><small>${occupe ? "Mise à jour…" : d ? `Mis à jour ${e(age(d.maj))}` : ""}</small>
          <button class="secondaire" data-action="actualiser" ${occupe ? "disabled" : ""}>Actualiser</button>
          <details class="menu"><summary aria-label="Menu" title="Menu"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v.01M12 12v.01M12 19v.01" /></svg></summary>
            <div><button class="secondaire" data-action="deconnexion">Déconnexion</button><small>Scolibri, version ${e(version)}</small></div></details></div></header>
      ${etat.demo ? `<p class="bandeau">Démonstration : ces élèves sont fictifs.</p>` : ""}
      ${erreur ? `<p class="erreur" role="alert">${e(erreur)}${d ? " Les dernières données enregistrées restent consultables." : ""}</p>` : ""}
      <main><h1>${onglet === "carnet" ? "Carnet de correspondance" : vue.titre}</h1><div id="contenu"></div></main></div></div>`;
  // Sur téléphone, la barre des rubriques défile : garder la rubrique ouverte visible.
  const barre = app.querySelector("nav")!;
  const actif = barre.querySelector<HTMLElement>("[aria-current]")!;
  barre.scrollLeft = actif.offsetLeft - (barre.clientWidth - actif.offsetWidth) / 2;
  afficherContenu();
}

// Les règles enregistrées avant la version 0.9.0 n'ont pas de pénalités.
const reglesDe = (nom: string) => ({ ...REGLES_PAR_DEFAUT, ...etat?.recompenses?.[nom] });
const baremeDe = (nom: string) => etat?.baremes?.[nom] ?? BAREME_PAR_DEFAUT;
const rendre = (d: Dossier) => VUES[onglet].rendu(d, { ...filtres, demo: etat!.demo, regles: reglesDe(enfant), bareme: baremeDe(enfant), etablissement: etablissement.url });

function regler(champ: HTMLInputElement): void {
  const { lettre } = champ.dataset;
  // Une saisie illisible donne un champ vide, à ne pas confondre avec une lettre retirée du calcul.
  const accepte = !champ.validity.badInput && (lettre !== undefined ? reglerLettre(lettre, champ.value) : reglerRecompense(champ));
  champ.setAttribute("aria-invalid", String(!accepte));
  if (!accepte) return;
  enregistrerEtat(etat!).catch((x) => annoncer(message(x)));
  // Seuls les calculs sont redessinés, pour ne pas perdre le champ en cours de saisie.
  const neuf = document.createElement("div");
  neuf.innerHTML = rendre(etat!.dossiers[enfant]);
  const calculs = neuf.querySelectorAll("[data-calcul]");
  document.querySelectorAll("#contenu [data-calcul]").forEach((x, i) => { x.innerHTML = calculs[i].innerHTML; });
}

function reglerLettre(lettre: string, saisie: string): boolean {
  const bareme = modifierBareme(baremeDe(enfant), lettre, saisie);
  if (bareme) etat!.baremes = { ...etat!.baremes, [enfant]: bareme };
  return Boolean(bareme);
}

function basculerPenalites(penalites: boolean): void {
  etat!.recompenses = { ...etat!.recompenses, [enfant]: { ...reglesDe(enfant), penalites } };
  enregistrerEtat(etat!).catch((x) => annoncer(message(x)));
  afficherContenu();
  document.querySelector<HTMLInputElement>("[data-penalites]")?.focus();
}

function retablirBareme(): void {
  const { [enfant]: _, ...autres } = etat!.baremes ?? {};
  etat!.baremes = autres;
  enregistrerEtat(etat!).catch((x) => annoncer(message(x)));
  afficherContenu();
}

function reglerRecompense(champ: HTMLInputElement): boolean {
  const { reglage, matiere } = champ.dataset;
  const cible = matiere !== undefined ? { matiere } : { reglage: reglage as ReglageRecompense };
  const regles = modifierRegles(reglesDe(enfant), cible, champ.value);
  if (regles) etat!.recompenses = { ...etat!.recompenses, [enfant]: regles };
  return Boolean(regles);
}

function afficherContenu(): void {
  const d = etat?.dossiers[enfant];
  const zone = document.querySelector("#contenu");
  if (!zone) return;
  zone.innerHTML = d ? rendre(d)
    : `<p class="vide">${occupe ? "Premier chargement depuis Pronote…" : "Aucune donnée. Appuyez sur « Actualiser »."}</p>`;
  const courbe = zone.querySelector<HTMLElement>("#courbe");
  if (d && courbe) dessinerCourbe(courbe, evolutionMoyenne(d));
}

/** Exécute une opération Pronote en montrant son état ; une seule à la fois. */
async function operation(action: () => Promise<void>): Promise<void> {
  if (occupe || !etat) return;
  occupe = true;
  erreur = "";
  afficher();
  try { await action(); }
  catch (x) { erreur = message(x); }
  finally { occupe = false; }
  const { scrollY } = window;
  afficher();
  window.scrollTo(0, scrollY);
}

const synchroniser = async () => {
  await operation(actualiser);
  await completerSemaine();
};

/** Charge la semaine d'emploi du temps affichée si elle manque ou date de plus de 30 minutes. */
async function completerSemaine(): Promise<void> {
  const nom = enfant;
  const d = etat?.dossiers[nom];
  if (onglet !== "emploi" || occupe || !d?.emploi) return;
  const lundi = semaineAffichee(d, filtres);
  if (Date.now() - (d.emploi[lundi]?.maj ?? 0) < 30 * 60_000) return;
  await operation(async () => {
    etat!.dossiers[nom] = await client.chargerSemaine(d, lundi);
    await enregistrerEtat(etat!);
  });
  // La semaine ou l'enfant a pu changer pendant le chargement ; après une erreur, ne pas insister.
  if (!erreur) await completerSemaine();
}

async function actualiser(): Promise<void> {
  derniereTentative = Date.now();
  const courant = etat!;
  courant.enfants = await client.enfants();
  if (!courant.enfants.some((x) => x.nom === enfant)) enfant = courant.enfants[0].nom;
  // L'enfant affiché d'abord.
  for (const { nom } of [...courant.enfants].sort((a, b) => Number(b.nom === enfant) - Number(a.nom === enfant))) {
    courant.dossiers[nom] = await client.synchroniser(nom, courant.dossiers[nom]);
    await enregistrerEtat(courant);
    if (nom === enfant) afficherContenu();
  }
}

const plusAncien = () => operation(async () => {
  const nom = enfant;
  etat!.dossiers[nom] = await client.chargerPlusAncien(etat!.dossiers[nom]);
  await enregistrerEtat(etat!);
});

function trouverFichier(d: Dossier, cle: string): Fichier | undefined {
  return [
    ...d.cours.flatMap((c) => c.contenus.flatMap((x) => x.fichiers)),
    ...d.devoirs.flatMap((t) => t.fichiers),
    ...d.periodes.flatMap((p) => p.notes.flatMap((n) => n.fichiers)),
    ...(d.agenda ?? []).flatMap((x) => x.fichiers),
  ].find((f) => f.cle === cle);
}

async function ouvrirFichier(cle: string): Promise<void> {
  const f = trouverFichier(etat!.dossiers[enfant], cle);
  if (!f) return;
  annoncer(`Ouverture de ${f.nom}…`);
  try { await ouvrir(await client.adresse(enfant, f)); }
  catch (x) { annoncer(message(x)); }
}

async function deconnecter(): Promise<void> {
  const d = document.createElement("dialog");
  d.innerHTML = `<form method="dialog"><h2>Se déconnecter ?</h2><p>Les données enregistrées sur cet appareil, y compris les règles de récompense et le barème des lettres, seront effacées. Il faudra vous connecter de nouveau pour revenir.</p>
    <div class="actions"><button value="non" class="secondaire">Annuler</button><button value="oui">Se déconnecter</button></div></form>`;
  document.body.append(d);
  d.showModal();
  await new Promise((ok) => d.addEventListener("close", ok));
  d.remove();
  if (d.returnValue !== "oui") return;
  const { demo } = etat!;
  // La démonstration n'a pas de jeton : ne rien effacer dans le coffre.
  if (demo) client.demo = false; else await client.deconnecter();
  await effacerEtat();
  location.reload();
}

/** Referme le menu, sauf si l'élément donné s'y trouve. */
function fermerMenu(sauf?: Node): void {
  const menu = document.querySelector<HTMLDetailsElement>(".menu[open]");
  if (menu && !(sauf && menu.contains(sauf))) menu.open = false;
}
document.addEventListener("keydown", (ev) => {
  const menu = document.querySelector<HTMLDetailsElement>(".menu[open]");
  if (ev.key !== "Escape" || !menu) return;
  menu.open = false;
  menu.querySelector("summary")!.focus();
});

document.addEventListener("click", (ev) => {
  fermerMenu(ev.target as Node);
  const cible = (ev.target as Element).closest<HTMLElement>("a, button");
  if (!cible) return;
  if (cible instanceof HTMLAnchorElement) {
    ev.preventDefault();
    ouvrir(cible.href).catch((x) => annoncer(message(x)));
    return;
  }
  const { onglet: o, enfant: x, periode, passes, carnet, semaine, jour, rayon, fichier, action } = cible.dataset;
  if (o) { onglet = o as Onglet; filtres = { ...filtres, recherche: "", passes: false, semaine: 0, jour: 0, matiere: "" }; afficher(); window.scrollTo(0, 0); void completerSemaine(); }
  else if (x) { enfant = x; filtres = { ...filtres, periode: "", recherche: "", passes: false, carnet: "", matiere: "" }; afficher(); void completerSemaine(); }
  else if (semaine) { filtres.semaine = Number(semaine); filtres.jour = 0; afficherContenu(); void completerSemaine(); }
  else if (jour) { filtres.jour = Number(jour); afficherContenu(); }
  else if (carnet !== undefined) { filtres.carnet = carnet; afficherContenu(); }
  else if (periode !== undefined) { filtres.periode = periode; afficherContenu(); }
  else if (passes !== undefined) { filtres.passes = Boolean(passes); afficherContenu(); }
  else if (rayon !== undefined) { filtres.matiere = rayon; afficherContenu(); }
  else if (fichier) void ouvrirFichier(fichier);
  else if (action === "actualiser") void synchroniser();
  else if (action === "plus-ancien") void plusAncien();
  else if (action === "bareme-defaut") retablirBareme();
  else if (action === "deconnexion") { fermerMenu(); void deconnecter(); }
  else if (action === "autre-qr") { qr = undefined; erreur = ""; afficherConnexion(); }
  else if (action === "etablissement") void chercherEtablissement();
  else if (action === "ent") void connecterEnt();
  else if (action === "copier-adresse") void copierAdresse();
  else if (action === "aide-qr") expliquerQr(etablissement.url, ANDROID);
  else if (action === "demo") void connecter(async () => { client.demo = true; }, true);
});

// « toggle » ne remonte pas : on l'écoute en capture, pour garder la courbe ou le barème ouvert quand la page est redessinée.
document.addEventListener("toggle", (ev) => {
  const bloc = ev.target as HTMLDetailsElement;
  if (bloc.id === "evolution") filtres.courbe = bloc.open;
  if (bloc.id === "conversion") filtres.conversion = bloc.open;
}, true);

document.addEventListener("submit", (ev) => {
  const f = ev.target as HTMLFormElement;
  if (f.id !== "pin") return;
  ev.preventDefault();
  const pin = String(new FormData(f).get("pin"));
  const code = qr!;
  void connecter(() => connecterQr(code, pin), false);
});

document.addEventListener("input", (ev) => {
  const champ = ev.target as HTMLInputElement;
  const { reglage, matiere, lettre } = champ.dataset;
  if (reglage || matiere !== undefined || lettre !== undefined) return regler(champ);
  if (champ.id !== "recherche") return;
  const position = champ.selectionStart;
  filtres.recherche = champ.value;
  afficherContenu();
  const nouveau = document.querySelector<HTMLInputElement>("#recherche")!;
  nouveau.focus();
  nouveau.setSelectionRange(position, position);
});

document.addEventListener("change", (ev) => {
  const champ = ev.target as HTMLInputElement;
  if (champ.dataset.penalites !== undefined) basculerPenalites(champ.checked);
  if (champ.dataset.image !== undefined && champ.files?.[0]) void recevoirImage(champ.files[0]);
  // Une saisie refusée laisse la place à la dernière valeur enregistrée.
  if (champ.getAttribute("aria-invalid") === "true") {
    const { reglage, matiere, lettre } = champ.dataset;
    const regles = reglesDe(enfant);
    champ.value = String(lettre !== undefined ? baremeDe(enfant)[lettre] ?? "" : matiere !== undefined ? coefficient(regles, matiere) : regles[reglage as ReglageRecompense]);
    champ.setAttribute("aria-invalid", "false");
    annoncer("Valeur refusée : la précédente est conservée.");
  }
});

const imageDe = (d: DataTransfer | null) => [...(d?.files ?? [])].find((f) => f.type.startsWith("image/"));
document.addEventListener("dragover", (ev) => ev.preventDefault());
document.addEventListener("drop", (ev) => {
  ev.preventDefault();
  const image = imageDe(ev.dataTransfer);
  if (image && !etat && !occupe) void recevoirImage(image);
});
document.addEventListener("paste", (ev) => {
  const image = imageDe(ev.clipboardData);
  if (image && !etat && !occupe) void recevoirImage(image);
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && Date.now() - derniereTentative > 30 * 60_000) void synchroniser();
});

try {
  etablissement = await lireEtablissement() ?? etablissement;
  etat = await lireEtat();
  if (etat) {
    client.demo = etat.demo;
    enfant = etat.enfants[0].nom;
  }
} catch (x) {
  erreur = message(x);
}
afficher();
void synchroniser();
