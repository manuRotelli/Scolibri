// Données affichées et enregistrées pour la consultation hors connexion.
// Les identifiants Pronote changent à chaque session : les éléments sont reconnus par leur contenu.
import {
  AttachmentKind, GradeKind,
  type Assignment, type Attachment, type Evaluation, type Grade, type GradesOverview, type GradeValue, type Holiday, type Resource, type Timetable,
} from "pawnote";

export type Source = { type: "cours"; semaine: number } | { type: "devoir"; semaine: number } | { type: "note"; periode: string } | { type: "agenda" };

export interface Fichier { cle: string; nom: string; lien: boolean; url: string; session: number; source: Source }
export interface Valeur { points: number | null; mention?: string }
export interface Note {
  cle: string; date: number; matiere: string; intitule: string; valeur: Valeur; bareme: number; coef: number;
  classe: Valeur | null; min: Valeur | null; max: Valeur | null; bonus: boolean; facultative: boolean; fichiers: Fichier[];
}
export interface Moyenne { matiere: string; eleve: number | null; classe: number | null }
export interface Periode { nom: string; notes: Note[]; moyennes: Moyenne[]; generale: number | null; classe: number | null }
/** Les coefficients sont absents des dossiers enregistrés avant la version 0.8.0 : ils valent alors 1. */
export interface Competence { niveau: string; abrege: string; nom: string; coef?: number }
export interface EvaluationCompetences {
  cle: string; date: number; matiere: string; intitule: string; periode: string; competences: Competence[]; coef?: number;
}
export interface Contenu { titre: string; description: string; fichiers: Fichier[] }
export interface Cours { cle: string; date: number; semaine: number; matiere: string; professeurs: string[]; contenus: Contenu[] }
export interface Devoir {
  cle: string; date: number; semaine: number; matiere: string; description: string; fait: boolean; fichiers: Fichier[];
}
export interface Evenement {
  cle: string; date: number; fin: number; journee: boolean; titre: string; description: string; precisions: string[]; fichiers: Fichier[];
}
export type Rubrique = "absences" | "observations" | "punitions" | "autres";
export interface EntreeCarnet {
  cle: string; date: number; rubrique: Rubrique; genre: string; titre: string; precisions: string[]; commentaire: string;
  /** Ce que le parent doit encore faire dans Pronote. */
  aFaire: string;
}
export interface Creneau {
  debut: number; fin: number; titre: string; professeurs: string[]; salles: string[]; groupes: string[];
  statut: string; annule: boolean; dispense: boolean; evaluation: boolean; couleur: string; note: string;
}
export interface Semaine { maj: number; creneaux: Creneau[]; conges: string[] }
/** Trimestre ou semestre de l'année scolaire. */
export interface Terme { nom: string; debut: number; fin: number }
export interface Dossier {
  version: 1; nom: string; classe: string; maj: number; periodeCourante: string; premiereSemaine: number;
  periodes: Periode[]; evaluations: EvaluationCompetences[]; cours: Cours[]; devoirs: Devoir[];
  /** Absent des dossiers enregistrés par la version 0.1.0, jusqu'à leur mise à jour. */
  calendrier?: Terme[];
  /** Absents avant la version 0.3.0, ou si l'établissement ne publie pas la rubrique. */
  agenda?: Evenement[];
  carnet?: EntreeCarnet[];
  /** Semaines d'emploi du temps déjà consultées, par date de leur lundi. */
  emploi?: Record<string, Semaine>;
  /** Rubriques que Pronote n'a pas pu fournir lors de la dernière mise à jour. */
  indisponibles?: string[];
  /** Date de découverte des éléments apparus après la première synchronisation. */
  nouveautes: Record<string, number>;
}

const MENTIONS: Partial<Record<GradeKind, string>> = {
  [GradeKind.Absent]: "Abs.", [GradeKind.Exempted]: "Disp.", [GradeKind.NotGraded]: "N. not.",
  [GradeKind.Unfit]: "Inapte", [GradeKind.Unreturned]: "N. rdu", [GradeKind.AbsentZero]: "Abs. (0)",
  [GradeKind.UnreturnedZero]: "N. rdu (0)", [GradeKind.Congratulations]: "Félicitations",
};

