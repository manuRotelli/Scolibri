//! Jeton de connexion, conservé dans le Gestionnaire d'identification de Windows,
//! ou chiffré par une clé du Keystore sur Android.
const NOM: &str = "session";

#[cfg(windows)]
mod natif {
    use keyring::v1::{Entry, Error};

    const SERVICE: &str = "fr.scolibri.app";
    /// Service utilisé jusqu'à la version 0.3.0.
    const ANCIEN_SERVICE: &str = "fr.cartable.app";

    fn entree(service: &str, nom: &str) -> Result<Entry, String> {
        Entry::new(service, nom).map_err(|e| e.to_string())
    }

    fn lire_dans(service: &str, nom: &str) -> Result<Option<String>, String> {
        match entree(service, nom)?.get_password() {
            Ok(valeur) => Ok(Some(valeur)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    fn effacer_dans(service: &str, nom: &str) -> Result<(), String> {
        match entree(service, nom)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn lire(nom: &str) -> Result<Option<String>, String> {
        match lire_dans(SERVICE, nom)? {
            Some(valeur) => Ok(Some(valeur)),
            None => lire_dans(ANCIEN_SERVICE, nom),
        }
    }

    /// L'ancien jeton n'est effacé qu'une fois son remplaçant enregistré.
    pub fn ecrire(nom: &str, valeur: &str) -> Result<(), String> {
        entree(SERVICE, nom)?.set_password(valeur).map_err(|e| e.to_string())?;
        effacer_dans(ANCIEN_SERVICE, nom)
    }

    pub fn effacer(nom: &str) -> Result<(), String> {
        effacer_dans(SERVICE, nom)?;
        effacer_dans(ANCIEN_SERVICE, nom)
    }

    #[cfg(test)]
    #[test]
    fn reprend_le_jeton_de_l_ancien_nom() {
        let nom = "test-migration";
        effacer(nom).unwrap();
        entree(ANCIEN_SERVICE, nom).unwrap().set_password("ancien").unwrap();
        assert_eq!(lire(nom).unwrap().as_deref(), Some("ancien"));
        ecrire(nom, "nouveau").unwrap();
        assert_eq!(lire(nom).unwrap().as_deref(), Some("nouveau"));
        assert_eq!(lire_dans(ANCIEN_SERVICE, nom).unwrap(), None);
        effacer(nom).unwrap();
    }
}

#[cfg(target_os = "android")]
mod natif {
    use keyring_core::{Entry, Error};
    use std::sync::OnceLock;

    const SERVICE: &str = "fr.scolibri.app";

    fn entree(nom: &str) -> Result<Entry, String> {
        static PRET: OnceLock<Result<(), String>> = OnceLock::new();
        PRET.get_or_init(|| {
            let coffre = android_native_keyring_store::Store::new().map_err(|e| e.to_string())?;
            keyring_core::set_default_store(coffre);
            Ok(())
        })
        .clone()?;
        Entry::new(SERVICE, nom).map_err(|e| e.to_string())
    }

    pub fn lire(nom: &str) -> Result<Option<String>, String> {
        match entree(nom)?.get_password() {
            Ok(valeur) => Ok(Some(valeur)),
            Err(Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn ecrire(nom: &str, valeur: &str) -> Result<(), String> {
        entree(nom)?.set_password(valeur).map_err(|e| e.to_string())
    }

    pub fn effacer(nom: &str) -> Result<(), String> {
        match entree(nom)?.delete_credential() {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(e) => Err(e.to_string()),
        }
    }
}

#[tauri::command(async)]
pub fn coffre_lire() -> Result<Option<String>, String> {
    natif::lire(NOM)
}

#[tauri::command(async)]
pub fn coffre_ecrire(valeur: String) -> Result<(), String> {
    natif::ecrire(NOM, &valeur)
}

#[tauri::command(async)]
pub fn coffre_effacer() -> Result<(), String> {
    natif::effacer(NOM)
}

#[cfg(test)]
mod tests {
    use super::natif::{ecrire, effacer, lire};

    #[test]
    fn conserve_remplace_et_efface_un_jeton() {
        let nom = "test-automatique";
        effacer(nom).unwrap();
        assert_eq!(lire(nom).unwrap(), None);
        for jeton in ["a".repeat(600), "b".repeat(600)] {
            ecrire(nom, &jeton).unwrap();
            assert_eq!(lire(nom).unwrap(), Some(jeton));
        }
        effacer(nom).unwrap();
        assert_eq!(lire(nom).unwrap(), None);
    }
}
