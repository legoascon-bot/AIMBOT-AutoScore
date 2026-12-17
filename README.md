# AIMBOT — AutoScore V15

Application Web d'autoscoring de fléchettes, exportée depuis la version déployée V15 (commit 631f1500964f92c2ed6683174148953b05f66322).

## Démarrer en local

Prérequis : Node.js 22.13+ (Node.js 24 LTS recommandé). Aucune dépendance npm externe pour la compilation ou le serveur de développement.

```bash
npm run dev
```

Ouvrir http://localhost:3000 et autoriser la caméra. Sur un autre appareil, la caméra nécessite généralement un accès HTTPS. Le serveur local utilise une base SQLite en mémoire pour les salons.

```bash
npm run build
```

Le build génère `dist/server/index.js`. Le serveur de production actuel utilise un binding D1 nommé DB. Pour déployer ailleurs, adapter `worker/handler.js` ou fournir ce binding. La configuration spécifique à l'hébergeur actuel a été retirée de cet export.

## Organisation

- `web/app.js` : application, calibration, détection et arbitrage des scores.
- `web/neural.js` : intégration des modèles InstaDarts 960 et 1280 via LiteRT.js ; adaptation de ThrowVision (notice MIT incluse).
- `web/impact.js`, `web/point-tip.js`, `web/temporal.js` : segmentation, estimation des pointes et suivi.
- `web/geometry.js`, `web/wires.js`, `web/calibration.js` : perspective, géométrie des fils et calcul du score.
- `scripts/` : compilation, tests et rejeux hors ligne, entraînement des petits modèles de classement/estimation.
- `docs/moteurs-comparaison.md` : références techniques et résultats du dernier rejeu.

Les poids des réseaux InstaDarts sont chargés depuis le dépôt public d'origine, comme dans la version déployée. Une connexion est nécessaire au chargement du modèle et du runtime. Respecter les licences des composants externes, dont la licence originale d'InstaDarts et la notice MIT de ThrowVision.

## Tests

```bash
for test in scripts/test*.mjs; do node "$test" || exit 1; done
```

Le rejeu Python facultatif nécessite NumPy, Pillow et ai-edge-litert, les modèles TFLite et un export d'exemples annotés. Les images privées et les données de partie ne sont pas incluses. Le protocole est détaillé dans `docs/moteurs-comparaison.md`.

Les résultats de V15 sur le lot de développement (49/60 premières propositions correctes) ne constituent pas une validation indépendante ni une mesure en conditions réelles.

## Import sur GitHub

Extraire l'archive, créer un dépôt de préférence privé, puis importer les fichiers depuis la racine du dossier (avec `package.json`). Ne pas publier de photos de calibration, données de joueurs, identifiants ou jetons. Aucun historique Git n'est inclus dans cet export source.
