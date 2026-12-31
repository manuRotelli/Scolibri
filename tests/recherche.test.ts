import { describe, expect, it } from "vitest";
import type { Requete, Transport } from "../src/pronote.ts";
import { adresseParents, chercherCommunes, etablissementsProches, filtrerEtablissements } from "../src/recherche.ts";

const LIMOGES = { nom: "Limoges", departement: "87", lat: 45.8567, long: 1.226 };
function faux(corps: unknown, statut = 200) {
  const recues: Requete[] = [];
  const transport: Transport = async (r) => { recues.push(r); return { statut, cookies: [], corps: JSON.stringify(corps) }; };
  return { transport, recues };
}

describe("adresse de l'Espace Parents", () => {
  it("normalise les adresses de l'annuaire et des QR codes", () => {
    expect(adresseParents("https://0870001A.index-education.net/pronote")).toBe("https://0870001a.index-education.net/pronote/parent.html");
    expect(adresseParents("https://0870001A.index-education.net/ProNote/")).toBe("https://0870001a.index-education.net/ProNote/parent.html");
    expect(adresseParents("https://0750001A .index-education.net/0750001A /pronoteprimaire")).toBe("https://0750001a.index-education.net/0750001A/pronoteprimaire/parent.html");
    expect(adresseParents("https://demo.index-education.net/pronote/mobile.parent.html")).toBe("https://demo.index-education.net/pronote/parent.html");
  });
  it("écarte les serveurs que l'application ne peut pas joindre", () => {
    for (const x of ["http://sco.exemple.fr/pronote/", "https://index-education.net.exemple.fr/pronote", "", "pronote"]) expect(adresseParents(x)).toBe("");
  });
});

describe("recherche d'établissement", () => {
  it("cherche par nom ou par code postal", async () => {
    const { transport, recues } = faux([{ nom: "Limoges", codeDepartement: "87", centre: { coordinates: [1.226, 45.8567] } }, { nom: "Sans centre" }]);
    expect(await chercherCommunes(transport, " Limoges ")).toEqual([LIMOGES]);
    await chercherCommunes(transport, "87000");
    expect(new URL(recues[0].url).searchParams.get("nom")).toBe("Limoges");
    expect(new URL(recues[1].url).searchParams.get("codePostal")).toBe("87000");
  });
  it("trie par distance et retire doublons et serveurs inconnus", async () => {
    const x = (nomEtab: string, hote: string, lat: string) => ({ nomEtab, url: `https://${hote}/pronote`, lat, long: "1.226", cp: "87000" });
    const loin = x("LOIN", "b.index-education.net", "45.95");
    const { transport } = faux([loin, loin, x("PROCHE", "a.index-education.net", "45.86"), x("AILLEURS", "exemple.fr", "45.86")]);
    const liste = await etablissementsProches(transport, LIMOGES);
    expect(liste.map((e) => e.nom)).toEqual(["PROCHE", "LOIN"]);
    expect(liste[1].distance).toBeCloseTo(10.4, 1);
  });
  it("accepte l'objet vide renvoyé sans résultat et signale une panne", async () => {
    expect(await etablissementsProches(faux({}).transport, LIMOGES)).toEqual([]);
    await expect(etablissementsProches(faux({}, 503).transport, LIMOGES)).rejects.toThrow("indisponible");
  });
  it("filtre sans tenir compte des accents ni de l'ordre", () => {
    const liste = [{ nom: "COLLEGE LEONARD LIMOSIN", codePostal: "87000", url: "u", distance: 1 }];
    expect(filtrerEtablissements(liste, "limosin léonard")).toHaveLength(1);
    expect(filtrerEtablissements(liste, "")).toHaveLength(1);
    expect(filtrerEtablissements(liste, "renoir")).toHaveLength(0);
  });
});
