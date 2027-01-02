# Scolibri

Application Windows et Android pour suivre les résultats, les cours, le travail à faire et les documents
Pronote de ses enfants, avec un compte parent.

Projet personnel, sans lien avec Index Éducation. Il s'appuie sur [Pawnote](https://github.com/LiterateInk/Pawnote.js),
qui n'utilise pas d'API officielle : une mise à jour de Pronote peut l'empêcher de fonctionner.

## Aperçu

Élèves, notes et professeurs fictifs.

| Accueil | Résultats |
|---|---|
| ![Accueil : travail à venir et dernières notes](docs/captures/accueil.png) | ![Résultats : courbe de la moyenne générale et notes par matière](docs/captures/resultats.png) |
| **Emploi du temps** | **Récompenses** |
| ![Emploi du temps de la semaine, avec une évaluation et un cours annulé](docs/captures/emploi-du-temps.png) | ![Récompenses : règle, pénalités, coefficients et montant par matière](docs/captures/recompenses.png) |
| **Documents** | **Conversion des lettres** |
| ![Documents : filtres par matière et fichiers des cours, du travail à faire et de l'agenda](docs/captures/documents.png) | ![Résultats : barème de conversion des lettres en points et moyennes estimées](docs/captures/conversion.png) |

## Fonctionnement

- Résultats et évolution de la moyenne, emploi du temps, cours, travail à faire, agenda, carnet de correspondance, documents. Consultation seule : rien n'est modifié dans Pronote.
- Évaluations par compétences converties en points sur 20, avec un barème réglable pour chaque enfant, pour estimer une moyenne par matière. Cette conversion n'a rien d'officiel.
- Récompenses de fin de trimestre, à partir des notes ou, dans les matières qui n'en ont pas, des lettres converties, avec une règle propre à chaque enfant : moyenne à atteindre, montant au seuil, montant par point au-dessus (au prorata) et coefficient par matière. Des pénalités, désactivées au départ, peuvent retirer de l'argent sous une seconde moyenne.
- Connexion une fois par appareil, avec les identifiants habituels (ENT, ÉduConnect ou Pronote) ou avec le QR code de l'Espace Parents. L'application aide à trouver l'adresse Pronote de l'établissement et explique où créer le QR code.
- Avec les identifiants, la page officielle de connexion s'ouvre dans une fenêtre à part. Scolibri ne lit pas le mot de passe : il reçoit de Pronote un jeton, comme l'application mobile officielle.
- Le jeton de connexion est conservé dans le stockage sécurisé du système. Il change à chaque connexion.
- Les dernières données restent consultables hors connexion, sur l'appareil uniquement.
- Aucun serveur intermédiaire : l'application ne contacte que `*.index-education.net` ; la fenêtre de connexion affiche aussi les pages de l'ENT. Seule la recherche d'établissement, facultative, envoie la ville saisie à `geo.api.gouv.fr`, puis les coordonnées de la commune à `www.index-education.com`.

## Développement

Prérequis : Node.js, Rust et les outils Microsoft C++.

Pour proposer d'office le lien vers votre établissement, copiez `.env.example` dans `.env.local` et adaptez l'adresse.

```sh
npm install
npm run tauri dev      # lancer
npm test               # tests unitaires
npm run test:demo      # protocole, sur le site de démonstration public
npm run tauri build    # installateur Windows
```

### Android

Prérequis supplémentaires : un JDK 17 ou plus récent, le SDK Android (plateforme 37, build-tools 36), le NDK 29 et la cible Rust
`aarch64-linux-android`, avec les variables `JAVA_HOME`, `ANDROID_HOME` et `NDK_HOME`.

```sh
npm run tauri android build -- --apk --target aarch64
```

L'APK est signé si `src-tauri/gen/android/keystore.properties` existe. Ce fichier, jamais versionné, contient `storeFile`, `keyAlias` et
`password`. Une mise à jour doit être signée avec la même clé que la version installée.

| Fichier | Rôle |
|---|---|
| `src/pronote.ts` | Corrections apportées à Pawnote pour Pronote 2026 |
| `src/client.ts` | Session, renouvellement du jeton, synchronisation |
| `src/modele.ts` | Données, doublons, nouveautés, moyennes |
| `src/conversion.ts` | Conversion des lettres en points |
| `src/recompenses.ts` | Règles et calcul des récompenses |
| `src/recherche.ts`, `src/assistant.ts` | Recherche de l'établissement et aide sur le QR code |
| `src/vues.ts`, `src/main.ts` | Interface |
| `src-tauri/src` | Relais réseau, fenêtre de connexion à l'ENT et coffre du jeton |
| `src-tauri/gen/android` | Projet Android |
| `etape1-validation` | Script de validation en ligne de commande |

## Licence

GPL-3.0-or-later, comme Pawnote.
