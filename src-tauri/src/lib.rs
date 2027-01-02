mod coffre;
mod connexion;
#[cfg(windows)]
mod migration;
mod reseau;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let contexte = tauri::generate_context!();
    #[cfg(windows)]
    migration::reprendre_donnees(&contexte.config().identifier);
    let app = tauri::Builder::default();

    // Deux instances se voleraient le jeton, renouvelé à chaque connexion.
    #[cfg(desktop)]
    let app = app.plugin(tauri_plugin_single_instance::init(|app, _, _| {
        use tauri::Manager;
        if let Some(fenetre) = app.get_webview_window("main") {
            let _ = fenetre.unminimize();
            let _ = fenetre.set_focus();
        }
    }));

    #[cfg(target_os = "android")]
    let app = app.plugin(connexion::plugin());

    app.plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            reseau::requete,
            connexion::connexion_ent,
            coffre::coffre_lire,
            coffre::coffre_ecrire,
            coffre::coffre_effacer
        ])
        .run(contexte)
        .expect("échec du démarrage de Scolibri");
}
