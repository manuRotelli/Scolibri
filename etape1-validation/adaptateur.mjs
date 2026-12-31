// Corrige, sans modifier la bibliothèque, trois défauts de Pawnote 1.6.2 avec Pronote 2026 :
//  1. la page contient « Start ({...});} catch » alors que Pawnote cherche « )}catch » ;
//  2. pour un compte parent, l'enfant sélectionné (« membre ») n'est jamais transmis ;
//  3. le défi d'authentification doit être chiffré tel quel. Pawnote le déchiffre d'abord et en
//     retire un caractère sur deux, d'où une fausse erreur « identifiants incorrects ».
import forge from "node-forge";
import { AccountKind, createSessionHandle, loginCredentials, loginQrCode, loginToken } from "pawnote";

const { util, md, cipher } = forge;
const md5 = (octets) => md.md5.create().update(octets).digest();
const ivDe = (iv) => iv ? md5(iv) : util.createBuffer("\0".repeat(16));

function chiffrer(octets, cle, iv) {
  const c = cipher.createCipher("AES-CBC", md5(cle));
  c.start({ iv: ivDe(iv) });
  c.update(util.createBuffer(octets));
  c.finish();
  return c.output.toHex();
}

function dechiffrer(hex, cle, iv) {
  const c = cipher.createDecipher("AES-CBC", md5(cle));
  c.start({ iv: ivDe(iv) });
  c.update(util.createBuffer(util.hexToBytes(hex)));
  return c.finish() ? c.output.bytes() : null;
}

const empreinte = (alea, secret) =>
  md.sha256.create().update(alea ?? "").update(util.encodeUtf8(secret)).digest().toHex().toUpperCase();

export class ConnexionRefusee extends Error {
  name = "ConnexionRefusee";
}

export function creerSession() {
  const cookies = new Map();
  let session;
  let secret; // mot de passe ou jeton de la connexion en cours
  let defi;   // clés et réponse au défi, entre Identification et Authentification

  const preparerDefi = (donnees, identifiant) => {
    const iv = session.information.aesIV;
    const jeton = donnees.modeCompMdp ? secret.toLowerCase() : secret;
    const nom = donnees.modeCompLog ? identifiant.toLowerCase() : identifiant;
    const hash = empreinte(donnees.alea, jeton);
    const clePawnote = nom + hash;
    const cle = util.encodeUtf8((donnees.login ?? nom) + hash);
    defi = { cle, clePawnote, reponse: chiffrer(util.encodeUtf8(donnees.challenge), cle, iv) };
    // Défi au format attendu par Pawnote ; sa réponse est remplacée à l'envoi.
    donnees.challenge = chiffrer([...donnees.challenge].map((c) => c + "x").join(""), clePawnote, iv);
  };

  const traiterAuthentification = (donnees) => {
    if (!donnees.cle) throw new ConnexionRefusee(donnees.AccesMessage || `connexion refusée par Pronote (code ${donnees.Acces ?? "inconnu"})`);
    const iv = session.information.aesIV;
    const cleSession = dechiffrer(donnees.cle, defi.cle, iv);
    if (cleSession === null) throw new ConnexionRefusee("clé de session illisible");
    donnees.cle = chiffrer(cleSession, defi.clePawnote, iv);
    // Avec la double authentification, Pawnote se reconnecte aussitôt avec ce jeton.
    if (donnees.jetonConnexionAppliMobile) secret = donnees.jetonConnexionAppliMobile;
  };

  const fetcher = async ({ url, method = "GET", headers = {}, content, redirect }) => {
    const h = new Headers(headers);
    const tous = [h.get("cookie"), ...[...cookies].map(([k, v]) => `${k}=${v}`)].filter(Boolean);
    if (tous.length) h.set("cookie", tous.join("; "));

    let body = content;
    let requete;
    if (method === "POST" && typeof body === "string") {
      requete = JSON.parse(body);
      if (requete.id === "Authentification") {
        requete.dataSec.data.challenge = defi.reponse;
        body = JSON.stringify(requete);
      }
      const signature = requete.dataSec?.Signature;
      if (signature && session.information.accountKind === AccountKind.PARENT) {
        const enfant = session.userResource;
        signature.membre = { N: enfant.id, G: enfant.kind };
        body = JSON.stringify(requete);
      } else if (typeof requete.dataSec === "string" && session.user?.resources.length > 1) {
        throw new Error("Requêtes chiffrées : impossible de préciser l'enfant sélectionné.");
      }
    }

    const reponse = await fetch(url, { method, headers: h, body, redirect, signal: AbortSignal.timeout(30_000) });
    for (const c of reponse.headers.getSetCookie()) {
      const [paire] = c.split(";");
      const i = paire.indexOf("=");
      cookies.set(paire.slice(0, i).trim(), paire.slice(i + 1));
    }
    let texte = await reponse.text();
    if (method === "GET") texte = texte.replace(/\)\s*;\s*\}\s*catch/g, ")}catch");
    if (requete?.id === "Identification" || requete?.id === "Authentification") {
      const json = JSON.parse(texte);
      const donnees = json.dataSec?.data;
      if (donnees) { // sinon, Pawnote traduit lui-même l'erreur du serveur
        if (requete.id === "Identification") preparerDefi(donnees, requete.dataSec.data.identifiant);
        else traiterAuthentification(donnees);
        texte = JSON.stringify(json);
      }
    }
    return { status: reponse.status, content: texte, headers: reponse.headers };
  };

  session = createSessionHandle(fetcher);
  // Pour télécharger une pièce jointe avec les cookies de la session.
  session.telecharger = (url) => fetch(url, {
    headers: { cookie: [...cookies].map(([k, v]) => `${k}=${v}`).join("; ") },
    signal: AbortSignal.timeout(60_000),
  });
  session.connexionMotDePasse = (auth) => { secret = auth.password; return loginCredentials(session, auth); };
  session.connexionJeton = (auth) => { secret = auth.token; return loginToken(session, auth); };
  session.connexionQr = (info) => {
    const lu = dechiffrer(info.qr.jeton, info.pin, "");
    if (!lu) throw new ConnexionRefusee("le code à 4 chiffres ne correspond pas à ce QR code");
    secret = lu;
    return loginQrCode(session, info);
  };
  return session;
}