export function valeur(v: GradeValue | undefined): Valeur | null {
  if (!v) return null;
  if (v.kind === GradeKind.Grade) return Number.isNaN(v.points) ? null : { points: v.points };
  const zero = v.kind === GradeKind.AbsentZero || v.kind === GradeKind.UnreturnedZero;
  return { points: zero ? 0 : null, mention: MENTIONS[v.kind] ?? "?" };
}

const cle = (...parties: unknown[]) => parties.join("|");
const nettoyer = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

function fichiers(liste: Array<Attachment | undefined>, parent: string, session: number, source: Source): Fichier[] {
  const vus = new Map<string, number>();
  return liste.filter((f): f is Attachment => Boolean(f)).map((f) => {
    const rang = vus.get(f.name) ?? 0;
    vus.set(f.name, rang + 1);
    return { cle: cle(parent, f.name, rang), nom: f.name || f.url, lien: f.kind === AttachmentKind.Link, url: f.url, session, source };
  });
}

/** Regroupe les éléments identiques, que Pronote renvoie parfois plusieurs fois. */
function uniques<T extends { cle: string }>(liste: T[]): T[] {
  return [...new Map(liste.map((x) => [x.cle, x])).values()];
}

function convertirNote(g: Grade, periode: string, session: number): Note {
  const v = valeur(g.value) ?? { points: null, mention: "–" };
  const c = cle("note", +g.date, g.subject.name, g.comment, v.points, v.mention, g.outOf.points);
  return {
    cle: c, date: +g.date, matiere: g.subject.name, intitule: g.comment ?? "", valeur: v,
    bareme: g.outOf.points, coef: g.coefficient,
    classe: valeur(g.average), min: valeur(g.min), max: valeur(g.max), bonus: g.isBonus, facultative: g.isOptional,
    fichiers: fichiers([g.subjectFile, g.correctionFile], c, session, { type: "note", periode }),
  };
}

export function convertirPeriode(nom: string, o: GradesOverview, session: number): Periode {
  return {
    nom,
    notes: o.grades.map((g) => convertirNote(g, nom, session)).sort((a, b) => b.date - a.date),
    moyennes: o.subjectsAverages.map((m) => ({
      matiere: m.subject.name, eleve: valeur(m.student)?.points ?? null, classe: valeur(m.class_average)?.points ?? null,
    })),
    generale: valeur(o.overallAverage)?.points ?? null,
    classe: valeur(o.classAverage)?.points ?? null,
  };
}

export function convertirEvaluation(e: Evaluation, periode: string): EvaluationCompetences {
  const competences = [...e.skills].sort((a, b) => a.order - b.order)
    .map((s) => ({ niveau: s.level, abrege: s.abbreviation, nom: s.itemName || s.domainName, coef: s.coefficient ?? 1 }));
  return {
    cle: cle("eval", +e.date, e.subject.name, e.name, competences.map((c) => c.abrege).join(",")),
    date: +e.date, matiere: e.subject.name, intitule: e.name, periode, competences, coef: e.coefficient ?? 1,
  };
}

export function convertirCours(liste: Resource[], semaineDe: (d: Date) => number, session: number): Cours[] {
  return uniques(liste.map((r) => {
    const c = cle("cours", +r.startDate, r.subject.name, r.teachers.join(","));
    const semaine = semaineDe(r.startDate);
    return {
      cle: c, date: +r.startDate, semaine, matiere: r.subject.name, professeurs: r.teachers,
      contenus: r.contents.map((x, i) => ({
        titre: x.title ?? "", description: x.description ?? "",
        fichiers: fichiers(x.files, cle(c, i), session, { type: "cours", semaine }),
      })).filter((x) => x.titre || nettoyer(x.description) || x.fichiers.length),
    };
  })).filter((c) => c.contenus.length);
}

export function convertirDevoirs(liste: Assignment[], semaineDe: (d: Date) => number, session: number): Devoir[] {
  return uniques(liste.map((a) => {
    const c = cle("devoir", +a.deadline, a.subject.name, nettoyer(a.description), a.attachments.map((f) => f.name).join(","));
    const semaine = semaineDe(a.deadline);
    return {
      cle: c, date: +a.deadline, semaine, matiere: a.subject.name, description: a.description, fait: a.done,
      fichiers: fichiers(a.attachments, c, session, { type: "devoir", semaine }),
    };
  }));
}

