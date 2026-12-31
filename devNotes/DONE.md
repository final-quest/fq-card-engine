v3.1.0:
Feat :
- PRÉALABLES d'un niveau de classe (`interface/advancement/class-level-gates.js`) : un module de contenu peut faire faire quelque chose à un personnage AVANT qu'une classe n'arrive ou ne monte sur sa fiche. `ClassLevelGates.register(préalable)` — ou `FqCardEngineModule.registerClassLevelGate(préalable)` pour un module qui n'importe pas les fichiers du moteur — inscrit une fonction qui reçoit le personnage, la classe (entrée de compendium quand elle est prise, objet de la fiche quand elle monte) et le niveau de classe visé, et rend de quoi la désinscrire. La montée de niveau (`FqCardEngineModule.levelUp`, macro « Level Up ») passe par tous les préalables, l'un après l'autre et en attendant chacun, une fois la classe choisie et avant l'assistant de dnd5e ; un préalable qui rend false retient le niveau, rien n'est engagé, et les suivants ne sont pas menés ; un préalable qui casse laisse remonter son erreur. `FqCardEngineModule.passClassLevelGates(idActeur, classe, niveau)` est l'entrée des modules qui mènent leur propre assistant d'avancement (la création de groupe de FQ Arcades). Un hook de Foundry ne convenait pas : il n'attend pas ses écouteurs, et un préalable ouvre une fenêtre dont il faut attendre le choix. Le moteur n'a aucun préalable à lui. Les premiers sont les BOOSTERS de deux nouvelles classes de FQ Card Engine Extended (même version), l'Aventurier et l'Arpenteur, héros vierges qui composent leur bibliothèque par boosters : classes, tirage, fenêtre et réglages sont dans ce module-là, qui s'appuie sur les cartes acquises, le vivier et le voile du moteur
- L'Aventurier (`adventurer`) et l'Arpenteur (`wayfarer`) sont déclarés au registre des classes avec leur couleur et leur motif de carte, comme les autres classes d'Extended
- Le voile de sélection sait tenir à l'écran. Avec `columns` (cartes par rangée), `openSelectionVeil` — et `offerLibraryCards` — range TOUTES ses cartes, réduites s'il le faut, au lieu de défiler par rangées de cinq, et la carte survolée grossit pour se lire (classe `fq-card-selection-stage--fitted`, posée seulement quand l'écran tient tout à la taille voulue) ; c'est ainsi qu'un booster se montre. Sans `columns`, le voile ne change pas
- Les jetons des classes qui n'existent que dans FQ Card Engine Extended — Maître d'armes, Gardien, Illusionniste, Guerrier runique, Mage blanc et Sorcière — passent dans ce module (`modules/fq-card-engine-extended/images/classes/`), avec l'image de classe et le jeton de l'Aventurier et de l'Arpenteur. Leurs HÉROS DE DÉPART partent avec : le compendium des héros de départ de ce module ne garde que ceux de ses propres classes — Elementalist, Monk et Trapper —, et Extended livre le sien pour les huit autres ; ils restaient ici en vitrine, sans leur classe. Un module qui lit les héros de départ nomme les deux compendiums (FQ Arcades le fait par défaut). Un personnage ou un jeton fait à partir de l'un des héros déplacés AVANT cette version pointe encore vers l'ancien chemin d'image et perd son image : la rechoisir, ou repasser les héros par un nouvel import
- Cartes ACQUISES : un personnage peut tenir une carte d'autre chose que de ses niveaux de classe — un booster ouvert à la montée de niveau, une récompense. Elle est retenue sur sa fiche (`flags.fq-card-engine.acquiredCards`, la référence `compendium.deck.carte` et le niveau global du moment), entre dans son grimoire et y REVIENT à chaque reconstruction, qui l'effaçait jusqu'ici ; une baisse de niveau ne la retire pas du deck. Acquise avant la naissance du deck de combat, une carte compte parmi ses cartes de départ et dans son plancher, quel que soit son niveau : un personnage dont la classe n'a aucune carte à elle (deck patron vide) ne naît pas les mains vides. L'étape « Cartes » de la montée de niveau les présente avec les cartes débloquées, et marque « Nouveau » celles acquises depuis le dernier niveau pris. Quatre entrées de façade pour les modules qui veulent donner des cartes à leur façon : `FqCardEngineModule.classCardPool(idActeur)` rend les cartes des decks patrons de classe de tous les modules — sans le deck neutre ni les cartes fabriquées en combat — que le personnage n'a pas encore, avec leur niveau et leur classe ; `offerLibraryCards(idActeur, {cards, count, title, cancellable, columns})` les propose dans le voile de sélection et donne pour de bon celles qui sont retenues ; `grantCardsToActor(idActeur, références)` les donne sans rien demander ; `acquiredCardsForActor(idActeur)` relit ce qui est acquis. Le deck de combat n'est jamais touché : sa composition reste au joueur
- `FqCardEngineModule.weaponProfile(arme)` et `FqCardEngineModule.equippedWeaponProfile(acteur, jeton)` : ce qu'une arme donne aux cartes d'arme, pour les modules qui montrent une arme AVANT de la donner (le butin de FQ Arcades) sans refaire les règles du moteur. Le profil porte le jeton que l'arme alimente (`@wpnM` ou `@wpnR`), les dégâts que ce jeton vaudra — repliés comme sur la face d'une carte, « 1d8+1 » — et le modificateur de toucher qu'elle donne à son porteur. L'arme n'a pas besoin d'être équipée, ni même portée : sans porteur, le modificateur vaut null et les dégâts sont ceux de l'arme seule. `equippedWeaponProfile` lit la première arme équipée du jeton sur l'acteur qu'on lui PASSE, tel quel et non par son id, pour qu'un module interroge une copie de travail d'un personnage ; il nomme aussi l'arme. Lecture seule : rien n'est jeté, rien n'est écrit. `WeaponDamage.getWeaponDamageFormula(arme)` et `HitProfile.ofWeapon(arme)` sortent pour cela du chemin « arme équipée », qui les appelle désormais
- Un joueur tient plusieurs personnages à la fois : le moteur ne connaît plus de « personnage de l'utilisateur », toute carte appartient à l'ACTEUR de la main dont elle sort, et chaque main prélève les ressources de SON acteur. Un utilisateur qui tient trois mains les joue tour à tour, chacune payant sur sa propre fiche
- Ajout et retrait de barres de main ouverts à tous, un joueur à plusieurs personnages en tenant une par barre : les boutons + et − affichent une main de plus ou de moins, et la barre retirée est masquée et non détruite — elle garde son acteur et reparaît à son tour de combat
- Chaque barre porte l'identité de son acteur : portrait et nom sur une seule ligne dans l'en-tête, puis ses propres jauges — une barre, un personnage, ses points de vie, son action, son mana et son zèle. Le portrait est hors des jauges, parce qu'il tient à l'identité du personnage et non à ses ressources, et reste donc affiché quand les statistiques sont masquées
- L'ordre des mains suit le combat : l'acteur dont c'est le tour descend tout en bas de la pile, au plus près de ses cartes, et les autres combattants s'empilent au-dessus de lui dans l'ordre du combat, la file se lisant de bas en haut ; un acteur absent du combat reste au-dessus d'eux, dans l'ordre naturel des barres. Un combat qui n'a pas commencé n'a pas de tour courant, et l'ordre naturel vaut alors pour tous
- Le réordonnancement est animé, chaque barre qui change de place étant d'abord replacée là où elle était puis relâchée vers sa nouvelle place (technique FLIP), afin que l'œil suive le mouvement au lieu de le subir ; et rien n'est touché quand l'ordre affiché est déjà le bon, remettre un nœud en place suffisant à interrompre un glisser-déposer de carte en cours
- Curseur « Largeur visible » : il borne la place que la pile de barres prend à l'écran, en part de la place que l'écran lui laisse et non de l'écran entier — à fond de course rien n'est borné et la pile se comporte comme avant. En deçà, les barres plus larges que la fenêtre s'effacent en dégradé sur son bord droit, le masque n'étant posé que si elles débordent réellement
- Le glissement horizontal qui ramène les cartes cachées s'arrête désormais au bord visible et non au bord de l'écran, si bien que le curseur de largeur ne peut jamais rendre une carte définitivement inatteignable
- Le sélecteur de la barre d'outils désigne un personnage et non plus un joueur, et ses avertissements suivent : aucun personnage jouable (il faut posséder un personnage pourvu d'une main FQ), ou ce n'est pas le tour d'un personnage que l'on possède
- `FqCardEngineModule.setHandActors(acteurs)` : donne à l'utilisateur courant une barre de main par acteur, dans l'ordre donné, plafonné à `handMax` ; rend `{bars, dropped}`. L'acteur de chaque barre est retenu avant que le réglage ne crée les barres, qui le relisent en naissant, et une liste vide vaut zéro barre. C'est l'entrée des modules qui composent un groupe (FQ Arcades) : la forme du drapeau d'une barre et le réglage du nombre de barres restent une affaire du moteur, et rien ne s'écrit chez un autre utilisateur
- `FqCardEngineModule.openSpellbookForActor(idActeur)` : ouvre le grimoire d'un personnage DONNÉ, et non du personnage courant comme `openSpellbook` ; rend true si la fenêtre s'est ouverte. Pour les modules qui présentent plusieurs personnages à la fois, et qui n'ont plus à importer la fenêtre du moteur par son chemin
- Un joueur a une barre de main PAR PERSONNAGE qu'il possède, sans rien régler : les barres qui manquent sont créées d'office — à l'ouverture, quand la main d'un personnage vient d'être construite, et dès qu'une fiche lui est confiée (changement de propriété), sans rechargement. Chaque barre sans mémoire adopte le premier de ses personnages qu'aucune autre barre ne tient, y compris une barre en train de naître qui n'a pas encore restauré le sien ; l'adoption n'est pas mémorisée et s'arrange autour d'un choix fait à la main. Le MJ n'est pas concerné : il possède tous les personnages du monde, et ses barres se désignent
- Les barres ne prennent D'OFFICE que les personnages possédés ET membres du GROUPE PRINCIPAL de dnd5e, quand le monde en désigne un : les héros d'une partie passée, que leur joueur possède encore, ne viennent plus d'eux-mêmes sur ses barres. Ils restent jouables — le dialogue de choix d'une barre les propose toujours, et un personnage choisi garde sa barre. Les barres se refont quand le groupe principal change ou que ses membres changent : celle qui n'avait fait qu'adopter son héros prend celui de la nouvelle partie, et il est créé autant de barres qu'il reste de héros du groupe sans barre. Un monde sans groupe principal retient tous les personnages jouables, comme avant
- Sous « Limitation des droits du joueur », le réglage « Nombre de mains » quitte la fenêtre de configuration du joueur : le moteur lui pose déjà une barre par personnage. Les boutons + et − de la barre d'outils lui RESTENT, pour afficher une barre de plus ou de moins, et ses barres en plus ne lui sont jamais retirées

