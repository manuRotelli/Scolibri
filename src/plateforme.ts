// Accès au système : relais réseau, coffre du jeton, copie hors connexion.
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import jsQR from "jsqr";
import type { Coffre } from "./client.ts";
import type { Dossier } from "./modele.ts";
import type { Transport } from "./pronote.ts";
import type { ReglesRecompense } from "./recompenses.ts";
import type { Bareme } from "./conversion.ts";

export const transport: Transport = (requete) => invoke("requete", { requete });

export const coffre: Coffre = {
  lire: () => invoke("coffre_lire"),
  ecrire: (valeur) => invoke("coffre_ecrire", { valeur }),
  effacer: () => invoke("coffre_effacer"),
};

/** Ouvre la page de connexion de l'ENT ou de Pronote ; rien si l'utilisateur la referme. */
export const demanderAcces = (url: string, appareil: string) =>
  invoke<{ login: string; jeton: string } | null>("connexion_ent", { url, appareil });

export async function ouvrir(url: string): Promise<void> {
  if (!/^(https?|mailto):/i.test(url)) throw new Error("Ce lien ne peut pas être ouvert.");
  await openUrl(url);
}

export interface Etat {
  enfants: Array<{ nom: string; classe: string }>; dossiers: Record<string, Dossier>; demo: boolean;
  /** Règles de récompense modifiées, par enfant. */
  recompenses?: Record<string, ReglesRecompense>;
  /** Barèmes de conversion des lettres modifiés, par enfant. */
  baremes?: Record<string, Bareme>;
}

export interface EtablissementChoisi { nom: string; url: string }

const base = new Promise<IDBDatabase>((ok, echec) => {
  // Nom d'origine de l'application, gardé pour retrouver les données déjà enregistrées.
  const r = indexedDB.open("cartable", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("etat");
  r.onsuccess = () => ok(r.result);
  r.onerror = () => echec(r.error);
});

async function magasin<T>(mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const t = (await base).transaction("etat", mode);
  const r = action(t.objectStore("etat"));
  return new Promise((ok, echec) => {
    t.oncomplete = () => ok(r.result);
    t.onerror = t.onabort = () => echec(t.error);
  });
}

export const lireEtat = () => magasin<Etat | undefined>("readonly", (s) => s.get("courant"));
export const enregistrerEtat = (etat: Etat) => magasin("readwrite", (s) => s.put(etat, "courant"));
/** Établissement choisi, gardé à part : il est connu avant la première connexion. */
export const lireEtablissement = () => magasin<EtablissementChoisi | undefined>("readonly", (s) => s.get("etablissement"));
export const enregistrerEtablissement = (x: EtablissementChoisi) => magasin("readwrite", (s) => s.put(x, "etablissement"));
export const effacerEtat = () => magasin("readwrite", (s) => s.clear());

/** Lit le QR code d'une image, agrandie au besoin : les petites captures sont sinon mal reconnues. */
export async function lireImageQr(image: Blob): Promise<string> {
  const bitmap = await createImageBitmap(image).catch(() => { throw new Error("Ce fichier n'est pas une image lisible."); });
  const plusGrand = Math.max(bitmap.width, bitmap.height);
  for (const echelle of [1, 2, 0.5].map((e) => Math.min(e, 3000 / plusGrand))) {
    const toile = document.createElement("canvas");
    toile.width = Math.round(bitmap.width * echelle);
    toile.height = Math.round(bitmap.height * echelle);
    const ctx = toile.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, toile.width, toile.height);
    ctx.drawImage(bitmap, 0, 0, toile.width, toile.height);
    const { data } = ctx.getImageData(0, 0, toile.width, toile.height);
    const code = jsQR(data, toile.width, toile.height);
    if (code) return code.data;
  }
  throw new Error("Aucun QR code lisible dans cette image. Reprenez la capture en laissant une marge blanche autour.");
}