// Les réponses brutes de Pronote enveloppent la plupart des valeurs dans { _T, V }, sans régularité.
const nu = (x: any): any => x !== null && typeof x === "object" && "V" in x ? x.V : x;
const liste = (x: any): any[] => { const v = nu(x); return Array.isArray(v) ? v : []; };
const libelle = (x: any): string => String(nu(x)?.L ?? "").trim();
const texte = (x: any): string => { const v = nu(x); return typeof v === "string" ? v.trim() : ""; };

function dateBrute(x: any): number | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?: (\d{1,2}):(\d{1,2}))?/.exec(texte(x));
  return m && +new Date(+m[3], +m[2] - 1, +m[1], +(m[4] ?? 0), +(m[5] ?? 0));
}

/** Évènements de l'agenda ; ceux réservés à un autre enfant du compte sont écartés. */
export function convertirAgenda(
  brut: any, enfant: string, enfants: string[], session: number, adresse: (id: string, nom: string) => string,
): Evenement[] {
  const designe = (nom: string, prenom: string) => ` ${nom}`.endsWith(` ${prenom}`);
  return uniques(liste(brut?.ListeEvenements).flatMap((x): Evenement[] => {
    const date = dateBrute(x.DateDebut);
    if (date === null) return [];
    const eleves = liste(x.listeEleves).map((y) => typeof y === "string" ? y : libelle(y)).filter(Boolean);
    const pourLui = eleves.some((y) => designe(enfant, y));
    if (!pourLui && eleves.some((y) => enfants.some((n) => designe(n, y)))) return [];
    const titre = libelle(x) || "Évènement";
    const c = cle("agenda", date, titre);
    const vus = new Map<string, number>();
    return [{
      cle: c, date, fin: Math.max(date, dateBrute(x.DateFin) ?? date), journee: Boolean(x.journeeEntiere),
      titre, description: texte(x.Commentaire),
      precisions: [libelle(x.lieu), texte(x.strAuteur)].filter(Boolean),
      fichiers: liste(x.listeFichiers).concat(liste(x.PiecesJointes)).filter((f) => f?.N && f?.L).map((f) => {
        const rang = vus.get(f.L) ?? 0;
        vus.set(f.L, rang + 1);
        const lien = f.G === AttachmentKind.Link;
        return { cle: cle(c, f.L, rang), nom: f.L, lien, url: lien ? texte(f.url) || f.L : adresse(f.N, f.L), session, source: { type: "agenda" } };
      }),
    }];
  })).sort((a, b) => a.date - b.date);
}

const GENRES: Record<number, [Rubrique, string]> = {
  13: ["absences", "Absence"], 14: ["absences", "Retard"], 40: ["absences", "Dispense"],
  44: ["absences", "Absence à l'internat"], 121: ["absences", "Retard à l'internat"],
  41: ["punitions", "Punition"], 42: ["punitions", "Sanction"], 71: ["punitions", "Mesure conservatoire"],
  73: ["punitions", "Incident"], 105: ["punitions", "Commission"], 47: ["autres", "Convocation"],
};
const OBSERVATIONS = ["Défaut de carnet", "Observation", "Encouragement", "Observation"];

