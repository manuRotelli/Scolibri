import { describe, expect, it, vi } from "vitest";
import { GradeKind } from "pawnote";
import {
  bilanPeriode, colonnes, convertirAgenda, convertirCarnet, convertirCours, convertirDevoirs, convertirSemaine, documents, evolutionMoyenne, fusionner, lundiDe, marquerNouveautes, moyenneEstimee, reunirCarnet, valeur,
  type Creneau, type Dossier, type EvaluationCompetences, type Note,
} from "../src/modele.ts";
import { bilanCompetences, BAREME_PAR_DEFAUT, lettres, modifierBareme, noteConvertie } from "../src/conversion.ts";
import { echelle } from "../src/courbe.ts";
import { lireQr } from "../src/pronote.ts";
import { modifierRegles, montant, periodesRecompensees, recompense, REGLES_PAR_DEFAUT } from "../src/recompenses.ts";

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
    vi.resetModules();
    const { VUES } = await import("../src/vues.ts");
    const rendu = (demo: boolean) => VUES.accueil.rendu(dossier(), { periode: "", recherche: "", passes: false, carnet: "", courbe: false, semaine: 0, jour: 0, demo, etablissement: "https://college.index-education.net/pronote/parent.html" });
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

describe("agenda", () => {
  const d = (V: string) => ({ _T: 7, V });
  const lire = (ListeEvenements: unknown) => convertirAgenda({ ListeEvenements }, "DURAND Anne", ["DURAND Anne", "DURAND Léo"], 1, (id) => `url:${id}`);
  it("garde les évènements de l'enfant et ceux de tous, dans l'ordre", async () => {
    const { horaire } = await import("../src/vues.ts");
    const evenements = [
      { L: "Sortie", DateDebut: d("15/03/2027"), DateFin: d("16/03/2027"), journeeEntiere: true, listeEleves: ["Anne", "Léo"] },
      { L: "Autre enfant", DateDebut: d("01/02/2027"), listeEleves: ["Léo"] },
      { L: "Réunion", DateDebut: d("14/01/2027 09:00:00"), DateFin: d("14/01/2027 11:00:00"), listeFichiers: { _T: 24, V: [{ L: "plan.pdf", N: "x", G: 1 }] } },
      { L: "Sans date" },
    ];
    const r = lire(evenements);
    expect(r.map((x) => x.titre)).toEqual(["Réunion", "Sortie"]);
    expect(r[0].fichiers[0]).toMatchObject({ nom: "plan.pdf", url: "url:x", lien: false });
    expect(lire({ _T: 24, V: evenements })).toEqual(r);
    expect(horaire(r[0])).toBe("09:00 – 11:00");
    expect(horaire(r[1])).toContain("16 mars");
  });
});

describe("carnet de correspondance", () => {
  const d = (V: string) => ({ _T: 7, V });
  const l = (...V: string[]) => ({ _T: 24, V: V.map((L) => ({ L })) });
  const brut = { listeAbsences: { _T: 24, V: [
    { G: 13, dateDebut: d("08/09/2026 08:00:00"), dateFin: d("14/09/2026 18:00:00"), NbrHeures: "25h00", aJustifierParParents: true, listeMotifs: l() },
    { G: 14, date: d("22/10/2026 08:00:00"), duree: 5, justifie: true, listeMotifs: l("Transport") },
    { G: 46, L: "Oubli de matériel", genreObservation: 0, date: d("01/10/2026"), commentaire: "Cahier", avecARObservation: true, estLue: false },
    { G: 46, L: "Félicitations", genreObservation: 2, date: d("02/10/2026"), avecARObservation: true, estLue: true },
    { G: 42, dateDemande: d("09/09/2026 13:42:37"), dateDebut: d("31/08/2026"), nature: { _T: 24, V: { L: "Avertissement" } }, listeMotifs: l("Dissipation") },
    { G: 999, L: "Inconnu", date: d("03/10/2026") },
  ] } };
  it("reconnaît chaque genre et ce qui reste à faire", () => {
    const r = convertirCarnet(brut);
    expect(r.map((x) => [x.rubrique, x.genre, x.titre, x.aFaire])).toEqual([
      ["absences", "Absence", "", "À justifier dans Pronote"], ["absences", "Retard", "", ""],
      ["observations", "Défaut de carnet", "Oubli de matériel", "Lecture à confirmer dans Pronote"],
      ["observations", "Encouragement", "Félicitations", ""], ["punitions", "Sanction", "Avertissement", ""],
      ["autres", "Autre évènement", "Inconnu", ""],
    ]);
    expect(r[0].precisions).toEqual(["jusqu'au 14 septembre", "25h00 de cours", "non justifiée"]);
    expect(r[1].precisions).toEqual(["5 min", "Transport", "justifié"]);
    expect(new Date(r[4].date).getMonth()).toBe(8); // date de la décision
  });
  it("ne répète pas un évènement présent dans deux périodes", () => {
    const r = convertirCarnet(brut);
    expect(reunirCarnet([r, r])).toHaveLength(6);
  });
  it("filtre par rubrique et accepte un ancien dossier", async () => {
    const { VUES } = await import("../src/vues.ts");
    const f = { periode: "", recherche: "", passes: false, carnet: "observations", courbe: false, semaine: 0, jour: 0, demo: false };
    const html = VUES.carnet.rendu(dossier({ carnet: convertirCarnet(brut).map((x) => ({ ...x, commentaire: "" })) }), f);
    expect(html).toContain("Oubli de matériel");
    expect(html).not.toContain("Avertissement");
    expect(VUES.carnet.rendu(dossier(), f)).toContain("Aucune donnée");
    expect(VUES.agenda.rendu(dossier({ indisponibles: ["agenda"] }), f)).toContain("pas pu fournir");
  });
  it("ne signale pas comme nouveau le premier contenu récupéré", () => {
    const carnet = convertirCarnet(brut);
    expect(marquerNouveautes(dossier(), dossier({ carnet })).nouveautes).toEqual({});
    expect(Object.keys(marquerNouveautes(dossier({ carnet: carnet.slice(1) }), dossier({ carnet })).nouveautes)).toEqual([carnet[0].cle]);
  });
});

