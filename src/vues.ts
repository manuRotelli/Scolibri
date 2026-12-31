import DOMPurify from "dompurify";
import {
  bilanPeriode, documents, evolutionMoyenne, matierePrincipale,
  type Cours, type Devoir, type Dossier, type EvaluationCompetences, type Fichier, type Note, type Valeur,
} from "./modele.ts";

export type Onglet = "accueil" | "notes" | "cours" | "travail" | "documents";
export interface Filtres { periode: string; recherche: string; passes: boolean; demo: boolean }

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

/** Adresse Pronote de l'établissement, fixée à la construction (voir .env.example). */
const ETABLISSEMENT: string = import.meta.env.VITE_PRONOTE_URL ?? "";
export const lienEtablissement = () => ETABLISSEMENT && `<a href="${e(ETABLISSEMENT)}">${e(ETABLISSEMENT.replace("https://", ""))}</a>`;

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
const ligneEvaluation = (d: Dossier, avecMatiere: boolean) => (x: EvaluationCompetences) => `
  <details class="ligne evaluation">
    <summary><div><strong>${avecMatiere ? `${e(matierePrincipale(x.matiere))} – ` : ""}${e(x.intitule || "Évaluation")}</strong>${pastille(d, x.cle)}
      <small>${e(new Date(x.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }))}</small></div>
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
  const lien = f.demo ? "" : lienEtablissement();
  return `
    ${lien ? `<p class="etablissement">Pronote de l'établissement : ${lien}</p>` : ""}
    ${nouveaux ? `<p class="bandeau">${pluriel(nouveaux, "nouveauté")} ces 7 derniers jours, signalée${nouveaux > 1 ? "s" : ""} par « Nouveau ».</p>` : ""}
    <div class="colonnes">
      <div><h2 class="titre">Travail à venir</h2>${aVenir.length ? parJour(aVenir, carteDevoir(d)) : vide("Rien de prévu pour le moment.")}</div>
      <div>
        ${notes.length ? `<h2 class="titre">Dernières notes</h2><div class="carte">${notes.map(ligneNote(d, true)).join("")}</div>` : ""}
        ${evaluations.length ? `<h2 class="titre">Dernières évaluations</h2><div class="carte">${evaluations.map(ligneEvaluation(d, true)).join("")}</div>` : ""}
        ${notes.length || evaluations.length ? "" : `<h2 class="titre">Résultats</h2>${vide("Aucune note ni évaluation publiée.")}`}
      </div>
    </div>`;
}

export function periodeAffichee(d: Dossier, choisie: string): string {
  const noms = periodesDisponibles(d);
  if (noms.includes(choisie)) return choisie;
  return noms.includes(d.periodeCourante) ? d.periodeCourante : noms[noms.length - 1] ?? "";
}
const periodesDisponibles = (d: Dossier) => [...new Set([...d.periodes.map((p) => p.nom), ...d.evaluations.map((x) => x.periode)])];

function carteEvolution(d: Dossier): string {
  const segments = evolutionMoyenne(d);
  const points = segments.flatMap((s) => s.points.map((p) => ({ ...p, periode: s.nom })));
  if (points.length < 2) return "";
  return `<section class="carte evolution"><h2>Évolution de la moyenne générale sur l'année</h2>
    <small>Recalculée par Cartable après chaque note, sur 20. Le calcul recommence à chaque période.</small>
    <div id="courbe"></div>
    <details><summary>Voir les valeurs</summary><table><thead><tr><th>Date</th><th>Période</th><th>Moyenne</th></tr></thead>
      <tbody>${points.map((p) => `<tr><td>${e(new Date(p.date).toLocaleDateString("fr-FR"))}</td><td>${e(p.periode)}</td><td>${nombre(p.moyenne)}</td></tr>`).join("")}</tbody></table></details>
  </section>`;
}

function notes(d: Dossier, f: Filtres): string {
  const nom = periodeAffichee(d, f.periode);
  if (!nom) return vide("Aucune note ni évaluation publiée.");
  const periode = d.periodes.find((p) => p.nom === nom);
  const evaluations = d.evaluations.filter((x) => x.periode === nom);
  const choix = `<div class="choix" role="group" aria-label="Période">${periodesDisponibles(d).map((p) =>
    `<button data-periode="${e(p)}" aria-pressed="${p === nom}">${e(p)}</button>`).join("")}</div>`;

  let contenu = "";
  if (periode) {
    const b = bilanPeriode(periode);
    contenu += `
      <div class="carte synthese"><div><strong>Moyenne générale${b.estimee ? " estimée" : ""}</strong>
        ${b.estimee ? `<small>Calculée par Cartable : Pronote n'en publie pas. Chaque matière compte autant, la valeur officielle peut différer.</small>` : ""}</div>
        <span class="note">${b.generale === null ? "–" : nombre(b.generale)}<small>/20</small></span></div>
      ${b.matieres.map((m) => `<article class="carte">
        <header><h3>${e(m.matiere)}</h3><span class="moyenne">${m.moyenne === null ? "–" : `${m.estimee ? "≈ " : ""}${nombre(m.moyenne)}`}${m.classe === null ? "" : `<small> · classe ${nombre(m.classe)}</small>`}</span></header>
        ${m.notes.map(ligneNote(d, false)).join("")}</article>`).join("")}`;
  }
  if (evaluations.length) {
    const matieres = [...new Set(evaluations.map((x) => matierePrincipale(x.matiere)))].sort((a, b) => a.localeCompare(b, "fr"));
    contenu += `${periode ? `<h2 class="titre">Compétences</h2>` : ""}${matieres.map((m) => `<article class="carte"><header><h3>${e(m)}</h3></header>
      ${evaluations.filter((x) => matierePrincipale(x.matiere) === m).map(ligneEvaluation(d, false)).join("")}</article>`).join("")}`;
  }
  return carteEvolution(d) + choix + contenu;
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

function tousDocuments(d: Dossier, f: Filtres): string {
  const liste = documents(d).filter((x) => correspond(f.recherche, x.matiere, x.fichier.nom));
  return champ(f, "Matière, nom du fichier…")
    + (liste.length ? `<div class="carte">${liste.map((x) => `<div class="ligne"><div>${boutonFichier(x.fichier)}
      <small>${e(matierePrincipale(x.matiere))} · ${e(x.origine)} · ${e(new Date(x.date).toLocaleDateString("fr-FR", { day: "numeric", month: "short" }))}</small></div></div>`).join("")}</div>`
      : vide("Aucun document trouvé."))
    + plusAncien(d);
}

export const VUES: Record<Onglet, { titre: string; icone: string; rendu: (d: Dossier, f: Filtres) => string }> = {
  accueil: { titre: "Accueil", icone: "M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10", rendu: accueil },
  notes: { titre: "Résultats", icone: "M4 20V10M10 20V4M16 20v-7M22 20H2", rendu: notes },
  cours: { titre: "Cours", icone: "M4 5h7l1 1 1-1h7v14h-7l-1 1-1-1H4zM12 6v14", rendu: cours },
  travail: { titre: "Travail", icone: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2", rendu: travail },
  documents: { titre: "Documents", icone: "M6 3h8l4 4v14H6zM14 3v4h4", rendu: tousDocuments },
};
