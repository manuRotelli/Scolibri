import DOMPurify from "dompurify";
import { bilanCompetences, BAREME_PAR_DEFAUT, lettres, noteConvertie, type Bareme } from "./conversion.ts";
import {
  bilanPeriode, colonnes, documents, evolutionMoyenne, lundiDe, matierePrincipale, nomsPeriodes, rayon,
  type Cours, type Creneau, type Devoir, type Dossier, type EntreeCarnet, type EvaluationCompetences, type Evenement, type Fichier, type Note, type Valeur,
} from "./modele.ts";
import { montant, periodesRecompensees, recompense, REGLES_PAR_DEFAUT, type ReglageRecompense, type ReglesRecompense } from "./recompenses.ts";

export type Onglet = "accueil" | "notes" | "emploi" | "cours" | "travail" | "agenda" | "carnet" | "documents" | "recompenses";
export interface Filtres { periode: string; recherche: string; passes: boolean; carnet: string; courbe: boolean; semaine: number; jour: number; demo: boolean; regles?: ReglesRecompense; etablissement?: string; matiere?: string; conversion?: boolean; bareme?: Bareme }

const ENTITES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const e = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ENTITES[c]);

const nombre = (n: number, decimales = 2) => n.toLocaleString("fr-FR", { maximumFractionDigits: decimales });
const pluriel = (n: number, un: string, plusieurs = `${un}s`) => `${n} ${n > 1 ? plusieurs : un}`;
const affichee = (v: Valeur | null) => !v ? "–" : v.mention ?? nombre(v.points!);
const debutJour = (d: number | Date) => new Date(d).setHours(0, 0, 0, 0);

export function jour(date: number): string {
  const ecart = Math.round((debutJour(date) - debutJour(Date.now())) / 86_400_000);
  if (ecart === 0) return "Aujourd'hui";
  if (ecart === 1) return "Demain";
  if (ecart === -1) return "Hier";
  const s = new Date(date).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
  return s[0].toUpperCase() + s.slice(1);
}

/** Texte saisi par un enseignant : mise en forme simple conservée, tout le reste est retiré. */
export function texteRiche(html: string): string {
  const propre = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ["p", "div", "br", "b", "strong", "i", "em", "u", "s", "sub", "sup", "ul", "ol", "li", "a", "span", "table", "tbody", "thead", "tr", "td", "th"],
    ALLOWED_ATTR: ["href"], RETURN_DOM_FRAGMENT: true,
  })!;
  const textes = document.createTreeWalker(propre, NodeFilter.SHOW_TEXT);
  const aLier: Text[] = [];
  while (textes.nextNode()) {
    const t = textes.currentNode as Text;
    if (/https?:\/\//.test(t.data) && !t.parentElement?.closest("a")) aLier.push(t);
  }
  for (const t of aLier) {
    t.replaceWith(...t.data.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)])/).map((partie, i) => {
      if (i % 2 === 0) return partie;
      const a = document.createElement("a");
      a.href = a.textContent = partie;
      return a;
    }));
  }
  const boite = document.createElement("div");
  boite.append(propre);
  return boite.innerHTML;
}

export const lienEtablissement = (url: string) => url && `<a href="${e(url)}">${e(url.replace("https://", ""))}</a>`;

const vide = (texte: string) => `<p class="vide">${e(texte)}</p>`;
const pastille = (d: Dossier, cle: string) => d.nouveautes[cle] ? `<span class="nouveau">Nouveau</span>` : "";

const boutonFichier = (f: Fichier) =>
  `<button class="fichier" data-fichier="${e(f.cle)}"><span aria-hidden="true">${f.lien ? "↗" : "↓"}</span>${e(f.nom)}</button>`;
const listeFichiers = (liste: Fichier[]) => liste.length ? `<div class="fichiers">${liste.map(boutonFichier).join("")}</div>` : "";

function parJour<T extends { date: number }>(liste: T[], rendu: (x: T) => string): string {
  const groupes = new Map<number, T[]>();
  for (const x of liste) {
    const j = debutJour(x.date);
    groupes.set(j, [...(groupes.get(j) ?? []), x]);
  }
  return [...groupes].map(([j, l]) => `<section><h2>${e(jour(j))}</h2>${l.map(rendu).join("")}</section>`).join("");
}

