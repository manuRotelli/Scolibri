// Vérifie le protocole sur le site de démonstration public d'Index Éducation (accès Internet requis).
import { resourcesFromWeek, use } from "pawnote";
import { expect, it } from "vitest";
import { Client, DEMO } from "../src/client.ts";
import { documents, lundiDe } from "../src/modele.ts";
import { Pronote, type Transport } from "../src/pronote.ts";
import { chercherCommunes, etablissementsProches } from "../src/recherche.ts";

const transport: Transport = async ({ url, methode, entetes, corps }) => {
  const r = await fetch(url, { method: methode, headers: entetes, body: corps, redirect: "manual" });
  return { statut: r.status, cookies: r.headers.getSetCookie(), corps: await r.text() };
};
const coffre = { lire: async () => null, ecrire: async () => {}, effacer: async () => {} };
it("trouve un établissement à partir de sa ville", async () => {
  const [commune] = await chercherCommunes(transport, "Limoges");
  const liste = await etablissementsProches(transport, commune);
  expect(liste.length).toBeGreaterThan(5);
});

const client = () => new Client(transport, coffre, async () => null, true);

it("synchronise deux enfants distincts et ouvre un document après reconnexion", async () => {
  const c = client();
  const enfants = await c.enfants();
  expect(enfants).toHaveLength(2);
  const [a, b] = [await c.synchroniser(enfants[0].nom), await c.synchroniser(enfants[1].nom)];

  expect(a.periodes.some((p) => p.notes.length)).toBe(true);
  expect(b.evaluations.length).toBeGreaterThan(0);
  expect(a.cours.length).toBeGreaterThan(0);
  expect(a.cours.map((x) => x.cle)).not.toEqual(b.cours.map((x) => x.cle));

  expect(a.indisponibles).toEqual([]);
  expect(a.agenda!.length).toBeGreaterThan(0);
  expect(a.carnet!.length).toBeGreaterThan(0);
  const [lundi] = Object.keys(a.emploi!).map(Number);
  expect(Object.keys(a.emploi!)).toHaveLength(2);
  expect(a.emploi![lundi].creneaux.length).toBeGreaterThan(5);
  const suivante = lundiDe(lundi, 3);
  const plusTard = await c.chargerSemaine(a, suivante);
  const { creneaux } = plusTard.emploi![suivante];
  expect(creneaux.length).toBeGreaterThan(5);
  expect(creneaux.every((x) => lundiDe(x.debut) === suivante)).toBe(true);
  expect(a.agenda).not.toEqual(b.agenda); // certains évènements ne visent qu'un des deux enfants

  const seconde = await c.synchroniser(enfants[0].nom, a);
  expect(seconde.nouveautes).toEqual({});

  const plus = await c.chargerPlusAncien(a);
  expect(plus.premiereSemaine).toBeLessThan(a.premiereSemaine);
  expect(plus.cours.length).toBeGreaterThan(a.cours.length);

  const doc = documents(a).find((d) => !d.fichier.lien)!;
  const url = await client().adresse(a.nom, doc.fichier); // autre session : les identifiants ont changé
  expect(url).not.toBe(doc.fichier.url);
  const r = await fetch(url);
  expect(r.status).toBe(200);
  expect((await r.arrayBuffer()).byteLength).toBeGreaterThan(1000);
}, 120_000);

it("calcule la même adresse de fichier que Pawnote", async () => {
  const p = new Pronote(transport);
  await p.connexionMotDePasse(DEMO.url, DEMO.identifiant, DEMO.motDePasse);
  use(p.session, p.session.user.resources[0]);
  const cours = await resourcesFromWeek(p.session, 1, 20);
  const fichier = cours.flatMap((c) => c.contents.flatMap((x) => x.files)).find((f) => f.kind === 1)!;
  expect(p.adresseFichier(fichier.id, fichier.name)).toBe(fichier.url);
}, 60_000);

it("refuse le jeton d'un autre appareil sans rien enregistrer", async () => {
  const ecrits: string[] = [];
  const c = new Client(transport, { ...coffre, ecrire: async (v) => { ecrits.push(v); } }, async () => null);
  await expect(c.connecterJeton(`${DEMO.url}/parent.html`, DEMO.identifiant, "jeton-inconnu", crypto.randomUUID())).rejects.toThrow();
  expect(ecrits).toEqual([]);
}, 60_000);
