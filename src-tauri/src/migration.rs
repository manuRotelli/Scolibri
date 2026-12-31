//! L'application s'appelait Cartable jusqu'à la version 0.3.0 : ses données sont reprises au premier lancement.
use std::path::Path;

/// À appeler avant l'ouverture de la fenêtre, qui crée le nouveau dossier.
pub fn reprendre_donnees(identifiant: &str) {
    if let Some(base) = std::env::var_os("LOCALAPPDATA") {
        deplacer(Path::new(&base), &identifiant.replace("scolibri", "cartable"), identifiant);
    }
}

fn deplacer(base: &Path, ancien: &str, nouveau: &str) {
    let (ancien, nouveau) = (base.join(ancien), base.join(nouveau));
    if ancien.is_dir() && !nouveau.exists() {
        // En cas d'échec, l'application démarre sans données et redemande un QR code.
        let _ = std::fs::rename(ancien, nouveau);
    }
}

#[cfg(test)]
mod tests {
    use super::deplacer;
    use std::fs;

    #[test]
    fn reprend_les_donnees_une_seule_fois() {
        let base = std::env::temp_dir().join(format!("scolibri-test-{}", std::process::id()));
        fs::create_dir_all(base.join("ancien")).unwrap();
        fs::write(base.join("ancien/donnees"), "a").unwrap();
        deplacer(&base, "ancien", "nouveau");
        assert_eq!(fs::read_to_string(base.join("nouveau/donnees")).unwrap(), "a");
        assert!(!base.join("ancien").exists());

        fs::create_dir_all(base.join("ancien")).unwrap();
        fs::write(base.join("ancien/donnees"), "b").unwrap();
        deplacer(&base, "ancien", "nouveau");
        assert_eq!(fs::read_to_string(base.join("nouveau/donnees")).unwrap(), "a");
        fs::remove_dir_all(base).unwrap();
    }
}