const carteDevoir = (d: Dossier) => (t: Devoir) => `
  <article class="carte">
    <header><h3>${e(matierePrincipale(t.matiere))}</h3>${t.fait ? `<span class="fait">Fait</span>` : ""}${pastille(d, t.cle)}</header>
    <div class="texte">${texteRiche(t.description)}</div>${listeFichiers(t.fichiers)}
  </article>`;

const carteCours = (d: Dossier) => (c: Cours) => `
  <article class="carte">
    <header><h3>${e(matierePrincipale(c.matiere))}</h3><small>${e(c.professeurs.join(", "))}</small>${pastille(d, c.cle)}</header>
    ${c.contenus.map((x) => `${x.titre ? `<h4>${e(x.titre)}</h4>` : ""}<div class="texte">${texteRiche(x.description)}</div>${listeFichiers(x.fichiers)}`).join("")}
  </article>`;

const ligneNote = (d: Dossier, avecMatiere: boolean) => (n: Note) => {
  const details = [
    new Date(n.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }),
    `coef. ${nombre(n.coef)}`,
    n.classe && `classe ${affichee(n.classe)}`,
    n.min && n.max && `de ${affichee(n.min)} à ${affichee(n.max)}`,
    n.bonus && "bonus", n.facultative && "facultative",
  ].filter(Boolean).join(" · ");
  const sous = n.matiere.split(" > ")[1];
  const titre = n.intitule || sous || "Évaluation";
  return `<div class="ligne">
    <div><strong>${avecMatiere ? `${e(matierePrincipale(n.matiere))} – ` : ""}${e(titre)}</strong>${pastille(d, n.cle)}
      <small>${e(details)}</small>${listeFichiers(n.fichiers)}</div>
    <span class="note">${e(affichee(n.valeur))}${n.valeur.mention ? "" : `<small>/${e(nombre(n.bareme))}</small>`}</span>
  </div>`;
};

const NIVEAUX: Record<string, string> = { "A+": "tb", A: "b", C: "f", E: "i" };
/** Moyenne tirée des lettres, toujours approchée. */
const approchee = (n: number | null) => n === null ? "–" : `≈ ${nombre(n)}`;
const ligneEvaluation = (d: Dossier, avecMatiere: boolean, bareme = BAREME_PAR_DEFAUT) => (x: EvaluationCompetences) => `
  <details class="ligne evaluation">
    <summary><div><strong>${avecMatiere ? `${e(matierePrincipale(x.matiere))} – ` : ""}${e(x.intitule || "Évaluation")}</strong>${pastille(d, x.cle)}
      <small>${e(new Date(x.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }))} · <span data-calcul>${approchee(noteConvertie(x, bareme))}</span>/20</small></div>
      <span class="niveaux">${x.competences.map((c) => `<span class="niveau ${NIVEAUX[c.abrege] ?? ""}" title="${e(c.niveau)}">${e(c.abrege || "–")}</span>`).join("")}</span>
    </summary>
    <ul>${x.competences.map((c) => `<li>${e(c.nom)} : <strong>${e(c.niveau || c.abrege)}</strong></li>`).join("")}</ul>
  </details>`;

