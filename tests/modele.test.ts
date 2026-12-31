import { describe, expect, it, vi } from "vitest";
import { GradeKind } from "pawnote";
import {
  bilanPeriode, convertirCours, convertirDevoirs, documents, evolutionMoyenne, fusionner, marquerNouveautes, moyenneEstimee, valeur,
  type Dossier, type Note,
} from "../src/modele.ts";
import { echelle } from "../src/courbe.ts";
import { lireQr } from "../src/pronote.ts";

const note = (points: number | null, plus: Partial<Note> = {}): Note => ({
  cle: `n${Math.random()}`, date: 0, matiere: "MATHS", intitule: "", valeur: { points }, bareme: 20, coef: 1,
  classe: null, min: null, max: null, bonus: false, facultative: false, fichiers: [], ...plus,
});
const dossier = (plus: Partial<Dossier> = {}): Dossier => ({
  version: 1, nom: "Test", classe: "", maj: 0, periodeCourante: "", premiereSemaine: 5,
  periodes: [], evaluations: [], cours: [], devoirs: [], nouveautes: {}, ...plus,
});
const devoir = (cle: string, semaine: number) => ({ cle, semaine, date: semaine, matiere: "M", description: "", fait: false, fichiers: [] });

describe("moyenne estimée", () => {
  it("ramène sur 20 et pondère par le coefficient", () => {
    expect(moyenneEstimee([note(5, { bareme: 10 }), note(16, { coef: 2 })])).toBeCloseTo(14);
  });
  it("ignore les absences, les coefficients nuls et les périodes vides", () => {
    expect(moyenneEstimee([note(12), note(null), note(0, { coef: 0 })])).toBe(12);
    expect(moyenneEstimee([note(null)])).toBeNull();
  });
  it("compte une absence valant zéro", () => {
    expect(moyenneEstimee([note(12), note(valeur({ kind: GradeKind.AbsentZero, points: 0 })!.points)])).toBe(6);
  });
  it("ne garde une note facultative que si elle améliore la moyenne", () => {
    expect(moyenneEstimee([note(12), note(8, { facultative: true })])).toBe(12);
    expect(moyenneEstimee([note(12), note(16, { facultative: true })])).toBe(14);
  });
  it("n'ajoute que les points de bonus au-dessus de 10", () => {
    expect(moyenneEstimee([note(12), note(8, { bonus: true })])).toBe(12);
    expect(moyenneEstimee([note(12), note(12, { bonus: true })])).toBe(14);
  });
});

describe("bilan", () => {
  it("préfère la moyenne publiée et regroupe les sous-matières", () => {
    const b = bilanPeriode({
      nom: "T1", generale: null, classe: null, moyennes: [{ matiere: "SVT", eleve: 15, classe: 11 }],
      notes: [note(10, { matiere: "SVT" }), note(8, { matiere: "PHYSIQUE > TP" }), note(12, { matiere: "PHYSIQUE > COURS" })],
    });
    expect(b.matieres.map((m) => [m.matiere, m.moyenne, m.estimee])).toEqual([["PHYSIQUE", 10, true], ["SVT", 15, false]]);
    expect(b.generale).toBe(12.5);
    expect(b.estimee).toBe(true);
  });
});

describe("nouveautés", () => {
  it("n'en signale aucune à la première synchronisation", () => {
    expect(marquerNouveautes(undefined, dossier({ devoirs: [devoir("a", 5)] })).nouveautes).toEqual({});
  });
  it("signale les ajouts, garde les récentes et oublie les anciennes", () => {
    const J = 86_400_000;
    const ancien = dossier({ devoirs: [devoir("a", 5), devoir("b", 5), devoir("c", 5)], nouveautes: { a: 9 * J, b: 1 * J } });
    const recent = dossier({ devoirs: [devoir("a", 5), devoir("b", 5), devoir("c", 5), devoir("d", 6)] });
    expect(marquerNouveautes(ancien, recent, 10 * J).nouveautes).toEqual({ a: 9 * J, d: 10 * J });
  });
  it("ne prend pas une semaine ancienne tout juste chargée pour une nouveauté", () => {
    const recent = dossier({ premiereSemaine: 2, devoirs: [devoir("vieux", 2)] });
    expect(marquerNouveautes(dossier(), recent, 1).nouveautes).toEqual({});
  });
});