/** Carnet de correspondance : absences, retards, observations, encouragements, punitions et sanctions. */
export function convertirCarnet(brut: any): EntreeCarnet[] {
  return liste(brut?.listeAbsences).flatMap((x): EntreeCarnet[] => {
    const debut = dateBrute(x.dateDebut);
    const [rubrique, genre]: [Rubrique, string] = x.G === 46
      ? ["observations", OBSERVATIONS[x.genreObservation] ?? "Observation"] : GENRES[x.G] ?? ["autres", "Autre évènement"];
    const absence = rubrique === "absences";
    const date = (absence ? debut : dateBrute(x.dateDemande)) ?? dateBrute(x.date) ?? debut;
    if (date === null) return [];
    const fin = dateBrute(x.dateFin);
    const motifs = liste(x.listeMotifs).map(libelle).filter(Boolean).join(", ");
    const nature = libelle(x.nature) || texte(x.strGenreDispense) || libelle(x);
    const matiere = libelle(x.matiere);
    const commentaire = [texte(x.commentaire), texte(x.circonstances), texte(x.justification)].filter(Boolean).join("\n");
    const heures = texte(x.NbrHeures);
    const jourDe = (d: number) => new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
    return [{
      cle: cle("carnet", x.G, date, nature, motifs, matiere, texte(x.commentaire)), date, rubrique, genre,
      titre: nature === genre ? "" : nature,
      precisions: [
        absence && fin && jourDe(fin) !== jourDe(date) && `jusqu'au ${jourDe(fin)}`,
        x.G === 14 && x.duree > 0 && `${x.duree} min`,
        heures && `${heures} de cours`,
        matiere, motifs,
        (x.G === 13 || x.G === 14) && (x.justifie ? "justifié" + (x.G === 13 ? "e" : "") : "non justifié" + (x.G === 13 ? "e" : "")),
        libelle(x.demandeur) && `par ${libelle(x.demandeur)}`,
      ].filter((y): y is string => Boolean(y)),
      commentaire,
      aFaire: x.aJustifierParParents ? "À justifier dans Pronote"
        : x.G === 46 && x.avecARObservation && !x.estLue ? "Lecture à confirmer dans Pronote" : "",
    }];
  });
}

/** Regroupe les périodes, qui peuvent contenir le même évènement, du plus récent au plus ancien. */
export const reunirCarnet = (periodes: EntreeCarnet[][]) => uniques(periodes.flat()).sort((a, b) => b.date - a.date);

/** Lundi à minuit de la semaine contenant cette date, décalé d'un nombre de semaines. */
export function lundiDe(date: number, decalage = 0): number {
  const d = new Date(date);
  return +new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) + 7 * decalage);
}

export function convertirSemaine(t: Timetable, lundi: number, feries: Holiday[]): Semaine {
  const finSemaine = lundiDe(lundi, 1);
  // Un jour férié commence et se termine à minuit : sa date de fin est comprise.
  const conges = feries.filter((h) => +h.startDate < finSemaine && +h.endDate >= lundi);
  const chome = (d: number) => conges.some((h) => d >= new Date(h.startDate).setHours(0, 0, 0, 0) && d <= new Date(h.endDate).setHours(23, 59, 59, 999));
  const creneaux = t.classes.filter((c) => !chome(+c.startDate)).map((c): Creneau => {
    const commun = {
      debut: +c.startDate, fin: +c.endDate, note: c.notes ?? "", statut: "", annule: false, dispense: false, evaluation: false,
      couleur: /^#[0-9a-f]{6}$/i.test(c.backgroundColor ?? "") ? c.backgroundColor! : "",
      professeurs: [] as string[], salles: [] as string[], groupes: [] as string[],
    };
    if (c.is === "activity") return { ...commun, titre: c.title || "Activité", professeurs: c.attendants };
    if (c.is === "detention") return { ...commun, titre: c.title || "Retenue", professeurs: c.teacherNames, salles: c.classrooms };
    return {
      ...commun, titre: c.subject ? matierePrincipale(c.subject.name) : "Cours", professeurs: c.teacherNames, salles: c.classrooms,
      groupes: c.groupNames, statut: c.status ?? "", annule: c.canceled, dispense: c.exempted, evaluation: c.test,
    };
  }).sort((a, b) => a.debut - b.debut || a.fin - b.fin);
  return { maj: Date.now(), creneaux, conges: [...new Set(conges.map((h) => h.name))] };
}