Fix :
- Une attaque d'opportunité ne consomme plus de ressource. dnd5e ne livre pas la même INSTANCE d'activité aux deux bouts de la chaîne : `Activity#use` travaille sur l'activité d'un CLONE de l'objet et c'est ce clone que reçoit `preUseActivity`, alors que le jet qui suit repart de l'activité EMBARQUÉE — une table indexée par l'activité elle-même ne retrouvait donc rien, la sélection de cibles figée retombait silencieusement sur la sélection vivante, et l'attaque redevenait payante
- Les activités sont désormais indexées par UUID, que le clonage conserve et qui distingue deux jetons NON LIÉS d'un même acteur, contrairement à l'identifiant relatif qu'une horde de squelettes partage ; une activité sans UUID retombe sur son identité d'objet. Une entrée se consomme : lue une fois, puis oubliée

Chore :
- La génération de monde aléatoire quitte le module : elle est portée par FQ Arcades, avec ses scripts, son monde de test et ses assets
- Montée en 3.1.0 : la 3.0.3 n'a jamais été publiée et son contenu est porté par cette version
- Version alignée sur le reste de la famille FQ : tous les modules FQ sont publiés ensemble sur le même numéro

v3.0.2:
Feat :
- Monnaie verrouillée sous droits limités : la bourse passe en lecture seule sur la feuille, le gestionnaire de monnaie de dnd5e est retiré, et toute écriture sur system.currency est refusée — « vos droits sont limités : vous ne pouvez pas modifier votre monnaie »
- PV de montée de niveau toujours pris à la moyenne sous droits limités : le jet est retiré et un avancement portant autre chose est refusé, en nommant la classe et le niveau
- Multiclassing ouvert seulement à partir d'un certain niveau, annoncé sur la macro de montée de niveau
- Macro MJ de migration des decks et des bibliothèques depuis les compendiums
- Saison 3 épisodes 1 et 2 : nouveau contenu, et mise à jour des classes Mage Blanc et Élémentaliste

