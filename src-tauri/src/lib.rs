mod coffre;
mod reseau;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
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

    app.plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            reseau::requete,
            coffre::coffre_lire,
            coffre::coffre_ecrire,
            coffre::coffre_effacer
        ])
        .run(tauri::generate_context!())
        .expect("échec du démarrage de Cartable");
}
