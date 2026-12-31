import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import jpeg from "jpeg-js";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import * as pronote from "pawnote";
import { creerSession } from "./adaptateur.mjs";

const AIDE = `Usage :
  node valider.mjs --qr <capture.png|jpg>   première connexion (QR code + code à 4 chiffres)
  node valider.mjs                          connexions suivantes (jeton enregistré)
  node valider.mjs --demo                   site de démonstration public
Options :
  --pin <code>    code choisi en générant le QR code (sinon demandé)
  --jours <n>     ancienneté des cours à lister (défaut : 45)
  --oublier       supprime le jeton enregistré`;

const { values: opt } = parseArgs({ options: {
  qr: { type: "string" }, pin: { type: "string" }, jours: { type: "string", default: "45" },
  demo: { type: "boolean" }, oublier: { type: "boolean" }, aide: { type: "boolean" },
} });

// Le jeton équivaut à un mot de passe : il est gardé hors du dossier du projet.
const FICHIER = path.join(process.env.LOCALAPPDATA ?? os.homedir(), "Scolibri-validation", "session.json");

const demander = async (question) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return (await rl.question(question)).trim(); } finally { rl.close(); }
};

function lireQr(fichier) {
  const octets = fs.readFileSync(fichier);
  const image = octets[0] === 0x89 ? PNG.sync.read(octets) : jpeg.decode(octets, { useTArray: true });
  const code = jsQR(new Uint8ClampedArray(image.data), image.width, image.height);
  if (!code) throw new Error("Aucun QR code lisible dans l'image. Recadrez-la autour du QR code, avec une marge blanche.");
  let qr;
  try { qr = JSON.parse(code.data); } catch { throw new Error("Ce QR code n'est pas un QR code de connexion Pronote."); }
  if (!qr.jeton || !qr.login || !qr.url) throw new Error("QR code Pronote incomplet (jeton, login ou url manquant).");
  const url = new URL(qr.url);
  if (url.protocol !== "https:" || !url.hostname.toLowerCase().endsWith(".index-education.net")) throw new Error(`QR code d'un autre serveur : ${url.hostname}`);
  if (!url.pathname.endsWith("parent.html")) throw new Error("Ce QR code ne vient pas de l'Espace Parents.");
  return { ...qr, url: url.origin + url.pathname };
}

function enregistrer(infos, deviceUUID) {
  fs.mkdirSync(path.dirname(FICHIER), { recursive: true });
  fs.writeFileSync(FICHIER, JSON.stringify({ ...infos, deviceUUID }, null, 2));
}

// Double authentification : on saisit le PIN existant, mais on ne change aucun réglage du compte.
async function validerSecurite(session, erreur) {
  const { handle } = erreur;
  if (handle.shouldCustomPassword || handle.shouldCustomDoubleAuth)
    throw new Error("Pronote demande de choisir un mot de passe ou un mode de double authentification. Faites-le d'abord sur le site, puis relancez.");
  let pin;
  if (handle.shouldEnterPIN) {
    pin = await demander("Code PIN de double authentification du compte : ");
    if (!await pronote.securityCheckPIN(session, pin)) throw new Error("Code PIN de double authentification refusé.");
  }
  const deviceName = "Scolibri validation";
  if (handle.shouldEnterPIN || handle.shouldEnterSource) await pronote.securitySource(session, deviceName);
  await pronote.securitySave(session, handle, { pin, deviceName });
  const { authentication, identity, initialUsername } = handle.context;
  return pronote.finishLoginManually(session, authentication, identity, initialUsername);
}

async function connecter(session) {
  if (opt.demo) {
    await session.connexionMotDePasse({
      url: "https://demo.index-education.net/pronote", kind: pronote.AccountKind.PARENT,
      username: "demonstration", password: "pronotevs", deviceUUID: randomUUID(),
    });
    return "démonstration";
  }

  if (!opt.qr) return connecterParJeton(session);
  const qr = lireQr(opt.qr);
  const pin = opt.pin ?? await demander("Code à 4 chiffres choisi pour le QR code : ");
  if (!/^\d{4}$/.test(pin)) throw new Error("Le code doit comporter 4 chiffres.");
  const deviceUUID = randomUUID();
  await finaliser(session, deviceUUID, () => session.connexionQr({ deviceUUID, pin, qr }));
  return "QR code";
}

