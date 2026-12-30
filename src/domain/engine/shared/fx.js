import TargetingPredicates from "./targeting-predicates.js";
import ActivityMemo from "./activity-memo.js";
import {socket} from "../../../hook/integration/socketlib.hook.js";
import {visualEffectData} from "../../system/fx/visualEffectData.js";
import {SOUND_PATH, soundEffectData} from "../../system/fx/soundEffectData.js";
import PackUtils from "../../../core/utils/pack.utils.js";
import ObjectUtils from "../../../core/utils/object.utils.js";
import StringUtils from "../../../core/utils/string.utils.js";
import CardBound from "../../system/cards/card-bound.js";

/**
 * Utilitaires d'effets audiovisuels lors du jeu des cartes, s'appuyant sur le
 * module Sequencer et les macros avancées. Gère la sélection des fichiers vidéo
 * (dégâts, soin, buff, esquive, critique) et sonores, et la construction des
 * séquences visuelles vers soi, vers les cibles ou à l'emplacement d'une zone.
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class Fx {

    static SOUND_PATH = SOUND_PATH;

    /**
     * Identifiant du module qui fournit les effets visuels : la bibliothèque JB2A
     * n'est pas redistribuée ici, elle est installée par le joueur. Sans elle,
     * aucun fichier vidéo n'est jouable et les cartes se limitent au son et au
     * clignotement de dégâts.
     */
    static JB2A_MODULE_ID = "JB2A_DnD5e";

    /**
     * Opacité basse du clignotement de dégâts : le token est fortement estompé mais
     * jamais totalement invisible, pour qu'un battement interrompu ne puisse pas
     * le faire disparaître de la scène.
     */
    static BLINK_MIN_OPACITY = 0.15;

    /** Durée (ms) du retour à l'opacité pleine d'un battement de clignotement. */
    static BLINK_STEP_DURATION = 200;

    /** Pas (ms) entre deux images du fondu d'un battement. */
    static BLINK_FRAME_DURATION = 25;

    /** Volume du son d'une carte. */
    static CARD_VOLUME = 0.5;
    /**
     * L'accent d'un coup CRITIQUE se joue par-dessus le son de la carte, un
     * peu en retrait : il le souligne, il ne le couvre pas.
     */
    static CRITICAL_VOLUME = 0.4;

    /**
     * L'habillage d'un tic — dégâts ou soins par tour — est plus discret que
     * celui d'une carte, parce qu'il revient à chaque tour : son plus bas,
     * visuel à l'échelle du jeton qui le porte, clignotement court.
     */
    static TICK_VOLUME = 0.3;

    /** Taille du visuel d'un tic, en multiple de celle du jeton. */
    static TICK_SCALE = 1.5;

    /** Nombre de battements du clignotement d'un tic de dégâts. */
    static TICK_BLINKS = 3;

    /**
     * L'habillage d'une CHUTE — un PNJ ou un sbire tombé à 0 point de vie —
     * reste à l'échelle du jeton qui tombe, et son plus bas qu'une carte : il
     * s'ajoute au coup qui l'a provoqué, il ne doit pas le couvrir.
     */
    static DEFEAT_VOLUME = 0.3;

    /** Taille du visuel d'une chute, en multiple de celle du jeton. */
    static DEFEAT_SCALE = 1.5;

    /**
     * Dossier de sons d'une chute, selon qui tombe : le souffle de l'esquive
     * pour le sbire qui se dissipe, un son nécrotique pour le PNJ qui s'effondre.
     */
    static DEFEAT_SOUNDS = {minion: "evasion", npc: "necrotic"};

    /**
     * Délai (ms) avant qu'un jeton qui tombe ne commence à s'effacer : le temps
     * de voir le coup porter — son impact, un battement de clignotement.
     */
    static VANISH_DELAY = 400;

    /** Durée (ms) du fondu qui efface un jeton qui tombe. */
    static VANISH_DURATION = 800;

    /**
     * Durée (ms) pendant laquelle un jeton effacé est tenu invisible, dans
     * l'attente de sa suppression. Au-delà, il retrouve son opacité : un jeton
     * que personne n'a finalement supprimé ne doit pas rester invisible.
     */
    static VANISH_HOLD = 5000;

    /**
     * Les jetons du canvas en train de s'effacer. Tant qu'un jeton y figure,
     * son opacité n'appartient qu'à son fondu : le clignotement de dégâts du
     * coup fatal, qui bat encore, ne doit ni la faire remonter ni la restaurer.
     * @type {WeakSet<object>}
     */
    static #vanishing = new WeakSet();

    /**
     * Tracés d'effet figés à l'USAGE d'une activité, indexés par activité. Un
     * module qui prend le ciblage d'une activité à sa charge
     * (`TargetingPredicates.AIM_ACTIVITY_HOOK`) peut dire où son effet se
     * trace : sans cela, il part du lanceur vers chaque cible, ce qui est faux
     * pour une ligne qu'un miroir renvoie. Le tracé voyage avec l'activité
     * jusqu'à sa résolution, comme ses cibles et pour la même raison
     * (`TargetingPredicates#targetsByActivity`).
     *
     * @type {ActivityMemo}
     */
    static #traceByActivity = new ActivityMemo();

    /**
     * Fige le tracé de l'effet d'une activité dont l'usage vient d'être
     * approuvé — ou l'efface, quand il n'y en a pas de jouable : un tracé
     * resté d'un usage précédent ne doit pas servir à celui-ci.
     *
     * Un tracé est une liste de segments, en pixels de scène, joués chacun du
     * départ vers l'arrivée : `{segments: [{x, y, endX, endY, delay}], file}`.
     * `delay` (millisecondes) retarde un segment — le trait qu'un miroir
     * renvoie part après celui qui l'a touché. `file` est le visuel à étirer
     * sur chaque segment, chemin de fichier ou clé de la base Sequencer ;
     * absent, c'est le visuel à distance du type de dégâts.
     *
     * @param {object}  activity - L'activité dnd5e dont l'usage vient d'être approuvé.
     * @param {?object} [trace]  - Le tracé, ou rien.
     *
     * @returns {void}
     */
    static rememberTraceFor(activity, trace = null) {
        Fx.#traceByActivity.remember(activity, Fx._traceSegments(trace).length ? trace : null);
    }

    /**
     * Rend le tracé figé pour l'activité donnée, et l'oublie aussitôt : un tracé
     * ne sert qu'une résolution.
     *
     * @param {object} activity - L'activité dnd5e en cours de résolution.
     *
     * @returns {?object} Le tracé figé, ou `null` s'il n'y en a pas.
     */
    static consumeTraceFor(activity) {
        return Fx.#traceByActivity.consume(activity);
    }

    /**
     * Les segments jouables d'un tracé : ceux dont les deux bouts sont des
     * points lisibles et distincts. Le tracé vient d'un autre module ; ce qui
     * ne se lit pas est écarté plutôt que confié à Sequencer.
     *
     * @param {?object} trace - Le tracé (voir {@link Fx.rememberTraceFor}).
     *
     * @returns {object[]} Les segments à jouer, dans l'ordre donné.
     */
    static _traceSegments(trace) {
        const segments = Array.isArray(trace?.segments) ? trace.segments : [];
        return segments.filter(segment => [segment?.x, segment?.y, segment?.endX, segment?.endY].every(Number.isFinite)
            && (segment.x !== segment.endX || segment.y !== segment.endY));
    }

    /**
     * True si la bibliothèque JB2A est installée et active dans le monde.
     *
     * @returns {boolean}
     */
    static isJb2aAvailable() {
        return !!game.modules.get(Fx.JB2A_MODULE_ID)?.active;
    }

    /**
     * True si le chemin désigne un asset JB2A, qu'il s'agisse d'un chemin de
     * fichier (`modules/JB2A_DnD5e/…`) ou d'une clé de la base Sequencer que le
     * module publie (`jb2a.…`), sous n'importe quelle casse.
     *
     * @param {string} path - Le chemin ou la clé à tester.
     *
     * @returns {boolean}
     */
    static _isJb2aAsset(path) {
        return typeof path === "string" && path.toLowerCase().includes("jb2a");
    }

    /**
     * Filtre un fichier d'effet selon la présence de JB2A : le chemin est renvoyé
     * tel quel s'il est jouable, et `null` si c'est un asset JB2A alors que le
     * module est absent. Les appelants qui reçoivent `null` doivent simplement se
     * passer de visuel — le son et le clignotement, eux, restent joués.
     *
     * @param {string} path - Le chemin du fichier d'effet.
     *
     * @returns {string|null} Le chemin jouable, ou null.
     */
    static _availableFile(path) {
        return Fx._isJb2aAsset(path) && !Fx.isJb2aAvailable() ? null : path;
    }

    /**
     * Importe une macro depuis le compendium `macros-sequencer` si le monde n'en
     * porte pas déjà une copie EXÉCUTABLE. Le nom de la macro est le premier mot
     * de la chaîne.
     *
     * La création est confiée au MJ, jamais au joueur dont la carte pose
     * l'effet, pour deux raisons qui se cumulent : l'exécution d'une macro
     * demande le droit `LIMITED` sur le document, que son auteur n'obtient pas
     * du seul fait de l'avoir écrite, et une macro de script écrite par un
     * joueur attend l'accord du MJ avant qu'un autre utilisateur puisse
     * l'exécuter. Or c'est le client du MJ actif — et lui seul — qui rejoue les
     * `macro.execute` à chaque tour (le `macroRepeat` de DAE, dont vit le
     * poison). Importée côté joueur, la macro ne serait donc jamais exécutée.
     *
     * Le raccourci qui évite l'aller-retour vers le MJ ne vaut donc que pour une
     * macro APPROUVÉE : une copie présente mais inexécutable doit repasser par
     * lui, seul à pouvoir l'approuver.
     *
     * @param {string} executeMacro - La commande d'exécution dont le premier mot est le nom de la macro.
     *
     * @returns {Promise<void>}
     */
    static async importMacroFromCompendium(executeMacro) {
        const macroName = executeMacro.split(" ")[0];
        if (game.macros.getName(macroName)?.isApproved) {
            return;
        }
        if (game.user?.isGM || !socket) {
            await Fx.createMacroFromCompendium(macroName);
            return;
        }
        await socket.executeAsGM("createMacroFromCompendium", macroName);
    }

    /**
     * Crée dans le monde la macro de compendium portant ce nom, ou approuve la
     * copie qui s'y trouve déjà. Exécutée côté MJ via socket (cf.
     * {@link Fx.importMacroFromCompendium}).
     *
     * Une macro de script n'est exécutable par un autre utilisateur que son
     * auteur qu'une fois APPROUVÉE, et Foundry ne tient pour approuvée qu'une
     * macro dont l'auteur ou l'approbateur est un utilisateur EXISTANT du monde.
     * Recopier le document du compendium tel quel y laisse l'identifiant de
     * l'auteur d'origine, étranger au monde : la copie est alors inexécutable
     * par tous, MJ compris. `fromCompendium` fait de l'importateur — le MJ —
     * l'auteur de la copie, ce qui l'approuve du même coup, et écarte au passage
     * l'identifiant de la source (le réclamer est refusé dès que le monde porte
     * déjà ce document). La macro du monde reste donc reliée à sa source par son
     * NOM, seule clé que lit l'appelant.
     *
     * Une copie déjà présente et inexécutable est approuvée ici, à la condition
     * que son code soit resté celui du compendium : une macro retouchée dans le
     * monde n'est approuvée que par le MJ lui-même, en connaissance de cause.
     *
     * Le test de présence est refait ici : la macro peut très bien avoir été
     * importée entre le test du joueur et l'arrivée de sa demande, deux cartes
     * posant le même effet dans le même tour suffisant à le provoquer.
     *
     * @param {string} macroName - Le nom de la macro à importer.
     *
     * @returns {Promise<void>}
     */
    static async createMacroFromCompendium(macroName) {
        const existing = game.macros.getName(macroName);
        if (existing?.isApproved) {
            return;
        }
        const compendium = await PackUtils.documentsFrom(Fx.MACRO_PACK);
        const source = compendium.find(macro => macro.name === macroName);
        if (!source) {
            return;
        }
        if (existing) {
            if (existing.command === source.command) {
                await existing.update({approver: game.user.id});
            }
            return;
        }
        await Macro.create(Fx.#withFingerprint(game.macros.fromCompendium(source), source.command));
    }

    /**
     * Le compendium des macros d'effet, que chaque module de contenu peut
     * fournir sous ce même nom (cf. {@link PackUtils}).
     *
     * @type {string}
     */
    static MACRO_PACK = "macros-sequencer";

    /**
     * L'espace des flags d'une macro du monde où le moteur écrit.
     *
     * @type {string}
     */
    static FLAG_SCOPE = "fq-card-engine";

    /**
     * Le flag d'une copie du monde qui retient l'empreinte du code reçu du
     * compendium, à l'import puis à chaque rafraîchissement.
     *
     * @type {string}
     */
    static MACRO_FINGERPRINT_FLAG = "sourceFingerprint";

    /**
     * Remet à jour les macros d'effet du monde que leur compendium a dépassées.
     *
     * Une macro d'effet est importée une fois, puis c'est sa copie du monde
     * que DAE lance, retrouvée par son NOM. Une correction livrée dans le
     * compendium n'atteignait donc jamais un monde qui avait déjà importé la
     * macro : l'ancienne restait en service, sans un mot.
     *
     * Une copie dont le code diffère de celui du compendium est réécrite, à la
     * condition de n'avoir pas été retouchée dans le monde (cf.
     * {@link Fx.#isPristine}). Une copie retouchée n'est jamais écrasée : le
     * MJ en est averti, à lui de la supprimer pour reprendre celle du moteur.
     *
     * Menée par le MJ actif seul : il a le droit d'écrire toutes les macros,
     * et deux clients ne réécrivent pas la même.
     *
     * Quand deux modules livrent une macro du même nom, celle du moteur fait
     * foi, comme à l'import : sans quoi chaque démarrage réécrirait la copie
     * avec l'une, puis avec l'autre.
     *
     * @returns {Promise<void>}
     */
    static async refreshImportedMacros() {
        if (!game.users?.activeGM || game.users.activeGM.id !== game.userId) {
            return;
        }
        const documents = await PackUtils.documentsFrom(Fx.MACRO_PACK);
        const sources = documents.filter((source, index) =>
            documents.findIndex(other => other.name === source.name) === index);
        const outdated = [];
        for (const source of sources) {
            const copies = game.macros.filter(macro => macro.name === source.name && macro.command !== source.command);
            for (const copy of copies) {
                if (Fx.#isPristine(copy, source)) {
                    await copy.update(Fx.#withFingerprint({command: source.command}, source.command));
                } else {
                    outdated.push(copy.name);
                }
            }
        }
        if (outdated.length) {
            ui.notifications.warn(game.i18n.format("FQCARDENGINE.WarningMsgEffectMacroOutdated",
                {names: [...new Set(outdated)].join(", ")}));
        }
    }

    /**
     * La copie est-elle restée telle que le moteur l'a écrite ?
     *
     * Son empreinte le dit : celle du code reçu du compendium, comparée à
     * celle du code qu'elle porte aujourd'hui. Une copie importée avant que
     * l'empreinte existe n'en a pas : elle est tenue pour intacte si elle vient
     * de CE document de compendium et n'a jamais été modifiée depuis sa
     * création. Tout le reste — une macro du même nom écrite par le MJ, une
     * copie réapprouvée ou éditée — est tenu pour retouché.
     *
     * @param {object} copy   - La macro du monde.
     * @param {object} source - La macro du compendium qui porte son nom.
     *
     * @returns {boolean} True pour une copie que le moteur peut réécrire.
     */
    static #isPristine(copy, source) {
        const fingerprint = copy.flags?.[Fx.FLAG_SCOPE]?.[Fx.MACRO_FINGERPRINT_FLAG];
        if (fingerprint) {
            return fingerprint === StringUtils.fingerprint(copy.command);
        }
        const stats = copy._stats ?? {};
        return stats.compendiumSource === source.uuid
            && stats.createdTime != null && stats.createdTime === stats.modifiedTime;
    }

    /**
     * Ajoute à des données de macro l'empreinte du code reçu du compendium.
     *
     * @param {object} data    - Les données à créer ou à écrire.
     * @param {string} command - Le code du compendium.
     *
     * @returns {object} Les données, avec leur empreinte.
     */
    static #withFingerprint(data, command) {
        const scope = Fx.FLAG_SCOPE;
        return {
            ...data,
            flags: {
                ...data.flags,
                [scope]: {...data.flags?.[scope], [Fx.MACRO_FINGERPRINT_FLAG]: StringUtils.fingerprint(command)}
            }
        };
    }

    /**
     * Point d'entrée de la restitution audiovisuelle d'un effet de carte : joue
     * les effets Sequencer (si le module est actif), le son associé et, quand
     * l'un des résultats est un coup critique, son accent par-dessus — un seul,
     * quel que soit le nombre de cibles touchées en critique.
     *
     * À défaut de cibles imposées, elles sont résolues par
     * `TargetingPredicates.resolveTargets`, la même résolution que celle des dégâts
     * et du log. Un appelant qui les a figées plus tôt DOIT les passer : la
     * résolution d'une carte attend la fin de l'animation du résultat avant de
     * jouer ses FX, et relire la sélection à cet instant, c'est lire ce qu'elle est
     * devenue pendant ces quelques secondes — pas ce que la carte a frappé.
     *
     * @param {object}   cardContent - Le contenu (choix) de la carte jouée.
     * @param {object[]} resultArray - Les résultats de l'effet (dégâts, critiques, esquives…).
     * @param {object}   myToken     - Le token source (le lanceur).
     * @param {string}   typeEffect  - Le type d'effet/dégâts (fire, cold…) pilotant le visuel/son.
     * @param {object[]} [targets]   - Les cibles figées, à défaut résolues à l'appel.
     *
     * @returns {Promise<void>}
     */
    static async handleSpecialEffect(cardContent, resultArray, myToken, typeEffect,
        targets = TargetingPredicates.resolveTargets(cardContent, myToken?.actor)) {
        const soundPath = await Fx.getSoundEffectPath(cardContent.damage, cardContent.heal, cardContent.sound, typeEffect);

        if (game.modules.get("sequencer")?.active) {
            Fx._handleSequencerEffects(cardContent, myToken, targets, resultArray, typeEffect);
        }

        const critical = Array.from(resultArray ?? []).some(result => result?.critical);
        if (soundPath || critical) {
            setTimeout(_ => {
                if (soundPath) {
                    Fx._playAudioOnly(soundPath);
                }
                if (critical) {
                    Fx._playAudioOnly(SOUND_PATH + soundEffectData.critical, Fx.CRITICAL_VOLUME);
                }
            }, 200);
        }
    }

    /**
     * Restitution audiovisuelle d'un TIC — dégâts ou soins par tour : ce que
     * le porteur vient de perdre ou de regagner au début de son tour, sans
     * que personne n'ait joué de carte. Un visuel sur son jeton, le son de
     * l'élément, et un clignotement quand il encaisse.
     *
     * Jouée par le client qui applique le tic et vue de tous : Sequencer et le
     * son se diffusent d'eux-mêmes, le clignotement passe par socketlib. Le
     * visuel demande que ce client AFFICHE la scène du jeton — Sequencer
     * rattache un effet à la scène que regarde celui qui le lance ; le son et
     * le clignotement, eux, partent toujours.
     *
     * Un jeton CACHÉ aux joueurs n'a aucun habillage : une animation à sa place
     * ou un son sans source visible trahiraient sa présence.
     *
     * Ne lève jamais : un tic n'attend pas son habillage, et une animation qui
     * échoue ne doit pas interrompre le changement de tour.
     *
     * @param {?object} token     - Le jeton du porteur (document ou placeable).
     * @param {object}  [options] - Les options.
     * @param {?string} [options.element] - L'élément dominant des dégâts ; aucun ou inconnu : habillage par défaut.
     * @param {boolean} [options.heal]    - True pour un soin par tour.
     *
     * @returns {Promise<void>}
     */
    static async playTick(token, {element = null, heal = false} = {}) {
        try {
            if ((token?.document ?? token)?.hidden) {
                return;
            }
            const kind = Fx.#tickKind(element);
            const file = Fx._availableFile(heal ? visualEffectData.generics.other.heal : Fx.tickEffectFile(kind));
            const placeable = token?.document ? token : token?.object;
            if (file && placeable && game.modules.get("sequencer")?.active) {
                new Sequence().effect().file(file).atLocation(placeable).scaleToObject(Fx.TICK_SCALE).play();
            }
            if (!heal) {
                Fx.broadcastBlink(token, 100, Fx.TICK_BLINKS);
            }
            const sound = await ObjectUtils.getRandomFileFromFolder(Fx.SOUND_PATH + (heal ? "heal" : kind));
            if (sound) {
                Fx._playAudioOnly(sound, Fx.TICK_VOLUME);
            }
        } catch (error) {
            console.error(error);
        }
    }

    /**
     * Restitution audiovisuelle d'une CHUTE : un PNJ ou un sbire tombé à 0
     * point de vie, qui quitte le combat. Un visuel là où il se tenait — un
     * anneau de fumée pour le sbire qui se dissipe, une éclaboussure pour le
     * PNJ qui s'effondre —, un son, et, quand son jeton va quitter la scène
     * (`vanish`), un fondu qui l'efface au lieu de le laisser disparaître
     * d'un coup.
     *
     * Le visuel est posé sur un POINT et non sur le jeton : celui-ci va être
     * supprimé, parfois dans l'instant, et un effet désigné par un document
     * déjà disparu ne se jouerait pas chez les clients qui le reçoivent après.
     *
     * Un jeton déjà en train de s'effacer n'est pas habillé une seconde fois :
     * sa chute a été jouée, sa suppression n'en est que la fin.
     *
     * Mêmes règles que {@link Fx.playTick} : jouée par le client qui résout la
     * chute et vue de tous, aucun habillage pour un jeton caché aux joueurs, et
     * jamais d'erreur levée — une animation qui échoue ne doit pas retenir un
     * combattant sur la scène.
     *
     * @param {?object} token     - Le jeton qui tombe (document ou placeable).
     * @param {object}  [options] - Les options.
     * @param {boolean} [options.minion] - True pour un sbire, qui se dissipe.
     * @param {boolean} [options.vanish] - True si le jeton va être supprimé : il s'efface en fondu.
     *
     * @returns {Promise<void>}
     */
    static async playDefeat(token, {minion = false, vanish = false} = {}) {
        try {
            const tokenDocument = token?.document ?? token;
            const placeable = tokenDocument?.object;
            if (!tokenDocument || tokenDocument.hidden || Fx.#vanishing.has(placeable)) {
                return;
            }
            const kind = minion ? "minion" : "npc";
            const file = Fx._availableFile(visualEffectData.generics.defeat[kind]);
            if (file && placeable?.center && game.modules.get("sequencer")?.active) {
                new Sequence().effect().file(file)
                    .atLocation({x: placeable.center.x, y: placeable.center.y})
                    .size(Math.max(tokenDocument.width ?? 1, tokenDocument.height ?? 1) * Fx.DEFEAT_SCALE,
                        {gridUnits: true})
                    .play();
            }
            if (vanish) {
                Fx.broadcastVanish(tokenDocument);
            }
            const sound = await ObjectUtils.getRandomFileFromFolder(Fx.SOUND_PATH + Fx.DEFEAT_SOUNDS[kind]);
            if (sound) {
                Fx._playAudioOnly(sound, Fx.DEFEAT_VOLUME);
            }
        } catch (error) {
            console.error(error);
        }
    }

    /**
     * Le visuel du tic d'un élément : le sien s'il en a un, sinon l'impact de
     * mêlée de cet élément (voir `visualEffectData.generics.tick`).
     *
     * @param {string} element - L'élément, ou « default ».
     *
     * @returns {string} Le chemin du fichier vidéo.
     */
    static tickEffectFile(element) {
        return visualEffectData.generics.tick[element] ?? visualEffectData.generics.melee[element];
    }

    /**
     * L'élément sous lequel un tic est habillé : le sien quand le moteur lui
     * connaît un visuel et un dossier de sons, « default » sinon — un type de
     * dégâts inconnu ne doit pas faire chercher un dossier qui n'existe pas.
     *
     * @param {?string} element - L'élément dominant du tic.
     *
     * @returns {string} L'élément retenu.
     */
    static #tickKind(element) {
        return typeof element === "string" && Object.hasOwn(visualEffectData.generics.melee, element)
            ? element : "default";
    }

    /**
     * Met en cache, chez tous les clients, le fichier visuel que l'effet jouera.
     *
     * À appeler AVANT l'affichage du résultat : sa mise en scène dure plusieurs
     * secondes, largement de quoi charger la vidéo. Sans ce préchargement, elle
     * n'est cherchée qu'au moment de la jouer et démarre donc en retard, tandis
     * que le son, lui, part sur un délai fixe — d'où un son qui précède son image.
     *
     * Sans effet si Sequencer est absent : c'est lui qui joue et qui met en cache.
     * L'échec du préchargement est sans conséquence — le fichier sera simplement
     * chargé au moment de jouer, comme avant.
     *
     * @param {object} cardContent - Le contenu (choix) de la carte jouée.
     * @param {string} typeEffect  - Le type d'effet/dégâts pilotant le fichier visuel.
     *
     * @returns {void}
     */
    static preloadEffectAssets(cardContent, typeEffect) {
        if (!game.modules.get("sequencer")?.active) {
            return;
        }
        try {
            const effectFiles = [Fx._traceSegments(cardContent.trace).length
                ? Fx._getTraceFile(cardContent, typeEffect) : Fx._getEffectFile(cardContent, typeEffect)];
            if (Fx._isCasterVisual(cardContent)) {
                effectFiles.push(Fx._getEffectFile(Fx._withoutCustomVisual(cardContent), typeEffect));
            }
            // Volontairement non attendu : le préchargement accompagne
            // l'animation, il ne doit pas la retarder.
            effectFiles.filter(Boolean).forEach(effectFile => Sequencer.Preloader.preloadForClients(effectFile));
        } catch (error) {
            console.error(error);
        }
    }

    /**
     * Indique si le visuel personnalisé d'une carte est réservé à son lanceur
     * (case « Sur le lanceur » du formulaire) : une frappe qui dresse un bouclier
     * sur celui qui la porte, par exemple. Sans visuel personnalisé, la case
     * n'a rien à déplacer.
     *
     * @param {object} cardContent - Le contenu (choix) de la carte jouée.
     *
     * @returns {boolean} True si le visuel personnalisé habille le lanceur.
     */
    static _isCasterVisual(cardContent) {
        return !!(cardContent.visual?.path && cardContent.visual.onCaster);
    }

    /**
     * Le contenu d'une carte privé de son visuel personnalisé, en copie : c'est
     * ce que voient les cibles d'une carte dont le visuel est réservé au
     * lanceur — le visuel générique de ses dégâts, de son soin ou de son bonus.
     *
     * @param {object} cardContent - Le contenu (choix) de la carte jouée.
     *
     * @returns {object} Le contenu, sans chemin de visuel personnalisé.
     */
    static _withoutCustomVisual(cardContent) {
        return {...cardContent, visual: {...cardContent.visual, path: ""}};
    }

    /**
     * Construit et joue les séquences Sequencer d'un effet de carte : effet de
     * critique sur le lanceur, puis un effet par cible (si portée) ou un effet
     * sur soi à défaut.
     *
     * Un contenu qui porte un tracé (`cardContent.trace`, voir
     * {@link Fx.rememberTraceFor}) joue son effet le long de ce tracé, et non
     * du lanceur vers chaque cible ; les cibles gardent leur retour propre,
     * chacune autant de fois qu'elle est touchée.
     *
     * Une carte dont le visuel est réservé au lanceur (voir
     * {@link Fx._isCasterVisual}) le joue sur lui EN PLUS de l'habillage de ses
     * cibles, qui retombent sur le visuel générique. Sans cible à habiller, il
     * n'y a rien à séparer : le visuel de la carte se joue de toute façon sur
     * le lanceur.
     *
     * @param {object}   cardContent - Le contenu (choix) de la carte jouée.
     * @param {object}   myToken     - Le token source (le lanceur).
     * @param {object[]} targets     - Les tokens ciblés.
     * @param {object[]} resultArray - Les résultats de l'effet (critiques, esquives par cible…).
     * @param {string}   typeEffect  - Le type d'effet/dégâts pilotant le fichier visuel.
     *
     * @returns {void}
     */
    static _handleSequencerEffects(cardContent, myToken, targets, resultArray, typeEffect) {
        const hasTargets = targets.length > 0;
        const traced = Fx._traceSegments(cardContent.trace).length > 0;
        const reachesTargets = traced || !!cardContent.zonePlacement || (hasTargets && !!cardContent.maxReach);
        const casterVisual = reachesTargets && Fx._isCasterVisual(cardContent);
        const targetContent = casterVisual ? Fx._withoutCustomVisual(cardContent) : cardContent;
        const effectFile = Fx._getEffectFile(targetContent, typeEffect);
        const criticalFile = Fx._availableFile(visualEffectData.generics.other.critical);

        [...resultArray].forEach((result) => {
            if (result.critical && criticalFile) {
                new Sequence().effect().file(criticalFile).atLocation(myToken)
                    .size(2.5, {gridUnits: true}).play();
            }
        });

        if (traced) {
            const traceFile = Fx._getTraceFile(targetContent, typeEffect);
            if (traceFile) {
                Fx._createSequencesForTrace(traceFile, cardContent.trace);
            }
            Fx.#outcomesOf(targets, resultArray).forEach(({target, isEvade}) => {
                Fx._createTargetFeedback(target, cardContent, isEvade);
            });
        } else if (cardContent.zonePlacement) {
            if (effectFile) {
                Fx._createSequenceForZone(effectFile, cardContent.zonePlacement);
            }
            targets.forEach(target => {
                Fx._createTargetFeedback(target, cardContent, [...resultArray].find(res => res.targetTokenId === target.id)?.evasion);
            });
        } else if (hasTargets && cardContent.maxReach) {
            targets.forEach(target => {
                const isEvade = [...resultArray].find(res => res.targetTokenId === target.id)?.evasion;
                if (effectFile) {
                    Fx._createSequenceForTarget(effectFile, myToken, target, targetContent, isEvade);
                } else {
                    // Sans JB2A, il ne reste que le retour visuel propre à la cible.
                    Fx._createTargetFeedback(target, cardContent, isEvade);
                }
            });
        } else if (effectFile) {
            Fx._createSequenceForSelf(effectFile, myToken);
        }

        const casterFile = casterVisual ? Fx._availableFile(cardContent.visual.path) : null;
        if (casterFile) {
            Fx._createSequenceForSelf(casterFile, myToken);
        }
    }

    /**
     * Chaque cible avec SON issue. Une cible touchée plusieurs fois figure
     * plusieurs fois parmi les cibles et a autant de résultats : ils lui sont
     * rendus dans l'ordre, pour qu'un coup esquivé et un coup reçu montrent
     * l'un son esquive, l'autre son clignotement.
     *
     * @param {object[]} targets     - Les tokens ciblés, répétitions comprises.
     * @param {object[]} resultArray - Les résultats de l'effet, un par coup porté.
     *
     * @returns {{target: object, isEvade: (boolean|undefined)}[]} Une entrée par coup porté.
     */
    static #outcomesOf(targets, resultArray) {
        const byTarget = new Map();
        [...resultArray].forEach(result => {
            byTarget.set(result.targetTokenId, [...(byTarget.get(result.targetTokenId) ?? []), result]);
        });
        return targets.map(target => ({target, isEvade: byTarget.get(target.id)?.shift()?.evasion}));
    }

    /**
     * Le visuel à étirer le long d'un tracé : celui que le tracé nomme, sinon
     * le visuel personnalisé du contenu, sinon le visuel À DISTANCE du type de
     * dégâts — le seul des génériques qui supporte d'être étiré, quelle que
     * soit la portée écrite sur l'activité.
     *
     * @param {object} cardContent - Le contenu joué, porteur du tracé.
     * @param {string} typeEffect  - Le type d'effet/dégâts pilotant le fichier générique.
     *
     * @returns {string|null} Le chemin ou la clé du visuel, ou null sans JB2A.
     */
    static _getTraceFile(cardContent, typeEffect) {
        const ranged = visualEffectData.generics.range;
        return Fx._availableFile(cardContent.trace?.file || cardContent.visual?.path
            || ranged[typeEffect] || ranged.default);
    }

    /**
     * Construit et joue une séquence par segment d'un tracé : le visuel part du
     * début du segment et s'étire jusqu'à sa fin, après son délai s'il en a un.
     *
     * @param {string} effectFile - Le chemin ou la clé Sequencer du visuel.
     * @param {object} trace      - Le tracé (voir {@link Fx.rememberTraceFor}).
     *
     * @returns {void}
     */
    static _createSequencesForTrace(effectFile, trace) {
        Fx._traceSegments(trace).forEach(segment => {
            const seq = new Sequence().effect().file(effectFile)
                .atLocation({x: segment.x, y: segment.y}).stretchTo({x: segment.endX, y: segment.endY});
            if (segment.delay > 0) {
                seq.delay(segment.delay);
            }
            seq.play();
        });
    }

    /**
     * Construit et joue la séquence visuelle unique d'un effet de zone, à
     * l'emplacement et aux dimensions de la zone posée (géométrie précalculée
     * par `ZoneTargeting.buildPlacementFx`) : cercle et rectangle à l'échelle de
     * la forme, cône et ligne étirés vers leur point d'arrivée.
     *
     * @param {string} effectFile - Le chemin du fichier vidéo d'effet.
     * @param {object} placement  - La géométrie de la zone (`{type, x, y, ...}`).
     *
     * @returns {void}
     */
    static _createSequenceForZone(effectFile, placement) {
        const seq = new Sequence().effect().file(effectFile).atLocation({x: placement.x, y: placement.y});

        if (placement.type === "cone" || placement.type === "line") {
            seq.stretchTo({x: placement.endX, y: placement.endY});
        } else if (placement.type === "rectangle") {
            seq.size({width: placement.width, height: placement.height}, {gridUnits: true});
            if (placement.rotation) {
                // Sequencer tourne en sens antihoraire, Foundry en sens horaire.
                seq.rotate(-placement.rotation);
            }
        } else {
            seq.size(placement.size, {gridUnits: true});
        }
        seq.play();
    }

    /**
     * Joue le retour visuel individuel d'une cible couverte par une zone :
     * clignotement si elle encaisse des dégâts, effet et son d'esquive sinon.
     * Le visuel du sort lui-même est porté par la séquence de zone, pas par la cible.
     *
     * @param {object}  target      - Le token cible.
     * @param {object}  cardContent - Le contenu (choix) de la carte jouée.
     * @param {boolean} isEvade     - True si la cible a esquivé l'effet.
     *
     * @returns {void}
     */
    static _createTargetFeedback(target, cardContent, isEvade) {
        if (!isEvade && !cardContent.damage) {
            return;
        }
        const seq = new Sequence();
        Fx.#appendTargetOutcome(seq, target, cardContent, isEvade);
        seq.play();
    }

    /**
     * Ajoute à une séquence le retour visuel individuel d'une cible : clignotement
     * si elle encaisse des dégâts, effet et son d'esquive sinon. Partagé entre le
     * ciblage direct et le ciblage de zone, qui ne diffèrent que par la façon dont
     * l'effet du sort lui-même est positionné.
     *
     * @param {object}  seq         - La séquence Sequencer à enrichir.
     * @param {object}  target      - Le token cible.
     * @param {object}  cardContent - Le contenu (choix) de la carte jouée.
     * @param {boolean} isEvade     - True si la cible a esquivé l'effet.
     *
     * @returns {void}
     */
    static #appendTargetOutcome(seq, target, cardContent, isEvade) {
        if (cardContent.damage && !isEvade) {
            Fx.getBlinkAnimation(seq, target, 100, 8);
        }
        if (isEvade) {
            const evasionFile = Fx._availableFile(visualEffectData.generics.other.evasion);
            if (evasionFile) {
                seq.effect().file(evasionFile).atLocation(target).size(2.5, {gridUnits: true});
            }
            seq.sound().file(this.SOUND_PATH + "evasion/1.mp3");
        }
    }

    /**
     * Détermine le fichier vidéo d'effet à jouer selon le contenu de la carte :
     * visuel personnalisé, soin, dégâts génériques, ou buff par défaut.
     *
     * Les visuels génériques vivent tous dans JB2A : sans ce module, il n'y a
     * plus de repli local et la méthode renvoie `null` plutôt qu'un chemin
     * introuvable. Seul un visuel personnalisé étranger à JB2A reste jouable.
     *
     * @param {object} cardContent - Le contenu (choix) de la carte jouée.
     * @param {string} typeEffect  - Le type d'effet/dégâts pilotant le fichier générique.
     *
     * @returns {string|null} Le chemin du fichier vidéo d'effet à jouer, ou null.
     */
    static _getEffectFile(cardContent, typeEffect) {
        return Fx._availableFile(Fx._resolveEffectFile(cardContent, typeEffect));
    }

    /**
     * Choisit le fichier d'effet correspondant au contenu de la carte, sans se
     * soucier de sa disponibilité : visuel personnalisé, soin, dégâts génériques,
     * ou buff par défaut.
     *
     * @param {object} cardContent - Le contenu (choix) de la carte jouée.
     * @param {string} typeEffect  - Le type d'effet/dégâts pilotant le fichier générique.
     *
     * @returns {string} Le chemin du fichier vidéo d'effet retenu.
     */
    static _resolveEffectFile(cardContent, typeEffect) {
        if (cardContent.visual?.path) {
            return cardContent.visual.path;
        } else if (cardContent.heal) {
            return visualEffectData.generics.other.heal;
        } else if (cardContent.damage) {
            return Fx.getDamageGenericEffectPath(cardContent.damage, cardContent.maxReach, typeEffect);
        } else {
            return visualEffectData.generics.other.buff;
        }
    }

    /**
     * Construit et joue la séquence visuelle d'un effet dirigé vers une cible :
     * projection depuis le lanceur ou effet à l'emplacement de la cible, animation
     * de clignotement en cas de dégâts, effet et son d'esquive le cas échéant.
     *
     * @param {string}  effectFile  - Le chemin du fichier vidéo d'effet.
     * @param {object}  myToken     - Le token source (le lanceur).
     * @param {object}  target      - Le token cible.
     * @param {object}  cardContent - Le contenu (choix) de la carte jouée.
     * @param {boolean} isEvade     - True si la cible a esquivé l'effet.
     *
     * @returns {void}
     */
    static _createSequenceForTarget(effectFile, myToken, target, cardContent, isEvade) {
        let seq = new Sequence();
        seq.effect().file(effectFile);

        if ((cardContent.visual?.path || cardContent.damage) && CardBound.valueOf(cardContent.maxReach) > 2
            && !cardContent.visual?.onTarget) {
            seq.atLocation(myToken).stretchTo(target).waitUntilFinished();
        } else {
            seq.atLocation(target)
                .size(2, {gridUnits: true}).waitUntilFinished(-500);
        }

        Fx.#appendTargetOutcome(seq, target, cardContent, isEvade);
        seq.play();
    }

    /**
     * Ajoute à une séquence le clignotement de dégâts d'un token. Le battement
     * lui-même ne passe PAS par Sequencer : il est diffusé à tous les clients et
     * joué dans leur canvas, la séquence se contentant d'en attendre la durée
     * pour que la suite reste ordonnée.
     *
     * `animation().on(token)` résout le placeable en `TokenDocument` et écrit
     * l'opacité SUR CE DOCUMENT, via une mise à jour côté MJ par battement,
     * lancée sans jamais être attendue : un clignotement de dégâts, c'est seize
     * écritures concurrentes en base dont l'ordre d'application n'est pas garanti.
     * Que la dernière appliquée soit l'opacité basse, ou que la séquence soit
     * interrompue avant son dernier battement, et le token reste estompé — pour
     * tous les clients, et jusqu'au rechargement du monde, puisque c'est son
     * document qui porte la valeur. Aucune restauration en mémoire ne rattrape
     * cela. Un retour visuel de dégâts n'a rien à persister : le clignotement vit
     * donc entièrement dans le canvas, et le document du token n'est plus touché.
     *
     * @param {object} seq         - La séquence Sequencer à enrichir.
     * @param {object} token       - Le token sur lequel jouer le clignotement.
     * @param {number} fadeIn      - La durée du fondu (ms).
     * @param {number} [repeats=2] - Le nombre de clignotements.
     *
     * @returns {void}
     */
    static getBlinkAnimation(seq, token, fadeIn, repeats = 2) {
        seq.thenDo(() => Fx.broadcastBlink(token, fadeIn, repeats));
        seq.wait(repeats * (fadeIn + Fx.BLINK_STEP_DURATION));
    }

    /**
     * Demande le clignotement d'un token à tous les clients — le lanceur des FX
     * n'est pas forcément celui qui regarde la cible encaisser.
     *
     * Repli local (aucun uuid, ou socketlib indisponible) : le clignotement ne
     * sera vu que sur ce client, ce qui vaut toujours mieux que pas de retour
     * visuel du tout.
     *
     * @param {object} token       - Le token qui encaisse (placeable ou document).
     * @param {number} fadeIn      - La durée du fondu (ms).
     * @param {number} [repeats=2] - Le nombre de clignotements.
     *
     * @returns {void}
     */
    static broadcastBlink(token, fadeIn, repeats = 2) {
        const tokenUuid = (token?.document ?? token)?.uuid;
        if (tokenUuid && socket) {
            socket.executeForEveryone("blinkToken", tokenUuid, fadeIn, repeats);
            return;
        }
        Fx.#playBlink(token?.object ?? token, fadeIn, repeats);
    }

    /**
     * Joue le clignotement sur ce client. Point d'entrée socketlib : reçoit un
     * uuid, la seule forme d'un token qui traverse le réseau.
     *
     * @param {string} tokenUuid   - L'uuid du token qui encaisse.
     * @param {number} fadeIn      - La durée du fondu (ms).
     * @param {number} [repeats=2] - Le nombre de clignotements.
     *
     * @returns {Promise<void>}
     */
    static blinkToken(tokenUuid, fadeIn, repeats = 2) {
        return Fx.#playBlink(fromUuidSync(tokenUuid)?.object, fadeIn, repeats);
    }

    /**
     * Fait battre l'opacité du token entre {@link Fx.BLINK_MIN_OPACITY} et son
     * opacité de repos, puis la restaure quoi qu'il arrive : rien n'est écrit en
     * base, un client qui s'interrompt en plein battement (rechargement, changement
     * de scène) retrouve donc un token intact.
     *
     * Un token qui s'efface ne clignote plus : le battement s'arrête dès que le
     * fondu de sa chute prend la main (voir {@link Fx.vanishToken}).
     *
     * @param {object} placeable - Le token du canvas à faire clignoter.
     * @param {number} fadeIn    - La durée du fondu (ms).
     * @param {number} repeats   - Le nombre de clignotements.
     *
     * @returns {Promise<void>}
     */
    static async #playBlink(placeable, fadeIn, repeats) {
        if (!placeable || placeable.destroyed) {
            return;
        }
        try {
            for (let beat = 0; beat < repeats && !placeable.destroyed && !Fx.#vanishing.has(placeable); beat++) {
                await Fx.#fadeTokenOpacity(placeable, Fx.BLINK_MIN_OPACITY, fadeIn);
                await Fx.#fadeTokenOpacity(placeable, Fx.#restingOpacity(placeable), Fx.BLINK_STEP_DURATION);
            }
        } finally {
            Fx.restoreTokenOpacity(placeable);
        }
    }

    /**
     * Demande à tous les clients d'effacer en fondu un token qui va être
     * supprimé. Repli local, comme pour {@link Fx.broadcastBlink}, faute d'uuid
     * ou de socketlib.
     *
     * @param {object} token - Le token qui tombe (placeable ou document).
     *
     * @returns {void}
     */
    static broadcastVanish(token) {
        const tokenUuid = (token?.document ?? token)?.uuid;
        if (tokenUuid && socket) {
            socket.executeForEveryone("vanishToken", tokenUuid);
            return;
        }
        Fx.#playVanish(token?.object ?? token);
    }

    /**
     * Efface en fondu, sur ce client, un token qui va être supprimé. Point
     * d'entrée socketlib : reçoit un uuid, la seule forme d'un token qui
     * traverse le réseau.
     *
     * @param {string} tokenUuid - L'uuid du token qui tombe.
     *
     * @returns {Promise<void>}
     */
    static vanishToken(tokenUuid) {
        return Fx.#playVanish(fromUuidSync(tokenUuid)?.object);
    }

    /**
     * Efface un token du canvas : après {@link Fx.VANISH_DELAY}, son opacité
     * glisse jusqu'à zéro, puis y est TENUE jusqu'à sa suppression — Foundry
     * rafraîchit un token à chaque changement de tour ou de combattant, et lui
     * rendrait son opacité juste avant qu'il ne parte.
     *
     * Le fondu part de l'opacité de repos, et non de celle de l'instant : pris
     * au creux d'un battement de clignotement, le token serait déjà presque
     * invisible, et disparaîtrait d'un coup au lieu de s'effacer.
     *
     * Comme le clignotement, rien n'est écrit en base : si la suppression
     * attendue ne vient pas, le token retrouve son opacité de repos au bout de
     * {@link Fx.VANISH_HOLD}, et un client qui recharge le retrouve intact.
     *
     * @param {object} placeable - Le token du canvas à effacer.
     *
     * @returns {Promise<void>}
     */
    static async #playVanish(placeable) {
        if (!placeable || placeable.destroyed || Fx.#vanishing.has(placeable)) {
            return;
        }
        await Fx.#pause(Fx.VANISH_DELAY);
        if (placeable.destroyed || Fx.#vanishing.has(placeable)) {
            return;
        }
        Fx.#vanishing.add(placeable);
        try {
            Fx.#setTokenOpacity(placeable, Fx.#restingOpacity(placeable));
            await Fx.#fadeTokenOpacity(placeable, 0, Fx.VANISH_DURATION, {vanishing: true});
            for (let held = 0; held < Fx.VANISH_HOLD && !placeable.destroyed; held += Fx.BLINK_FRAME_DURATION) {
                Fx.#setTokenOpacity(placeable, 0);
                await Fx.#pause(Fx.BLINK_FRAME_DURATION);
            }
        } finally {
            Fx.#vanishing.delete(placeable);
            Fx.restoreTokenOpacity(placeable);
        }
    }

    /**
     * Attend un délai.
     *
     * @param {number} duration - Le délai (ms).
     *
     * @returns {Promise<void>}
     */
    static #pause(duration) {
        return new Promise(resolve => setTimeout(resolve, duration));
    }

    /**
     * Fait glisser l'opacité d'un token jusqu'à une valeur cible, par pas de
     * {@link Fx.BLINK_FRAME_DURATION}.
     *
     * Le fondu s'interrompt si le token se met à s'effacer entre-temps, sauf
     * s'il est lui-même ce fondu-là (`vanishing`).
     *
     * @param {object}  placeable - Le token du canvas.
     * @param {number}  to        - L'opacité visée.
     * @param {number}  duration  - La durée du fondu (ms).
     * @param {object}  [options] - Les options.
     * @param {boolean} [options.vanishing] - True pour le fondu qui efface le token.
     *
     * @returns {Promise<void>}
     */
    static async #fadeTokenOpacity(placeable, to, duration, {vanishing = false} = {}) {
        const from = placeable.mesh?.alpha ?? placeable.alpha ?? 1;
        const frames = Math.max(1, Math.round(duration / Fx.BLINK_FRAME_DURATION));
        for (let frame = 1; frame <= frames; frame++) {
            await Fx.#pause(Fx.BLINK_FRAME_DURATION);
            if (placeable.destroyed || (!vanishing && Fx.#vanishing.has(placeable))) {
                return;
            }
            Fx.#setTokenOpacity(placeable, from + (to - from) * (frame / frames));
        }
    }

    /**
     * L'opacité hors clignotement d'un token : celle que Foundry lui appliquerait,
     * et non un 1 d'office — un token estompé par le MJ, ou masqué (que le MJ voit
     * à demi), doit le rester une fois le battement fini.
     *
     * @param {object} placeable - Le token du canvas.
     *
     * @returns {number} L'opacité de repos.
     */
    static #restingOpacity(placeable) {
        return placeable._getTargetAlpha?.() ?? placeable.document?.alpha ?? 1;
    }

    /**
     * Applique une opacité au token du canvas, sans jamais toucher son document.
     * Le sprite vit dans le groupe primaire (`mesh`) et le conteneur du placeable
     * porte sa propre opacité : les deux doivent suivre.
     *
     * @param {object} placeable - Le token du canvas.
     * @param {number} alpha     - L'opacité à appliquer.
     *
     * @returns {void}
     */
    static #setTokenOpacity(placeable, alpha) {
        if (typeof placeable.alpha === "number") {
            placeable.alpha = alpha;
        }
        if (placeable.mesh && !placeable.mesh.destroyed) {
            placeable.mesh.alpha = alpha;
        }
    }

    /**
     * Rend au token son opacité de repos. Appelée à la fin de chaque clignotement,
     * y compris interrompu : un token qui a clignoté ne doit jamais rester estompé
     * sur la scène. Sans effet sur un token qui s'efface : son opacité lui sera
     * rendue par son propre fondu, s'il n'est finalement pas supprimé.
     *
     * @param {object} token - Le token (placeable ou document) à restaurer.
     *
     * @returns {void}
     */
    static restoreTokenOpacity(token) {
        const placeable = token?.object ?? token;
        if (!placeable || placeable.destroyed || Fx.#vanishing.has(placeable)) {
            return;
        }
        Fx.#setTokenOpacity(placeable, Fx.#restingOpacity(placeable));
    }

    /**
     * Construit et joue la séquence visuelle d'un effet centré sur le lanceur
     * lui-même (sans cible).
     *
     * @param {string} effectFile - Le chemin du fichier vidéo d'effet.
     * @param {object} myToken    - Le token source (le lanceur).
     *
     * @returns {void}
     */
    static _createSequenceForSelf(effectFile, myToken) {
        let seq = new Sequence().effect()
            .file(effectFile)
            .atLocation(myToken)
            .size(2, {gridUnits: true});
        seq.play();
    }

    /**
     * Joue un fichier audio seul (sans effet visuel), diffusé à tous les clients.
     *
     * @param {string} soundPath - Le chemin du fichier audio à jouer.
     * @param {number} [volume]  - Son volume ; à défaut, celui d'une carte.
     *
     * @returns {void}
     */
    static _playAudioOnly(soundPath, volume = Fx.CARD_VOLUME) {
        foundry.audio.AudioHelper.play({
            src: soundPath,
            volume,
            autoplay: true,
            loop: false
        }, true);
    }

    /**
     * Retourne le chemin du fichier vidéo générique de dégâts, choisi selon la
     * portée (mêlée si `maxReach` ≤ 2, sinon distance) et le type de dégâts.
     *
     * @param {string} damageFormula - La formule de dégâts (non utilisée pour le choix, présente pour cohérence d'API).
     * @param {number} maxReach      - La portée maximale de l'effet.
     * @param {string} typeEffect    - Le type de dégâts (acid, fire, cold…).
     *
     * @returns {string} Le chemin du fichier vidéo générique correspondant.
     */
    static getDamageGenericEffectPath(damageFormula, maxReach, typeEffect) {
        const category = CardBound.valueOf(maxReach) > 2 ? visualEffectData.generics.range : visualEffectData.generics.melee;
        return category[typeEffect ?? "default"];
    }

    /**
     * Détermine le chemin du son à jouer : son personnalisé s'il est fourni,
     * sinon un son aléatoire du dossier correspondant au type de dégâts, ou au
     * soin, ou null si aucun son ne s'applique.
     *
     * @param {string} damageFormula - La formule de dégâts (déclenche un son de dégâts si présente).
     * @param {string} healFormula   - La formule de soin (déclenche un son de soin si présente).
     * @param {string} customSound   - Un chemin de son personnalisé (relatif au dossier des sons).
     * @param {string} firstType     - Le type de dégâts, servant à choisir le sous-dossier de sons.
     *
     * @returns {Promise<string|null>} Le chemin du son à jouer, ou null si aucun.
     */
    static async getSoundEffectPath(damageFormula, healFormula, customSound, firstType) {
        if (customSound) {
            return this.SOUND_PATH + customSound;
        }

        if (damageFormula) {
            return await socket.executeAsGM("getRandomFileFromFolder", this.SOUND_PATH + (firstType ?? "default"));
        }

        if (healFormula) {
            return await socket.executeAsGM("getRandomFileFromFolder", this.SOUND_PATH + "heal");
        }

        return null;
    }

}