Fix :
- Correction de la limitation des droits : espèce et historique sont filtrés de la construction du personnage, à la création comme à la suppression, et le mode jeu couvre désormais toutes les feuilles d'objet
- Approbation correcte des macros d'effets importées. Une macro de script n'est exécutable par un autre utilisateur que son auteur qu'une fois APPROUVÉE, et Foundry ne tient pour approuvée qu'une macro dont l'auteur ou l'approbateur est un utilisateur EXISTANT du monde — recopier le document du compendium tel quel y laisse un inconnu comme auteur. La copie est donc créée, ou celle déjà présente approuvée, côté MJ via la socket, et le raccourci qui évite cet aller-retour ne vaut que pour une macro présente ET exécutable
- Signe des bonus de formule : un bonus est une ADDITION tant qu'il ne porte pas lui-même son opérateur, le « + » est donc posé devant tout bonus qui n'en commence pas un et non plus seulement devant ceux qui commencent par un chiffre. Un bonus ouvrant sur une fonction (trunc(@con/3), ceil(...), min(...)) ou sur une parenthèse était simplement accolé à la formule, que Foundry refuse de lire, et le soin ou les dégâts avortaient entièrement

Chore :
- Support de la version Foundry 14.371 et DND5E 6.1.2
- Suppression des références à fq-npc-ai