function accueil(d: Dossier, f: Filtres): string {
  const aujourdhui = debutJour(Date.now());
  const aVenir = d.devoirs.filter((t) => t.date >= aujourdhui && !t.fait).slice(0, 5);
  const notes = [...new Map(d.periodes.flatMap((p) => p.notes).map((n) => [n.cle, n])).values()]
    .sort((a, b) => b.date - a.date).slice(0, 5);
  const evaluations = d.evaluations.slice(0, 5);
  const nouveaux = Object.keys(d.nouveautes).length;
  const lien = f.demo ? "" : lienEtablissement(f.etablissement ?? "");
  return `
    ${lien ? `<p class="etablissement">Pronote de l'établissement : ${lien}</p>` : ""}
    ${nouveaux ? `<p class="bandeau">${pluriel(nouveaux, "nouveauté")} ces 7 derniers jours, signalée${nouveaux > 1 ? "s" : ""} par « Nouveau ».</p>` : ""}
    <div class="colonnes">
      <div><h2 class="titre">Travail à venir</h2>${aVenir.length ? parJour(aVenir, carteDevoir(d)) : vide("Rien de prévu pour le moment.")}</div>
      <div>
        ${notes.length ? `<h2 class="titre">Dernières notes</h2><div class="carte">${notes.map(ligneNote(d, true)).join("")}</div>` : ""}
        ${evaluations.length ? `<h2 class="titre">Dernières évaluations</h2><div class="carte">${evaluations.map(ligneEvaluation(d, true, f.bareme)).join("")}</div>` : ""}
        ${notes.length || evaluations.length ? "" : `<h2 class="titre">Résultats</h2>${vide("Aucune note ni évaluation publiée.")}`}
      </div>
    </div>`;
}

export function periodeAffichee(d: Dossier, choisie: string): string {
  const noms = nomsPeriodes(d);
  if (noms.includes(choisie)) return choisie;
  return noms.includes(d.periodeCourante) ? d.periodeCourante : noms[noms.length - 1] ?? "";
}

function carteEvolution(d: Dossier, ouverte: boolean): string {
  const segments = evolutionMoyenne(d);
  const points = segments.flatMap((s) => s.points.map((p) => ({ ...p, periode: s.nom })));
  if (points.length < 2) return "";
  return `<details class="carte evolution" id="evolution" ${ouverte ? "open" : ""}><summary><h2>Évolution de la moyenne générale sur l'année</h2></summary>
    <small>Recalculée par Scolibri après chaque note, sur 20. Le calcul recommence à chaque période.</small>
    <div id="courbe"></div>
    <details><summary>Voir les valeurs</summary><table><thead><tr><th>Date</th><th>Période</th><th>Moyenne</th></tr></thead>
      <tbody>${points.map((p) => `<tr><td>${e(new Date(p.date).toLocaleDateString("fr-FR"))}</td><td>${e(p.periode)}</td><td>${nombre(p.moyenne)}</td></tr>`).join("")}</tbody></table></details>
  </details>`;
}

function carteConversion(d: Dossier, bareme: Bareme, ouverte: boolean): string {
  return `<details class="carte evolution reglages" id="conversion" ${ouverte ? "open" : ""}><summary><h2>Conversion des lettres en points</h2></summary>
    <small>Points sur 20 donnés à chaque lettre pour ${e(d.nom)}. Un champ vide n'est pas compté. Cette conversion est propre à Scolibri : elle n'a rien d'officiel.</small>
    <div class="champs lettres">${lettres(d, bareme).map(({ abrege, niveau }) =>
      `<label><span><strong>${e(abrege)}</strong> ${e(niveau)}</span><input type="number" inputmode="decimal" min="0" max="20" step="any" placeholder="Non compté" data-lettre="${e(abrege)}" value="${bareme[abrege] ?? ""}" /></label>`).join("")}</div>
    <button class="secondaire" data-action="bareme-defaut">Rétablir le barème proposé</button></details>`;
}

/** Les éléments « data-calcul » suivent la même règle que dans les récompenses. */
function notes(d: Dossier, f: Filtres): string {
  const nom = periodeAffichee(d, f.periode);
  if (!nom) return vide("Aucune note ni évaluation publiée.");
  const periode = d.periodes.find((p) => p.nom === nom);
  const evaluations = d.evaluations.filter((x) => x.periode === nom);
  const choix = `<div class="choix" role="group" aria-label="Période">${nomsPeriodes(d).map((p) =>
    `<button data-periode="${e(p)}" aria-pressed="${p === nom}">${e(p)}</button>`).join("")}</div>`;

  let contenu = "";
  if (periode) {
    const b = bilanPeriode(periode);
    contenu += `
      <div class="carte synthese"><div><strong>Moyenne générale${b.estimee ? " estimée" : ""}</strong>
        ${b.estimee ? `<small>Calculée par Scolibri : Pronote n'en publie pas. Chaque matière compte autant, la valeur officielle peut différer.</small>` : ""}</div>
        <span class="note">${b.generale === null ? "–" : nombre(b.generale)}<small>/20</small></span></div>
      ${b.matieres.map((m) => `<article class="carte">
        <header><h3>${e(m.matiere)}</h3><span class="moyenne">${m.moyenne === null ? "–" : `${m.estimee ? "≈ " : ""}${nombre(m.moyenne)}`}${m.classe === null ? "" : `<small> · classe ${nombre(m.classe)}</small>`}</span></header>
        ${m.notes.map(ligneNote(d, false)).join("")}</article>`).join("")}`;
  }
  if (evaluations.length) {
    const bareme = f.bareme ?? BAREME_PAR_DEFAUT;
    const b = bilanCompetences(evaluations, bareme);
    contenu += `${periode ? `<h2 class="titre">Compétences</h2>` : `
      <div class="carte synthese"><div><strong>Moyenne générale estimée</strong>
        <small>Calculée par Scolibri en convertissant les lettres en points. Chaque matière compte autant.</small></div>
        <span class="note"><span data-calcul>${b.generale === null ? "–" : nombre(b.generale)}</span><small>/20</small></span></div>`}
      ${carteConversion(d, bareme, Boolean(f.conversion))}
      ${b.matieres.map((m) => `<article class="carte"><header><h3>${e(m.matiere)}</h3><span class="moyenne" data-calcul>${approchee(m.moyenne)}</span></header>
      ${m.evaluations.map(ligneEvaluation(d, false, bareme)).join("")}</article>`).join("")}`;
  }
  return carteEvolution(d, f.courbe) + choix + contenu;
}

const brut = (html: string) => html.replace(/<[^>]*>/g, " ");
const sansAccent = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export function correspond(recherche: string, ...textes: string[]): boolean {
  const contenu = sansAccent(textes.join(" "));
  return sansAccent(recherche).split(/\s+/).every((mot) => contenu.includes(mot));
}

const champ = (f: Filtres, exemple: string) =>
  `<input id="recherche" type="search" placeholder="${e(exemple)}" aria-label="Rechercher" value="${e(f.recherche)}" />`;
const plusAncien = (d: Dossier) => d.premiereSemaine > 1
  ? `<button class="secondaire large" data-action="plus-ancien">Charger les semaines précédentes</button>`
  : `<p class="vide">Tout est chargé depuis la rentrée.</p>`;

function cours(d: Dossier, f: Filtres): string {
  const liste = d.cours.filter((c) => correspond(f.recherche, c.matiere, ...c.professeurs,
    ...c.contenus.flatMap((x) => [x.titre, brut(x.description), ...x.fichiers.map((y) => y.nom)])));
  return champ(f, "Matière, professeur, mot du cours…") + (liste.length ? parJour(liste, carteCours(d)) : vide("Aucun cours trouvé.")) + plusAncien(d);
}

function travail(d: Dossier, f: Filtres): string {
  const aujourdhui = debutJour(Date.now());
  const liste = d.devoirs.filter((t) => f.passes ? t.date < aujourdhui : t.date >= aujourdhui)
    .filter((t) => correspond(f.recherche, t.matiere, brut(t.description), ...t.fichiers.map((x) => x.nom)));
  if (f.passes) liste.reverse();
  return `<div class="choix" role="group" aria-label="Échéance">
      <button data-passes="" aria-pressed="${!f.passes}">À venir</button><button data-passes="1" aria-pressed="${f.passes}">Passé</button></div>
    ${champ(f, "Matière, mot de la consigne…")}
    ${liste.length ? parJour(liste, carteDevoir(d)) : vide(f.passes ? "Aucun travail passé trouvé." : "Rien de prévu pour le moment.")}
    ${f.passes ? plusAncien(d) : ""}`;
}

const absente = (d: Dossier, rubrique: string, nom: string) => vide(d.indisponibles?.includes(rubrique)
  ? `Pronote n'a pas pu fournir ${nom}. Réessayez avec « Actualiser ».`
  : `Aucune donnée. Appuyez sur « Actualiser » ; si rien n'apparaît, l'établissement ne publie pas ${nom}.`);
