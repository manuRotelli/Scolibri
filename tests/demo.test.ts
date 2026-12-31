// Vérifie le protocole sur le site de démonstration public d'Index Éducation (accès Internet requis).
import { expect, it } from "vitest";
import { Client } from "../src/client.ts";
import { documents } from "../src/modele.ts";
import type { Transport } from "../src/pronote.ts";

const transport: Transport = async ({ url, methode, entetes, corps }) => {
  const r = await fetch(url, { method: methode, headers: entetes, body: corps, redirect: "manual" });
  return { statut: r.status, cookies: r.headers.getSetCookie(), corps: await r.text() };
};
const coffre = { lire: async () => null, ecrire: async () => {}, effacer: async () => {} };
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
