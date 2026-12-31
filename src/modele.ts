// Données affichées et enregistrées pour la consultation hors connexion.
// Les identifiants Pronote changent à chaque session : les éléments sont reconnus par leur contenu.
import {
  AttachmentKind, GradeKind,
  type Assignment, type Attachment, type Evaluation, type Grade, type GradesOverview, type GradeValue, type Resource,
} from "pawnote";

export type Source = { type: "cours"; semaine: number } | { type: "devoir"; semaine: number } | { type: "note"; periode: string };

export interface Fichier { cle: string; nom: string; lien: boolean; url: string; session: number; source: Source }
export interface Valeur { points: number | null; mention?: string }
export interface Note {
  cle: string; date: number; matiere: string; intitule: string; valeur: Valeur; bareme: number; coef: number;
  classe: Valeur | null; min: Valeur | null; max: Valeur | null; bonus: boolean; facultative: boolean; fichiers: Fichier[];
}
export interface Moyenne { matiere: string; eleve: number | null; classe: number | null }
export interface Periode { nom: string; notes: Note[]; moyennes: Moyenne[]; generale: number | null; classe: number | null }
export interface Competence { niveau: string; abrege: string; nom: string }
export interface EvaluationCompetences {
  cle: string; date: number; matiere: string; intitule: string; periode: string; competences: Competence[];
}
export interface Contenu { titre: string; description: string; fichiers: Fichier[] }
export interface Cours { cle: string; date: number; semaine: number; matiere: string; professeurs: string[]; contenus: Contenu[] }
export interface Devoir {
  cle: string; date: number; semaine: number; matiere: string; description: string; fait: boolean; fichiers: Fichier[];
}
/** Trimestre ou semestre de l'année scolaire. */
export interface Terme { nom: string; debut: number; fin: number }
export interface Dossier {
  version: 1; nom: string; classe: string; maj: number; periodeCourante: string; premiereSemaine: number;
  periodes: Periode[]; evaluations: EvaluationCompetences[]; cours: Cours[]; devoirs: Devoir[];
  /** Absent des dossiers enregistrés par la version 0.1.0, jusqu'à leur mise à jour. */
  calendrier?: Terme[];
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
    .map((s) => ({ niveau: s.level, abrege: s.abbreviation, nom: s.itemName || s.domainName }));
  return {
    cle: cle("eval", +e.date, e.subject.name, e.name, competences.map((c) => c.abrege).join(",")),
    date: +e.date, matiere: e.subject.name, intitule: e.name, periode, competences,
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

/** Remplace les semaines rechargées et garde les autres. */
export function fusionner<T extends { cle: string; semaine: number }>(anciens: T[], recents: T[], de: number, a: number): T[] {
  return uniques([...anciens.filter((x) => x.semaine < de || x.semaine > a), ...recents]);
}

const cles = (d: Dossier) =>
  [...d.periodes.flatMap((p) => p.notes), ...d.evaluations, ...d.cours, ...d.devoirs].map((x) => x.cle);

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

/** Tous les fichiers, du plus récent au plus ancien, un seul par nom et par matière. */
export function documents(d: Dossier): Document[] {
  const tous: Document[] = [
    ...d.cours.flatMap((c) => c.contenus.flatMap((x) => x.fichiers.map((fichier) => ({ fichier, matiere: c.matiere, date: c.date, origine: "Cours" })))),
    ...d.devoirs.flatMap((t) => t.fichiers.map((fichier) => ({ fichier, matiere: t.matiere, date: t.date, origine: "Travail à faire" }))),
    ...d.periodes.flatMap((p) => p.notes.flatMap((n) => n.fichiers.map((fichier) => ({ fichier, matiere: n.matiere, date: n.date, origine: "Évaluation" })))),
  ].sort((a, b) => b.date - a.date);
  const vus = new Set<string>();
  return tous.filter((x) => {
    const c = cle(x.matiere, x.fichier.nom, x.fichier.lien ? x.fichier.url : "");
    return !vus.has(c) && Boolean(vus.add(c));
  });
}
