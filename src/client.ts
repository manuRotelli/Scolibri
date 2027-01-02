import {
  assignmentsFromWeek, evaluations, finishLoginManually, gradesOverview, parseTimetable, presence, resourcesFromWeek,
  securityCheckPIN, securitySave, securitySource, SecurityError, PageUnavailableError, SessionExpiredError, TabLocation,
  timetableFromWeek, translateToWeekNumber, use, type RefreshInformation, type SessionHandle, type UserResource,
} from "pawnote";
import {
  convertirAgenda, convertirCarnet, convertirCours, convertirDevoirs, convertirEvaluation, convertirPeriode, convertirSemaine, fusionner,
  lundiDe, marquerNouveautes, reunirCarnet, type Dossier, type EntreeCarnet, type Evenement, type Fichier, type Semaine, type Terme,
} from "./modele.ts";
import { ConnexionRefusee, Pronote, type JetonEnregistre, type QrPronote, type Transport } from "./pronote.ts";

export interface Coffre {
  lire(): Promise<string | null>;
  ecrire(valeur: string): Promise<void>;
  effacer(): Promise<void>;
}

export const DEMO = { url: "https://demo.index-education.net/pronote", identifiant: "demonstration", motDePasse: "pronotevs" };
const SEMAINES_PAR_LOT = 6;
const ONGLET_AGENDA = 9;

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

  /** Première connexion avec le jeton obtenu sur la page de l'ENT ou de Pronote, pour cet appareil. */
  connecterJeton(url: string, username: string, token: string, deviceUUID: string): Promise<void> {
    return this.enSerie(async () => {
      this.demo = false;
      const p = new Pronote(this.transport);
      await this.finaliser(p, deviceUUID, () => p.connexionJeton({ url, username, token, deviceUUID }));
    });
  }

  enfants(): Promise<Array<{ nom: string; classe: string }>> {
    return this.avecSession(async (s) => s.user.resources.map((r) => ({ nom: r.name, classe: r.className ?? "" })));
  }

  /** Recharge les notes et les dernières semaines ; les semaines plus anciennes viennent du dossier existant. */
  synchroniser(nom: string, ancien?: Dossier): Promise<Dossier> {
    return this.avecSession(async (s, id, p) => {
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

      // Ces deux rubriques sont secondaires : leur échec ne doit pas priver des notes et des cours.
      const indisponibles: string[] = [];
      const facultatif = async <T>(rubrique: string, precedent: T, action: () => Promise<T>): Promise<T> => {
        try { return await action(); } catch (e) {
          if (e instanceof SessionExpiredError) throw e;
          indisponibles.push(rubrique);
          return precedent;
        }
      };
      const carnet = await facultatif("carnet", ancien?.carnet, () => this.carnet(p, enfant, maintenant));
      const agenda = await facultatif("agenda", ancien?.agenda, () => this.agenda(p, enfant));
      const emploi = await facultatif("emploi", ancien?.emploi, async () => {
        const semainesLues: Record<string, Semaine> = { ...ancien?.emploi };
        for (const lundi of [lundiDe(+maintenant), lundiDe(+maintenant, 1)]) {
          const lue = await this.emploi(s, lundi);
          if (!lue) return undefined;
          semainesLues[lundi] = lue;
        }
        return semainesLues;
      });

      return marquerNouveautes(ancien, {
        version: 1, nom, classe: enfant.className ?? "", maj: Date.now(),
        periodeCourante: ongletResultats(enfant)?.defaultPeriod?.name ?? "",
        premiereSemaine: Math.min(de, ancien?.premiereSemaine ?? de),
        calendrier: calendrier(enfant),
        periodes,
        evaluations: [...new Map(evals.map((e) => [e.cle, e])).values()].sort((a, b) => b.date - a.date),
        cours: fusionner(ancien?.cours ?? [], cours, de, semaine).sort((a, b) => b.date - a.date),
        devoirs: fusionner(ancien?.devoirs ?? [], devoirs, de, derniere).sort((a, b) => a.date - b.date),
        agenda, carnet, emploi, indisponibles,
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

  chargerSemaine(dossier: Dossier, lundi: number): Promise<Dossier> {
    return this.avecSession(async (s) => {
      this.choisir(s, dossier.nom);
      const lue = await this.emploi(s, lundi);
      return lue ? { ...dossier, emploi: { ...dossier.emploi, [lundi]: lue } } : dossier;
    });
  }

  /** Adresse utilisable maintenant : celle d'un fichier n'est valable que pendant la session qui l'a fournie. */
  adresse(nom: string, fichier: Fichier): Promise<string> {
    if (fichier.lien) return Promise.resolve(fichier.url);
    return this.avecSession(async (s, id, p) => {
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
      else if (source.type === "agenda")
        candidats = (await this.agenda(p, enfant) ?? []).flatMap((x) => x.fichiers);
      else {
        const { periode } = source;
        const trimestre = enfant.tabs.get(TabLocation.Grades)?.periods.find((x) => x.name === periode);
        if (trimestre) candidats = convertirPeriode(trimestre.name, await gradesOverview(s, trimestre), id).notes.flatMap((n) => n.fichiers);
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

  /** Une semaine d'emploi du temps, ou rien si l'établissement ne le publie pas. */
  private async emploi(s: SessionHandle, lundi: number): Promise<Semaine | undefined> {
    if (!s.user.authorizations.tabs.includes(TabLocation.Timetable)) return undefined;
    const { firstMonday, lastDate, holidays } = s.instance;
    if (lundi < lundiDe(+firstMonday) || lundi > +lastDate) return { maj: Date.now(), creneaux: [], conges: [] };
    const t = await timetableFromWeek(s, semaines(s)(new Date(lundi)));
    // Un cours annulé reste affiché, sauf si un autre le remplace au même moment.
    parseTimetable(s, t, { withSuperposedCanceledClasses: false, withCanceledClasses: true, withPlannedClasses: true });
    return convertirSemaine(t, lundi, holidays);
  }

  /** Agenda de toute l'année, ou rien si l'établissement ne le publie pas. */
  private async agenda(p: Pronote, enfant: UserResource): Promise<Evenement[] | undefined> {
    const { user, information } = p.session;
    if (!(user.authorizations.tabs as number[]).includes(ONGLET_AGENDA)) return undefined;
    const brut = await p.appeler("PageAgenda", ONGLET_AGENDA, {
      avecEventsPasses: true, listeFamillesFiltre: null, uniquementMesEvenements: false, avecRdvPartages: true, AvecListeClasses: false,
    });
    return convertirAgenda(brut, enfant.name, user.resources.map((r) => r.name), information.id, (n, nom) => p.adresseFichier(n, nom));
  }

  private async carnet(p: Pronote, enfant: UserResource, maintenant: Date): Promise<EntreeCarnet[] | undefined> {
    const onglet = enfant.tabs.get(TabLocation.Notebook);
    if (!onglet) return undefined;
    const date = (d: Date) => ({ _T: 7, V: `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()} 0:0:0` });
    const periodes: EntreeCarnet[][] = [];
    for (const x of onglet.periods.filter((y) => y.startDate <= maintenant)) {
      periodes.push(convertirCarnet(await p.appeler("PagePresence", TabLocation.Notebook, {
        periode: { N: x.id, G: x.kind, L: x.name }, DateDebut: date(x.startDate), DateFin: date(x.endDate),
      })));
    }
    return reunirCarnet(periodes);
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

  private avecSession<T>(action: (s: SessionHandle, id: number, p: Pronote) => Promise<T>): Promise<T> {
    return this.enSerie(async () => {
      const reprise = this.pronote;
      const p = reprise ?? await this.reconnecter();
      const executer = (x: Pronote) => action(x.session, x.session.information.id, x);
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
    const deviceName = "Scolibri";
    await securitySource(s, deviceName);
    await securitySave(s, handle, { pin, deviceName });
    const { authentication, identity, initialUsername } = handle.context;
    return finishLoginManually(s, authentication, identity, initialUsername);
  }
}

/** Onglet des notes ou, pour un établissement qui n'évalue que par compétences, celui des évaluations. */
const ongletResultats = (enfant: UserResource) =>
  [TabLocation.Grades, TabLocation.Evaluations].map((x) => enfant.tabs.get(x)).find((x) => x?.periods.length);

/** Trimestres de l'élève, ou à défaut semestres, puis périodes propres à l'établissement hors années complètes. */
function calendrier(enfant: UserResource): Terme[] {
  const periodes = (ongletResultats(enfant)?.periods ?? [])
    .filter((p) => +p.endDate - +p.startDate < 200 * 86_400_000);
  const genre = [1, 2, 0].find((g) => periodes.some((p) => p.kind === g));
  return periodes.filter((p) => p.kind === genre)
    .map((p) => ({ nom: p.name, debut: +p.startDate, fin: +p.endDate })).sort((a, b) => a.debut - b.debut);
}

const semaines = (s: SessionHandle) => (d: Date) => translateToWeekNumber(d, s.instance.firstMonday);