const perimee = (d: Dossier, rubrique: string) => d.indisponibles?.includes(rubrique)
  ? `<p class="erreur">Cette rubrique n'a pas pu être mise à jour. Les informations affichées peuvent être anciennes.</p>` : "";
const lignes = (texte: string) => texteRiche(texte.replace(/\r?\n/g, "<br>"));

export function horaire(x: Evenement): string {
  const heure = (d: number) => new Date(d).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const jourCourt = (d: number) => new Date(d).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "long" });
  if (debutJour(x.date) !== debutJour(x.fin))
    return x.journee ? `Jusqu'au ${jourCourt(x.fin)}` : `De ${heure(x.date)} jusqu'au ${jourCourt(x.fin)} à ${heure(x.fin)}`;
  if (x.journee) return "Toute la journée";
  return x.fin > x.date ? `${heure(x.date)} – ${heure(x.fin)}` : heure(x.date);
}

const carteEvenement = (d: Dossier) => (x: Evenement) => `
  <article class="carte">
    <header><h3>${e(x.titre)}</h3>${pastille(d, x.cle)}</header>
    <small>${e([horaire(x), ...x.precisions].join(" · "))}</small>
    ${x.description ? `<div class="texte">${lignes(x.description)}</div>` : ""}${listeFichiers(x.fichiers)}
  </article>`;

