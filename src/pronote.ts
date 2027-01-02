// Corrige, sans modifier la bibliothèque, trois défauts de Pawnote 1.6.2 avec Pronote 2026 :
//  1. la page contient « Start ({...});} catch » alors que Pawnote cherche « )}catch » ;
//  2. pour un compte parent, l'enfant sélectionné (« membre ») n'est jamais transmis ;
//  3. le défi d'authentification doit être chiffré tel quel. Pawnote le déchiffre d'abord et en
//     retire un caractère sur deux, d'où une fausse erreur « identifiants incorrects ».
import forge from "node-forge";
import {
  AccountKind, createSessionHandle, loginCredentials, loginQrCode, loginToken, presence,
  type RefreshInformation, type SessionHandle,
} from "pawnote";

export interface Requete { url: string; methode: string; entetes: Record<string, string>; corps?: string }
export interface Reponse { statut: number; cookies: string[]; corps: string }
export type Transport = (requete: Requete) => Promise<Reponse>;

export interface QrPronote { url: string; jeton: string; login: string }
export interface JetonEnregistre extends RefreshInformation { deviceUUID: string }

export class ConnexionRefusee extends Error {
  name = "ConnexionRefusee";
}

const { util, md, cipher } = forge;
const md5 = (octets: string) => md.md5.create().update(octets).digest();
const ivDe = (iv: string) => iv ? md5(iv) : util.createBuffer("\0".repeat(16));

function chiffrer(octets: string, cle: string, iv: string): string {
  const c = cipher.createCipher("AES-CBC", md5(cle));
  c.start({ iv: ivDe(iv) });
  c.update(util.createBuffer(octets));
  c.finish();
  return c.output.toHex();
}

function dechiffrer(hex: string, cle: string, iv: string): string | null {
  const c = cipher.createDecipher("AES-CBC", md5(cle));
  c.start({ iv: ivDe(iv) });
  c.update(util.createBuffer(util.hexToBytes(hex)));
  return c.finish() ? c.output.bytes() : null;
}

const empreinte = (alea: string | undefined, secret: string) =>
  md.sha256.create().update(alea ?? "").update(util.encodeUtf8(secret)).digest().toHex().toUpperCase();

/** Analyse le contenu d'un QR code et vérifie qu'il vient d'un Espace Parents Pronote. */
export function lireQr(contenu: string): QrPronote {
  let qr: Partial<QrPronote>;
  let url: URL;
  try {
    qr = JSON.parse(contenu);
    url = new URL(qr.url!);
  } catch {
    throw new ConnexionRefusee("Ce QR code n'est pas un QR code de connexion Pronote.");
  }
  if (!qr.jeton || !qr.login) throw new ConnexionRefusee("Ce QR code Pronote est incomplet.");
  if (url.protocol !== "https:" || !url.hostname.endsWith(".index-education.net"))
    throw new ConnexionRefusee("Ce QR code ne mène pas à un serveur Pronote connu.");
  if (!url.pathname.endsWith("parent.html"))
    throw new ConnexionRefusee("Ce QR code ne vient pas de l'Espace Parents.");
  return { jeton: qr.jeton, login: qr.login, url: url.origin + url.pathname };
}

export class Pronote {
  readonly session: SessionHandle;
  private cookies = new Map<string, string>();
  private secret = ""; // mot de passe ou jeton de la connexion en cours
  private defi?: { cle: string; clePawnote: string; reponse: string };

  private detour?: { id: string; onglet: number; data: object; reponse?: any };

  constructor(private transport: Transport) {
    this.session = createSessionHandle(async (options) => {
      const { url, method = "GET", headers = {}, content } = options as {
        url: URL | string; method?: string; headers?: Record<string, string>; content?: string;
      };
      return this.envoyer(String(url), method, headers, content) as never;
    });
  }

  connexionMotDePasse(url: string, username: string, password: string): Promise<RefreshInformation> {
    this.secret = password;
    return loginCredentials(this.session, {
      url, username, password, kind: AccountKind.PARENT, deviceUUID: crypto.randomUUID(),
    });
  }

  /** Jeton d'une connexion précédente, ou remis par la page de connexion de l'ENT. */
  connexionJeton(jeton: Omit<JetonEnregistre, "kind" | "navigatorIdentifier"> & Partial<JetonEnregistre>): Promise<RefreshInformation> {
    this.secret = jeton.token;
    return loginToken(this.session, { ...jeton, kind: jeton.kind ?? AccountKind.PARENT });
  }

  async connexionQr(qr: QrPronote, pin: string, deviceUUID: string): Promise<RefreshInformation> {
    const secret = dechiffrer(qr.jeton, pin, "");
    if (!secret) throw new ConnexionRefusee("Le code à 4 chiffres ne correspond pas à ce QR code.");
    this.secret = secret;
    return loginQrCode(this.session, { deviceUUID, pin, qr });
  }

