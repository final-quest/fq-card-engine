import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import HandBoard from "../../src/domain/interface/window/hand-board.js";
import ActorContext from "../../src/domain/actor-context.js";
import {HAND_TYPE} from "../../src/domain/trading/card-stacks.js";

/**
 * Couvre la logique pure de `HandBoard` testable sans DOM/jQuery (voir
 * `<execution_conventions>` des plans 01-01/02-01) : la construction des
 * données de gabarit (`buildTemplateData`), la garde de `chooseActorDialog()`
 * (seule action du bouton d'engrenage), la résolution paresseuse de `update()`
 * et `restore()`.
 *
 * Les jeux de cartes appartiennent aux ACTEURS : une barre tient un personnage
 * (`currentActor`), et sa main se résout par `system.fq.owner`. Les suites
 * posent donc les acteurs du monde (`fromUuidSync`) et leurs mains
 * (`game.cards`), jamais un utilisateur porteur de personnage.
 *
 * `HandBoard` n'est JAMAIS instanciée dans ce fichier (`new HandBoard(...)`
 * manipule du jQuery réel absent des mocks de `tests/setup.js`) — seules des
 * méthodes du prototype invoquées via `.call(objet-simple)` sont exercées ici.
 */

let previousPlayerLimitCardsRight;

/**
 * Déclare les acteurs du monde : `fromUuidSync` les résout par leur id, comme
 * le fait Foundry.
 *
 * @param {object[]} actors - Les acteurs à poser.
 *
 * @returns {void}
 */
function givenActors(actors) {
    globalThis.fromUuidSync = (uuid) => actors.find(a => `Actor.${a.id}` === String(uuid));
}

/**
 * Construit une main FQ appartenant à un acteur.
 *
 * @param {string} actorId - L'id de l'acteur porteur.
 * @param {string} [id]    - L'id de la main.
 *
 * @returns {object} Le jeu de cartes.
 */
function makeHand(actorId, id = "hand-" + actorId) {
    return {id, _id: id, system: {fq: {type: HAND_TYPE, owner: actorId}}};
}

beforeEach(() => {
    previousPlayerLimitCardsRight = CONFIG.FqCardEngine.options.playerLimitCardsRight;
    ActorContext.focus(null);
});

afterEach(() => {
    CONFIG.FqCardEngine.options.playerLimitCardsRight = previousPlayerLimitCardsRight;
    ActorContext.focus(null);
});

describe("buildTemplateData", () => {
    it("n'expose plus isGM : l'engrenage de choix du personnage est ouvert à tous", () => {
        game.user.isGM = false;

        const data = HandBoard.buildTemplateData(0);

        expect(data).toEqual({id: 0, manualActions: expect.any(Boolean)});
    });

    it("renvoie manualActions: true pour un joueur sous le réglage par défaut", () => {
        game.user.isGM = false;
        CONFIG.FqCardEngine.options.playerLimitCardsRight = false;

        expect(HandBoard.buildTemplateData(0).manualActions).toBe(true);
    });

    it("renvoie manualActions: false pour un joueur sous droits restreints", () => {
        game.user.isGM = false;
        CONFIG.FqCardEngine.options.playerLimitCardsRight = true;

        expect(HandBoard.buildTemplateData(0).manualActions).toBe(false);
    });

    it("rend les actions manuelles au MJ malgré les droits restreints", () => {
        game.user.isGM = true;
        CONFIG.FqCardEngine.options.playerLimitCardsRight = true;

        expect(HandBoard.buildTemplateData(0).manualActions).toBe(true);
    });
});

describe("chooseActorDialog", () => {
    it("avertit et n'ouvre rien quand l'utilisateur n'a aucun personnage jouable", async () => {
        game.cards = [];
        const warnSpy = vi.spyOn(ui.notifications, "warn");

        await expect(HandBoard.prototype.chooseActorDialog.call({})).resolves.toBeUndefined();

        expect(warnSpy).toHaveBeenCalledWith("FQCARDENGINE.WarningNoPlayableActor");
    });
});

