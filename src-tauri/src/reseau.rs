//! Relais HTTP : la WebView ne peut ni lire les réponses de Pronote (CORS), ni choisir
//! les en-têtes Cookie et User-Agent.
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::OnceLock, time::Duration};
use ureq::{Agent, http::Uri};

const TAILLE_MAX: u64 = 50 * 1024 * 1024;

#[derive(Deserialize)]
pub struct Requete {
    url: String,
    methode: String,
    entetes: HashMap<String, String>,
    corps: Option<String>,
}

#[derive(Serialize)]
pub struct Reponse {
    statut: u16,
    cookies: Vec<String>,
    corps: String,
}

fn agent() -> &'static Agent {
    static AGENT: OnceLock<Agent> = OnceLock::new();
    AGENT.get_or_init(|| {
        Agent::config_builder()
            .timeout_global(Some(Duration::from_secs(60)))
            .max_redirects(0)
            .http_status_as_error(false)
            .build()
            .into()
    })
}

/// Seuls sont joignables les serveurs Pronote hébergés par Index Éducation et les deux services
/// de la recherche d'établissement, limités à leur page.
pub fn url_autorisee(url: &str) -> bool {
    url.parse::<Uri>().is_ok_and(|u| {
        u.scheme_str() == Some("https")
            && u.port().is_none()
            && u.authority().is_some_and(|a| !a.as_str().contains('@'))
            && u.host().is_some_and(|h| {
                let h = h.to_ascii_lowercase();
                h.ends_with(".index-education.net")
                    || (h == "geo.api.gouv.fr" && u.path() == "/communes")
                    || (h == "www.index-education.com" && u.path() == "/swie/geoloc.php")
            })
    })
}

#[tauri::command(async)]
pub fn requete(requete: Requete) -> Result<Reponse, String> {
    if !url_autorisee(&requete.url) {
        return Err("Adresse non autorisée".into());
    }
    let echec = |e: ureq::Error| format!("RESEAU: {e}");
    let mut reponse = match requete.methode.as_str() {
        "GET" => {
            let mut r = agent().get(&requete.url);
            for (nom, valeur) in &requete.entetes {
                r = r.header(nom, valeur);
            }
            r.call()
        }
        "POST" => {
            let mut r = agent().post(&requete.url);
            for (nom, valeur) in &requete.entetes {
                r = r.header(nom, valeur);
            }
            r.send(requete.corps.unwrap_or_default())
        }
        _ => return Err("Méthode non autorisée".into()),
    }
    .map_err(echec)?;

    let cookies = reponse
        .headers()
        .get_all("set-cookie")
        .iter()
        .filter_map(|v| v.to_str().ok().map(String::from))
        .collect();
    let corps = reponse
        .body_mut()
        .with_config()
        .limit(TAILLE_MAX)
        .lossy_utf8(true)
        .read_to_string()
        .map_err(echec)?;
    Ok(Reponse { statut: reponse.status().as_u16(), cookies, corps })
}

#[cfg(test)]
mod tests {
    use super::url_autorisee;

    #[test]
    fn n_autorise_que_pronote_en_https() {
        assert!(url_autorisee("https://demo.index-education.net/pronote/mobile.parent.html?fd=1"));
        assert!(url_autorisee("https://geo.api.gouv.fr/communes?nom=Limoges"));
        assert!(url_autorisee("https://www.index-education.com/swie/geoloc.php"));
        for refusee in [
            "https://geo.api.gouv.fr/departements",
            "https://www.index-education.com/",
            "https://www.index-education.com/swie/geoloc.php/../autre.php",
            "http://demo.index-education.net/",
            "https://index-education.net.exemple.fr/",
            "https://fauxindex-education.net/",
            "https://demo.index-education.net@exemple.fr/",
            "https://exemple.fr#.index-education.net",
            "https://exemple.fr/.index-education.net",
            "file:///C:/Windows/win.ini",
        ] {
            assert!(!url_autorisee(refusee), "{refusee}");
        }
    }
}