describe("emploi du temps", () => {
  const cr = (debut: number, fin: number) => ({ debut, fin }) as Creneau;
  it("trouve le lundi, y compris le dimanche et au changement d'heure", () => {
    expect(lundiDe(+new Date(2027, 0, 10, 23))).toBe(+new Date(2027, 0, 4));
    expect(lundiDe(+new Date(2027, 2, 24), 1)).toBe(+new Date(2027, 2, 29));
  });
  it("place côte à côte les cours simultanés seulement", () => {
    expect(colonnes([cr(0, 60), cr(0, 120), cr(60, 120), cr(120, 180)]).map((x) => [x.colonne, x.sur]))
      .toEqual([[0, 2], [1, 2], [0, 2], [0, 1]]);
  });
  it("retire les cours des jours fériés et garde les cours annulés", () => {
    const lecon = (jour: number, plus = {}) => ({
      is: "lesson", startDate: new Date(2026, 10, jour, 9), endDate: new Date(2026, 10, jour, 10), subject: { name: "MATHS > Oral" },
      teacherNames: ["X"], classrooms: ["12"], groupNames: [], canceled: false, exempted: false, test: false, backgroundColor: "red;x", ...plus,
    });
    const s = convertirSemaine({ classes: [lecon(12, { canceled: true, status: "Prof. absent" }), lecon(11), lecon(10)] } as never, +new Date(2026, 10, 9),
      [{ id: "1", name: "Armistice", startDate: new Date(2026, 10, 11), endDate: new Date(2026, 10, 11) }, { id: "2", name: "Noël", startDate: new Date(2026, 11, 20), endDate: new Date(2027, 0, 3) }]);
    expect(s.conges).toEqual(["Armistice"]);
    expect(s.creneaux.map((c) => [new Date(c.debut).getDate(), c.titre, c.annule, c.statut, c.couleur])).toEqual([[10, "MATHS", false, "", ""], [12, "MATHS", true, "Prof. absent", ""]]);
  });
  it("propose la semaine suivante quand les cours sont finis", async () => {
    const { semaineAffichee } = await import("../src/vues.ts");
    const samedi = +new Date(2027, 0, 9, 12);
    const f = { semaine: 0 } as never;
    const avec = (fin: number) => dossier({ emploi: { [lundiDe(samedi)]: { maj: 0, conges: [], creneaux: [cr(fin - 1, fin)] } } });
    expect(semaineAffichee(avec(samedi - 1000), f, samedi)).toBe(lundiDe(samedi, 1));
    expect(semaineAffichee(avec(samedi + 1000), f, samedi)).toBe(lundiDe(samedi));
  });
});