function agenda(d: Dossier, f: Filtres): string {
  if (!d.agenda) return absente(d, "agenda", "l'agenda");
  const aujourdhui = debutJour(Date.now());
  const liste = d.agenda.filter((x) => f.passes ? x.fin < aujourdhui : x.fin >= aujourdhui)
    .filter((x) => correspond(f.recherche, x.titre, brut(x.description), ...x.precisions));
  if (f.passes) liste.reverse();
  return `${perimee(d, "agenda")}<div class="choix" role="group" aria-label="Dates">
      <button data-passes="" aria-pressed="${!f.passes}">À venir</button><button data-passes="1" aria-pressed="${f.passes}">Passé</button></div>
    ${champ(f, "Réunion, sortie, conseil de classe…")}
    ${liste.length ? parJour(liste, carteEvenement(d)) : vide(f.passes ? "Aucun évènement passé trouvé." : "Aucun évènement à venir.")}`;
}

/** Semaine demandée ; à défaut celle en cours, ou la suivante quand tous ses cours sont passés. */
export function semaineAffichee(d: Dossier | undefined, f: Filtres, maintenant = Date.now()): number {
  if (f.semaine) return f.semaine;
  const courante = d?.emploi?.[lundiDe(maintenant)];
  return lundiDe(maintenant, courante && !courante.creneaux.some((c) => c.fin > maintenant) ? 1 : 0);
}

const heureMinute = (d: number) => new Date(d).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
const minutes = (d: number) => new Date(d).getHours() * 60 + new Date(d).getMinutes();

function blocCours({ creneau: c, colonne, sur }: { creneau: Creneau; colonne: number; sur: number }, ouverture: number): string {
  const lieu = [c.salles.join(", "), c.professeurs.join(", "), c.groupes.join(", ")].filter(Boolean).join(" · ");
  const etat = [c.statut || (c.annule ? "Annulé" : ""), c.dispense && "Dispensé", c.evaluation && "Évaluation"].filter(Boolean).join(" · ");
  const heures = `${heureMinute(c.debut)} – ${heureMinute(c.fin)}`;
  return `<article class="creneau${c.annule ? " annule" : ""}" title="${e([heures, c.titre, etat, lieu, c.note].filter(Boolean).join("\n"))}"
    style="--haut:${minutes(c.debut) - ouverture};--duree:${Math.round((c.fin - c.debut) / 60_000)};--colonne:${colonne};--sur:${sur};--couleur:${c.couleur || "var(--accent)"}">
    <small class="heures">${heures}</small><strong>${e(c.titre)}</strong>${etat ? `<span class="etat">${e(etat)}</span>` : ""}
    ${lieu ? `<small>${e(lieu)}</small>` : ""}${c.note ? `<small class="note-cours">${e(c.note)}</small>` : ""}</article>`;
}