async function connecterParJeton(session) {
  if (!fs.existsSync(FICHIER)) throw new Error(`Aucune session enregistrée.\n\n${AIDE}`);
  const s = JSON.parse(fs.readFileSync(FICHIER, "utf8"));
  await finaliser(session, s.deviceUUID, () => session.connexionJeton(s));
  return "jeton enregistré";
}

async function finaliser(session, deviceUUID, tentative) {
  let infos;
  try { infos = await tentative(); }
  catch (e) {
    if (!(e instanceof pronote.SecurityError)) throw e;
    infos = await validerSecurite(session, e);
  }
  // Le jeton change à chaque connexion : on l'enregistre tout de suite.
  if (!infos.token) throw new Error("Connexion réussie, mais Pronote n'a pas fourni de jeton de reconnexion.");
  enregistrer(infos, deviceUUID);
}

const { GradeKind } = pronote;
const LIBELLES = {
  [GradeKind.Absent]: "Abs", [GradeKind.Exempted]: "Disp", [GradeKind.NotGraded]: "N.not", [GradeKind.Unfit]: "Inapte",
  [GradeKind.Unreturned]: "N.rdu", [GradeKind.AbsentZero]: "Abs (0)", [GradeKind.UnreturnedZero]: "N.rdu (0)", [GradeKind.Congratulations]: "Félicitations",
};
const note = (v) => !v ? "–" : v.kind !== GradeKind.Grade ? LIBELLES[v.kind] ?? "?" : Number.isNaN(v.points) ? "–" : String(v.points).replace(".", ",");
const jour = (d) => d.toLocaleDateString("fr-FR");
const texte = (html = "") => html.replace(/<br\s*\/?>|<\/(p|div|li)>/gi, " ").replace(/<[^>]+>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const court = (s, n = 160) => s.length > n ? s.slice(0, n - 1) + "…" : s;

const bilan = [];
async function rubrique(nom, action) {
  console.log(`\n--- ${nom} ---`);
  try { const detail = await action(); bilan.push(`OK     ${nom} : ${detail}`); }
  catch (e) { console.log(`ÉCHEC : ${e.name} : ${e.message}`); bilan.push(`ÉCHEC  ${nom} : ${e.message}`); process.exitCode = 1; }
}

async function listerEnfant(session, enfant, jours) {
  pronote.use(session, enfant);
  console.log(`\n=== ${enfant.name} (${enfant.className ?? "classe inconnue"}) ===`);
  const fichiers = [];
  const pieces = (liste, retrait = "      ") => {
    for (const p of liste.filter(Boolean)) {
      const lien = p.kind === pronote.AttachmentKind.Link;
      console.log(`${retrait}${lien ? "[lien]" : "[fichier]"} ${p.name}${lien && p.url !== p.name ? ` -> ${p.url}` : ""}`);
      fichiers.push(p);
    }
  };

  await rubrique(`Notes de ${enfant.name}`, async () => {
    const onglet = enfant.tabs.get(pronote.TabLocation.Grades);
    if (!onglet) throw new Error("onglet Notes non accessible pour ce compte");
    const maintenant = new Date();
    const periodes = onglet.periods.filter((p) => p.startDate <= maintenant);
    let total = 0;
    for (const periode of periodes) {
      const r = await pronote.gradesOverview(session, periode);
      if (!r.grades.length) continue;
      total += r.grades.length;
      console.log(`\n${periode.name} : ${r.grades.length} notes, moyenne ${note(r.overallAverage)}, classe ${note(r.classAverage)}`);
      for (const g of r.grades) {
        console.log(`  ${jour(g.date)}  ${g.subject.name} : ${note(g.value)}/${note(g.outOf)} (coef. ${g.coefficient}, classe ${note(g.average)}) ${g.comment ?? ""}`);
        pieces([g.subjectFile, g.correctionFile]);
      }
    }
    return `${total} notes (une note peut figurer dans plusieurs périodes)`;
  });

  await rubrique(`Évaluations par compétences de ${enfant.name}`, async () => {
    const onglet = enfant.tabs.get(pronote.TabLocation.Evaluations);
    if (!onglet) return "onglet non proposé pour cet élève";
    let total = 0;
    for (const periode of onglet.periods.filter((p) => p.startDate <= new Date())) {
      for (const e of await pronote.evaluations(session, periode)) {
        total++;
        const niveaux = [...e.skills].sort((a, b) => a.order - b.order).map((s) => s.abbreviation || s.level).join(" ");
        console.log(`  ${jour(e.date)}  ${e.subject.name} : ${e.name} [${niveaux}]`);
      }
    }
    return `${total} évaluations`;
  });

  const fin = new Date();
  const debut = new Date(Math.max(fin - jours * 86_400_000, session.instance.firstDate));

  await rubrique(`Contenus de cours de ${enfant.name}`, async () => {
    const cours = await pronote.resourcesFromIntervals(session, debut, fin);
    for (const c of cours) {
      console.log(`  ${jour(c.startDate)}  ${c.subject.name} (${c.teachers.join(", ")})`);
      for (const x of c.contents) {
        console.log(`      ${court([x.title, texte(x.description)].filter(Boolean).join(" : ")) || "(sans texte)"}`);
        pieces(x.files);
      }
    }
    return `${cours.length} cours depuis le ${jour(debut)}`;
  });

  await rubrique(`Travail à faire de ${enfant.name}`, async () => {
    const limite = new Date(Math.min(+fin + 21 * 86_400_000, session.instance.lastDate));
    const devoirs = await pronote.assignmentsFromIntervals(session, debut, limite);
    for (const d of devoirs) {
      console.log(`  pour le ${jour(d.deadline)}  ${d.subject.name} : ${court(texte(d.description))}`);
      pieces(d.attachments);
    }
    return `${devoirs.length} devoirs`;
  });

  await rubrique(`Pièces jointes de ${enfant.name}`, async () => {
    const vrais = fichiers.filter((f) => f.kind === pronote.AttachmentKind.File);
    const resume = `${vrais.length} fichiers, ${fichiers.length - vrais.length} liens`;
    if (!vrais.length) return `${resume} (téléchargement non testé)`;
    const r = await session.telecharger(vrais[0].url);
    const octets = Buffer.from(await r.arrayBuffer());
    const type = r.headers.get("content-type") ?? "";
    console.log(`Test sur « ${vrais[0].name} » : HTTP ${r.status}, ${octets.length} octets, ${type}`);
    if (!r.ok || !octets.length || (type.includes("text/html") && !/\.html?$/i.test(vrais[0].name)))
      throw new Error(`${resume}, mais le téléchargement test a échoué (HTTP ${r.status}, ${type})`);
    return `${resume}, téléchargement test réussi`;
  });
}

async function principal() {
  if (opt.aide) return console.log(AIDE);
  if (opt.oublier) { fs.rmSync(FICHIER, { force: true }); return console.log("Jeton supprimé."); }
  const jours = Number(opt.jours);
  if (!Number.isInteger(jours) || jours < 1) throw new Error("--jours attend un entier positif.");

  const session = creerSession();
  const mode = await connecter(session);
  console.log(`Connexion réussie (${mode}), Pronote ${session.instance.version.join(".")}`);
  console.log(`Enfants : ${session.user.resources.map((r) => r.name).join(", ")}`);
  for (const enfant of session.user.resources) await listerEnfant(session, enfant, jours);
  if (opt.qr) await rubrique("Reconnexion par jeton, sans QR code", async () => {
    await connecterParJeton(creerSession());
    return "acceptée";
  });
  console.log(`\n=== BILAN ===\n${bilan.join("\n")}`);
}

try { await principal(); }
catch (e) {
  const conseils = {
    BadCredentialsError: "Authentification refusée : QR code expiré ou déjà utilisé, ou jeton révoqué. Générez un nouveau QR code.",
    SuspendedIPError: "Adresse IP suspendue temporairement par Pronote. Attendez avant de réessayer.",
  };
  console.error(`\nÉCHEC : ${e.name} : ${conseils[e.name] ?? e.message}`);
  process.exitCode = 1;
}
