// Recherche de l'adresse Pronote d'un établissement : la commune est située par l'API publique geo.api.gouv.fr,
// puis Index Éducation donne les établissements à moins de 20 km, comme pour son application mobile.
import type { Transport } from "./pronote.ts";

export interface Commune { nom: string; departement: string; lat: number; long: number }
export interface Etablissement { nom: string; codePostal: string; url: string; distance: number }

const COMMUNES = "https://geo.api.gouv.fr/communes";
const PROCHES = "https://www.index-education.com/swie/geoloc.php";

async function lireJson(transport: Transport, requete: Parameters<Transport>[0]): Promise<any> {
  const { statut, corps } = await transport(requete);
  if (statut !== 200) throw new Error("Le service de recherche est momentanément indisponible.");
  try { return JSON.parse(corps); }
  catch { throw new Error("Le service de recherche a envoyé une réponse illisible."); }
}

/** Communes correspondant à un nom ou à un code postal, les plus peuplées d'abord. */
export async function chercherCommunes(transport: Transport, saisie: string): Promise<Commune[]> {
  const texte = saisie.trim();
  const parametres = new URLSearchParams({ fields: "nom,centre,codeDepartement", type: "commune-actuelle,arrondissement-municipal" });
  if (/^\d{5}$/.test(texte)) parametres.set("codePostal", texte);
  else {
    parametres.set("nom", texte);
    parametres.set("boost", "population");
    parametres.set("limit", "8");
  }
  const liste = await lireJson(transport, { url: `${COMMUNES}?${parametres}`, methode: "GET", entetes: {} });
  return (Array.isArray(liste) ? liste : []).filter((c) => c.centre?.coordinates).map((c) => ({
    nom: c.nom, departement: c.codeDepartement ?? "", long: c.centre.coordinates[0], lat: c.centre.coordinates[1],
  }));
}

/** Adresse de l'Espace Parents, version ordinateur ; vide si le serveur n'est pas chez Index Éducation. */
export function adresseParents(brute: string): string {
  let url: URL;
  try { url = new URL(brute.replace(/\s/g, "")); }
  catch { return ""; }
  if (!url.hostname.endsWith(".index-education.net") || url.port) return "";
  const dossier = url.pathname.replace(/\/[^/]*\.html$/, "").replace(/\/+$/, "");
  return `https://${url.hostname}${dossier}/parent.html`;
}

function kilometres(a: { lat: number; long: number }, b: { lat: number; long: number }): number {
  const rad = Math.PI / 180;
  return 111.2 * Math.hypot(a.lat - b.lat, (a.long - b.long) * Math.cos(a.lat * rad));
}

/** Établissements autour d'une commune, du plus proche au plus éloigné. */
export async function etablissementsProches(transport: Transport, commune: Commune): Promise<Etablissement[]> {
  const data = JSON.stringify({ nomFonction: "geoLoc", lat: String(commune.lat), long: String(commune.long) });
  const liste = await lireJson(transport, {
    url: PROCHES, methode: "POST", entetes: { "content-type": "application/x-www-form-urlencoded" }, corps: String(new URLSearchParams({ data })),
  });
  // Sans résultat, le service renvoie un objet vide.
  const trouves = (Array.isArray(liste) ? liste : []).map((x) => ({
    nom: String(x.nomEtab ?? "").trim(), codePostal: String(x.cp ?? ""), url: adresseParents(String(x.url ?? "")),
    distance: kilometres(commune, { lat: Number(x.lat), long: Number(x.long) }),
  })).filter((x) => x.nom && x.url);
  return [...new Map(trouves.map((x) => [`${x.url}|${x.nom}`, x])).values()].sort((a, b) => a.distance - b.distance);
}

const simplifier = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Garde les établissements dont le nom ou le code postal contient tous les mots saisis. */
export function filtrerEtablissements(liste: Etablissement[], saisie: string): Etablissement[] {
  const mots = simplifier(saisie).split(" ");
  return liste.filter((x) => {
    const texte = simplifier(`${x.nom} ${x.codePostal}`);
    return mots.every((m) => texte.includes(m));
  });
}