v3.0.1:
Feat :
- Encyclopédie des cartes : toutes les cartes des compendiums de decks, tous modules confondus, en lecture seule, groupées par classe, avec les filtres, la recherche et l'aperçu du grimoire
- Pastille sur les cartes qu'aucune montée de niveau ne débloque (cartes générées, runes)
- Macros joueur pour ouvrir sa bibliothèque et sa feuille de personnage
- Macro MJ pour remettre les decks et les bibliothèques au niveau des compendiums : les bibliothèques sont reconstruites, chaque carte de deck est réalignée sur le patron de même nom sans toucher à la composition du joueur
- Nouveau drapeau d'effet : un bouclier tombe quand les PV temporaires qu'il accorde ont été bus (Plastron magique, Méditation zen)
- Les PV d'un choix s'appliquent après ses effets, pour que le gain s'inscrive au-dessus du maximum nu au lieu d'y être écrêté
- Les avertissements de carte sont doublés d'une notification Foundry : le chat seul est recouvert par le dialogue de jeu, le voile de sélection et la fenêtre de résultat
- Le HUD du jeton se rouvre au clic droit sur les jetons d'autrui, réduit au seul bouton de ciblage
- Colonne « Coût FQ » sur la feuille de PNJ : inventaire, sorts et capacités
- Nouvelle condition de carte : toutes les cibles sont des personnages de joueur ayant une main (cartes qui confient une carte à un allié)

