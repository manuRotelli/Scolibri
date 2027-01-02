// Exécuté au début de chaque page de la fenêtre de connexion ; n'agit que sur le serveur Pronote choisi.
// Il annonce Scolibri comme le fait l'application mobile de Pronote, qui dépose alors dans « loginState »
// un jeton de connexion. Le mot de passe, saisi sur l'ENT ou sur Pronote, n'est jamais lu.
(() => {
  const { origine, espace, appareil } = __PARAMETRES__;
  if (location.origin !== origine || window !== window.top) return;
  window.hookAccesDepuisAppli = function () { this.passerEnModeValidationAppliMobile("", appareil); };
  if (!location.pathname.endsWith("/infoMobileApp.json")) return;
  fetch(location.href).then((r) => r.json()).then(({ CAS }) => {
    // Établissement relié à un ENT : ces témoins font demander le jeton au retour de l'ENT.
    if (CAS?.jetonCAS) {
      const suite = `; expires=${new Date(Date.now() + 15 * 60_000).toUTCString()}; secure`;
      document.cookie = `validationAppliMobile=${CAS.jetonCAS}${suite}`;
      document.cookie = `uuidAppliMobile=${appareil}${suite}`;
      document.cookie = `ielang=1036${suite}`;
    }
    location.replace(espace);
  }).catch(() => { document.documentElement.textContent = "Pronote est injoignable. Fermez cette page et réessayez."; });
})();