/** Range côte à côte les créneaux qui se chevauchent : colonne de chacun et nombre de colonnes de son groupe. */
export function colonnes(creneaux: Creneau[]): Array<{ creneau: Creneau; colonne: number; sur: number }> {
  const places: Array<{ creneau: Creneau; colonne: number; sur: number }> = [];
  let groupe: typeof places = [];
  let finGroupe = -Infinity;
  for (const creneau of creneaux) {
    if (creneau.debut >= finGroupe) groupe = [];
    const occupees = new Set(groupe.filter((x) => x.creneau.fin > creneau.debut).map((x) => x.colonne));
    let colonne = 0;
    while (occupees.has(colonne)) colonne++;
    const place = { creneau, colonne, sur: 1 };
    groupe.push(place);
    places.push(place);
    const sur = Math.max(...groupe.map((x) => x.colonne)) + 1;
    for (const x of groupe) x.sur = sur;
    finGroupe = Math.max(groupe.length > 1 ? finGroupe : -Infinity, creneau.fin);
  }
  return places;
}

/** Remplace les semaines rechargées et garde les autres. */
export function fusionner<T extends { cle: string; semaine: number }>(anciens: T[], recents: T[], de: number, a: number): T[] {
  return uniques([...anciens.filter((x) => x.semaine < de || x.semaine > a), ...recents]);
}

const cles = (d: Dossier) =>
  [...d.periodes.flatMap((p) => p.notes), ...d.evaluations, ...d.cours, ...d.devoirs, ...(d.agenda ?? []), ...(d.carnet ?? [])].map((x) => x.cle);

const JOUR = 86_400_000;

/** Repère ce qui est apparu depuis la synchronisation précédente, sur les semaines déjà connues. */
export function marquerNouveautes(ancien: Dossier | undefined, recent: Dossier, maintenant = Date.now()): Dossier {
  if (!ancien) return { ...recent, nouveautes: {} };
  const connues = new Set(cles(ancien));
  const presentes = new Set(cles(recent));
  const nouveautes: Record<string, number> = {};
  for (const [c, date] of Object.entries(ancien.nouveautes))
    if (presentes.has(c) && maintenant - date < 7 * JOUR) nouveautes[c] = date;
  const horsPlage = new Set([...recent.cours, ...recent.devoirs]
    .filter((x) => x.semaine < ancien.premiereSemaine).map((x) => x.cle));
  // Première récupération d'une rubrique : son contenu n'est pas nouveau.
  if (!ancien.agenda) for (const x of recent.agenda ?? []) horsPlage.add(x.cle);
  if (!ancien.carnet) for (const x of recent.carnet ?? []) horsPlage.add(x.cle);
  for (const c of presentes) if (!connues.has(c) && !horsPlage.has(c)) nouveautes[c] = maintenant;
  return { ...recent, nouveautes };
}

/** Moyenne sur 20 pondérée par les coefficients, avec les règles usuelles des bonus et notes facultatives. */
export function moyenneEstimee(notes: Note[]): number | null {
  const utiles = notes.filter((n) => n.valeur.points !== null && n.coef > 0 && n.bareme > 0)
    .map((n) => ({ sur20: (n.valeur.points! / n.bareme) * 20, n }));
  let somme = 0;
  let poids = 0;
  for (const { sur20, n } of utiles.filter((x) => !x.n.bonus && !x.n.facultative)) {
    somme += sur20 * n.coef;
    poids += n.coef;
  }
  if (!poids) return null;
  for (const { sur20, n } of utiles.filter((x) => x.n.facultative && !x.n.bonus)) {
    if (sur20 <= somme / poids) continue;
    somme += sur20 * n.coef;
    poids += n.coef;
  }
  for (const { sur20, n } of utiles.filter((x) => x.n.bonus)) somme += Math.max(0, sur20 - 10) * n.coef;
  return Math.min(20, somme / poids);
}

/** « MATHÉMATIQUES > Écrit » appartient à la matière « MATHÉMATIQUES ». */
export const matierePrincipale = (matiere: string) => matiere.split(" > ")[0];

/** Périodes ayant des notes ou des évaluations : celles du calendrier dans l'ordre, puis les autres. */
export function nomsPeriodes(d: Dossier): string[] {
  const rang = (nom: string) => {
    const i = (d.calendrier ?? []).findIndex((t) => t.nom === nom);
    return i < 0 ? Infinity : i;
  };
  // Les évaluations vont de la plus récente à la plus ancienne.
  const noms = [...new Set([...d.periodes.map((p) => p.nom), ...d.evaluations.map((x) => x.periode).reverse()])];
  return noms.sort((a, b) => rang(a) === rang(b) ? 0 : rang(a) - rang(b));
}