describe("récompenses", () => {
  const r = REGLES_PAR_DEFAUT;
  const periode = (nom: string, ...notes: Note[]) => ({ nom, notes, moyennes: [], generale: null, classe: null });
  it("commence au seuil puis compte les points au prorata", () => {
    expect([null, 14.99, 15, 16.5, 20].map((m) => montant(m, r, 1))).toEqual([0, 0, 1, 2.5, 6]);
    expect(montant(14.996, r, 1)).toBe(1); // affichée 15
    expect(montant(15.3, { ...r, seuil: 14.3 }, 1)).toBe(2);
  });
  it("retire de l'argent sous le seuil de pénalité, seulement si elles sont activées", () => {
    const p = { ...r, penalites: true };
    expect([9, 8.99, 8, 7.5, 0, 12, 16].map((m) => montant(m, p, 1))).toEqual([0, -0.51, -1, -1.25, -5, 0, 2]);
    expect(montant(8, p, 2)).toBe(-1.5);
    expect(montant(8, r, 1)).toBe(0);
    expect(montant(8, { ...p, basePenalite: 0, parPointPenalite: 0 }, 1)).toBe(0);
    const t = periode("T1", note(16), note(8, { matiere: "EPS" }), note(2, { matiere: "SVT" }));
    expect(recompense(dossier({ periodes: [t] }), t, p)).toMatchObject({ gains: 2, penalites: -5, total: -3 });
    expect(modifierRegles(p, { reglage: "seuilPenalite" }, "21")).toBeNull();
  });
  it("n'applique le coefficient qu'aux points au-dessus du seuil", () => {
    expect(montant(16, r, 2)).toBe(3);
    expect(montant(16, r, 0)).toBe(1);
  });
  it("additionne les matières et devient définitive après le dernier jour", () => {
    const fin = +new Date(2026, 10, 30);
    const p = periode("T1", note(16), note(17.5, { matiere: "SVT > TP" }), note(9, { matiere: "EPS" }));
    const d = dossier({ calendrier: [{ nom: "T1", debut: 0, fin }], periodes: [p, periode("Année", note(16))] });
    const b = recompense(d, p, { ...r, coefficients: { SVT: 2 } }, undefined, +new Date(2026, 10, 30, 18));
    expect(b.lignes.map((l) => [l.matiere, l.montant])).toEqual([["EPS", 0], ["MATHS", 2], ["SVT", 6]]);
    expect([b.total, b.definitive]).toEqual([8, false]);
    expect(recompense(d, p, r, undefined, +new Date(2026, 11, 1)).definitive).toBe(true);
    expect(periodesRecompensees(d).map((x) => x.nom)).toEqual(["T1"]);
  });
  it("refuse une saisie invalide sans modifier les règles par défaut", () => {
    for (const x of ["", "abc", "-1", "21"]) expect(modifierRegles(r, { reglage: "seuil" }, x)).toBeNull();
    const modifiees = modifierRegles(r, { matiere: "SVT" }, "1,5")!;
    expect(modifiees.coefficients).toEqual({ SVT: 1.5 });
    expect(modifierRegles(modifiees, { matiere: "SVT" }, "1")!.coefficients).toEqual({});
    expect(r.coefficients).toEqual({});
  });
  it("garde le même nombre de montants quelles que soient les règles", async () => {
    const { VUES } = await import("../src/vues.ts");
    const f = { periode: "", recherche: "", passes: false, carnet: "", courbe: false, semaine: 0, jour: 0, demo: false };
    const d = dossier({ periodes: [periode("T1", note(16), note(9, { matiere: "EPS" }))] });
    const nombre = (regles: typeof r) => VUES.recompenses.rendu(d, { ...f, regles }).split("data-calcul").length;
    expect(nombre({ ...r, seuil: 20, parPoint: 0 })).toBe(nombre(r));
    expect(nombre({ ...r, penalites: true, seuilPenalite: 0 })).toBe(nombre({ ...r, penalites: true }));
    expect(VUES.recompenses.rendu(dossier(), f)).toContain("Aucune note ni évaluation publiée");
  });
});

