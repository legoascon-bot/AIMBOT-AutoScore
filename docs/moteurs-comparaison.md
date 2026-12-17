# Comparaison des moteurs de détection — V14 (2026-12-17)

AIMBOT conserve son interface, son propre pipeline et les poids InstaDarts
originaux, chargés depuis le dépôt public. Analyse des dépôts et fichiers
sources, sans recopier de code tiers ni d'images dans ce projet :

| Projet / révision consultée | Techniques étudiées |
| --- | --- |
| [InstaDarts](https://github.com/Instadarts/instadarts) a455d7f (AGPL-3.0) | Prétraitement réutilisé, inférence déclenchée par mouvement, fusion des pointes, vérification du moteur sur images témoins, variantes 960/1280. |
| [DeepDarts](https://github.com/wmcnally/deep-darts) d064a82 | Détection conjointe de repères et pointes, augmentation et entraînement sur vues multiples. |
| [ThrowVision](https://github.com/kashiwagiren/ThrowVision) 02ec1c6 (MIT) | Différences de trames, géométrie du corps, correction des impacts sombres, nouveauté et consensus multicaméra. |
| [OpenDartboard](https://github.com/OpenDartboard/OpenDartboard) c3e15d4 (GPL-3.0) | Segmentation, mouvement et calcul géométrique multivues. |
| [Dart Scorer](https://github.com/Leuphana-Minor-AI/Dart_Scorer) ec66688 | Faux positifs d'une cible vide, suivi et incertitude physique près des fils. |
| [Dart Sense](https://github.com/bnww/dart-sense) 6cbcb91 | Détection YOLO et jeux de données variés; les poids ne sont pas redistribués (restrictions publiées par l'auteur). |

## Rejeu des vrais modèles

Les fichiers TFLite 960 et 1280 à la révision actuelle d'InstaDarts ont des
identifiants de blobs Git identiques à ceux de la révision déjà utilisée par
AIMBOT (099b272...). Inférence effectuée localement avec LiteRT CPU sur
60 paires JPEG privées avant/après, avec la calibration exportée et un filtre
de nouveauté. Aucune image ni annotation individuelle n'est dans le dépôt.

| Configuration | Bon score proposé en premier |
| --- | ---: |
| 960, crop cible + vue large | 44/60 |
| 1280, crop cible + vue large | 30/60 |
| Union des deux modèles | 45/60 |
| 960, crop cible marge 1,31 seul | 43/60 |
| 960, vue large seule | 22/60 |
| 960, carré central seul | 41/60 |

Le 1280 ne remplace donc pas le 960 : il est plus coûteux et moins précis dans
ce rejeu (l'union ne gagne qu'un exemple). Le crop cible 1,31 reste prioritaire.
Ce protocole n'est pas une mesure de la précision en direct : il manque
la référence cible vide originale, l'historique vidéo et le contexte de partie.
Les résultats ne sont pas une validation indépendante après optimisation.

## Modifications
- Cadrage centré sur les images portrait/paysage avec padding symétrique.
- Réutilisation des ressources CPU d'inférence, verrou conservé pendant
  le repli GPU/CPU et libération complète des sorties avant un nouvel essai.
- Mesure de distance réelle aux fils dans le plan de la cible, et propositions
  de scores limitrophes en cas d'incertitude.
- Une hypothèse neuronale éloignée de la géométrie mais soutenue par de nouveaux
  pixels peut être soumise à confirmation au lieu d'être écartée. Elle ne
  valide pas automatiquement un score divergent.
- Script de benchmark et tests reproductibles.

Les approches multicaméras et les modèles tiers nécessitent une évaluation
séparée, notamment pour la licence et le coût mémoire. Les téléchargements
des modèles originaux ne sont pas incorporés à l'archive de production.

## V15 — comparaison de la première proposition

La V15 adapte en JavaScript le calcul pondéré et la protection autour des fils
de ThrowVision (scorer.py, révision 02ec1c6, licence MIT dans web/neural.js).
Chaque prise de vue contribue au plus une fois à la moyenne, même en cas de
plusieurs cadrages. Le modèle InstaDarts 1280 peut proposer un autre score
quand les détecteurs divergent. Ce modèle ne valide jamais seul un lancer.
Les quatre autres projets du tableau sont des références d’étude.

Rejeu local des deux versions sur les mêmes 60 paires annotées, en utilisant
les sorties de LiteRT et les fonctions JavaScript de détection et d’arbitrage.
L’image avant sert aussi de référence vide et les fléchettes antérieures sont
estimées sur cette image par le modèle 960. Le rejeu utilise une seule exposition
après le lancer. Il ne teste ni la stabilité vidéo ni la validation automatique.
Les exemples ont servi au développement. Ils ne constituent pas un test
indépendant. Aucun réentraînement des réseaux InstaDarts.

| Version | Score exact en premier | Score incorrect | Sans proposition |
| --- | ---: | ---: | ---: |
| V14 (3363a897) | 44 | 13 | 3 |
| V15 sans le modèle 1280 | 48 | 9 | 3 |
| V15, second modèle consulté 17 fois | 49 | 8 | 3 |

Pour reproduire le test, conserver les données hors du dépôt et indiquer les
chemins des paires JPEG exportées, des modèles et du cache privé.

```sh
python scripts/replay-tensors.py "$EXPORT" "$MODELS" "$CACHE"
node scripts/replay-hybrid.mjs "$EXPORT" "$CACHE" --base=3363a897
node scripts/replay-hybrid.mjs "$EXPORT" "$CACHE" --no-detail
node scripts/replay-hybrid.mjs "$EXPORT" "$CACHE"
```
