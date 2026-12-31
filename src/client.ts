import {
  assignmentsFromWeek, evaluations, finishLoginManually, gradesOverview, presence, resourcesFromWeek,
  securityCheckPIN, securitySave, securitySource, SecurityError, PageUnavailableError, SessionExpiredError, TabLocation,
  translateToWeekNumber, use, type RefreshInformation, type SessionHandle, type UserResource,
} from "pawnote";
import {
  convertirCours, convertirDevoirs, convertirEvaluation, convertirPeriode, fusionner, marquerNouveautes,
  type Dossier, type Fichier, type Terme,
} from "./modele.ts";
import { ConnexionRefusee, Pronote, type JetonEnregistre, type QrPronote, type Transport } from "./pronote.ts";

export interface Coffre {
  lire(): Promise<string | null>;
  ecrire(valeur: string): Promise<void>;
  effacer(): Promise<void>;
}

export const DEMO = { url: "https://demo.index-education.net/pronote", identifiant: "demonstration", motDePasse: "pronotevs" };
const SEMAINES_PAR_LOT = 6;

export class Client {
  private pronote?: Pronote;
  // Une seule opération à la fois : la session n'a qu'un enfant sélectionné.
  private file: Promise<unknown> = Promise.resolve();

  constructor(
    private transport: Transport,
    private coffre: Coffre,
    private demanderPin: () => Promise<string | null>,
    public demo = false,
  ) {}

  connecterQr(qr: QrPronote, pin: string): Promise<void> {
    return this.enSerie(async () => {
      this.demo = false;
      const deviceUUID = crypto.randomUUID();
      const p = new Pronote(this.transport);
      await this.finaliser(p, deviceUUID, () => p.connexionQr(qr, pin, deviceUUID));
    });
  }

  enfants(): Promise<Array<{ nom: string; classe: string }>> {
    return this.avecSession(async (s) => s.user.resources.map((r) => ({ nom: r.name, classe: r.className ?? "" })));
  }

  /** Recharge les notes et les dernières semaines ; les semaines plus anciennes viennent du dossier existant. */
  synchroniser(nom: string, ancien?: Dossier): Promise<Dossier> {
    return this.avecSession(async (s, id) => {
      const enfant = this.choisir(s, nom);
      const maintenant = new Date();
      const semaineDe = semaines(s);
      const semaine = Math.max(1, semaineDe(maintenant));
      const derniere = Math.max(semaine, semaineDe(s.instance.lastDate));
      const de = Math.max(1, semaine - SEMAINES_PAR_LOT);

      const commencees = (onglet: TabLocation) =>
        (enfant.tabs.get(onglet)?.periods ?? []).filter((p) => p.startDate <= maintenant);
      const periodes = [];
      for (const p of commencees(TabLocation.Grades)) {
        const periode = convertirPeriode(p.name, await gradesOverview(s, p), id);
        if (periode.notes.length) periodes.push(periode);
      }
      const evals = [];
      for (const p of commencees(TabLocation.Evaluations))
        for (const e of await evaluations(s, p)) evals.push(convertirEvaluation(e, p.name));

      const cours = convertirCours(await resourcesFromWeek(s, de, semaine), semaineDe, id);
      const devoirs = convertirDevoirs(await assignmentsFromWeek(s, de, derniere), semaineDe, id);

      return marquerNouveautes(ancien, {
        version: 1, nom, classe: enfant.className ?? "", maj: Date.now(),
        periodeCourante: enfant.tabs.get(TabLocation.Grades)?.defaultPeriod?.name ?? "",
        premiereSemaine: Math.min(de, ancien?.premiereSemaine ?? de),
        calendrier: calendrier(enfant),
        periodes,
        evaluations: [...new Map(evals.map((e) => [e.cle, e])).values()].sort((a, b) => b.date - a.date),
        cours: fusionner(ancien?.cours ?? [], cours, de, semaine).sort((a, b) => b.date - a.date),
        devoirs: fusionner(ancien?.devoirs ?? [], devoirs, de, derniere).sort((a, b) => a.date - b.date),
        nouveautes: {},
      });
    });
  }

  /** Ajoute au dossier le lot de semaines qui précède celles déjà chargées. */
  chargerPlusAncien(dossier: Dossier): Promise<Dossier> {
    return this.avecSession(async (s, id) => {
      if (dossier.premiereSemaine <= 1) return dossier;
      this.choisir(s, dossier.nom);
      const semaineDe = semaines(s);
      const a = dossier.premiereSemaine - 1;
      const de = Math.max(1, a - SEMAINES_PAR_LOT + 1);
      const cours = convertirCours(await resourcesFromWeek(s, de, a), semaineDe, id);
      const devoirs = convertirDevoirs(await assignmentsFromWeek(s, de, a), semaineDe, id);
      return {
        ...dossier, premiereSemaine: de,
        cours: fusionner(dossier.cours, cours, de, a).sort((x, y) => y.date - x.date),
        devoirs: fusionner(dossier.devoirs, devoirs, de, a).sort((x, y) => x.date - y.date),
      };
    });
  }