describe("conversion des lettres", () => {
  const b = BAREME_PAR_DEFAUT;
  const evaluation = (matiere: string, notes: string, plus: Partial<EvaluationCompetences> = {}): EvaluationCompetences => ({
    cle: matiere + notes, date: 0, matiere, intitule: "", periode: "T1",
    competences: notes.split(" ").map((abrege) => ({ abrege, niveau: "", nom: "" })), ...plus,
  });
  const f = { periode: "", recherche: "", passes: false, carnet: "", courbe: false, semaine: 0, jour: 0, demo: false };
  it("fait la moyenne des lettres, sans compter les absences ni les coefficients nuls", () => {
    expect(noteConvertie(evaluation("M", "A+ A+ C C C"), b)).toBe(14);
    expect(noteConvertie(evaluation("M", "A Abs"), b)).toBe(16);
    expect(noteConvertie(evaluation("M", "Abs"), b)).toBeNull();
    const competences = [{ abrege: "A+", niveau: "", nom: "", coef: 0 }, { abrege: "E", niveau: "", nom: "", coef: 2 }];
    expect(noteConvertie(evaluation("M", "", { competences }), b)).toBe(4);
  });
  it("compte chaque évaluation une fois, selon son coefficient, et regroupe les sous-matières", () => {
    const r = bilanCompetences([evaluation("FR > Oral", "E E"), evaluation("FR", "C C C C"), evaluation("EPS", "A+", { coef: 3 }), evaluation("EPS", "A"), evaluation("ART", "Abs")], b);
    expect(r.matieres.map((m) => [m.matiere, m.moyenne])).toEqual([["ART", null], ["EPS", 19], ["FR", 7]]);
    expect(r.generale).toBe(13);
  });
  it("modifie le barème : vide retire la lettre, hors de 0 à 20 est refusé", () => {
    expect(noteConvertie(evaluation("M", "A E"), modifierBareme(b, "E", "")!)).toBe(16);
    expect(modifierBareme(b, "A", "15,5")!.A).toBe(15.5);
    for (const x of ["21", "-1", "abc"]) expect(modifierBareme(b, "A", x)).toBeNull();
    expect(b.A).toBe(16);
    expect(lettres(dossier({ evaluations: [evaluation("M", "A Nr")] }), b).map((x) => x.abrege)).toEqual(["A+", "A", "B", "C", "D", "E", "Nr"]);
  });
  it("récompense les lettres seulement dans les matières sans moyenne", () => {
    const calendrier = [{ nom: "T1", debut: 0, fin: 1 }, { nom: "T2", debut: 2, fin: 3 }];
    const d = dossier({
      calendrier, periodes: [{ nom: "T1", notes: [note(16), note(null, { matiere: "SVT" })], moyennes: [], generale: null, classe: null }],
      evaluations: [evaluation("EPS", "A+", { periode: "T2" }), evaluation("MATHS", "E"), evaluation("SVT", "A+"), evaluation("EPS", "A+ A")],
    });
    const [t1, t2] = periodesRecompensees(d);
    expect([t1.nom, t2.nom]).toEqual(["T1", "T2"]);
    expect(recompense(d, t1, REGLES_PAR_DEFAUT).lignes.map((l) => [l.matiere, l.moyenne, l.convertie, l.montant]))
      .toEqual([["EPS", 18, true, 4], ["MATHS", 16, false, 2], ["SVT", 20, true, 6]]);
    expect(recompense(d, t2, REGLES_PAR_DEFAUT, { "A+": 15 }).total).toBe(1);
  });
  it("garde le même nombre de calculs quel que soit le barème", async () => {
    const { VUES } = await import("../src/vues.ts");
    const d = dossier({ evaluations: [evaluation("M", "A E"), evaluation("EPS", "Abs")] });
    const nombre = (bareme: typeof b) => VUES.notes.rendu(d, { ...f, bareme }).split("data-calcul").length;
    expect(nombre({})).toBe(nombre(b));
    expect(VUES.notes.rendu(d, { ...f, bareme: b })).toContain("≈ 10");
  });
});

describe("filtre des documents", () => {
  it("propose les matières, réunit l'agenda et accepte une matière disparue", async () => {
    const { VUES } = await import("../src/vues.ts");
    const fichier = (nom: string) => ({ cle: nom, nom, lien: false, url: "", session: 1, source: { type: "agenda" as const } });
    const d = dossier({
      devoirs: [{ ...devoir("a", 1), matiere: "SVT > TP", fichiers: [fichier("svt.pdf")] }, { ...devoir("b", 1), matiere: "MATHS", fichiers: [fichier("maths.pdf")] }],
      agenda: [{ cle: "x", date: 0, fin: 0, journee: false, titre: "Réunion", description: "", precisions: [], fichiers: [fichier("plan.pdf")] }],
    });
    const rendu = (matiere: string) => VUES.documents.rendu(d, { periode: "", recherche: "", passes: false, carnet: "", courbe: false, semaine: 0, jour: 0, demo: false, matiere });
    expect([...rendu("").matchAll(/data-rayon="([^"]*)"/g)].map((x) => x[1])).toEqual(["", "Agenda", "MATHS", "SVT"]);
    expect(rendu("SVT")).toContain("svt.pdf");
    expect(rendu("SVT")).not.toContain("maths.pdf");
    expect(rendu("Agenda")).toContain("plan.pdf");
    expect(rendu("LATIN")).toContain("maths.pdf");
  });
});