  /**
   * Interroge une page que Pawnote ne connaît pas ou décode incomplètement : sa requête de présence,
   * qui gère déjà numérotation, file d'attente et erreurs, est remplacée au moment de l'envoi.
   */
  async appeler(id: string, onglet: number, data: object): Promise<any> {
    const detour: NonNullable<Pronote["detour"]> = { id, onglet, data };
    this.detour = detour;
    try { await presence(this.session); }
    finally { this.detour = undefined; }
    if (!detour.reponse) throw new Error("Réponse inattendue de Pronote.");
    return detour.reponse;
  }

  /** Adresse d'une pièce jointe, valable pendant cette session. */
  adresseFichier(id: string, nom: string): string {
    const { url, id: session, aesKey, aesIV } = this.session.information;
    const cle = chiffrer(util.encodeUtf8(JSON.stringify({ N: id, Actif: true })), aesKey, aesIV);
    return `${url}/FichiersExternes/${cle}/${encodeURIComponent(nom)}?Session=${session}`;
  }

  private async envoyer(url: string, methode: string, enTetes: Record<string, string>, contenu?: string) {
    const entetes: Record<string, string> = {};
    for (const [nom, valeur] of Object.entries(enTetes)) entetes[nom.toLowerCase()] = valeur;
    const cookies = [entetes.cookie, ...[...this.cookies].map(([k, v]) => `${k}=${v}`)].filter(Boolean);
    if (cookies.length) entetes.cookie = cookies.join("; ");

    let requete: any;
    let corps = contenu;
    if (methode === "POST" && corps) {
      requete = JSON.parse(corps);
      if (this.detour) {
        requete.id = this.detour.id;
        requete.dataSec = { Signature: { onglet: this.detour.onglet }, data: this.detour.data };
      }
      this.completer(requete);
      corps = JSON.stringify(requete);
    }

    const reponse = await this.transport({ url, methode, entetes, corps });
    for (const cookie of reponse.cookies) {
      const paire = cookie.split(";")[0];
      const i = paire.indexOf("=");
      if (i > 0) this.cookies.set(paire.slice(0, i).trim(), paire.slice(i + 1));
    }

    let texte = reponse.corps;
    if (this.detour) {
      try { this.detour.reponse = JSON.parse(texte).dataSec?.data; } catch { /* Pawnote signale l'erreur du serveur */ }
    }
    if (methode === "GET") texte = texte.replace(/\)\s*;\s*\}\s*catch/g, ")}catch");
    if (requete?.id === "Identification" || requete?.id === "Authentification") {
      const json = JSON.parse(texte);
      const donnees = json.dataSec?.data;
      if (donnees) { // sinon, Pawnote traduit lui-même l'erreur du serveur
        if (requete.id === "Identification") this.preparerDefi(donnees, requete.dataSec.data.identifiant);
        else this.traiterAuthentification(donnees);
        texte = JSON.stringify(json);
      }
    }
    return { status: reponse.statut, content: texte, headers: new Headers() };
  }

  private completer(requete: any): void {
    if (typeof requete.dataSec === "string" && this.session.user)
      throw new Error("Requêtes chiffrées : impossible de préciser l'enfant sélectionné.");
    if (requete.id === "Authentification") requete.dataSec.data.challenge = this.defi!.reponse;
    const signature = requete.dataSec?.Signature;
    if (signature) {
      const enfant = this.session.userResource;
      signature.membre = { N: enfant.id, G: enfant.kind };
    }
  }

  private preparerDefi(donnees: any, identifiant: string): void {
    const iv = this.session.information.aesIV;
    const secret = donnees.modeCompMdp ? this.secret.toLowerCase() : this.secret;
    const nom = donnees.modeCompLog ? identifiant.toLowerCase() : identifiant;
    const hash = empreinte(donnees.alea, secret);
    const clePawnote = nom + hash;
    const cle = util.encodeUtf8((donnees.login ?? nom) + hash);
    this.defi = { cle, clePawnote, reponse: chiffrer(util.encodeUtf8(donnees.challenge), cle, iv) };
    // Défi au format attendu par Pawnote ; sa réponse est remplacée à l'envoi.
    donnees.challenge = chiffrer([...donnees.challenge].map((c) => c + "x").join(""), clePawnote, iv);
  }

  private traiterAuthentification(donnees: any): void {
    if (!donnees.cle) {
      const message = donnees.AccesMessage?.message ?? donnees.AccesMessage;
      throw new ConnexionRefusee(typeof message === "string" ? message : "Pronote a refusé la connexion.");
    }
    const iv = this.session.information.aesIV;
    const cleSession = dechiffrer(donnees.cle, this.defi!.cle, iv);
    if (cleSession === null) throw new ConnexionRefusee("Clé de session illisible.");
    donnees.cle = chiffrer(cleSession, this.defi!.clePawnote, iv);
    // Avec la double authentification, Pawnote se reconnecte aussitôt avec ce jeton.
    if (donnees.jetonConnexionAppliMobile) this.secret = donnees.jetonConnexionAppliMobile;
  }
}