function emploi(d: Dossier, f: Filtres): string {
  if (!d.emploi) return absente(d, "emploi", "l'emploi du temps");
  const lundi = semaineAffichee(d, f);
  const semaine = d.emploi[lundi];
  const court = (x: number, options: Intl.DateTimeFormatOptions) => new Date(x).toLocaleDateString("fr-FR", options);
  const bornes = d.calendrier?.length ? { debut: lundiDe(d.calendrier[0].debut), fin: Math.max(...d.calendrier.map((t) => t.fin)) } : null;
  const lien = (decalage: number, texte: string, nom: string) => {
    const cible = lundiDe(lundi, decalage);
    return `<button data-semaine="${cible}" aria-label="${nom}" ${bornes && (cible < bornes.debut || cible > bornes.fin) ? "disabled" : ""}>${texte}</button>`;
  };
  const entete = `${perimee(d, "emploi")}<div class="semaines">${lien(-1, "‹", "Semaine précédente")}
    <strong>Semaine du ${e(court(lundi, { day: "numeric", month: "long", year: "numeric" }))}</strong>${lien(1, "›", "Semaine suivante")}
    ${lundi === lundiDe(Date.now()) ? "" : `<button data-semaine="${lundiDe(Date.now())}">Cette semaine</button>`}</div>`;
  if (!semaine) return entete + vide("Cette semaine n'est pas encore chargée.");
  const conges = semaine.conges.length ? `<p class="bandeau">${e(semaine.conges.join(", "))}</p>` : "";
  if (!semaine.creneaux.length) return entete + conges + vide("Aucun cours cette semaine.");

  const samedi = semaine.creneaux.some((c) => new Date(c.debut).getDay() === 6);
  const jours = Array.from({ length: samedi ? 6 : 5 }, (_, i) => {
    const x = new Date(lundi);
    return +new Date(x.getFullYear(), x.getMonth(), x.getDate() + i);
  });
  const aujourdhui = debutJour(Date.now());
  const coursDu = (j: number) => semaine.creneaux.filter((c) => debutJour(c.debut) === j);
  const choisi = jours.includes(f.jour) ? f.jour
    : jours.find((j) => j >= aujourdhui && coursDu(j).some((c) => c.fin > Date.now())) ?? jours[0];
  const ouverture = Math.floor(Math.min(...semaine.creneaux.map((c) => minutes(c.debut))) / 60) * 60;
  const fermeture = Math.ceil(Math.max(...semaine.creneaux.map((c) => minutes(c.fin))) / 60) * 60;
  const heures = Array.from({ length: (fermeture - ouverture) / 60 }, (_, i) => `<span style="--haut:${i * 60}">${ouverture / 60 + i} h</span>`).join("");
  return `${entete}${conges}
    <div class="choix jours" role="group" aria-label="Jour">${jours.map((j) =>
      `<button data-jour="${j}" aria-pressed="${j === choisi}">${e(court(j, { weekday: "short", day: "numeric" }))}</button>`).join("")}</div>
    <div class="grille-semaine" style="--hauteur:${fermeture - ouverture};--jours:${jours.length}">
      <div class="echelle" aria-hidden="true">${heures}</div>
      ${jours.map((j) => `<section class="journee${j === choisi ? " choisie" : ""}${j === aujourdhui ? " aujourdhui" : ""}">
        <h2>${e(court(j, { weekday: "long", day: "numeric" }))}</h2><div class="plage">${colonnes(coursDu(j)).map((x) => blocCours(x, ouverture)).join("")
          || `<p class="vide">Aucun cours.</p>`}</div></section>`).join("")}
    </div>`;
}

const RUBRIQUES = { "": "Tout", absences: "Absences et retards", observations: "Observations", punitions: "Punitions et sanctions", autres: "Autres" };
const ligneCarnet = (d: Dossier) => (x: EntreeCarnet) => `
  <article class="carte">
    <header><h3>${e(!x.titre ? x.genre : x.titre.startsWith(x.genre) ? x.titre : `${x.genre} : ${x.titre}`)}</h3>${pastille(d, x.cle)}</header>
    ${x.precisions.length ? `<small>${e(x.precisions.join(" · "))}</small>` : ""}
    ${x.aFaire ? `<p class="a-faire">${e(x.aFaire)}</p>` : ""}
    ${x.commentaire ? `<div class="texte">${lignes(x.commentaire)}</div>` : ""}
  </article>`;

