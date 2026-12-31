//! Jeton de connexion, conservé dans le Gestionnaire d'identification de Windows.
const NOM: &str = "session";

#[cfg(windows)]
mod natif {
    use keyring::v1::{Entry, Error};

    fn entree(nom: &str) -> Result<Entry, String> {
        Entry::new("fr.cartable.app", nom).map_err(|e| e.to_string())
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
