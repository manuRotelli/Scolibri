// Récompenses de fin de période, calculées sur cet appareil à partir des moyennes par matière.
import { bilanCompetences, BAREME_PAR_DEFAUT, type Bareme } from "./conversion.ts";
import { bilanPeriode, nomsPeriodes, type BilanMatiere, type Dossier, type Periode } from "./modele.ts";

export interface ReglesRecompense {
  /** Moyenne à partir de laquelle une matière est récompensée. */
  seuil: number;
  /** Euros gagnés dès que le seuil est atteint. */
  base: number;
  /** Euros par point au-dessus du seuil, au prorata, multipliés par le coefficient de la matière. */
  parPoint: number;
  /** Retire de l'argent pour les matières sous un second seuil. */
  penalites: boolean;
  /** Moyenne en dessous de laquelle une matière est pénalisée. */
  seuilPenalite: number;
  /** Euros retirés dès que la moyenne passe sous ce seuil. */
  basePenalite: number;
  /** Euros retirés par point en dessous, au prorata, multipliés par le coefficient de la matière. */
  parPointPenalite: number;
  /** Coefficients différents de 1, par matière. */
  coefficients: Record<string, number>;
}
export type ReglageRecompense = "seuil" | "base" | "parPoint" | "seuilPenalite" | "basePenalite" | "parPointPenalite";

export const REGLES_PAR_DEFAUT: ReglesRecompense = {
  seuil: 15, base: 1, parPoint: 1, penalites: false, seuilPenalite: 9, basePenalite: 0.5, parPointPenalite: 0.5, coefficients: {},
};

const centiemes = (n: number) => Math.round(n * 100);
export const coefficient = (r: ReglesRecompense, matiere: string) =>
  r.coefficients[matiere] ?? 1;

/** Montant en euros, négatif pour une pénalité. La moyenne est arrondie au centième, comme à l'affichage. */
export function montant(moyenne: number | null, r: ReglesRecompense, coef: number): number {
  if (moyenne === null) return 0;
  const ecart = centiemes(moyenne) - centiemes(r.seuil);
  if (ecart >= 0) return centiemes(r.base + (ecart / 100) * r.parPoint * coef) / 100;
  const manque = centiemes(r.seuilPenalite) - centiemes(moyenne);
  if (!r.penalites || manque <= 0) return 0;
  return -centiemes(r.basePenalite + (manque / 100) * r.parPointPenalite * coef) / 100 || 0;
}

export interface LigneRecompense extends BilanMatiere {
  coef: number; montant: number;
  /** Moyenne obtenue en convertissant des lettres, faute de notes dans la matière. */
  convertie: boolean;
}
export interface Recompense { lignes: LigneRecompense[]; gains: number; penalites: number; total: number; definitive: boolean }

/** Trimestres ou semestres ayant des notes ou des évaluations ; les autres périodes feraient compter deux fois les mêmes moyennes. */
export function periodesRecompensees(d: Dossier): Periode[] {
  const periodes = nomsPeriodes(d).map((nom): Periode => d.periodes.find((p) => p.nom === nom)
    ?? { nom, notes: [], moyennes: [], generale: null, classe: null });
  if (!d.calendrier?.length) return periodes;
  return periodes.filter((p) => d.calendrier!.some((t) => t.nom === p.nom));
}

/** Les notes priment ; les lettres converties ne servent qu'aux matières sans moyenne. */
function moyennes(d: Dossier, p: Periode, bareme: Bareme): Array<BilanMatiere & { convertie: boolean }> {
  const parMatiere = new Map(bilanPeriode(p).matieres.map((m) => [m.matiere, { ...m, convertie: false }]));
  for (const { matiere, moyenne } of bilanCompetences(d.evaluations.filter((x) => x.periode === p.nom), bareme).matieres) {
    const notee = parMatiere.get(matiere);
    if (notee && (notee.moyenne !== null || moyenne === null)) continue;
    parMatiere.set(matiere, { matiere, notes: notee?.notes ?? [], moyenne, estimee: true, classe: null, convertie: true });
  }
  return [...parMatiere.values()].sort((a, b) => a.matiere.localeCompare(b.matiere, "fr"));
}

export function recompense(d: Dossier, p: Periode, r: ReglesRecompense, bareme = BAREME_PAR_DEFAUT, maintenant = Date.now()): Recompense {
  const lignes = moyennes(d, p, bareme).map((m) => {
    const coef = coefficient(r, m.matiere);
    return { ...m, coef, montant: montant(m.moyenne, r, coef) };
  });
  const somme = (montants: number[]) => montants.reduce((s, x) => s + centiemes(x), 0) / 100;
  const montants = lignes.map((l) => l.montant);
  const terme = d.calendrier?.find((t) => t.nom === p.nom);
  return {
    lignes,
    gains: somme(montants.filter((x) => x > 0)),
    penalites: somme(montants.filter((x) => x < 0)),
    total: somme(montants),
    // Le dernier jour de la période est compris.
    definitive: terme !== undefined && new Date(maintenant).setHours(0, 0, 0, 0) > terme.fin,
  };
}

/** Règles modifiées, ou rien si la valeur saisie n'est pas acceptable. */
export function modifierRegles(
  r: ReglesRecompense, cible: { reglage: ReglageRecompense } | { matiere: string }, saisie: string,
): ReglesRecompense | null {
  const n = Number(saisie.replace(",", "."));
  const max = "matiere" in cible ? 100 : cible.reglage === "seuil" || cible.reglage === "seuilPenalite" ? 20 : 1000;
  if (!saisie.trim() || !Number.isFinite(n) || n < 0 || n > max) return null;
  const valeur = centiemes(n) / 100;
  if ("reglage" in cible) return { ...r, [cible.reglage]: valeur };
  const { [cible.matiere]: _, ...autres } = r.coefficients;
  return { ...r, coefficients: valeur === 1 ? autres : { ...autres, [cible.matiere]: valeur } };
}