function carnet(d: Dossier, f: Filtres): string {
  const tout = d.carnet;
  if (!tout) return absente(d, "carnet", "le carnet de correspondance");
  const presentes = Object.entries(RUBRIQUES).filter(([r]) => !r || tout.some((x) => x.rubrique === r));
  const choisie = presentes.some(([r]) => r === f.carnet) ? f.carnet : "";
  const liste = tout.filter((x) => !choisie || x.rubrique === choisie);
  return perimee(d, "carnet") + (tout.length ? `<div class="choix" role="group" aria-label="Rubrique du carnet">${presentes.map(([r, nom]) =>
    `<button data-carnet="${r}" aria-pressed="${r === choisie}">${nom} (${r ? tout.filter((x) => x.rubrique === r).length : tout.length})</button>`).join("")}</div>${parJour(liste, ligneCarnet(d))}`
    : vide("Rien n'est inscrit dans le carnet."));
}

function tousDocuments(d: Dossier, f: Filtres): string {
  const tous = documents(d);
  const rayons = [...new Set(tous.map(rayon))].sort((a, b) => a.localeCompare(b, "fr"));
  const choisi = f.matiere && rayons.includes(f.matiere) ? f.matiere : "";
  const trouves = tous.filter((x) => correspond(f.recherche, x.matiere, x.fichier.nom));
  const dans = (r: string) => r ? trouves.filter((x) => rayon(x) === r) : trouves;
  const liste = dans(choisi);
  return champ(f, "Matière, nom du fichier…")
    + (rayons.length > 1 ? `<div class="choix matieres" role="group" aria-label="Matière">${["", ...rayons].map((r) =>
      `<button data-rayon="${e(r)}" aria-pressed="${r === choisi}">${e(r || "Toutes")} (${dans(r).length})</button>`).join("")}</div>` : "")
    + (liste.length ? `<div class="carte">${liste.map((x) => `<div class="ligne"><div>${boutonFichier(x.fichier)}
      <small>${e(matierePrincipale(x.matiere))} · ${e(x.origine)} · ${e(new Date(x.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }))}</small></div></div>`).join("")}</div>`
      : vide("Aucun document trouvé."))
    + plusAncien(d);
}

const euros = (n: number) => n.toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
const gainOuPerte = (n: number) => n < 0 ? `<span class="perte">${euros(n)}</span>` : euros(n);

