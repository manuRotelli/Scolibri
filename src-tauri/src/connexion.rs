//! Connexion avec les identifiants de l'ENT ou de Pronote : la page officielle s'ouvre dans une fenêtre
//! à part, sans accès à l'application, et Pronote y remet un jeton comme à son application mobile.
use crate::reseau::url_autorisee;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Url};

/// Identifiant public, le même pour tous, de la page destinée à l'application mobile de Pronote.
const ID_INFOS: &str = "0D264427-EEFC-4810-A9E9-346942A862A4";

#[derive(Debug, PartialEq, Serialize, Deserialize)]
pub struct Acces {
    login: String,
    jeton: String,
}

/// Ce que la fenêtre de connexion doit ouvrir, exécuter sur chaque page et consulter régulièrement.
#[derive(Serialize)]
struct Parcours {
    adresse: String,
    script: String,
    lecture: String,
}

fn parcours(url: &str, appareil: &str) -> Result<Parcours, String> {
    let refus = || "Cette adresse n'est pas celle d'un Espace Parents.".to_string();
    if !url_autorisee(url) {
        return Err(refus());
    }
    let url: Url = url.parse().map_err(|_| refus())?;
    let origine = url.origin().ascii_serialization();
    let dossier = url.path().strip_suffix("/parent.html").ok_or_else(refus)?;
    let parametres = serde_json::json!({
        "origine": origine,
        "espace": format!("{origine}{dossier}/mobile.parent.html?fd=1"),
        "appareil": appareil,
    });
    let lecture = format!(
        "(() => {{ const e = location.origin === {} && window.loginState; \
         return e && e.status === 0 ? {{ login: String(e.login || ''), jeton: String(e.mdp || '') }} : null; }})()",
        serde_json::Value::from(origine.as_str())
    );
    Ok(Parcours {
        adresse: format!("{origine}{dossier}/infoMobileApp.json?id={ID_INFOS}"),
        script: include_str!("connexion.js").replace("__PARAMETRES__", &parametres.to_string()),
        lecture,
    })
}

/// Ouvre la page de connexion ; rien si l'utilisateur la referme sans se connecter.
#[tauri::command]
pub async fn connexion_ent(app: AppHandle, url: String, appareil: String) -> Result<Option<Acces>, String> {
    let parcours = parcours(&url, &appareil)?;
    let acces = tauri::async_runtime::spawn_blocking(move || natif::ouvrir(&app, parcours))
        .await
        .map_err(|e| e.to_string())??;
    if acces.as_ref().is_some_and(|a| a.login.is_empty() || a.jeton.is_empty()) {
        return Err("Pronote n'a pas fourni de jeton de connexion. Utilisez le QR code.".into());
    }
    Ok(acces)
}

#[cfg(desktop)]
mod natif {
    use super::{Acces, Parcours};
    use std::{sync::mpsc::channel, thread::sleep, time::Duration};
    use tauri::{
        AppHandle, Manager, WebviewUrl, WebviewWindowBuilder,
        webview::{NewWindowResponse, PageLoadEvent},
    };

    const FENETRE: &str = "connexion";

    pub fn ouvrir(app: &AppHandle, parcours: Parcours) -> Result<Option<Acces>, String> {
        let texte = |e: tauri::Error| e.to_string();
        let adresse = parcours.adresse.parse().map_err(|_| "Adresse illisible")?;
        let principale = app.get_webview_window("main").ok_or("Fenêtre principale absente")?;
        let pour_liens = app.clone();
        let fenetre = WebviewWindowBuilder::new(app, FENETRE, WebviewUrl::External(adresse))
            .title("Connexion à Pronote")
            .inner_size(560.0, 760.0)
            .parent(&principale)
            .map_err(texte)?
            .center()
            // Navigation privée : ni l'ENT ni Pronote ne gardent la session sur cet appareil.
            .incognito(true)
            .initialization_script(parcours.script)
            .on_navigation(|url| url.scheme() == "https" || url.as_str() == "about:blank")
            // Les liens vers un nouvel onglet restent ici, sinon le jeton serait remis ailleurs.
            .on_new_window(move |url, _| {
                if let Some(fenetre) = pour_liens.get_webview_window(FENETRE) {
                    let _ = fenetre.navigate(url);
                }
                NewWindowResponse::Deny
            })
            // Le titre montre le site affiché : l'utilisateur sait à qui il donne son mot de passe.
            .on_page_load(|fenetre, page| {
                if page.event() == PageLoadEvent::Finished {
                    let site = page.url().host_str().unwrap_or_default();
                    let _ = fenetre.set_title(&format!("{site} – Connexion à Pronote"));
                }
            })
            .build()
            .map_err(texte)?;

        while app.get_webview_window(FENETRE).is_some() {
            let (envoi, retour) = channel();
            let lancee = fenetre.eval_with_callback(parcours.lecture.as_str(), move |valeur| {
                let _ = envoi.send(valeur);
            });
            // Pas de réponse pendant un changement de page : la prochaine lecture suffira.
            if lancee.is_ok()
                && let Ok(valeur) = retour.recv_timeout(Duration::from_secs(2))
                && let Ok(Some(acces)) = serde_json::from_str::<Option<Acces>>(&valeur)
            {
                let _ = fenetre.destroy();
                return Ok(Some(acces));
            }
            sleep(Duration::from_millis(400));
        }
        Ok(None)
    }
}

#[cfg(target_os = "android")]
mod natif {
    use super::{Acces, Parcours};
    use serde::Deserialize;
    use tauri::{
        AppHandle, Manager, Wry,
        plugin::{Builder, PluginHandle, TauriPlugin},
    };

    struct Connexion(PluginHandle<Wry>);

    #[derive(Deserialize)]
    struct Retour {
        acces: Option<Acces>,
    }

    /// Relie l'activité Android « ConnexionActivity ».
    pub fn plugin() -> TauriPlugin<Wry> {
        Builder::new("connexion")
            .setup(|app, api| {
                app.manage(Connexion(api.register_android_plugin("fr.scolibri.app", "ConnexionPlugin")?));
                Ok(())
            })
            .build()
    }

    pub fn ouvrir(app: &AppHandle, parcours: Parcours) -> Result<Option<Acces>, String> {
        app.state::<Connexion>()
            .0
            .run_mobile_plugin::<Retour>("ouvrir", parcours)
            .map(|r| r.acces)
            .map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "android")]
pub use natif::plugin;

#[cfg(test)]
mod tests {
    use super::parcours;

    #[test]
    fn prepare_la_page_de_l_espace_parents() {
        let p = parcours("https://0000000A.index-education.net/pronote/parent.html", "abc").unwrap();
        assert!(p.adresse.starts_with("https://0000000a.index-education.net/pronote/infoMobileApp.json?id="));
        assert!(p.script.contains(r#""espace":"https://0000000a.index-education.net/pronote/mobile.parent.html?fd=1""#));
        assert!(!p.script.contains("__PARAMETRES__"));
        assert!(p.lecture.contains(r#"location.origin === "https://0000000a.index-education.net""#));
    }

    #[test]
    fn refuse_une_autre_adresse() {
        for url in [
            "https://exemple.fr/pronote/parent.html",
            "http://demo.index-education.net/pronote/parent.html",
            "https://demo.index-education.net/pronote/eleve.html",
            "https://geo.api.gouv.fr/communes",
        ] {
            assert!(parcours(url, "abc").is_err(), "{url}");
        }
    }
}
