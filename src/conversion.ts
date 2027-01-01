// Conversion des évaluations par compétences (A+, A, B…) en points sur 20, calculée sur cet appareil.
import { matierePrincipale, type Dossier, type EvaluationCompetences } from "./modele.ts";

/** Points sur 20 de chaque lettre ; une lettre absente ou à « null » n'est pas comptée. */
export type Bareme = Record<string, number | null>;

/**
 * A+, A, C et E suivent les points du socle commun au brevet (50, 40, 25 et 10 sur 50) ;
 * B et D, que le brevet ne connaît pas, sont placés à mi-chemin de leurs voisins.
 */
export const BAREME_PAR_DEFAUT: Bareme = { "A+": 20, A: 16, B: 13, C: 10, D: 7, E: 4 };

function moyennePonderee(valeurs: Array<{ points: number | null; coef: number }>): number | null {
  let somme = 0;
  let poids = 0;
  for (const { points, coef } of valeurs) {
    if (points === null || coef <= 0) continue;
    somme += points * coef;
    poids += coef;
  }
  return poids ? somme / poids : null;
}

/** Note sur 20 d'une évaluation : moyenne de ses lettres. */
export const noteConvertie = (x: EvaluationCompetences, b: Bareme) =>
  moyennePonderee(x.competences.map((c) => ({ points: b[c.abrege] ?? null, coef: c.coef ?? 1 })));

export interface BilanCompetences { matiere: string; evaluations: EvaluationCompetences[]; moyenne: number | null }

/** Moyenne par matière : chaque évaluation y compte une fois, quel que soit son nombre de lettres. */
export function bilanCompetences(evaluations: EvaluationCompetences[], b: Bareme): { matieres: BilanCompetences[]; generale: number | null } {
  const groupes = new Map<string, EvaluationCompetences[]>();
  for (const x of evaluations) {
    const m = matierePrincipale(x.matiere);
    groupes.set(m, [...(groupes.get(m) ?? []), x]);
  }
  const matieres = [...groupes].map(([matiere, liste]) => ({
    matiere, evaluations: liste,
    moyenne: moyennePonderee(liste.map((x) => ({ points: noteConvertie(x, b), coef: x.coef ?? 1 }))),
  })).sort((x, y) => x.matiere.localeCompare(y.matiere, "fr"));
  return { matieres, generale: moyennePonderee(matieres.map((m) => ({ points: m.moyenne, coef: 1 }))) };
}

/** Lettres à proposer au réglage : celles du barème, puis celles propres à l'établissement (Abs, Nr…). */
export function lettres(d: Dossier, b: Bareme): Array<{ abrege: string; niveau: string }> {
  const niveaux = new Map(d.evaluations.flatMap((x) => x.competences).filter((c) => c.abrege).map((c) => [c.abrege, c.niveau]));
  return [...new Set([...Object.keys(BAREME_PAR_DEFAUT), ...Object.keys(b), ...niveaux.keys()])]
    .map((abrege) => ({ abrege, niveau: niveaux.get(abrege) ?? "" }));
}

/** Barème modifié, ou rien si la valeur n'est pas entre 0 et 20. Un champ vide retire la lettre du calcul. */
export function modifierBareme(b: Bareme, lettre: string, saisie: string): Bareme | null {
  if (!saisie.trim()) return { ...b, [lettre]: null };
  const n = Number(saisie.replace(",", "."));
  return Number.isFinite(n) && n >= 0 && n <= 20 ? { ...b, [lettre]: Math.round(n * 100) / 100 } : null;
}