  /** Adresse utilisable maintenant : celle d'un fichier n'est valable que pendant la session qui l'a fournie. */
  adresse(nom: string, fichier: Fichier): Promise<string> {
    if (fichier.lien) return Promise.resolve(fichier.url);
    return this.avecSession(async (s, id) => {
      const enfant = this.choisir(s, nom);
      await presence(s); // révèle une session expirée côté serveur
      if (fichier.session === id) return fichier.url;
      const source = fichier.source;
      const semaineDe = semaines(s);
      let candidats: Fichier[] = [];
      if (source.type === "cours")
        candidats = convertirCours(await resourcesFromWeek(s, source.semaine), semaineDe, id).flatMap((c) => c.contenus.flatMap((x) => x.fichiers));
      else if (source.type === "devoir")
        candidats = convertirDevoirs(await assignmentsFromWeek(s, source.semaine), semaineDe, id).flatMap((d) => d.fichiers);
      else {
        const { periode } = source;
        const p = enfant.tabs.get(TabLocation.Grades)?.periods.find((x) => x.name === periode);
        if (p) candidats = convertirPeriode(p.name, await gradesOverview(s, p), id).notes.flatMap((n) => n.fichiers);
      }
      const trouve = candidats.find((f) => f.cle === fichier.cle)
        ?? candidats.find((f) => f.nom === fichier.nom);
      if (!trouve) throw new Error("Ce document n'est plus disponible dans Pronote.");
      return trouve.url;
    });
  }

  deconnecter(): Promise<void> {
    return this.enSerie(async () => {
      this.pronote = undefined;
      this.demo = false;
      await this.coffre.effacer();
    });
  }

  private choisir(s: SessionHandle, nom: string): UserResource {
    const enfant = s.user.resources.find((r) => r.name === nom);
    if (!enfant) throw new Error(`${nom} n'est plus rattaché à ce compte.`);
    use(s, enfant);
    return enfant;
  }

  private enSerie<T>(action: () => Promise<T>): Promise<T> {
    const resultat = this.file.then(action);
    this.file = resultat.catch(() => {});
    return resultat;
  }

  private avecSession<T>(action: (s: SessionHandle, id: number) => Promise<T>): Promise<T> {
    return this.enSerie(async () => {
      const reprise = this.pronote;
      const p = reprise ?? await this.reconnecter();
      const executer = (x: Pronote) => action(x.session, x.session.information.id);
      try {
        return await executer(p);
      } catch (e) {
        if (!reprise || !(e instanceof SessionExpiredError || e instanceof PageUnavailableError)) {
          this.pronote = undefined; // état inconnu : la prochaine opération ouvrira une session neuve
          throw e;
        }
        return executer(await this.reconnecter());
      }
    });
  }

  private async reconnecter(): Promise<Pronote> {
    this.pronote = undefined;
    const p = new Pronote(this.transport);
    if (this.demo) {
      await p.connexionMotDePasse(DEMO.url, DEMO.identifiant, DEMO.motDePasse);
      return this.pronote = p;
    }
    const enregistre = await this.coffre.lire();
    if (!enregistre) throw new ConnexionRefusee("Aucun compte n'est connecté sur cet appareil.");
    const jeton: JetonEnregistre = JSON.parse(enregistre);
    return this.finaliser(p, jeton.deviceUUID, () => p.connexionJeton(jeton));
  }

  private async finaliser(p: Pronote, deviceUUID: string, tentative: () => Promise<RefreshInformation>): Promise<Pronote> {
    let infos: RefreshInformation;
    try {
      infos = await tentative();
    } catch (e) {
      if (!(e instanceof SecurityError)) throw e;
      infos = await this.validerSecurite(p.session, e);
    }
    if (!infos.token) throw new ConnexionRefusee("Pronote n'a pas fourni de jeton de reconnexion.");
    // Le jeton précédent n'est plus valable : on enregistre le nouveau avant toute autre requête.
    await this.coffre.ecrire(JSON.stringify({ ...infos, deviceUUID } satisfies JetonEnregistre));
    return this.pronote = p;
  }

  /** Double authentification : on saisit le PIN existant, sans changer aucun réglage du compte. */
  private async validerSecurite(s: SessionHandle, { handle }: SecurityError): Promise<RefreshInformation> {
    if (handle.shouldCustomPassword || handle.shouldCustomDoubleAuth)
      throw new ConnexionRefusee("Pronote vous demande de choisir un mot de passe ou un mode de double authentification. Faites-le sur le site de Pronote, puis recommencez.");
    let pin: string | undefined;
    if (handle.shouldEnterPIN) {
      pin = await this.demanderPin() ?? undefined;
      if (!pin || !await securityCheckPIN(s, pin)) throw new ConnexionRefusee("Code PIN de double authentification refusé.");
    }
    const deviceName = "Cartable";
    await securitySource(s, deviceName);
    await securitySave(s, handle, { pin, deviceName });
    const { authentication, identity, initialUsername } = handle.context;
    return finishLoginManually(s, authentication, identity, initialUsername);
  }
}

/** Trimestres de l'élève, ou à défaut semestres, puis périodes propres à l'établissement hors années complètes. */
function calendrier(enfant: UserResource): Terme[] {
  const periodes = (enfant.tabs.get(TabLocation.Grades)?.periods ?? [])
    .filter((p) => +p.endDate - +p.startDate < 200 * 86_400_000);
  const genre = [1, 2, 0].find((g) => periodes.some((p) => p.kind === g));
  return periodes.filter((p) => p.kind === genre)
    .map((p) => ({ nom: p.name, debut: +p.startDate, fin: +p.endDate })).sort((a, b) => a.debut - b.debut);
}

const semaines = (s: SessionHandle) => (d: Date) => translateToWeekNumber(d, s.instance.firstMonday);
