// Fenêtres d'aide à la première connexion : recherche de l'établissement et explication du QR code.
import type { Transport } from "./pronote.ts";
import { chercherCommunes, etablissementsProches, filtrerEtablissements, type Commune, type Etablissement } from "./recherche.ts";
import { e, lienEtablissement } from "./vues.ts";

const AFFICHES = 30;

function ouvrirFenetre(contenu: string, titre: string): HTMLDialogElement {
  const d = document.createElement("dialog");
  d.className = "assistant";
  d.setAttribute("aria-labelledby", titre);
  d.innerHTML = contenu;
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
  return d;
}

/** Fait choisir un établissement ; rien si la fenêtre est fermée sans choix. */
export function choisirEtablissement(transport: Transport): Promise<Etablissement | undefined> {
  return new Promise((ok) => {
    const d = ouvrirFenetre(`<h2 id="titre-recherche">Trouver mon établissement</h2>
      <form class="recherche-commune"><label>Ville ou code postal de l'établissement
        <input name="commune" autocomplete="off" minlength="2" required /></label><button>Chercher</button></form>
      <div class="resultats" aria-live="polite"></div>
      <form method="dialog" class="actions"><button class="secondaire">Fermer</button></form>`, "titre-recherche");
    const zone = d.querySelector<HTMLDivElement>(".resultats")!;
    const bouton = d.querySelector<HTMLButtonElement>(".recherche-commune button")!;
    let communes: Commune[] = [];
    let etablissements: Etablissement[] = [];
    let choix: Etablissement | undefined;
    d.addEventListener("close", () => ok(choix));

    const pendant = async (action: () => Promise<void>) => {
      if (bouton.disabled) return;
      bouton.disabled = true;
      zone.innerHTML = `<p class="vide">Recherche…</p>`;
      try { await action(); }
      catch (x) {
        const texte = x instanceof Error ? x.message : String(x);
        zone.innerHTML = `<p class="erreur" role="alert">${e(texte.startsWith("RESEAU:") ? "Recherche impossible. Vérifiez votre connexion Internet." : texte)}</p>`;
      } finally { bouton.disabled = false; }
    };

    const montrerListe = (saisie: string) => {
      const liste = filtrerEtablissements(etablissements, saisie);
      zone.querySelector(".liste")!.innerHTML = liste.slice(0, AFFICHES).map((x) => `
        <button type="button" data-choix="${etablissements.indexOf(x)}"><span>${e(x.nom)}</span><small>${e(x.codePostal)} · ${x.distance < 1 ? "moins de 1" : Math.round(x.distance)} km</small></button>`).join("")
        + (liste.length > AFFICHES ? `<p class="vide">${liste.length - AFFICHES} autres : précisez le nom.</p>` : "")
        + (liste.length ? "" : `<p class="vide">Aucun établissement ne correspond à ce nom.</p>`);
    };

    const montrerEtablissements = async (commune: Commune) => {
      etablissements = await etablissementsProches(transport, commune);
      const absent = `<p><small>Votre établissement n'apparaît pas ? Passez par l'ENT ou le site de l'établissement. Scolibri ne fonctionne qu'avec les Pronote hébergés par Index Éducation.</small></p>`;
      if (!etablissements.length) { zone.innerHTML = `<p class="vide">Aucun établissement trouvé à moins de 20 km de ${e(commune.nom)}.</p>${absent}`; return; }
      zone.innerHTML = `<label>Nom de l'établissement, à moins de 20 km de ${e(commune.nom)}<input name="nom" autocomplete="off" /></label><div class="liste"></div>${absent}`;
      montrerListe("");
      zone.querySelector("input")!.focus();
    };

    d.querySelector(".recherche-commune")!.addEventListener("submit", (ev) => {
      ev.preventDefault();
      const saisie = d.querySelector<HTMLInputElement>("input[name=commune]")!.value;
      void pendant(async () => {
        communes = await chercherCommunes(transport, saisie);
        if (communes.length === 1) return montrerEtablissements(communes[0]);
        zone.innerHTML = communes.length
          ? `<p>Quelle commune ?</p><div class="liste">${communes.map((c, i) => `<button type="button" data-commune="${i}"><span>${e(c.nom)}</span><small>${e(c.departement)}</small></button>`).join("")}</div>`
          : `<p class="vide">Commune introuvable. Vérifiez l'orthographe ou essayez le code postal.</p>`;
      });
    });
    zone.addEventListener("input", (ev) => montrerListe((ev.target as HTMLInputElement).value));
    zone.addEventListener("click", (ev) => {
      const cible = (ev.target as Element).closest("button");
      if (cible?.dataset.commune) void pendant(() => montrerEtablissements(communes[Number(cible.dataset.commune)]));
      else if (cible?.dataset.choix) { choix = etablissements[Number(cible.dataset.choix)]; d.close(); }
    });
  });
}