describe("conversion", () => {
  const matiere = { id: "x", name: "SVT", inGroups: false };
  const fichier = (id: string) => ({ kind: 1, name: "cours.pdf", url: `https://x/${id}`, id });
  it("regroupe les devoirs en double", () => {
    const d = (id: string) => ({
      id, subject: matiere, description: "Revoir", backgroundColor: "", done: false, deadline: new Date(0),
      attachments: [fichier(id)], difficulty: 0, themes: [], return: { kind: 0, canUpload: false },
    }) as never;
    expect(convertirDevoirs([d("1"), d("2")], () => 1, 7)).toHaveLength(1);
  });
  it("donne à un fichier la même clé d'une session à l'autre, et l'écarte des doublons", () => {
    const c = (id: string, jour: number) => ({
      id, startDate: new Date(jour), endDate: new Date(jour), subject: matiere, haveAssignment: false, backgroundColor: "",
      teachers: ["Mme X"], groups: [], contents: [{ id, title: "Leçon", files: [fichier(id)], themes: [], category: 0, educativeValue: -1 }],
    }) as never;
    const a = convertirCours([c("1", 0)], () => 1, 7);
    const b = convertirCours([c("2", 0)], () => 1, 8);
    expect(a[0].contenus[0].fichiers[0].cle).toBe(b[0].contenus[0].fichiers[0].cle);
    expect(documents(dossier({ cours: convertirCours([c("1", 0), c("2", 5)], () => 1, 7) })).map((x) => x.date)).toEqual([5]);
  });
  it("retire les cours sans contenu", () => {
    const vide = { startDate: new Date(0), subject: matiere, teachers: [], contents: [] } as never;
    expect(convertirCours([vide], () => 1, 1)).toEqual([]);
  });
  it("remplace les semaines rechargées et garde les autres", () => {
    expect(fusionner([devoir("a", 1), devoir("supprimé", 5)], [devoir("b", 6)], 5, 9).map((x) => x.cle)).toEqual(["a", "b"]);
  });
});

describe("QR code", () => {
  const qr = (url: string) => JSON.stringify({ url, jeton: "AA", login: "BB" });
  it("accepte l'Espace Parents et refuse le reste", () => {
    expect(lireQr(qr("https://demo.index-education.net/pronote/mobile.parent.html?x=1")).url)
      .toBe("https://demo.index-education.net/pronote/mobile.parent.html");
    for (const mauvais of ["bonjour", "{}", qr("https://exemple.fr/mobile.parent.html"),
      qr("http://demo.index-education.net/pronote/mobile.parent.html"), qr("https://demo.index-education.net/pronote/mobile.eleve.html")])
      expect(() => lireQr(mauvais)).toThrow();
  });
});

describe("lien de l'établissement", () => {
  it("figure sur l'accueil, sauf en démonstration", async () => {
    vi.stubEnv("VITE_PRONOTE_URL", "https://college.index-education.net/pronote/parent.html");
    vi.resetModules();
    const { VUES } = await import("../src/vues.ts");
    const rendu = (demo: boolean) => VUES.accueil.rendu(dossier(), { periode: "", recherche: "", passes: false, demo });
    expect(rendu(false)).toContain('<a href="https://college.index-education.net/pronote/parent.html">college.index-education.net/pronote/parent.html</a>');
    expect(rendu(true)).not.toContain("college");
  });
});

describe("évolution de la moyenne", () => {
  const periode = (nom: string, notes: Note[], generale: number | null = null) => ({ nom, notes, moyennes: [], generale, classe: null });
  const calendrier = [{ nom: "T1", debut: 0, fin: 100 }, { nom: "T2", debut: 101, fin: 200 }, { nom: "T3", debut: 201, fin: 300 }];
  it("cumule les notes et repart à chaque période, jusqu'à la fin de l'année", () => {
    const s = evolutionMoyenne(dossier({ calendrier, periodes: [
      periode("T1", [note(14, { date: 20 }), note(10, { date: 10 }), note(null, { date: 5 })], 12.3), periode("T2", [note(8, { date: 150 })]),
    ] }));
    expect(s.map((x) => x.points.map((p) => [p.date, p.moyenne]))).toEqual([[[10, 10], [20, 12]], [[150, 8]], []]);
    expect(s.map((x) => x.finale)).toEqual([12.3, 8, null]);
  });
  it("ramène aux bornes de la période une note datée d'avant", () => {
    const s = evolutionMoyenne(dossier({ calendrier, periodes: [periode("T2", [note(9, { date: 50 })])] }));
    expect(s[1].points.map((p) => p.date)).toEqual([101]);
  });
  it("accepte un dossier enregistré sans calendrier", () => {
    expect(evolutionMoyenne(dossier())).toEqual([]);
  });
  it("choisit des graduations entières entre 0 et 20", () => {
    for (const valeurs of [[14.3, 14.9], [20, 20], [0, 0], [3, 19], [6.2, 13.1]]) {
      const { min, max, pas } = echelle(valeurs);
      expect(min).toBeGreaterThanOrEqual(0);
      expect(max).toBeLessThanOrEqual(20);
      expect((max - min) % pas).toBe(0);
      expect(min).toBeLessThanOrEqual(Math.min(...valeurs));
      expect(max).toBeGreaterThanOrEqual(Math.max(...valeurs));
    }
  });
});