Fix :
- Respect de la règle d'or de l'arrondi au supérieur sur les dégâts : seul arrondi de la chaîne, une fois le cran FQ et les coefficients de traits réunis
- PV de montée de niveau : le champ de saisie libre du flux d'avancement dnd5e passe en lecture seule pour un joueur aux droits limités, et un avancement portant une valeur hors de la plage du dé de vie est annulé
- Reconstruction de la bibliothèque menée par un seul client : celui qui a fait la modification la programme, le MJ l'exécute, et le signal de fin atteint tout le monde
- Une carte qui génère des cartes ne se joue plus automatiquement après avoir été générée
- Une carte générée à plusieurs choix ou à variable X/Y reste en main, et un score de pioche illisible est signalé
- L'encart de cartes proposées ne retient plus la suite de la carte : le résultat et les dégâts s'affichent pendant le choix
- Les cartes générées qui font piocher visent le deck du joueur et redeviennent jouables
- Les compendiums ne sont lus qu'une fois par carte jouée, et non une fois par carte proposée
- Identifiants SVG : les définitions partagées sont montées une seule fois dans la page et chaque rendu suffixe son motif d'illustration, deux cartes de même illustration ne se volent plus leur texture quand un filtre masque l'une d'elles
- Feuille de PNJ : la taille de créature ne s'enregistrait plus
- Niveau de classe plafonné à 12 dans la génération de monde aléatoire

Chore :
- Support de la version Foundry 14.369 et DND5E 6.0.6
- Réglage des volumes audio du MJ ajouté puis retiré : il part dans Eizh Assets
- MAX_CLASS_LEVEL déplacé dans classes.js pour être lisible par les scripts Node hors Foundry
- Mise à jour des mondes de test