const ICONE_QR = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM6 6h1v1H6zM17 6h1v1h-1zM6 17h1v1H6zM14 14h3v3h-3zM18 18h3v3h-3zM19 14h2M14 20h2" /></svg>`;

/** Explique où trouver le QR code dans Pronote et comment l'apporter dans Scolibri. */
export function expliquerQr(adresse: string, android: boolean): void {
  ouvrirFenetre(`<h2 id="titre-aide">Où trouver le QR code ?</h2>
    <p>Il se crée dans Pronote, <strong>sur un ordinateur</strong> : la version mobile du site ne le propose pas.</p>
    <ol>
      <li><strong>Ouvrez l'Espace Parents</strong>${adresse ? ` : ${lienEtablissement(adresse)}` : " depuis l'ENT ou le site de l'établissement"}. Connectez-vous avec vos identifiants habituels (ÉduConnect, ENT ou Pronote).</li>
      <li><strong>Cliquez sur l'icône de QR code</strong>, dans le bandeau du haut, à côté de votre nom.
        <div class="schema" role="img" aria-label="Schéma du bandeau de Pronote : l'icône de QR code est à côté du nom du parent, en haut de la page.">
          <div class="bandeau-pronote"><span>Espace Parents – M. ou Mme DUPONT</span><span class="repere-qr">${ICONE_QR}</span></div>
          <small>↑ L'icône à repérer. L'aspect exact varie selon la version de Pronote.</small></div></li>
      <li><strong>Choisissez un code à 4 chiffres</strong> et validez. Retenez-le : Scolibri vous le demandera.</li>
      <li><strong>Le QR code s'affiche.</strong> ${android
        ? "Laissez-le à l'écran et photographiez-le avec le bouton « Photographier le QR code » de Scolibri."
        : "Faites-en une capture avec <kbd>Windows</kbd> + <kbd>Maj</kbd> + <kbd>S</kbd>, en gardant une marge blanche autour, puis collez-la dans Scolibri avec <kbd>Ctrl</kbd> + <kbd>V</kbd>."}</li>
    </ol>
    <details><summary>Je ne vois pas l'icône</summary><ul>
      <li>Vérifiez que vous êtes dans l'Espace Parents, et non dans l'Espace Élèves.</li>
      <li>Sur un téléphone ou une tablette, passez à la version classique du site, ou utilisez un ordinateur.</li>
      <li>Cherchez aussi dans « Informations personnelles », puis « Paramètres ».</li>
      <li>Si elle n'est nulle part, demandez à l'établissement.</li></ul></details>
    <details><summary>Le QR code est refusé</summary><ul>
      <li>Il ne sert qu'une fois et expire vite : créez-en un nouveau et utilisez-le aussitôt.</li>
      <li>N'envoyez jamais ce QR code à quelqu'un : avec le code à 4 chiffres, il donne accès à votre compte.</li></ul></details>
    <form method="dialog" class="actions"><button>J'ai compris</button></form>`, "titre-aide");
}