describe("selectableActors — les personnages possédés pourvus d'une main", () => {
    it("ne retient que les acteurs possédés portant une main FQ", () => {
        const mine = {id: "mine", isOwner: true};
        const foreign = {id: "foreign", isOwner: false};
        givenActors([mine, foreign]);
        game.cards = [makeHand("mine"), makeHand("foreign")];

        expect(HandBoard.selectableActors()).toEqual([mine]);
    });
});

describe("update — résolution paresseuse de la main par l'ACTEUR de la barre", () => {
    let warnSpy;

    beforeEach(() => {
        warnSpy = vi.spyOn(ui.notifications, "warn");
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("résout la main de l'acteur de la barre, jamais celle d'un autre personnage", () => {
        const mine = {id: "mine", isOwner: true};
        givenActors([mine, {id: "other", isOwner: true}]);
        const hand = makeHand("mine");
        game.cards = [makeHand("other"), hand];
        const bar = {id: 3, currentActor: mine};

        HandBoard.prototype.update.call(bar);

        expect(bar.currentCards).toBe(hand);
    });

    it("sans acteur : ne résout aucune main et reste silencieuse", () => {
        givenActors([]);
        game.cards = [makeHand("someone")];
        const bar = {id: 0};

        HandBoard.prototype.update.call(bar);

        expect(bar.currentCards).toBeUndefined();
        expect(warnSpy).not.toHaveBeenCalled();
    });

    it("un acteur disparu du monde libère la barre plutôt que de garder sa main", () => {
        givenActors([]);
        game.cards = [makeHand("parti")];
        const bar = {id: 0, currentActor: {id: "parti"}, currentCards: makeHand("parti")};

        HandBoard.prototype.update.call(bar);

        expect(bar.currentActor).toBeUndefined();
        expect(bar.currentCards).toBeUndefined();
    });

    it("une main créée après coup est prise en compte au rendu suivant, sans rechargement", () => {
        const mine = {id: "mine", isOwner: true};
        givenActors([mine]);
        game.cards = [];
        const bar = {id: 0, currentActor: mine};

        HandBoard.prototype.update.call(bar);
        expect(bar.currentCards).toBeUndefined();

        const hand = makeHand("mine", "hand-cree-apres");
        game.cards = [hand];
        HandBoard.prototype.update.call(bar);

        expect(bar.currentCards).toBe(hand);
    });

    it("une barre retirée ne résout plus rien", () => {
        const mine = {id: "mine", isOwner: true};
        givenActors([mine]);
        game.cards = [makeHand("mine")];
        const bar = {id: 0, currentActor: mine, _removed: true};

        HandBoard.prototype.update.call(bar);

        expect(bar.currentCards).toBeUndefined();
    });
});

describe("setActorID — un personnage introuvable vide l'acteur de la barre", () => {
    it("id introuvable : vide currentActor plutôt que de conserver l'ancien personnage", () => {
        givenActors([]);
        const bar = {currentActor: {id: "personnage-disparu"}};

        HandBoard.prototype.setActorID.call(bar, "id-introuvable");

        expect(bar.currentActor).toBeUndefined();
    });

    it("id trouvé : currentActor reçoit l'acteur du monde", () => {
        const actor = {id: "actor-trouve", isOwner: true};
        givenActors([actor]);
        const bar = {currentActor: undefined};

        HandBoard.prototype.setActorID.call(bar, "actor-trouve");

        expect(bar.currentActor).toBe(actor);
    });
});

describe("restore — l'acteur de la barre vient des flags, du jouable unique, ou de rien", () => {
    beforeEach(() => {
        // `restore` replace la barre dans l'ordre du combat une fois son acteur
        // connu : la façade doit répondre.
        globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, sortHandBars: vi.fn()};
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("restaure l'acteur mémorisé et le désigne pour les affichages hors jeu", () => {
        const mine = {id: "mine", isOwner: true};
        givenActors([mine]);
        game.cards = [makeHand("mine")];
        const bar = {
            id: 0,
            setActorID: HandBoard.prototype.setActorID,
            getStoredActorID: vi.fn(() => "mine"),
            update: vi.fn()
        };

        HandBoard.prototype.restore.call(bar);

        expect(bar.currentActor).toBe(mine);
        expect(ActorContext.focusedId).toBe("mine");
        expect(bar.update).toHaveBeenCalledTimes(1);
    });

    it("abandonne un acteur mémorisé devenu injouable (main perdue, droits perdus)", () => {
        const mine = {id: "mine", isOwner: true};
        givenActors([mine]);
        game.cards = []; // plus aucune main : l'acteur n'est plus jouable
        const bar = {
            id: 0,
            setActorID: HandBoard.prototype.setActorID,
            getStoredActorID: vi.fn(() => "mine"),
            update: vi.fn()
        };

        HandBoard.prototype.restore.call(bar);

        expect(bar.currentActor).toBeUndefined();
    });

    it("sans acteur mémorisé : adopte l'unique personnage jouable", () => {
        const mine = {id: "mine", isOwner: true};
        givenActors([mine]);
        game.cards = [makeHand("mine")];
        const bar = {
            id: 0,
            setActorID: HandBoard.prototype.setActorID,
            getStoredActorID: vi.fn(() => undefined),
            update: vi.fn()
        };

        HandBoard.prototype.restore.call(bar);

        expect(bar.currentActor).toBe(mine);
    });

    it("plusieurs personnages jouables : n'en choisit aucun, le choix revient à la barre", () => {
        const first = {id: "first", isOwner: true};
        const second = {id: "second", isOwner: true};
        givenActors([first, second]);
        game.cards = [makeHand("first"), makeHand("second")];
        const bar = {
            id: 0,
            setActorID: HandBoard.prototype.setActorID,
            getStoredActorID: vi.fn(() => undefined),
            update: vi.fn()
        };

        HandBoard.prototype.restore.call(bar);

        expect(bar.currentActor).toBeUndefined();
        expect(ActorContext.focusedId).toBeNull();
    });
});

describe("mémorisation de l'acteur dans les flags de l'utilisateur", () => {
    it("persiste et relit l'id sous une clé propre à la barre", () => {
        game.user.setFlag = vi.fn();
        game.user.getFlag = vi.fn(() => "mine");
        globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, moduleName: "fq-card-engine"};

        HandBoard.prototype.storeActorID.call({id: 2}, "mine");
        const stored = HandBoard.prototype.getStoredActorID.call({id: 2});

        expect(game.user.setFlag).toHaveBeenCalledWith("fq-card-engine", "ActorID-2", "mine");
        expect(game.user.getFlag).toHaveBeenCalledWith("fq-card-engine", "ActorID-2");
        expect(stored).toBe("mine");
    });
});

describe("update — garde de rendu (WR-02)", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("sans DOM prêt : résout quand même la main, mais ne rend pas", () => {
        const mine = {id: "mine", isOwner: true};
        givenActors([mine]);
        const hand = makeHand("mine");
        game.cards = [hand];
        const renderCards = vi.fn();
        const bar = {id: 0, currentActor: mine, renderCards};

        HandBoard.prototype.update.call(bar);

        expect(bar.currentCards).toBe(hand);
        expect(renderCards).not.toHaveBeenCalled();
    });
});

describe("cardClicked — Maj + clic gauche sacrifie la carte contre un point d'action", () => {
    const CARD_ID = "card-1";
    let previousJQuery;
    let previousFacade;

    /**
     * Prépare une barre cliquable : un jQuery minimal qui rend l'id de la carte
     * depuis `data-card-id`, et une façade espionnée.
     *
     * @param {boolean} enabled - True si le réglage de monde est actif.
     *
     * @returns {object} La barre et sa carte.
     */
    function givenClickableBar(enabled) {
        const card = {id: CARD_ID};
        globalThis.$ = () => ({closest: () => ({data: () => CARD_ID})});
        globalThis.FqCardEngineModule = {
            ...globalThis.FqCardEngineModule,
            moduleName: "fq-card-engine",
            cardClicked: vi.fn(),
            discardForAction: vi.fn()
        };
        game.settings.get = vi.fn((_mod, key) => key === "DiscardForAction" ? enabled : undefined);
        return {
            card,
            bar: {id: 2, currentActor: {id: "mine"}, currentCards: {cards: {get: () => card}}}
        };
    }

    beforeEach(() => {
        previousJQuery = globalThis.$;
        previousFacade = globalThis.FqCardEngineModule;
    });

    afterEach(() => {
        globalThis.$ = previousJQuery;
        globalThis.FqCardEngineModule = previousFacade;
    });

    it("sacrifie la carte de SA barre quand le réglage est actif", async () => {
        const {bar, card} = givenClickableBar(true);

        await HandBoard.prototype.cardClicked.call(bar, {target: {}, shiftKey: true});

        expect(FqCardEngineModule.discardForAction).toHaveBeenCalledWith(bar.currentCards, card, 2);
        expect(FqCardEngineModule.cardClicked).not.toHaveBeenCalled();
    });

    it("réglage éteint : Maj + clic reste un clic ordinaire", async () => {
        const {bar, card} = givenClickableBar(false);

        await HandBoard.prototype.cardClicked.call(bar, {target: {}, shiftKey: true});

        expect(FqCardEngineModule.cardClicked).toHaveBeenCalledWith(bar.currentCards, card);
        expect(FqCardEngineModule.discardForAction).not.toHaveBeenCalled();
    });

    it("sans Maj : le clic joue la carte, réglage actif ou non", async () => {
        const {bar, card} = givenClickableBar(true);

        await HandBoard.prototype.cardClicked.call(bar, {target: {}, shiftKey: false});

        expect(FqCardEngineModule.cardClicked).toHaveBeenCalledWith(bar.currentCards, card);
        expect(FqCardEngineModule.discardForAction).not.toHaveBeenCalled();
    });
});

/**
 * Une seule révélation de pioche à l'écran à la fois : la plus récente CHASSE
 * celle qui s'affiche. Rien n'est mis en file d'attente — les cartes de la
 * révélation coupée ne sont pas rejouées, elles sont déjà en main. L'écran est
 * partagé par la CLASSE, toutes barres confondues.
 */
describe("flushDrawReveal", () => {
    /**
     * Construit une barre minimale dont la révélation est simulée : son tampon
     * et son `playDrawReveal` espionné.
     *
     * @param {object[]} cards - Les cartes déjà en tampon.
     *
     * @returns {{bar: object, played: Function}} La barre et l'espion.
     */
    function givenBar(cards) {
        const played = vi.fn(() => Promise.resolve());
        const bar = {
            _drawRevealBuffer: [...cards],
            _drawRevealTimer: null,
            playDrawReveal: played,
            flushDrawReveal: HandBoard.prototype.flushDrawReveal
        };
        return {bar, played};
    }

    beforeEach(() => {
        HandBoard.drawRevealToken = 0;
        HandBoard.drawRevealCancel = null;
    });

    afterEach(() => {
        HandBoard.drawRevealToken = 0;
        HandBoard.drawRevealCancel = null;
    });

    it("révèle le tampon et le vide", () => {
        const {bar, played} = givenBar([{id: "c1"}, {id: "c2"}]);

        bar.flushDrawReveal();

        expect(played).toHaveBeenCalledWith([{id: "c1"}, {id: "c2"}]);
        expect(bar._drawRevealBuffer).toEqual([]);
    });

    it("coupe la révélation à l'écran avant de lancer la sienne", () => {
        const cancel = vi.fn();
        HandBoard.drawRevealCancel = cancel;
        const {bar, played} = givenBar([{id: "c2"}]);

        bar.flushDrawReveal();

        expect(cancel).toHaveBeenCalled();
        expect(played).toHaveBeenCalledWith([{id: "c2"}]);
    });

    it("ne rejoue pas les cartes de la révélation chassée, même entre barres différentes", () => {
        const first = givenBar([{id: "c1"}]);
        const second = givenBar([{id: "c2"}]);

        first.bar.flushDrawReveal();
        second.bar.flushDrawReveal();

        // La seconde part tout de suite, sans attendre ni reprendre la première.
        expect(second.played).toHaveBeenCalledWith([{id: "c2"}]);
        expect(first.played).toHaveBeenCalledTimes(1);
        expect(second.played).toHaveBeenCalledTimes(1);
    });

    it("tampon vide : ne coupe rien et ne révèle rien", () => {
        const cancel = vi.fn();
        HandBoard.drawRevealCancel = cancel;
        const {bar, played} = givenBar([]);

        bar.flushDrawReveal();

        expect(played).not.toHaveBeenCalled();
        expect(cancel).not.toHaveBeenCalled();
    });
});

/**
 * L'animation elle-même : elle prend un numéro en entrant et renonce dès qu'une
 * révélation plus récente l'a dépassée, y compris après l'attente du rendu des
 * gabarits — sans quoi deux voiles se superposeraient.
 */
describe("playDrawReveal", () => {
    let previousJQuery;
    let previousFacade;

    /**
     * Pose le minimum dont l'animation a besoin : un jQuery qui rend un élément
     * réel depuis le gabarit, et la façade du module sans bannière de remélange.
     *
     * @returns {object} Une barre minimale apte à jouer l'animation.
     */
    function givenAnimatableBar() {
        globalThis.$ = (html) => {
            const holder = document.createElement("div");
            holder.innerHTML = String(html).trim();
            return [holder.firstElementChild];
        };
        globalThis.FqCardEngineModule = {
            ...globalThis.FqCardEngineModule,
            pendingShuffleReveal: null
        };
        return {
            id: 0,
            buildCardRenderData: () => ({}),
            playDrawReveal: HandBoard.prototype.playDrawReveal
        };
    }

    beforeEach(() => {
        previousJQuery = globalThis.$;
        previousFacade = globalThis.FqCardEngineModule;
        HandBoard.drawRevealToken = 0;
        HandBoard.drawRevealCancel = null;
    });

    afterEach(() => {
        globalThis.$ = previousJQuery;
        globalThis.FqCardEngineModule = previousFacade;
        HandBoard.drawRevealCancel?.();
        HandBoard.drawRevealToken = 0;
        HandBoard.drawRevealCancel = null;
        document.querySelectorAll(".fq-draw-reveal-overlay").forEach(el => el.remove());
    });

    it("occupe l'écran et publie de quoi la couper", async () => {
        const bar = givenAnimatableBar();

        await bar.playDrawReveal([{id: "c1"}]);

        expect(document.querySelectorAll(".fq-draw-reveal-overlay")).toHaveLength(1);
        expect(typeof HandBoard.drawRevealCancel).toBe("function");

        HandBoard.drawRevealCancel();

        expect(document.querySelectorAll(".fq-draw-reveal-overlay")).toHaveLength(0);
        expect(HandBoard.drawRevealCancel).toBeNull();
    });

    it("renonce sans rien afficher quand une révélation plus récente l'a dépassée", async () => {
        const bar = givenAnimatableBar();

        const pending = bar.playDrawReveal([{id: "c1"}]);
        // Une autre pioche prend la main pendant le rendu asynchrone des gabarits.
        HandBoard.drawRevealToken++;
        await pending;

        expect(document.querySelectorAll(".fq-draw-reveal-overlay")).toHaveLength(0);
        expect(HandBoard.drawRevealCancel).toBeNull();
    });

    it("sans carte : ne touche pas à l'écran ni au numéro de révélation", async () => {
        const bar = givenAnimatableBar();

        await bar.playDrawReveal([]);

        expect(HandBoard.drawRevealToken).toBe(0);
        expect(document.querySelectorAll(".fq-draw-reveal-overlay")).toHaveLength(0);
    });
});