v3.0.0:
Feat :
- Ajout des dégâts de l'arme équipée aux cartes concernées
- Option pour bypassé les modales d'attaque et de dégâts (pas de classe d'armure)
- Ajout d'une macro raccourci pour lancer les dégâts de l'arme du combattant courant
- Quand le deck est vidé, la défausse est repioché
- Simplifier les formules à l'affichage sur les cartes + tooltips
- Suppression du "JSON Après utilisation" -> Remplacer par les cartes générées
- Génère des cartes dans la main avec un choix possible proposé au joueur
- Possibilité de supprimer des cartes générés dans la défausse
- Possibilité de dupliquer des cartes de la main.
- Pouvoir récupérer une carte de la défausse dans la main (toutes ou une liste donnée)
- Pouvoir récupérer une carte du deck dans la main (toutes ou une liste donnée)
- Cartes éphémères : jouer la carte la détruit définitivement.
- Creation des classes et token du Guerrier Runique et du Maître d'Armes
- Premières cartes du Guerrier Runique et du Maître d'Armes (En cours...)
- Ajout d'un score de bonus pour tout type de carte
- Pris en compte de rwak et mwark dans les jets de dégâts sans attaque
- Affichage d'une surbrillance aux réactifs lorsque ceux-ci sont utilisables
- Ciblage de zone (cercle/cône/rectangle/ligne) : pose d'une zone sur le canvas depuis la dialog-play, les tokens couverts deviennent les cibles
- Ciblage de tous les adjacents
- Ciblage de tous les alliés, ciblage de tous les ennemis
- Gestion des fx pour les zones
- Macro et hud pour utiliser la première arme à distance équipée
- Les chat messages mettent plus l'accent sur le résultat final
- Implémentation des Attaques d'Opportunités (AO) avec la première arme équipée et dégâts automatique
- Macro pour faire fin du tour
- Effets Rationalisé (Terre, Air, Feu, Malédiction, Poison...etc) + Conditions dnd5e
- Les cartes de base deviennent "innés" et peuvent être supprimer
- La fatigue fais des dégâts à chaque fois que l'on repioche sa défausse dans son deck. -> le guerrier runique a une carte pour se proteger de la fatigue
- Rework design du SpellBook
- Les cartes neutres deviennent communes et sont automatiquement rajouté dans les spellbooks aux bons niveaux
- Permet de poser des minions dans une zone plutôt que sur une case adjacente
- Nb max de familier par type et buff pour les familier
- Ajout de la distance d'une cible dans la dialog-play et dans le ciblage
- Carte "Auto" jouée tous les tours (Auras de mage blanc)
- Les cartes réactifs peuvent être "préparé" pendant son tour
- Option: Lancer les dé automatiquement de death saving throw et supprime les tokens mort
- Refonte totale de tous les decks de toutes les classes jusqu'au niveau 10 (ou 12) (en cours...)
- Nouvelle Fenêtre de résultat de sort/cartes  (en cours...)
- Gérer la classe d'Armure Dnd5e (modif de la réalité : demi-dégâts)  (en cours...)
- Gérer les dés de sauvegarde  (en cours...)
- Géré les resistances, les immunités et les absorptions.(en cours...)
- Cartes de niveau 1 de la classe principale définit le nombre de carte minimum pour un deck
- Cartes peuvent créer des tiles avec des walls (Mur de givre)
- Restriction des droits au minium (drag and drop de cartes, édition d'items, récupération depuis un compendium)
- Ajout des coûts FQ sur les items et les spells
- Ne plus faire de score de défausse mais UI pour défausser des cartes

Fix :
- Correction du bouton OpenDeck dans la main du joueur
- Carte triée par niveau puis par nom dans les decks , le bouton cassé est supprimé
- Limitation des droits des joueurs n'enlève plus le ciblage et le choix du mouvement sur les tokens
- Les coordonnées d'un token dans le moteur sont simplifié à la case qui contient le centre du token
- Le scintillement des dégâts rend des fois le token invisible
- Le clignotement de dégâts n'écrit plus l'opacité sur le document du token

Chore :
- Support de la version 14.366, 14.367, 14.368 et DND5E 6.0.x
- Supprimer les visuals et ne plus utiliser que J2BA

v2.0.2:
Feat :
- Animation de pioche de carte
- Affichage de la carte au clic dans les decks/bibliotheques
- Message de chat consolidé (choix + résultats) + clic → carte SVG
- Choix des cartes localisé et traduit en français
- Affichage des resources spécifiques (critique, défausse, ...etc ) dans la main ou la dialog play
- Ciblage possible depuis la dialog-play et erreur de ciblage remonté avant de jouer la carte
- Implémentation de la dissipation d'effet
- Erreur de valeur X et Y (dépassements) bloquant avant de jouer la carte sur dialog-play

Fix :
- Correction affichage dos de carte dans la dialog-play
- Correction macro create deck utilise le owner fq
- Affichage des FX après les lancer de dés
- Correction aura frost
- Macro GM "create all decks" arrête d'ouvrir tous les decks
- Pas d'animation a la pioche des cartes de base
- Si applyEffectsFormulas.formula vaut 1, ne pas appliquer le roll et tout de suite valider
- Dialog-play doit se fermer si on ouvre une autre dialog-play (problème avec ciblage)
- On consomme les ressources FQ au bon moment quand on lance les dégâts de l'arme
- Plus d'affichage de 'S' dans les bulles ( temporaire ? )
- Correction de plusieurs cartes : Frappe Solaire, Attaque en cercle, Secret Weapons, Malédiction, Magie des Elements, Tornade, Fracture Terrestre
- Font size des bulles variables
- Correction de l'expiration des effets.
- Affichage des malus/bonus temporaire ou forcé à être visible

- Chore :
- Redécoupage et suppression du code mort CSS
- Refacto architecture et todo techniques en suspens
- Variabiliser toutes les couleurs dans le css
- Ajout de la recommandation du module "FQ Restrain movement"
- Suppression code mort, dépendance inutiles, passe de simplification et de factorisation

v2.0.1:
Feat :
- Illustration de carte pas défaut et Logo FQ pour la mise en pause
- Génération des decks à la volée suivant les cartes correspondant aux classes et niveaux (1/2 du nombre max par défaut) et plus à partir de deck générés
- Ajout une fleche raccourci pour passer une carte du spellbook vers le deck + grisage des cartes déjà distribué dans le deck
- Support Dice So Nice: Jets de dés simultanés

Chore :
- Couverture des tests unitaires >50% et >80% pour les méthodes utils
- Tests de Non-Regression sur toutes les cartes du jeu
- Documentations complètes des méthodes
- Fin recommandation card viewer
- Mise à jour et figer les versions de dépendances du package.json

Fix :
- Correction traduction fr.json et en.json
- Correction mauvais controle des variables Y
- Correction des modificateurs d'attributs traduit en français à tord (@for -> @str)
- Enlever l'ajout de main dans le container si les droits des joueurs sont limités
- Correction, pour les cartes, du breaking change v13 -> v14 pour la structure de EffectChangeData
- Correction du double comptage des dégâts quand les PV temporaires absorbent tout
- Empêcher le crash si l'évaluation du xyvalue rate et renvoie 0 plutôt

v2.0.0:

Feat :
- Refonte de l'UI de la main d'un joueur
- Ajout des ressources FQ sur la main du joueur
- Refonte de l'UI de la dialog pour jouer une carte
- Ajout des ressources FQ et des cibles dans la dialog pour jouer une carte
- Afficher les ressources FQ Directement dans la play dialog et dans la hand-container
- Les cartes sont générés dynamiquement avec le formulaire des cartes FQ via un SVG
- Les cartes ont une classe définie qui change la texture
- Localisation (FR et EN) de toutes les cartes
- Refonte des illustrations de toutes les cartes à jouer
- Nouvelles gestions FX (avec JB2A) et sons originaux (plusieurs sons par type de dégâts)
- Un sort passif ne peut être joué qu'une fois par tour
- Un sort de base ne reste pas forcément en main -> Couplé avec replayable
- Macro GM pour générer un deck avec toutes les cartes

Chore :
- Montée de version 14.365
- Refacto des templates et objets FQ raccordé aux object DND5E (Feuilles de personnage) et Foundry (carte et decks)
- Refacto des classes et méthodes statiques pour ne garder que le strict nécessaire
- Macro pour générer un deck avec toutes les cartes
- Migration Vitest

Fix :
- Correction création d'un deck unique par joueur avec les cartes de ses classes
- Correction invocation des minions
- Corrections de plusieurs cartes : 'Fouet Enchanté', 'Jet de Roche', 'Sortilège d'ombre'

v1.1.1:
Chore :

- Montée de version 13.350
  Fix :
- Les joueurs ne peuvent plus jouer leurs armes hors de leur tour
- Si xvalue ou yvalue est positionné sur currentDrop, on le vide pour le personnage
- Ne plus utiliser game.actors.get pour éviter la décorélation, utiliser que les ids de token pour les targets
- Correction de la Charge: ne fonctionne pas .from() is deprecated, please use .copySprite() + utilise les targets du
  GM
- Rajout de messages des effets manquants pour Guardian et Elementalist
- Correction Open/Create Deck Macros
- Fix cartes de base dans les decks générés

v1.1:

- Gestion des avancements des classes même en multiclassing
- Rajouter des armes aux starters heroes
- Tests Passe 1
- Implémentation des cartes 6/7/base
- Gérer le module Card Viewer pour qu'il ne s'affiche au joueur que lorsqu'il pioche -> Preset les options à l'init?
- Exposition des constantes à la racine de FqCardEngineModule
- Supprimer le repertoire d'assets et le gérer directement dans le module pour tout ce qui est sorts de base
- Gérer plusieurs sons pour chaque type de dégâts libre de droit
- Correction bug des passifs et carte rejouable qui traine depuis longtemps
- Gestion de modules optionnels pour les effets spéciaux (Sequencer, j2ba, DAE, Card Viewer)
- Correction des familiers pour utiliser leurs attaques
- Ne plus commiter les cartes générées
- Refacto : ne plus utiliser le script python pour générer les cartes
- Gérer l'invulnérabilité
- Implémenter des cartes utilisables hors des combats et qui ne se défausse jamais (1/2 par classe + les communs,
  les communs apparaissent avec un niveau d'attributs)
- Implémentation de deux nouvelles classes : Gardien et Sorcière
- Créer un sort passif qui sacrifie des squelettes, et gérer une bar spécial pour les squelettes ?
- Gérer du ciblage spécial : Skeletons
- Droits joueurs limités
- Afficher le nombre max et les niveaux des cartes dans les decks
- tagué les cartes et le nombre max
- Ne pas pouvoir modifier ou ajouter des cartes dans son deck pour les joueurs
- Empêcher le drag and drop autre que d'un deck vers une bibliothèque
- Empêcher une carte d'une bibliothèque d'aller ailleurs que dans le deck
- Quand une carte va d'une bibliothèque à un deck, en créer une nouvelle à la place (sauf si on dépasse le nombre
  max)
- Créer une bibliothèque à partir du pattern et non pas du niveau 5.
- Empêcher les joueurs de modifier des cartes d'un deck ou d'une bibliothèque (et de supprimer)
- Automatiser la montée de niveau jusqu'au niveau 5 (utiliser la macro )
- Gestion d'animations spéciales pour certaines cartes.
- CurrentDrop utilisable hors combat sans drop de card
- Formulaire de création de carte plutôt qu'une string transformé en JSON

[//]: # (TODO)
v1.0:

- Protéger l'utilisation de carte si pas de token contrôlé par le joueur
- Support v12

# Réalisations :
## Saison 1:
- Score de défausse de carte à utiliser. réinitialiser à chaque round.
- Ajouter d'autres consommations dans les sorts passifs de Foundry (comme la défausse)
- Notamment pour les cartes qu'il faut uniquement révélé (cf White-Mage) -> Ne pas défausser la carte mais appliquer les
  effets
- Portée gérée cartes + sorts passifs
- Permettre d'appliquer un effet directement au joueur
- Permettre d'appliquer un effet directement à la cible d'un joueur
- Gestion de la fatigue et des repos
- Permettre de lancer des effets depuis les cartes
- Permettre de lancer des macros depuis les objets
- Implémentation de tous les objets D&D pour les butins
- Déplacement limité par tour (sauf familiers)

## Saison 2:

- Ajout de messages dans le chat pour les repos
- Les repos rendent l'intégralité des points de vie max + temporaires max
- Les items ne donnent plus de points de vie max, mais des points de vie temporaires max
- La duplication de carte force la nouvelle carte à avoir comme origine le deck en duquel on a dupliqué
- Tous les effets des cartes se réinitialisent à la fin du combat
- Gestion des cartes passives ou réutilisables + cout différent quand elles sont utilisés une première fois
- Gérer le fait qu'une carte passive ne peut être jouée qu'une fois par tour
- Définition des sorts D&D accessibles pour toutes les classes
- Possibilité d'implémenter du code spécifique dans une carte
- Gestion des bonus de dégâts/heal globaux
- Gérer les conditions spéciales pour lancer les sorts, macro intégré au Json? (la cible est maudite, à un effet de
  brulure ...etx)
- Gérer les DOTS et HOTS en début de tour --> Réécriture de l'élémentaliste
- Version simplifiée des personnages jusqu'au niveau 5
- Cartes communes du niveau 6
- Les cartes peuvent chacune avoir du code spécifique et des contraintes spécifiques.
- Création dynamique des familiers et serviteurs
- La plupart des conditions particulières des cartes sont vérifié (sauf La cible qui a subi des dégâts )
- 5 Classes implémentées jusqu'au niveau 5
- Ajout des bruitages suivant le type de dégâts
- Dégâts typés (feu, froid, acid...etc)
- Pioche aléatoire corrigée
- Découpage et rajout de musique suivant les régions
- 5 Sorts de bases pour tous les personnages: Dégainer, Rengainer, Courir, Bousculer ou Maîtriser (Macros)


v0.1:

- Support v9
