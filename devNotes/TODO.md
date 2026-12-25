## V3.x
### Fix Prioritaire
- QUand la main dépasse la taille de l'écran , problème d'naimation suivnat la taille de l'écran

### Fix mineure
- La main ne parait pas entière des fois, besoin de refraichir??? si piocher avant connexion??? --> VOIR SI CA REVIENT SINON FIX MINEUR
- Si ça devient génant, pour les choix de l'effet de la carte, mettre null de base et empecher de cliquer sur jouer si pas choisi ( comme X et Y)

### Versions prévues
#### 3.1.x
- Sons provisoires : les cinq sons d'interface (jouer, piocher, sacrifier, préparer, refus) et l'accent du coup critique empruntent tous `necrotic/1.mp3`. Leur donner leur fichier définitif, une ligne par son dans `src/domain/system/fx/soundEffectData.js`
- Utiliser la portée des armes pour certaines cartes?
- Rajouter des règles d'architectures
- Déplacer la tooltip de distance entre les cibles + Attaques dd'opportunités dans le fq-enhanced-combat
- Valeurs sentinelles, la suite : les états d'immunité portés par des EFFETS (`999999` de points de vie, `-999999` de
  bonus de dégâts sur Dissimulation, Garde absolue, Immatérialité, Bouclier Divin, Canalisation Des Ombres) sont encore
  de grands nombres. Les champs de carte, eux, ont leurs vrais flags (`noCrit`, `sureCrit`, `unavoidable`, `infini`).
- Faire un générateur pour créer son propre start heroes? stats de base?
- Sort qui touche tous les alliés du canvas? tous les ennemis de canvas? (AURA)
- faire bouger tornade effet magique
- Quand fin du combat, supprimer le dossier temporaire d'acteur et supprimer les tokens (vérifier que c'est pas déjà fait)
- MINOR--> RELEASE
## Backlog
### Chore:
- Migration Eizh complète avec les niveaux

### Feat:
- Gérer un forçage pour MJ des cartes si jamais il y a un problème d'implémentation dans la partie
- Règles sur les repos possible:
  - Après un repos long, la constitution ajoute X points de vie temporaire (X = (niveau * bonus de constitution)) ? (A
  tester)
  - La constitution doit augmenter la récupération des points de vie directement à la fin d’un combat (niveau +
  constitution) ou pendant un repos court (niveau + 1d(2* constitution))
- Plusieurs attaques d'opportunités?