/** Les éléments « data-calcul » sont remplacés seuls pendant la saisie : leur nombre ne doit pas dépendre des valeurs saisies. */
function recompenses(d: Dossier, f: Filtres): string {
  const r = f.regles ?? REGLES_PAR_DEFAUT;
  const reglage = (nom: ReglageRecompense, texte: string, max: number) =>
    `<label>${texte}<input type="number" inputmode="decimal" min="0" max="${max}" step="any" data-reglage="${nom}" value="${r[nom]}" /></label>`;
  const exemple = Math.min(20, r.seuil + 1.5);
  const faible = Math.max(0, r.seuilPenalite - 1.5);
  const regles = `<section class="carte reglages"><h2>Règle pour ${e(d.nom)}</h2>
    <div class="champs">${reglage("seuil", "Moyenne à atteindre (/20)", 20)}${reglage("base", "Montant au seuil (€)", 1000)}${reglage("parPoint", "Par point au-dessus (€)", 1000)}</div>
    <small data-calcul>Exemple avec un coefficient 2 : ${nombre(exemple)} de moyenne rapporte ${euros(r.base)} + ${nombre(exemple - r.seuil)} × ${euros(r.parPoint)} × 2 = ${euros(montant(exemple, r, 2))}.</small>
    <label class="bascule"><input type="checkbox" data-penalites ${r.penalites ? "checked" : ""} />Appliquer des pénalités</label>
    ${r.penalites ? `<div class="champs">${reglage("seuilPenalite", "Si la moyenne est sous (/20)", 20)}${reglage("basePenalite", "Montant retiré (€)", 1000)}${reglage("parPointPenalite", "Par point en dessous (€)", 1000)}</div>
    <small data-calcul>${faible < r.seuilPenalite && faible < r.seuil ? `Exemple avec un coefficient 2 : ${nombre(faible)} de moyenne retire ${euros(r.basePenalite)} + ${nombre(r.seuilPenalite - faible)} × ${euros(r.parPointPenalite)} × 2 = ${euros(-montant(faible, r, 2))}.` : "Aucune moyenne n'est pénalisée avec ces seuils."}</small>` : ""}</section>`;

  const periodes = periodesRecompensees(d);
  const periode = periodes.find((p) => p.nom === f.periode) ?? periodes.find((p) => p.nom === d.periodeCourante) ?? periodes[periodes.length - 1];
  if (!periode) return regles + vide("Aucune note ni évaluation publiée : la récompense sera calculée dès les premières moyennes.");
  const b = recompense(d, periode, r, f.bareme);
  const estimee = b.lignes.some((l) => l.estimee && l.moyenne !== null);
  return `<div class="choix" role="group" aria-label="Période">${periodes.map((p) =>
      `<button data-periode="${e(p.nom)}" aria-pressed="${p === periode}">${e(p.nom)}</button>`).join("")}</div>
    <div class="carte synthese"><div><strong>Récompense ${b.definitive ? "définitive" : "provisoire"}</strong>
      <small>${b.definitive ? "La période est terminée." : "Le montant peut changer jusqu'à la fin de la période."}${estimee ? " Les moyennes marquées ≈ sont estimées par Scolibri." : ""}${b.lignes.some((l) => l.convertie) ? " Sans notes, les lettres sont converties selon le barème de la rubrique Résultats." : ""}</small>
      ${r.penalites ? `<small data-calcul>Gains ${euros(b.gains)} · pénalités ${euros(b.penalites)}</small>` : ""}</div>
      <span class="note" data-calcul>${gainOuPerte(b.total)}</span></div>
    ${regles}
    <div class="carte"><h2>Par matière</h2><small>Le coefficient multiplie les points au-dessus du seuil${r.penalites ? " (ou en dessous, pour une pénalité)" : ""}, pas le montant au seuil.</small>
      ${b.lignes.map((l) => `<div class="ligne recompense"><div><strong>${e(l.matiere)}</strong>
        <small>Moyenne ${l.moyenne === null ? "–" : `${l.estimee ? "≈ " : ""}${nombre(l.moyenne)}`}${l.convertie ? " · lettres converties" : ""}</small></div>
        <label>Coef.<input type="number" inputmode="decimal" min="0" max="100" step="any" data-matiere="${e(l.matiere)}" value="${l.coef}" aria-label="Coefficient de récompense, ${e(l.matiere)}" /></label>
        <span class="note" data-calcul>${gainOuPerte(l.montant)}</span></div>`).join("")}</div>`;
}

export const VUES: Record<Onglet, { titre: string; icone: string; rendu: (d: Dossier, f: Filtres) => string }> = {
  accueil: { titre: "Accueil", icone: "M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10", rendu: accueil },
  notes: { titre: "Résultats", icone: "M4 20V10M10 20V4M16 20v-7M22 20H2", rendu: notes },
  emploi: { titre: "Emploi du temps", icone: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 2", rendu: emploi },
  cours: { titre: "Cours", icone: "M4 5h7l1 1 1-1h7v14h-7l-1 1-1-1H4zM12 6v14", rendu: cours },
  travail: { titre: "Travail", icone: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2", rendu: travail },
  agenda: { titre: "Agenda", icone: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4", rendu: agenda },
  carnet: { titre: "Carnet", icone: "M6 3h13v18H6zM9 3v18M12 8h4M12 12h4M4 7h3M4 12h3M4 17h3", rendu: carnet },
  documents: { titre: "Documents", icone: "M6 3h8l4 4v14H6zM14 3v4h4", rendu: tousDocuments },
  recompenses: { titre: "Récompenses", icone: "M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7C7 7 7 2 10 3q2 1 2 4M12 7c5 0 5-5 2-4q-2 1-2 4", rendu: recompenses },
};