export interface BilanMatiere { matiere: string; notes: Note[]; moyenne: number | null; estimee: boolean; classe: number | null }

export function bilanPeriode(p: Periode): { matieres: BilanMatiere[]; generale: number | null; estimee: boolean } {
  const groupes = new Map<string, Note[]>();
  for (const n of p.notes) {
    const m = matierePrincipale(n.matiere);
    groupes.set(m, [...(groupes.get(m) ?? []), n]);
  }
  const matieres = [...groupes].map(([matiere, notes]) => {
    const publiee = p.moyennes.find((m) => m.matiere === matiere);
    const moyenne = publiee?.eleve ?? moyenneEstimee(notes);
    return { matiere, notes, moyenne, estimee: publiee?.eleve == null, classe: publiee?.classe ?? null };
  }).sort((a, b) => a.matiere.localeCompare(b.matiere, "fr"));
  if (p.generale !== null) return { matieres, generale: p.generale, estimee: false };
  const valeurs = matieres.flatMap((m) => m.moyenne ?? []);
  return { matieres, generale: valeurs.length ? valeurs.reduce((a, b) => a + b, 0) / valeurs.length : null, estimee: true };
}

export interface PointMoyenne { date: number; moyenne: number; notes: Note[] }
export interface SegmentMoyenne extends Terme { points: PointMoyenne[]; finale: number | null }

/** Moyenne générale recalculée après chaque jour de notes ; elle repart à zéro à chaque période. */
export function evolutionMoyenne(d: Dossier): SegmentMoyenne[] {
  return (d.calendrier ?? []).map((terme) => {
    const periode = d.periodes.find((p) => p.nom === terme.nom);
    if (!periode) return { ...terme, points: [], finale: null };
    // Une note peut compter pour une période sans être datée de celle-ci : elle est ramenée à ses bornes.
    const jours = new Map<number, Note[]>();
    for (const n of [...periode.notes].sort((a, b) => a.date - b.date)) {
      const date = Math.min(terme.fin, Math.max(terme.debut, n.date));
      jours.set(date, [...(jours.get(date) ?? []), n]);
    }
    const cumul: Note[] = [];
    const points: PointMoyenne[] = [];
    for (const [date, notes] of jours) {
      cumul.push(...notes);
      const { generale } = bilanPeriode({ ...periode, notes: cumul, moyennes: [], generale: null });
      if (generale !== null) points.push({ date, moyenne: generale, notes });
    }
    return { ...terme, points, finale: bilanPeriode(periode).generale };
  });
}

export interface Document { fichier: Fichier; matiere: string; date: number; origine: string }

/** Filtre dont relève un document ; l'agenda n'a pas de matière, seulement des titres d'évènements. */
export const rayon = (x: Document) => x.origine === "Agenda" ? "Agenda" : matierePrincipale(x.matiere);

/** Tous les fichiers, du plus récent au plus ancien, un seul par nom et par matière. */
export function documents(d: Dossier): Document[] {
  const tous: Document[] = [
    ...d.cours.flatMap((c) => c.contenus.flatMap((x) => x.fichiers.map((fichier) => ({ fichier, matiere: c.matiere, date: c.date, origine: "Cours" })))),
    ...d.devoirs.flatMap((t) => t.fichiers.map((fichier) => ({ fichier, matiere: t.matiere, date: t.date, origine: "Travail à faire" }))),
    ...d.periodes.flatMap((p) => p.notes.flatMap((n) => n.fichiers.map((fichier) => ({ fichier, matiere: n.matiere, date: n.date, origine: "Évaluation" })))),
    ...(d.agenda ?? []).flatMap((x) => x.fichiers.map((fichier) => ({ fichier, matiere: x.titre, date: x.date, origine: "Agenda" }))),
  ].sort((a, b) => b.date - a.date);
  const vus = new Set<string>();
  return tous.filter((x) => {
    const c = cle(x.matiere, x.fichier.nom, x.fichier.lien ? x.fichier.url : "");
    return !vus.has(c) && Boolean(vus.add(c));
  });
}
