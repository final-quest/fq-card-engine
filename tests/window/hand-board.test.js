import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import HandBoard from "../../src/domain/interface/window/hand-board.js";
import ActorContext from "../../src/domain/actor-context.js";
import {HAND_TYPE} from "../../src/domain/trading/card-stacks.js";
import DrawReveal from "../../src/domain/interface/window/draw-reveal.js";
import HandArrival from "../../src/domain/interface/window/hand-arrival.js";
import HandGlide from "../../src/domain/interface/window/hand-glide.js";
import HandStow from "../../src/domain/interface/window/hand-stow.js";
import HandLayout from "../../src/domain/interface/window/hand-layout.js";
import HandMotion from "../../src/domain/interface/window/hand-motion.js";
import CardAffordability from "../../src/domain/engine/shared/card-affordability.js";
import CardCondition from "../../src/domain/engine/shared/card-condition.js";
import Constants from "../../src/domain/constants.js";
import CostPreview from "../../src/domain/interface/window/cost-preview.js";
import ReachPreview from "../../src/domain/interface/targeting/reach-preview.js";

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

describe("restore — l'acteur de la barre vient des flags, d'une adoption d'office, ou de rien", () => {
    let previousIsGM;

    beforeEach(() => {
        // `restore` replace la barre dans l'ordre du combat une fois son acteur
        // connu : la façade doit répondre.
        globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, sortHandBars: vi.fn(), handBarList: []};
        previousIsGM = game.user.isGM;
    });

    afterEach(() => {
        game.user.isGM = previousIsGM;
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

    it("MJ devant plusieurs personnages jouables : n'en choisit aucun, le choix revient à la barre", () => {
        game.user.isGM = true;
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

/**
 * Couvre l'adoption d'office : un JOUEUR qui possède plusieurs personnages les
 * voit se répartir d'eux-mêmes, un par barre, sans rien choisir. Le MJ, qui
 * possède tous les personnages du monde, n'adopte que l'unique.
 */
describe("adoptableActor — un joueur a une barre par personnage", () => {
    let previousIsGM;
    let previousModule;

    const first = {id: "first", isOwner: true};
    const second = {id: "second", isOwner: true};
    const third = {id: "third", isOwner: true};

    /**
     * Une barre voisine : elle tient un acteur, en a mémorisé un, ou rien.
     *
     * @param {object} [state]
     * @param {object} [state.actor]  - L'acteur qu'elle tient.
     * @param {string} [state.stored] - L'id qu'elle a mémorisé.
     *
     * @returns {object} La barre.
     */
    const neighbour = ({actor, stored} = {}) => ({currentActor: actor, getStoredActorID: () => stored});

    beforeEach(() => {
        previousIsGM = game.user.isGM;
        previousModule = globalThis.FqCardEngineModule;
        game.user.isGM = false;
        givenActors([first, second, third]);
        game.cards = [makeHand("first"), makeHand("second"), makeHand("third")];
    });

    afterEach(() => {
        game.user.isGM = previousIsGM;
        globalThis.FqCardEngineModule = previousModule;
    });

    it("prend le premier personnage qu'aucune autre barre ne tient", () => {
        const bar = {};
        globalThis.FqCardEngineModule = {...previousModule, handBarList: [neighbour({actor: first}), bar]};

        expect(HandBoard.adoptableActor(bar)).toBe(second);
    });

    it("ne se compte pas elle-même parmi les barres qui tiennent", () => {
        const bar = {currentActor: first, getStoredActorID: () => "first"};
        globalThis.FqCardEngineModule = {...previousModule, handBarList: [bar]};

        expect(HandBoard.adoptableActor(bar)).toBe(first);
    });

    it("respecte ce qu'une barre a mémorisé sans l'avoir encore restauré : elle est en train de naître", () => {
        const bar = {};
        globalThis.FqCardEngineModule = {...previousModule, handBarList: [bar, neighbour({stored: "first"})]};

        expect(HandBoard.adoptableActor(bar)).toBe(second);
    });

    it("reste vide quand tous ses personnages sont tenus : une barre de trop, pas un doublon", () => {
        const bar = {};
        globalThis.FqCardEngineModule = {
            ...previousModule,
            handBarList: [neighbour({actor: first}), neighbour({actor: second}), neighbour({actor: third}), bar]
        };

        expect(HandBoard.adoptableActor(bar)).toBeUndefined();
    });

    it("l'unique personnage jouable est adopté par toute barre, tenu ailleurs ou non", () => {
        game.cards = [makeHand("first")];
        const bar = {};
        globalThis.FqCardEngineModule = {...previousModule, handBarList: [neighbour({actor: first}), bar]};

        expect(HandBoard.adoptableActor(bar)).toBe(first);
    });

    describe("le groupe principal", () => {
        /**
         * Désigne le groupe principal du monde, tel que dnd5e le rend.
         *
         * @param {object|null} members - Les membres du groupe, ou `null` pour un monde sans groupe.
         *
         * @returns {void}
         */
        function givenParty(members) {
            vi.spyOn(game.settings, "get").mockImplementation((scope, key) => (
                scope === "dnd5e" && key === "primaryParty" && members
                    ? {actor: {system: {members}}}
                    : null
            ));
        }

        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("ne retient que les personnages possédés ET du groupe principal", () => {
            givenParty(Object.assign([{actor: second}, {actor: third}], {ids: new Set(["second", "third"])}));

            expect(ActorContext.adoptableActors()).toEqual([second, third]);
            // Le dialogue de choix, lui, propose toujours tout ce qui est jouable.
            expect(HandBoard.selectableActors()).toEqual([first, second, third]);
        });

        it("lit aussi des membres rendus sans leur ensemble d'identifiants", () => {
            givenParty([{actor: {id: "third"}}, {actor: "second"}]);

            expect(ActorContext.adoptableActors()).toEqual([second, third]);
        });

        it("retient tous les personnages jouables dans un monde sans groupe principal", () => {
            givenParty(null);

            expect(ActorContext.adoptableActors()).toEqual([first, second, third]);
        });

        it("ne tombe pas quand le réglage du groupe n'existe pas", () => {
            vi.spyOn(game.settings, "get").mockImplementation(() => {
                throw new Error("réglage inconnu");
            });

            expect(ActorContext.adoptableActors()).toEqual([first, second, third]);
        });

        it("une barre n'adopte pas le héros d'une partie passée, que le joueur possède encore", () => {
            givenParty(Object.assign([], {ids: new Set(["second", "third"])}));
            const bar = {};
            globalThis.FqCardEngineModule = {...previousModule, handBarList: [bar]};

            expect(HandBoard.adoptableActor(bar)).toBe(second);
        });

        it("l'unique héros du joueur dans le groupe est adopté d'office, ses autres personnages ne comptant pas", () => {
            givenParty(Object.assign([], {ids: new Set(["third"])}));
            const bar = {};
            globalThis.FqCardEngineModule = {...previousModule, handBarList: [{currentActor: third}, bar]};

            expect(HandBoard.adoptableActor(bar)).toBe(third);
        });

        it("ne prend rien quand le joueur n'a aucun héros dans le groupe", () => {
            givenParty(Object.assign([], {ids: new Set(["ailleurs"])}));
            const bar = {};
            globalThis.FqCardEngineModule = {...previousModule, handBarList: [bar]};

            expect(HandBoard.adoptableActor(bar)).toBeUndefined();
        });
    });

    it("ne répartit rien pour le MJ, qui possède tous les personnages du monde", () => {
        game.user.isGM = true;
        const bar = {};
        globalThis.FqCardEngineModule = {...previousModule, handBarList: [bar]};

        expect(HandBoard.adoptableActor(bar)).toBeUndefined();
    });

    it("restore : la mémoire prime l'adoption — la barre qui avait recueilli le personnage en prend un autre", () => {
        const makeBar = (id, stored) => ({
            id,
            setActorID: HandBoard.prototype.setActorID,
            getStoredActorID: () => stored,
            update: vi.fn(),
            restore: HandBoard.prototype.restore
        });
        // La barre 0 tient `first` par sa mémoire, la barre 1 a adopté `second`.
        const [barA, barB] = [makeBar(0, "first"), makeBar(1, undefined)];
        globalThis.FqCardEngineModule = {...previousModule, sortHandBars: vi.fn(), handBarList: [barA, barB]};
        barA.restore();
        barB.restore();
        expect(barB.currentActor).toBe(second);

        // Une barre 2 renaît avec `second` en mémoire : elle le reprend.
        const barC = makeBar(2, "second");
        FqCardEngineModule.handBarList.push(barC);
        barC.restore();

        expect(barC.currentActor).toBe(second);
        expect(barB.currentActor).toBe(third);
        expect(barA.currentActor).toBe(first);
    });

    it("restore : deux barres qui ont CHOISI le même personnage le gardent toutes deux", () => {
        const makeBar = (id) => ({
            id,
            setActorID: HandBoard.prototype.setActorID,
            getStoredActorID: () => "first",
            update: vi.fn(),
            restore: HandBoard.prototype.restore
        });
        const [barA, barB] = [makeBar(0), makeBar(1)];
        globalThis.FqCardEngineModule = {...previousModule, sortHandBars: vi.fn(), handBarList: [barA, barB]};

        barA.restore();
        barB.restore();

        expect(barA.currentActor).toBe(first);
        expect(barB.currentActor).toBe(first);
    });

    it("restore : deux barres sans mémoire se partagent deux personnages", () => {
        game.cards = [makeHand("first"), makeHand("second")];
        const makeBar = (id) => ({
            id,
            setActorID: HandBoard.prototype.setActorID,
            getStoredActorID: () => undefined,
            update: vi.fn()
        });
        const [barA, barB] = [makeBar(0), makeBar(1)];
        globalThis.FqCardEngineModule = {...previousModule, sortHandBars: vi.fn(), handBarList: [barA, barB]};

        HandBoard.prototype.restore.call(barA);
        HandBoard.prototype.restore.call(barB);

        expect(barA.currentActor).toBe(first);
        expect(barB.currentActor).toBe(second);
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

describe("buildCardRenderData — une carte se lit sur l'acteur de SA barre", () => {
    /**
     * Une carte à portée, squelette minimal exigé par le rendu.
     *
     * @returns {object} La carte.
     */
    const rangedCard = () => ({
        _id: "card-1", name: "FQCARDTITLE.Punch", face: 0, flags: {},
        back: {img: ""}, faces: [{img: "", text: ""}],
        system: {fq: {level: 1, class: "monk", choices: [{minReach: "1", maxReach: "5"}]}}
    });

    /**
     * Un acteur porteur d'un bonus de portée, que l'utilisateur ne possède pas :
     * le verdict de réactivité, sans rapport avec ces cas, n'est alors pas évalué.
     *
     * @param {string} id    - L'id de l'acteur.
     * @param {number} range - Son bonus de portée.
     *
     * @returns {object} L'acteur.
     */
    const holder = (id, range) => ({id, isOwner: false, system: {abilities: {}, fq: {bonus: {range}}}});

    it("le bonus de portée est celui de l'acteur de la barre, pas celui de la barre active", () => {
        const bar = {currentActor: holder("far", 2), currentCards: {_id: "hand-far"}};

        const data = HandBoard.prototype.buildCardRenderData.call(bar, rangedCard());

        expect(data.reachBonus).toBe(2);
        expect(data.reachFill).toBe("green");
    });

    it("deux barres affichées de front gardent chacune le leur", () => {
        const near = {currentActor: holder("near", 0), currentCards: {_id: "hand-near"}};
        const short = {currentActor: holder("short", -1), currentCards: {_id: "hand-short"}};

        expect(HandBoard.prototype.buildCardRenderData.call(near, rangedCard()).reachFill).toBe("black");
        expect(HandBoard.prototype.buildCardRenderData.call(short, rangedCard()).reachFill).toBe("firebrick");
    });
});

describe("buildCardRenderData — carte hors jeu : déjà jouée ce round, ou impayable", () => {
    let missingCost;

    /**
     * Une carte au coût en mana, squelette minimal exigé par le rendu.
     *
     * @param {object} [choice] - Les champs de son choix à surcharger.
     *
     * @returns {object} La carte.
     */
    const manaCard = (choice = {}) => ({
        _id: "card-1", name: "FQCARDTITLE.Bolt", face: 0, flags: {},
        back: {img: ""}, faces: [{img: "", text: ""}],
        system: {fq: {level: 1, class: "monk", choices: [{mana: "-3", ...choice}]}}
    });

    /**
     * La barre d'un acteur, que l'utilisateur possède ou non.
     *
     * @param {object} [options]
     * @param {boolean} [options.isOwner=false] - True si l'utilisateur possède l'acteur.
     *
     * @returns {object} La barre.
     */
    const barOf = ({isOwner = false} = {}) => ({
        currentActor: {id: "holder", isOwner, system: {abilities: {}, fq: {bonus: {range: 0}}}},
        currentCards: {_id: "hand-1"}
    });

    const render = (bar, card, options) => HandBoard.prototype.buildCardRenderData.call(bar, card, options);

    beforeEach(() => {
        missingCost = vi.spyOn(CardAffordability, "missingCost").mockReturnValue(null);
    });

    afterEach(() => {
        missingCost.mockRestore();
        globalThis.game.combat = null;
    });

    it("une carte payable et pas encore jouée reste en jeu, sans raison à donner", () => {
        const data = render(barOf(), manaCard());

        expect(data.isUnplayable).toBe(false);
        expect(data.unplayableReason).toBe("");
    });

    it.each([
        ["hp", "FQCARDENGINE.CardUnplayableHp"],
        ["action", "FQCARDENGINE.CardUnplayableAction"],
        ["mana", "FQCARDENGINE.CardUnplayableMana"],
        ["zeal", "FQCARDENGINE.CardUnplayableZeal"],
        ["drop", "FQCARDENGINE.CardUnplayableDrop"]
    ])("impayable faute de %s : hors jeu, et l'infobulle dit ce qui manque", (cost, reasonKey) => {
        missingCost.mockReturnValue(cost);

        const data = render(barOf(), manaCard());

        expect(data.isUnplayable).toBe(true);
        expect(data.isPlayedThisRound).toBe(false);
        expect(data.unplayableReason).toBe(reasonKey);
    });

    it("le coût est jugé pour la carte de la barre, sur les réserves de SON acteur", () => {
        const bar = barOf();
        const card = manaCard();
        let judgedFor;
        missingCost.mockImplementation(() => {
            judgedFor = Constants.actorCurrent;
            return null;
        });

        render(bar, card);

        expect(missingCost).toHaveBeenCalledExactlyOnceWith(card);
        expect(judgedFor).toBe(bar.currentActor);
    });

    it("déjà jouée ce round : hors jeu, la raison est le round — son coût n'est même pas regardé", () => {
        globalThis.game.combat = {round: 3};
        missingCost.mockReturnValue("mana");

        const data = render(barOf(), manaCard({hasBeenPlayed: true, playedRound: "3"}));

        expect(data.isPlayedThisRound).toBe(true);
        expect(data.isUnplayable).toBe(true);
        expect(data.unplayableReason).toBe("FQCARDENGINE.CardUnplayablePlayedThisRound");
        expect(missingCost).not.toHaveBeenCalled();
    });

    it("jouée lors d'un round précédent : elle revient en jeu, et son coût est de nouveau jugé", () => {
        globalThis.game.combat = {round: 4};

        const payable = render(barOf(), manaCard({hasBeenPlayed: true, playedRound: "3"}));
        expect(payable.isUnplayable).toBe(false);
        expect(payable.hasBeenPlayed).toBe(true);

        missingCost.mockReturnValue("mana");
        const unaffordable = render(barOf(), manaCard({hasBeenPlayed: true, playedRound: "3"}));
        expect(unaffordable.isUnplayable).toBe(true);
        expect(unaffordable.unplayableReason).toBe("FQCARDENGINE.CardUnplayableMana");
    });

    it("la révélation de pioche présente les cartes sans juger leur coût", () => {
        missingCost.mockReturnValue("mana");

        const data = render(barOf(), manaCard(), {forceFace: true});

        expect(missingCost).not.toHaveBeenCalled();
        expect(data.isUnplayable).toBe(false);
        expect(data.unplayableReason).toBe("");
    });

    describe("porteur à terre (0 point de vie)", () => {
        let blockedByDown;

        beforeEach(() => {
            blockedByDown = vi.spyOn(CardAffordability, "blockedByDown").mockReturnValue(true);
        });

        afterEach(() => {
            blockedByDown.mockRestore();
        });

        it("la carte est hors jeu, et l'infobulle dit que son porteur est à 0 point de vie", () => {
            const data = render(barOf(), manaCard());

            expect(data.isUnplayable).toBe(true);
            expect(data.unplayableReason).toBe("FQCARDENGINE.CardUnplayableDown");
        });

        it("le verdict est rendu pour la carte de la barre, sur SON acteur", () => {
            const bar = barOf();
            const card = manaCard();
            let judgedFor;
            blockedByDown.mockImplementation(() => {
                judgedFor = Constants.actorCurrent;
                return true;
            });

            render(bar, card);

            expect(blockedByDown).toHaveBeenCalledExactlyOnceWith(card);
            expect(judgedFor).toBe(bar.currentActor);
        });

        it("toute la main partage cette raison : elle passe avant « déjà jouée ce round » et avant le coût", () => {
            globalThis.game.combat = {round: 3};
            missingCost.mockReturnValue("mana");

            const played = render(barOf(), manaCard({hasBeenPlayed: true, playedRound: "3"}));
            const costly = render(barOf(), manaCard());

            expect(played.unplayableReason).toBe("FQCARDENGINE.CardUnplayableDown");
            expect(costly.unplayableReason).toBe("FQCARDENGINE.CardUnplayableDown");
            expect(missingCost).not.toHaveBeenCalled();
        });

        it("pas de halo de réactif prêt sur une carte que le porteur à terre ne peut pas jouer", () => {
            const ready = vi.spyOn(CardCondition, "isReactiveReady").mockReturnValue(true);

            const data = render(barOf({isOwner: true}), manaCard({reactive: true}));

            expect(data.isReactiveReady).toBe(false);
            expect(ready).not.toHaveBeenCalled();
            ready.mockRestore();
        });

        it("la carte qui relève son porteur reste en jeu, halo compris : son coût est jugé comme d'ordinaire", () => {
            blockedByDown.mockReturnValue(false);
            const ready = vi.spyOn(CardCondition, "isReactiveReady").mockReturnValue(true);

            const data = render(barOf({isOwner: true}), manaCard({reactive: true, hp: "4"}));

            expect(data.isUnplayable).toBe(false);
            expect(data.unplayableReason).toBe("");
            expect(data.isReactiveReady).toBe(true);
            expect(missingCost).toHaveBeenCalledTimes(1);
            ready.mockRestore();
        });

        it("la révélation de pioche ne juge pas non plus le porteur", () => {
            const data = render(barOf(), manaCard(), {forceFace: true});

            expect(blockedByDown).not.toHaveBeenCalled();
            expect(data.isUnplayable).toBe(false);
        });
    });

    it("sans espion : la barre d'un acteur à 0 point de vie grise sa carte, celle d'un acteur debout non", () => {
        const downed = barOf();
        downed.currentActor.system.attributes = {hp: {value: 0, max: 12}};
        const standing = barOf();
        standing.currentActor.system.attributes = {hp: {value: 5, max: 12}};

        expect(render(downed, manaCard()).unplayableReason).toBe("FQCARDENGINE.CardUnplayableDown");
        expect(render(standing, manaCard()).isUnplayable).toBe(false);
    });

    describe("halo du réactif prêt : il promet une carte jouable", () => {
        let ready;

        beforeEach(() => {
            ready = vi.spyOn(CardCondition, "isReactiveReady").mockReturnValue(true);
        });

        afterEach(() => {
            ready.mockRestore();
        });

        it("réactif prêt et payable : le halo s'allume", () => {
            expect(render(barOf({isOwner: true}), manaCard({reactive: true})).isReactiveReady).toBe(true);
        });

        it("réactif prêt mais impayable : pas de halo, la carte est grisée", () => {
            missingCost.mockReturnValue("mana");

            const data = render(barOf({isOwner: true}), manaCard({reactive: true}));

            expect(data.isReactiveReady).toBe(false);
            expect(data.isUnplayable).toBe(true);
            expect(ready).not.toHaveBeenCalled();
        });

        it("réactif déjà joué ce round : pas de halo non plus", () => {
            globalThis.game.combat = {round: 3};

            const data = render(barOf({isOwner: true}), manaCard({reactive: true, hasBeenPlayed: true, playedRound: "3"}));

            expect(data.isReactiveReady).toBe(false);
        });
    });

    describe("halo vert de la carte neuve : il signale l'arrivée, que la carte soit jouable ou non", () => {
        /**
         * Une carte au coût en mana qui vient d'arriver en main par génération.
         *
         * @param {object} [choice] - Les champs de son choix à surcharger.
         *
         * @returns {object} La carte.
         */
        const freshCard = (choice = {}) => ({
            ...manaCard(choice),
            flags: {[FqCardEngineModule.moduleName]: {generated: true, generatedAt: Date.now()}}
        });

        it("carte neuve et payable : le halo s'allume", () => {
            const data = render(barOf(), freshCard());

            expect(data.isGenerated).toBe(true);
            expect(data.isUnplayable).toBe(false);
        });

        it("carte neuve mais impayable : elle est grisée et garde son halo", () => {
            missingCost.mockReturnValue("mana");

            const data = render(barOf(), freshCard());

            expect(data.isGenerated).toBe(true);
            expect(data.isUnplayable).toBe(true);
        });

        it("carte neuve déjà jouée ce round : grisée, halo compris", () => {
            globalThis.game.combat = {round: 3};

            const data = render(barOf(), freshCard({hasBeenPlayed: true, playedRound: "3"}));

            expect(data.isGenerated).toBe(true);
            expect(data.isUnplayable).toBe(true);
        });

        it("carte arrivée depuis longtemps : plus de halo, même payable", () => {
            const old = {...manaCard(), flags: {[FqCardEngineModule.moduleName]: {generated: true, generatedAt: 1}}};

            expect(render(barOf(), old).isGenerated).toBe(false);
        });
    });
});

describe("renderGauges / renderDownBanner — la barre annonce son acteur à terre", () => {
    /**
     * Une barre au DOM réduit à ce que ces rendus touchent : le bloc de jauges
     * et le bandeau « À terre », tels que `hand.hbs` les pose.
     *
     * @param {object} [actor] - L'acteur que la barre tient.
     *
     * @returns {{bar: object, root: HTMLElement, banner: HTMLElement}} La barre et ses repères.
     */
    const barWith = actor => {
        const root = document.createElement("div");
        root.className = "fq-hand";
        root.innerHTML = `
            <div class="fq-hand-down" data-hand="down" style="display:none">
                <span data-down="title"></span>
                <span data-down="saves">
                    <span data-down-group="success">
                        <span class="fq-hand-down-pip"></span><span class="fq-hand-down-pip"></span>
                        <span class="fq-hand-down-pip"></span>
                    </span>
                    <span data-down-group="failure">
                        <span class="fq-hand-down-pip"></span><span class="fq-hand-down-pip"></span>
                        <span class="fq-hand-down-pip"></span>
                    </span>
                </span>
            </div>
            <div class="fq-hand-gauges" style="display:none"></div>`;
        const bar = {
            html: [root],
            currentActor: actor,
            renderDownBanner: HandBoard.prototype.renderDownBanner,
            renderStats: HandBoard.prototype.renderStats,
            announceActor: HandBoard.prototype.announceActor
        };
        return {bar, root, banner: root.querySelector("[data-hand='down']")};
    };

    const actorAt = (hp, death = {}) => ({
        id: "holder", type: "character",
        system: {attributes: {hp: {value: hp, max: 20}, death: {success: 0, failure: 0, ...death}}}
    });

    beforeEach(() => {
        globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, moduleName: "fq-card-engine"};
    });

    it("acteur à 0 point de vie : bandeau affiché et barre marquée « à terre »", () => {
        const {bar, root, banner} = barWith(actorAt(0, {success: 1, failure: 2}));

        HandBoard.prototype.renderDownBanner.call(bar);

        expect(banner.style.display).toBe("flex");
        expect(root.classList.contains("fq-hand--down")).toBe(true);
        expect(root.classList.contains("fq-hand--dead")).toBe(false);
        expect(banner.querySelectorAll("[data-down-group='failure'] .fq-hand-down-pip--on")).toHaveLength(2);
    });

    it("trois échecs : la barre est marquée « morte »", () => {
        const {bar, root} = barWith(actorAt(0, {failure: 3}));

        HandBoard.prototype.renderDownBanner.call(bar);

        expect(root.classList.contains("fq-hand--down")).toBe(true);
        expect(root.classList.contains("fq-hand--dead")).toBe(true);
    });

    it("acteur relevé : bandeau caché, marques retirées", () => {
        const {bar, root, banner} = barWith(actorAt(0, {failure: 3}));
        HandBoard.prototype.renderDownBanner.call(bar);

        bar.currentActor = actorAt(6);
        HandBoard.prototype.renderDownBanner.call(bar);

        expect(banner.style.display).toBe("none");
        expect(root.classList.contains("fq-hand--down")).toBe(false);
        expect(root.classList.contains("fq-hand--dead")).toBe(false);
    });

    it("barre sans acteur : aucun bandeau", () => {
        const {bar, root, banner} = barWith(undefined);

        HandBoard.prototype.renderDownBanner.call(bar);

        expect(banner.style.display).toBe("none");
        expect(root.classList.contains("fq-hand--down")).toBe(false);
    });

    it("barre pas encore rendue : aucune erreur", () => {
        expect(() => HandBoard.prototype.renderDownBanner.call({html: undefined, currentActor: actorAt(0)}))
            .not.toThrow();
    });

    it("le bandeau se repeint à chaque rendu des jauges — donc à chaque changement de l'acteur", () => {
        const {bar, banner} = barWith(actorAt(0));
        bar.renderDownBanner = vi.fn(HandBoard.prototype.renderDownBanner);

        HandBoard.prototype.renderGauges.call(bar);

        expect(bar.renderDownBanner).toHaveBeenCalledTimes(1);
        expect(banner.style.display).toBe("flex");
    });

    it("jauges masquées par le réglage : le bandeau s'affiche quand même", () => {
        game.settings.get = vi.fn(() => false);
        const {bar, root, banner} = barWith(actorAt(0));

        HandBoard.prototype.renderGauges.call(bar);

        expect(root.querySelector(".fq-hand-gauges").style.display).toBe("none");
        expect(root.classList.contains("fq-has-gauges")).toBe(false);
        expect(banner.style.display).toBe("flex");
    });

    describe("le personnage se relève : sa main se réveille", () => {
        let wake;

        beforeEach(() => {
            wake = vi.spyOn(HandMotion, "wake").mockImplementation(() => {});
        });

        afterEach(() => {
            vi.restoreAllMocks();
        });

        it("à terre puis relevé : la main se réveille, une fois", () => {
            const {bar} = barWith(actorAt(0));
            HandBoard.prototype.renderDownBanner.call(bar);

            bar.currentActor = actorAt(6);
            HandBoard.prototype.renderDownBanner.call(bar);
            HandBoard.prototype.renderDownBanner.call(bar);

            expect(wake).toHaveBeenCalledExactlyOnceWith(bar);
        });

        it("personnage debout : chaque rendu des jauges ne réveille rien", () => {
            const {bar} = barWith(actorAt(12));

            HandBoard.prototype.renderDownBanner.call(bar);
            HandBoard.prototype.renderDownBanner.call(bar);

            expect(wake).not.toHaveBeenCalled();
        });

        it("personnage qui tombe, puis meurt : rien ne se réveille", () => {
            const {bar} = barWith(actorAt(12));
            HandBoard.prototype.renderDownBanner.call(bar);

            bar.currentActor = actorAt(0);
            HandBoard.prototype.renderDownBanner.call(bar);
            bar.currentActor = actorAt(0, {failure: 3});
            HandBoard.prototype.renderDownBanner.call(bar);

            expect(wake).not.toHaveBeenCalled();
        });

        it("la barre passe d'un personnage à terre à un autre, debout : rien ne se réveille", () => {
            const {bar} = barWith(actorAt(0));
            HandBoard.prototype.renderDownBanner.call(bar);

            bar.currentActor = {...actorAt(9), id: "autre"};
            HandBoard.prototype.renderDownBanner.call(bar);

            expect(wake).not.toHaveBeenCalled();
        });

        it("la barre perd son personnage à terre : rien ne se réveille", () => {
            const {bar} = barWith(actorAt(0));
            HandBoard.prototype.renderDownBanner.call(bar);

            bar.currentActor = undefined;
            HandBoard.prototype.renderDownBanner.call(bar);

            expect(wake).not.toHaveBeenCalled();
        });
    });
});

describe("announceActor — la barre dit quand elle change d'acteur", () => {
    const announce = bar => HandBoard.prototype.announceActor.call(bar);

    beforeEach(() => {
        Hooks.callAll.mockClear();
    });

    it("la barre prend un acteur : le hook est appelé avec la barre", () => {
        const bar = {currentActor: {id: "fox"}};

        announce(bar);

        expect(Hooks.callAll).toHaveBeenCalledWith(HandBoard.ACTOR_CHANGED_HOOK, bar);
        expect(HandBoard.ACTOR_CHANGED_HOOK).toBe("fq-card-engine.handBarActorChanged");
    });

    it("même acteur d'un rendu à l'autre : une seule annonce", () => {
        const bar = {currentActor: {id: "fox"}};

        announce(bar);
        announce(bar);
        announce(bar);

        expect(Hooks.callAll).toHaveBeenCalledTimes(1);
    });

    it("la barre change d'acteur, puis le perd : une annonce à chaque fois", () => {
        const bar = {currentActor: {id: "fox"}};
        announce(bar);

        bar.currentActor = {id: "cat"};
        announce(bar);
        bar.currentActor = undefined;
        announce(bar);

        expect(Hooks.callAll).toHaveBeenCalledTimes(3);
    });

    it("chaque rendu des jauges passe par l'annonce", () => {
        const bar = {
            html: undefined, currentActor: {id: "fox"},
            renderStats: vi.fn(), renderDownBanner: vi.fn(), announceActor: vi.fn()
        };

        HandBoard.prototype.renderGauges.call(bar);

        expect(bar.announceActor).toHaveBeenCalledTimes(1);
    });

    it("barre retirée alors qu'elle tenait un acteur : elle l'annonce", () => {
        const bar = {currentActor: {id: "fox"}, _hookIds: {}, _drawRevealBuffer: [], _incomingCards: new Set()};
        announce(bar);
        Hooks.callAll.mockClear();

        HandBoard.prototype.remove.call(bar);

        expect(bar._removed).toBe(true);
        expect(Hooks.callAll).toHaveBeenCalledWith(HandBoard.ACTOR_CHANGED_HOOK, bar);
    });

    it("barre retirée sans avoir tenu d'acteur : rien à annoncer", () => {
        const bar = {currentActor: undefined, _hookIds: {}, _drawRevealBuffer: [], _incomingCards: new Set()};
        announce(bar);
        Hooks.callAll.mockClear();

        HandBoard.prototype.remove.call(bar);

        expect(Hooks.callAll).not.toHaveBeenCalled();
    });
});

describe("onActorUpdated — la barre suit les réserves de SON acteur", () => {
    /**
     * Une barre minimale tenue par un acteur, aux rendus espionnés.
     *
     * @returns {object} La barre.
     */
    const barOf = () => ({
        currentActor: {id: "holder"},
        renderGauges: vi.fn(),
        _debouncedUpdate: vi.fn()
    });

    const notify = (bar, actor, change) => HandBoard.prototype.onActorUpdated.call(bar, actor, change);

    it.each([
        ["points d'action", {system: {fq: {action: {value: 1}}}}],
        ["mana", {system: {fq: {mana: {value: 0}}}}],
        ["zèle", {system: {fq: {zeal: {value: 2}}}}],
        ["points de vie", {system: {attributes: {hp: {value: 7}}}}]
    ])("%s de son acteur : jauges repeintes et cartes redessinées", (_label, change) => {
        const bar = barOf();

        notify(bar, {id: "holder"}, change);

        expect(bar.renderGauges).toHaveBeenCalledTimes(1);
        expect(bar._debouncedUpdate).toHaveBeenCalledTimes(1);
    });

    it("autre changement de son acteur : les jauges seules, les cartes ne sont pas redessinées", () => {
        const bar = barOf();

        notify(bar, {id: "holder"}, {name: "Héros"});
        notify(bar, {id: "holder"}, {system: {fq: {mana: {max: 12}}}});
        notify(bar, {id: "holder"}, undefined);

        expect(bar.renderGauges).toHaveBeenCalledTimes(3);
        expect(bar._debouncedUpdate).not.toHaveBeenCalled();
    });

    it("réserve d'un AUTRE acteur : la barre ne bouge pas", () => {
        const bar = barOf();

        notify(bar, {id: "someone-else"}, {system: {fq: {action: {value: 0}}}});

        expect(bar.renderGauges).not.toHaveBeenCalled();
        expect(bar._debouncedUpdate).not.toHaveBeenCalled();
    });

    it("barre sans acteur : une mise à jour sans acteur ne la concerne pas plus qu'une autre", () => {
        const bar = {...barOf(), currentActor: undefined};

        notify(bar, {id: "holder"}, {system: {fq: {action: {value: 0}}}});

        expect(bar.renderGauges).not.toHaveBeenCalled();
        expect(bar._debouncedUpdate).not.toHaveBeenCalled();
    });
});

describe("carte armée — la main la montre dès sa préparation", () => {
    const MODULE = "fq-card-engine";
    const HAND_ID = "hand-mine";
    let previousFacade;

    /**
     * Une carte de la main, armée ou non.
     *
     * @param {object}  [options]          - Les options.
     * @param {boolean} [options.prepared] - True si la carte porte une préparation.
     * @param {string}  [options.handId]   - L'id de la main qui la tient.
     *
     * @returns {object} La carte.
     */
    const handCard = ({prepared = false, handId = HAND_ID} = {}) => ({
        id: "card-1", _id: "card-1", name: "FQCARDTITLE.Trap", face: 0,
        flags: prepared ? {[MODULE]: {prepared: {fd: {}, toId: null}}} : {},
        back: {img: ""}, faces: [{img: "", text: ""}], parent: {_id: handId},
        system: {fq: {level: 1, class: "trapper", choices: [{reactive: true}]}}
    });

    /**
     * Une barre réduite à ce que lisent `onCardUpdated` et le rendu d'une carte.
     *
     * @returns {object} La barre, dont `update` est espionné.
     */
    const makeBar = () => ({
        currentActor: {id: "mine", isOwner: false, system: {abilities: {}, fq: {bonus: {}}}},
        currentCards: {_id: HAND_ID},
        update: vi.fn()
    });

    beforeEach(() => {
        previousFacade = globalThis.FqCardEngineModule;
        globalThis.FqCardEngineModule = {...previousFacade, moduleName: MODULE};
    });

    afterEach(() => {
        globalThis.FqCardEngineModule = previousFacade;
        vi.useRealTimers();
    });

    describe("touchesPreparation", () => {
        it("reconnaît la préparation posée, remise à null, ou retirée par une clé de suppression", () => {
            expect(HandBoard.touchesPreparation({flags: {[MODULE]: {prepared: {fd: {}}}}})).toBe(true);
            expect(HandBoard.touchesPreparation({flags: {[MODULE]: {prepared: null}}})).toBe(true);
            expect(HandBoard.touchesPreparation({flags: {[MODULE]: {"-=prepared": null}}})).toBe(true);
        });

        it("ignore les autres drapeaux du module, ceux des autres modules et les mises à jour sans drapeau", () => {
            expect(HandBoard.touchesPreparation({flags: {[MODULE]: {generatedAt: 12}}})).toBe(false);
            expect(HandBoard.touchesPreparation({flags: {autre: {prepared: true}}})).toBe(false);
            expect(HandBoard.touchesPreparation({sort: 3})).toBe(false);
            expect(HandBoard.touchesPreparation(undefined)).toBe(false);
        });
    });

    describe("onCardUpdated", () => {
        it("préparation posée sur une carte de SA main -> la barre se redessine aussitôt", () => {
            const bar = makeBar();

            HandBoard.prototype.onCardUpdated.call(bar, handCard({prepared: true}),
                {flags: {[MODULE]: {prepared: {fd: {}}}}});

            expect(bar.update).toHaveBeenCalledTimes(1);
        });

        it("préparation levée -> la barre se redessine aussi, pour retirer l'habillage", () => {
            const bar = makeBar();

            HandBoard.prototype.onCardUpdated.call(bar, handCard(), {flags: {[MODULE]: {"-=prepared": null}}});

            expect(bar.update).toHaveBeenCalledTimes(1);
        });

        it("préparation d'une carte d'une AUTRE main -> la barre ne bouge pas", () => {
            const bar = makeBar();

            HandBoard.prototype.onCardUpdated.call(bar, handCard({prepared: true, handId: "hand-other"}),
                {flags: {[MODULE]: {prepared: {fd: {}}}}});

            expect(bar.update).not.toHaveBeenCalled();
        });

        it("carte piochée, déplacée, retournée ou modifiée -> la barre se redessine comme avant", () => {
            for (const changes of [{drawn: true}, {sort: 2}, {face: 0}, {system: {fq: {choices: []}}}]) {
                const bar = makeBar();

                HandBoard.prototype.onCardUpdated.call(bar, handCard(), changes);

                expect(bar.update).toHaveBeenCalledTimes(1);
            }
        });

        it("changement sans effet sur l'affichage -> aucun rendu", () => {
            const bar = makeBar();

            HandBoard.prototype.onCardUpdated.call(bar, handCard(), {flags: {[MODULE]: {generatedAt: 12}}});
            HandBoard.prototype.onCardUpdated.call(bar, handCard(), {name: "Autre"});

            expect(bar.update).not.toHaveBeenCalled();
        });
    });

    describe("éclat d'armement (isArming)", () => {
        it("joué au rendu qui suit la préparation, plus à ceux d'après", () => {
            vi.useFakeTimers();
            const bar = makeBar();
            const card = handCard({prepared: true});

            HandBoard.prototype.onCardUpdated.call(bar, card, {flags: {[MODULE]: {prepared: {fd: {}}}}});

            expect(HandBoard.prototype.buildCardRenderData.call(bar, card)).toMatchObject({isPrepared: true, isArming: true});

            vi.advanceTimersByTime(5000);

            expect(HandBoard.prototype.buildCardRenderData.call(bar, card)).toMatchObject({isPrepared: true, isArming: false});
        });

        it("une carte armée avant l'ouverture de la barre garde son habillage, sans éclat", () => {
            const data = HandBoard.prototype.buildCardRenderData.call(makeBar(), handCard({prepared: true}));

            expect(data).toMatchObject({isPrepared: true, isArming: false});
        });

        it("une carte désarmée dans l'instant ne joue plus rien", () => {
            const bar = makeBar();
            HandBoard.prototype.onCardUpdated.call(bar, handCard({prepared: true}),
                {flags: {[MODULE]: {prepared: {fd: {}}}}});
            const disarmed = handCard();

            HandBoard.prototype.onCardUpdated.call(bar, disarmed, {flags: {[MODULE]: {"-=prepared": null}}});

            expect(HandBoard.prototype.buildCardRenderData.call(bar, disarmed))
                .toMatchObject({isPrepared: false, isArming: false});
        });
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
 * La barre ne met plus en scène la révélation de ses cartes piochées : elle la
 * confie à `DrawReveal` (tests/window/draw-reveal.test.js), à qui elle dit qui
 * elle est et comment rendre ses cartes.
 */
describe("flushDrawReveal", () => {
    let show;

    /**
     * Construit une barre minimale, son tampon de cartes piochées déjà garni.
     *
     * @param {object[]} cards - Les cartes en tampon.
     *
     * @returns {object} La barre.
     */
    function givenBar(cards) {
        return {
            id: 2,
            currentActor: {name: "Aldric"},
            _drawRevealBuffer: [...cards],
            _drawRevealTimer: null,
            _incomingCards: new Set(cards.map(card => card.id)),
            flushDrawReveal: HandBoard.prototype.flushDrawReveal,
            drawRevealSource: HandBoard.prototype.drawRevealSource,
            settleDrawn: HandBoard.prototype.settleDrawn
        };
    }

    beforeEach(() => {
        show = vi.spyOn(DrawReveal, "show").mockResolvedValue(undefined);
    });

    afterEach(() => {
        show.mockRestore();
    });

    it("fait révéler le tampon au nom de SA barre, puis le vide", () => {
        const bar = givenBar([{id: "c1"}, {id: "c2"}]);

        bar.flushDrawReveal();

        expect(show).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({id: 2, label: "Aldric"}), [{id: "c1"}, {id: "c2"}]);
        expect(bar._drawRevealBuffer).toEqual([]);
    });

    it("tampon vide : ne révèle rien", () => {
        givenBar([]).flushDrawReveal();

        expect(show).not.toHaveBeenCalled();
    });

    it("une révélation impossible est journalisée, sans rien lever", async () => {
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
        show.mockRejectedValue(new Error("gabarit cassé"));

        expect(() => givenBar([{id: "c1"}]).flushDrawReveal()).not.toThrow();
        await Promise.resolve();
        await Promise.resolve();

        expect(consoleError).toHaveBeenCalledTimes(1);
        consoleError.mockRestore();
    });

    it("une révélation impossible ne laisse aucune carte cachée dans la main", async () => {
        const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
        show.mockRejectedValue(new Error("gabarit cassé"));
        const bar = givenBar([{id: "c1"}, {id: "c2"}]);

        bar.flushDrawReveal();
        await Promise.resolve();
        await Promise.resolve();

        expect(bar._incomingCards.size).toBe(0);
        consoleError.mockRestore();
    });
});

describe("drawRevealSource — ce que la barre fournit à la révélation de ses cartes", () => {
    let previousJQuery;
    let previousFacade;

    /**
     * Une barre minimale apte à décrire sa source de révélation.
     *
     * @param {object} [overrides] - Les membres à surcharger.
     *
     * @returns {object} La barre.
     */
    function givenBar(overrides = {}) {
        return {
            id: 3,
            currentActor: {name: "Mirelle"},
            buildCardRenderData: vi.fn(() => ({name: "Carte"})),
            drawRevealSource: HandBoard.prototype.drawRevealSource,
            renderRevealCard: HandBoard.prototype.renderRevealCard,
            ...overrides
        };
    }

    beforeEach(() => {
        previousJQuery = globalThis.$;
        previousFacade = globalThis.FqCardEngineModule;
        globalThis.$ = html => {
            const holder = document.createElement("div");
            holder.innerHTML = String(html).trim();
            return [holder.firstElementChild];
        };
        globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, pendingShuffleReveal: null};
    });

    afterEach(() => {
        globalThis.$ = previousJQuery;
        globalThis.FqCardEngineModule = previousFacade;
    });

    it("elle se nomme : son identifiant, et le nom de son personnage", () => {
        const source = givenBar().drawRevealSource();

        expect(source.id).toBe(3);
        expect(source.label).toBe("Mirelle");
    });

    it("barre sans acteur : pas de nom, mais une source quand même", () => {
        expect(givenBar({currentActor: undefined}).drawRevealSource().label).toBe("");
    });

    it("elle rend ses cartes face avant, par le gabarit de la main, sans les juger", async () => {
        const bar = givenBar();
        const card = {id: "c1"};

        const el = await bar.drawRevealSource().renderCard(card);

        expect(bar.buildCardRenderData).toHaveBeenCalledExactlyOnceWith(card, {forceFace: true});
        expect(el).toBeInstanceOf(HTMLElement);
        expect(el.textContent).toContain("modules/fq-card-engine/src/templates/board/card.hbs");
        expect(el.textContent).toContain("\"name\":\"Carte\"");
    });

    it("elle donne l'image de dos de chaque carte", () => {
        const source = givenBar().drawRevealSource();

        expect(source.backImage({back: {img: "dos.png"}, faces: [{img: "face.png"}], face: 0})).toBe("dos.png");
    });

    it("elle sait ajuster les descriptions d'un conteneur, sans rien lever sur un conteneur vide", () => {
        const source = givenBar().drawRevealSource();

        expect(() => source.fit(document.createElement("div"))).not.toThrow();
    });

    it("elle dit où chaque carte est posée dans sa main", () => {
        const slot = document.createElement("div");
        const bar = givenBar({revealSlot: vi.fn(() => slot)});
        const card = {id: "c1"};

        expect(bar.drawRevealSource().slot(card)).toBe(slot);
        expect(bar.revealSlot).toHaveBeenCalledExactlyOnceWith(card);
    });

    it("elle reprend ses cartes une fois révélées, posées ou non", () => {
        const bar = givenBar({settleDrawn: vi.fn()});
        const cards = [{id: "c1"}];

        bar.drawRevealSource().settle(cards, true);

        expect(bar.settleDrawn).toHaveBeenCalledExactlyOnceWith(cards, true);
    });

    describe("bannière de remélange", () => {
        it("un remélange tout frais : le titre, sans bilan de fatigue quand il n'a rien coûté", () => {
            globalThis.FqCardEngineModule.pendingShuffleReveal = {at: Date.now(), fatigue: null};

            expect(givenBar().drawRevealSource().takeBanner())
                .toEqual({title: "FQCARDENGINE.InfoMsgDeckShuffledSelf", detail: null});
        });

        it("un remélange qui a coûté un rang d'épuisement : le bilan accompagne le titre", () => {
            globalThis.FqCardEngineModule.pendingShuffleReveal = {at: Date.now(), fatigue: {level: 2, damage: 5}};

            const banner = HandBoard.takeShuffleBanner();

            expect(banner.title).toBe("FQCARDENGINE.InfoMsgDeckShuffledSelf");
            expect(banner.detail).toEqual(expect.stringContaining("FQCARDENGINE.InfoMsgDeckFatigue"));
        });

        it("la bannière est consommée : elle ne s'affichera qu'une fois", () => {
            globalThis.FqCardEngineModule.pendingShuffleReveal = {at: Date.now(), fatigue: null};

            expect(HandBoard.takeShuffleBanner()).not.toBeNull();
            expect(HandBoard.takeShuffleBanner()).toBeNull();
            expect(globalThis.FqCardEngineModule.pendingShuffleReveal).toBeNull();
        });

        it("un remélange vieux de dix secondes ne s'annonce plus, et ne reste pas en attente", () => {
            globalThis.FqCardEngineModule.pendingShuffleReveal = {at: Date.now() - 10000, fatigue: null};

            expect(HandBoard.takeShuffleBanner()).toBeNull();
            expect(globalThis.FqCardEngineModule.pendingShuffleReveal).toBeNull();
        });

        it("aucun remélange : aucune bannière", () => {
            expect(HandBoard.takeShuffleBanner()).toBeNull();
        });
    });
});

describe("renderStats — la plaque de réserves de la disposition « main principale »", () => {
    let settings;

    /**
     * Construit une barre pourvue de sa plaque de réserves, comme `hand.hbs`.
     *
     * @param {object} [actor] - L'acteur que la barre tient.
     *
     * @returns {{bar: object, root: HTMLElement, stats: HTMLElement}} La barre et ses repères.
     */
    function barWith(actor) {
        const root = document.createElement("div");
        root.className = "fq-hand";
        root.innerHTML = "<div class='fq-hand-gauges'></div><div class='fq-hand-plates'>"
            + "<div data-hand='plate'></div><div class='fq-hand-stats' data-hand='stats'></div></div>";
        const bar = {
            html: [root],
            currentActor: actor,
            renderStats: HandBoard.prototype.renderStats,
            renderDownBanner: vi.fn(),
            announceActor: vi.fn()
        };
        return {bar, root, stats: root.querySelector("[data-hand='stats']")};
    }

    const actor = {
        id: "cat",
        system: {fq: {action: {value: 6, max: 10}, attributes: {critical: 12, evasion: 8}}}
    };

    beforeEach(() => {
        settings = {};
        game.settings.get = vi.fn((module, key) => settings[`${module}.${key}`]);
        globalThis.FqCardEngineModule = {...globalThis.FqCardEngineModule, moduleName: "fq-card-engine"};
    });

    it("peint les réserves et les scores de l'acteur de la barre, et marque la barre", () => {
        const {bar, root, stats} = barWith(actor);

        HandBoard.prototype.renderStats.call(bar);

        expect(stats.textContent).toBe("⚡6/10💥12💨8");
        expect(root.classList.contains("fq-has-stats")).toBe(true);
    });

    it("barre sans acteur : plaque vide, marque retirée", () => {
        const {bar, root, stats} = barWith(actor);
        HandBoard.prototype.renderStats.call(bar);

        bar.currentActor = undefined;
        HandBoard.prototype.renderStats.call(bar);

        expect(stats.children).toHaveLength(0);
        expect(root.classList.contains("fq-has-stats")).toBe(false);
    });

    it("masquée par le réglage du joueur : plaque vide, marque retirée", () => {
        settings["fq-card-engine.ShowHandStats"] = false;
        const {bar, root, stats} = barWith(actor);

        HandBoard.prototype.renderStats.call(bar);

        expect(stats.children).toHaveLength(0);
        expect(root.classList.contains("fq-has-stats")).toBe(false);
    });

    it("se repeint avec les jauges — donc à chaque changement de l'acteur", () => {
        const {bar, stats} = barWith(actor);

        HandBoard.prototype.renderGauges.call(bar);
        bar.currentActor = {id: "cat", system: {fq: {action: {value: 4, max: 10}}}};
        HandBoard.prototype.renderGauges.call(bar);

        expect(stats.textContent).toBe("⚡4/10💥0💨0");
    });

    it("barre pas encore rendue : aucune erreur", () => {
        expect(() => HandBoard.prototype.renderStats.call({html: undefined, currentActor: actor})).not.toThrow();
    });
});

describe("renderStats — la plaque refaite retrouve l'aperçu de coût de la carte survolée", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("l'aperçu est repeint après la plaque, pas avant", () => {
        const root = document.createElement("div");
        root.innerHTML = "<div class='fq-hand-stats' data-hand='stats'></div>";
        const order = [];
        const stats = root.querySelector("[data-hand='stats']");
        vi.spyOn(CostPreview, "paint").mockImplementation(() => order.push(stats.childElementCount > 0 ? "plaque peinte" : "plaque vide"));
        game.settings.get = vi.fn(() => true);

        HandBoard.prototype.renderStats.call({html: [root], currentActor: {
            id: "cat", system: {fq: {action: {value: 6, max: 10}, attributes: {critical: 12, evasion: 8}}}
        }});

        expect(order).toEqual(["plaque peinte"]);
    });

    it("barre sans acteur ou pas encore rendue : l'aperçu est repeint quand même, sans lever", () => {
        const paint = vi.spyOn(CostPreview, "paint").mockImplementation(() => {});

        expect(() => HandBoard.prototype.renderStats.call({html: undefined, currentActor: undefined})).not.toThrow();

        expect(paint).toHaveBeenCalledTimes(1);
    });
});

describe("previewCard — la carte survolée dit ce qu'elle coûterait à l'acteur de la barre, et jusqu'où elle porte", () => {
    let show;
    let clear;
    let showReach;
    let clearReach;
    let shownId;
    let zone;

    const actor = {id: "cat"};
    const cards = [{id: "c1", face: 0}, {id: "c2", face: 0}, {id: "caché", face: null}];

    /**
     * Construit une barre et sa zone de cartes : trois cartes, dont une face cachée.
     *
     * @param {object} [overrides] - Les membres de la barre à surcharger.
     *
     * @returns {object} La barre.
     */
    function makeBar(overrides = {}) {
        return {currentActor: actor, currentCards: {cards: {contents: cards}}, ...overrides};
    }

    /** Un survol dont la cible est la carte donnée, ou un élément posé dessus. */
    const over = (id, inner = false) => {
        const card = zone.querySelector(`[data-card-id="${id}"]`);
        return {target: inner ? card.firstElementChild : card};
    };

    const hover = (bar, event) => HandBoard.prototype.previewCard.call(bar, event);

    beforeEach(() => {
        zone = document.createElement("div");
        zone.innerHTML = cards.map(card => `<div class="fq-card" data-card-id="${card.id}"><img></div>`).join("")
            + "<div class='fq-hand-footer'></div>";
        document.body.append(zone);
        shownId = null;
        show = vi.spyOn(CostPreview, "show").mockImplementation((_actor, card) => {
            shownId = card?.id ?? null;
        });
        clear = vi.spyOn(CostPreview, "clear").mockImplementation(() => {
            shownId = null;
        });
        vi.spyOn(CostPreview, "cardId", "get").mockImplementation(() => shownId);
        showReach = vi.spyOn(ReachPreview, "show").mockImplementation(() => {});
        clearReach = vi.spyOn(ReachPreview, "clear").mockImplementation(() => {});
        vi.spyOn(ReachPreview, "cardId", "get").mockImplementation(() => shownId);
    });

    afterEach(() => {
        zone.remove();
        vi.restoreAllMocks();
    });

    it("la souris entre sur une carte : son coût est montré pour l'acteur de la barre", () => {
        const bar = makeBar();

        hover(bar, over("c1"));

        expect(show).toHaveBeenCalledExactlyOnceWith(actor, cards[0]);
    });

    it("sa portée aussi, depuis le jeton de l'acteur de la barre", () => {
        const bar = makeBar();

        hover(bar, over("c1"));
        hover(bar, over("c2"));

        expect(showReach.mock.calls).toEqual([[actor, cards[0]], [actor, cards[1]]]);
        expect(clearReach).not.toHaveBeenCalled();
    });

    it("les deux aperçus s'effacent ensemble", () => {
        const bar = makeBar();
        hover(bar, over("c1"));

        hover(bar, null);

        expect(clear).toHaveBeenCalledTimes(1);
        expect(clearReach).toHaveBeenCalledTimes(1);
    });

    it("seul l'aperçu de portée est en cours — carte sans coût, autre aperçu repris ailleurs : il s'efface quand même", () => {
        const bar = makeBar();
        hover(bar, over("c1"));
        vi.spyOn(CostPreview, "cardId", "get").mockImplementation(() => "ailleurs");

        hover(bar, null);

        expect(clearReach).toHaveBeenCalledTimes(1);
    });

    it("la cible est un élément de la carte — son image : c'est bien cette carte", () => {
        const bar = makeBar();

        hover(bar, over("c2", true));

        expect(show).toHaveBeenCalledExactlyOnceWith(actor, cards[1]);
    });

    it("la souris se promène sur la même carte : rien n'est recalculé", () => {
        const bar = makeBar();

        hover(bar, over("c1"));
        hover(bar, over("c1", true));
        hover(bar, over("c1"));

        expect(show).toHaveBeenCalledTimes(1);
        expect(clear).not.toHaveBeenCalled();
    });

    it("d'une carte à sa voisine : l'aperçu passe à la voisine, sans s'effacer entre les deux", () => {
        const bar = makeBar();

        hover(bar, over("c1"));
        hover(bar, over("c2"));

        expect(show).toHaveBeenLastCalledWith(actor, cards[1]);
        expect(clear).not.toHaveBeenCalled();
    });

    it("la souris passe de la carte au reste de la barre : l'aperçu s'efface", () => {
        const bar = makeBar();
        hover(bar, over("c1"));

        hover(bar, {target: zone.querySelector(".fq-hand-footer")});

        expect(clear).toHaveBeenCalledTimes(1);
    });

    it("la souris quitte la barre : l'aperçu s'efface", () => {
        const bar = makeBar();
        hover(bar, over("c1"));

        hover(bar, null);

        expect(clear).toHaveBeenCalledTimes(1);
        expect(bar._hoveredCardId).toBeNull();
    });

    it("une carte face cachée ne dit rien de son coût, et efface l'aperçu de la précédente", () => {
        const bar = makeBar();

        hover(bar, over("caché"));
        expect(show).not.toHaveBeenCalled();
        expect(showReach).not.toHaveBeenCalled();

        hover(bar, over("c1"));
        hover(bar, over("caché"));
        expect(clear).toHaveBeenCalledTimes(1);
    });

    it("barre sans acteur, ou sans main : pas d'aperçu", () => {
        hover(makeBar({currentActor: undefined}), over("c1"));
        hover(makeBar({currentCards: undefined}), over("c1"));

        expect(show).not.toHaveBeenCalled();
    });

    it("carte survolée absente de la main — retirée entre-temps : pas d'aperçu", () => {
        const bar = makeBar({currentCards: {cards: {contents: [cards[1]]}}});

        hover(bar, over("c1"));

        expect(show).not.toHaveBeenCalled();
    });

    it("la souris quitte une barre qui ne montrait rien : l'aperçu d'une autre barre n'est pas effacé", () => {
        // Une autre barre montre l'aperçu d'une de ses cartes.
        shownId = "ailleurs";
        const bar = makeBar();
        hover(bar, over("caché"));

        hover(bar, null);

        expect(clear).not.toHaveBeenCalled();
        expect(clearReach).not.toHaveBeenCalled();
        expect(shownId).toBe("ailleurs");
    });

    it("événement sans cible exploitable : traité comme une sortie", () => {
        const bar = makeBar();
        hover(bar, over("c1"));

        expect(() => hover(bar, {target: null})).not.toThrow();
        expect(clear).toHaveBeenCalledTimes(1);
    });
});

describe("renderPlate — la plaque de nom de la disposition « main principale »", () => {
    let previousFormat;

    /**
     * Construit la racine d'une barre pourvue de sa plaque, comme `hand.hbs`.
     *
     * @returns {HTMLElement} La racine.
     */
    function makeRoot() {
        const root = document.createElement("div");
        root.innerHTML = "<div data-hand='plate'><img data-plate='avatar' src=''/>"
            + "<span data-plate='name'></span><span data-plate='count'></span></div>";
        return root;
    }

    /** Ce que la plaque montre : portrait, nom, nombre de cartes. */
    function read(root) {
        const avatar = root.querySelector("[data-plate='avatar']");
        const count = root.querySelector("[data-plate='count']");
        return {
            img: avatar.style.display === "none" ? null : avatar.getAttribute("src"),
            name: root.querySelector("[data-plate='name']").textContent,
            count: count.style.display === "none" ? null : count.textContent,
            empty: root.querySelector("[data-hand='plate']").classList.contains("fq-hand-plate--empty")
        };
    }

    beforeEach(() => {
        previousFormat = game.i18n.format;
        game.i18n.format = vi.fn((key, data) => `${key}:${data.count}`);
        game.i18n.lang = "fr";
    });

    afterEach(() => {
        game.i18n.format = previousFormat;
        delete game.i18n.lang;
    });

    it("portrait et nom de l'acteur de la barre, nombre de cartes de sa main", () => {
        const root = makeRoot();
        const bar = {
            html: [root], playerBarCount: 0,
            currentActor: {id: "cat", name: "Pakhur", img: "pakhur.png"},
            currentCards: {name: "Main", cards: {size: 11}}
        };

        HandBoard.prototype.renderPlate.call(bar);

        expect(read(root)).toEqual({
            img: "pakhur.png", name: "Pakhur", count: "FQCARDENGINE.HandCardCountOther:11", empty: false
        });
    });

    it("plusieurs barres pour un même personnage : son rang suit le nom", () => {
        const root = makeRoot();

        HandBoard.prototype.renderPlate.call({
            html: [root], playerBarCount: 1, currentActor: {id: "cat", name: "Pakhur", img: "pakhur.png"}
        });

        expect(read(root).name).toBe("Pakhur 2");
    });

    it("barre sans acteur : « main libre », sans portrait ni compte", () => {
        const root = makeRoot();

        HandBoard.prototype.renderPlate.call({html: [root], playerBarCount: 0});

        expect(read(root)).toEqual({img: null, name: "FQCARDENGINE.HandPlateEmpty", count: null, empty: true});
    });

    it("acteur dont la main n'existe pas encore : le nom, sans compte de cartes", () => {
        const root = makeRoot();

        HandBoard.prototype.renderPlate.call({
            html: [root], playerBarCount: 0, currentActor: {id: "cat", name: "Pakhur", img: "pakhur.png"}
        });

        expect(read(root)).toEqual({img: "pakhur.png", name: "Pakhur", count: null, empty: false});
    });

    it("sans plaque dans le gabarit — barre pas encore rendue — ne fait rien", () => {
        expect(() => HandBoard.prototype.renderPlate.call({html: [document.createElement("div")]})).not.toThrow();
        expect(() => HandBoard.prototype.renderPlate.call({})).not.toThrow();
    });

    describe("cardCountLabel — le pluriel suit la langue du joueur", () => {
        it("français : zéro et un s'accordent au singulier", () => {
            game.i18n.lang = "fr";

            expect(HandBoard.cardCountLabel(0)).toBe("FQCARDENGINE.HandCardCountOne:0");
            expect(HandBoard.cardCountLabel(1)).toBe("FQCARDENGINE.HandCardCountOne:1");
            expect(HandBoard.cardCountLabel(2)).toBe("FQCARDENGINE.HandCardCountOther:2");
        });

        it("anglais : seul un s'accorde au singulier", () => {
            game.i18n.lang = "en";

            expect(HandBoard.cardCountLabel(0)).toBe("FQCARDENGINE.HandCardCountOther:0");
            expect(HandBoard.cardCountLabel(1)).toBe("FQCARDENGINE.HandCardCountOne:1");
        });
    });
});

describe("interceptMiniPointer — une miniature ne se joue pas, elle passe devant", () => {
    /**
     * Construit une barre, rangée en miniature ou non.
     *
     * @param {boolean} mini - True pour une miniature.
     *
     * @returns {object} La barre.
     */
    function makeBar(mini) {
        const root = document.createElement("div");
        root.className = mini ? "fq-hand fq-hand--mini" : "fq-hand fq-hand--main";
        return {id: 3, html: [root], currentActor: {id: "owl"}, bringToFront: vi.fn()};
    }

    /** Un événement de pointeur espionné. */
    function makeEvent(type) {
        return {type, preventDefault: vi.fn(), stopPropagation: vi.fn()};
    }

    it("clic sur une miniature : pris avant les cartes, la barre passe devant", () => {
        const bar = makeBar(true);
        const event = makeEvent("click");

        expect(HandBoard.prototype.interceptMiniPointer.call(bar, event)).toBe(true);

        expect(event.stopPropagation).toHaveBeenCalledTimes(1);
        expect(event.preventDefault).toHaveBeenCalledTimes(1);
        expect(bar.bringToFront).toHaveBeenCalledTimes(1);
    });

    it("clic droit sur une miniature : pris lui aussi — aucune carte retournée — sans changer de main", () => {
        const bar = makeBar(true);
        const event = makeEvent("contextmenu");

        expect(HandBoard.prototype.interceptMiniPointer.call(bar, event)).toBe(true);

        expect(event.stopPropagation).toHaveBeenCalledTimes(1);
        expect(bar.bringToFront).not.toHaveBeenCalled();
    });

    it("main principale, ou barre empilée : le clic suit son cours", () => {
        const bar = makeBar(false);
        const event = makeEvent("click");

        expect(HandBoard.prototype.interceptMiniPointer.call(bar, event)).toBe(false);

        expect(event.stopPropagation).not.toHaveBeenCalled();
        expect(bar.bringToFront).not.toHaveBeenCalled();
    });

    it("bringToFront : la barre devient la main principale, son acteur celui des affichages hors jeu", () => {
        const pick = vi.spyOn(HandLayout, "pick").mockImplementation(() => {});
        const bar = makeBar(true);

        HandBoard.prototype.bringToFront.call(bar);

        expect(pick).toHaveBeenCalledWith(bar);
        expect(ActorContext.focusedId).toBe("owl");
        pick.mockRestore();
    });
});

describe("la pioche rejoint la main — les cartes tenues cachées le temps de leur révélation", () => {
    let zone;

    /**
     * Pose dans la page la zone de cartes d'une barre, garnie de cartes.
     *
     * @param {number}   id    - L'identifiant de la barre.
     * @param {string[]} cards - Les identifiants de ses cartes.
     *
     * @returns {Element} La zone.
     */
    function givenZone(id, cards) {
        const element = document.createElement("div");
        element.id = "fq-card-engine-card-container-" + id;
        element.className = "fq-card-zone";
        for (const cardId of cards) {
            const card = document.createElement("div");
            card.className = "fq-card";
            card.dataset.cardId = cardId;
            element.append(card);
        }
        document.body.append(element);
        return element;
    }

    const cardOf = id => zone.querySelector(`[data-card-id="${id}"]`);

    /**
     * Donne à un élément la place qu'il occuperait à l'écran.
     *
     * @param {Element} element - L'élément.
     * @param {object}  rect    - Son rectangle englobant.
     *
     * @returns {Element} L'élément.
     */
    function placed(element, rect) {
        element.getBoundingClientRect = () => ({right: rect.left + rect.width, bottom: rect.top + rect.height, ...rect});
        return element;
    }

    /**
     * Une barre minimale, apte à tenir et rendre ses cartes piochées.
     *
     * @param {object} [overrides] - Les membres à surcharger.
     *
     * @returns {object} La barre.
     */
    function givenBar(overrides = {}) {
        return {
            id: 5,
            _drawRevealBuffer: [],
            _drawRevealTimer: null,
            _incomingCards: new Set(),
            bufferDrawReveal: HandBoard.prototype.bufferDrawReveal,
            flushDrawReveal: vi.fn(),
            heldCards: HandBoard.prototype.heldCards,
            revealSlot: HandBoard.prototype.revealSlot,
            settleDrawn: HandBoard.prototype.settleDrawn,
            ...overrides
        };
    }

    beforeEach(() => {
        vi.useFakeTimers();
        DrawReveal.cancel = null;
        DrawReveal.join = null;
        zone = givenZone(5, ["c1", "c2", "c3"]);
    });

    afterEach(() => {
        vi.runOnlyPendingTimers();
        vi.useRealTimers();
        DrawReveal.cancel = null;
        DrawReveal.join = null;
        document.body.innerHTML = "";
    });

    describe("bufferDrawReveal", () => {
        it("la carte piochée est tenue cachée dès la pioche, avant même sa révélation", () => {
            const bar = givenBar();

            bar.bufferDrawReveal({id: "c2"});

            expect([...bar._incomingCards]).toEqual(["c2"]);
            expect(bar._drawRevealBuffer).toEqual([{id: "c2"}]);
            expect(bar.flushDrawReveal).not.toHaveBeenCalled();
        });

        it("les cartes d'une même pioche sont révélées ensemble, un instant plus tard", () => {
            const bar = givenBar();

            bar.bufferDrawReveal({id: "c1"});
            vi.advanceTimersByTime(50);
            bar.bufferDrawReveal({id: "c2"});
            vi.advanceTimersByTime(79);
            expect(bar.flushDrawReveal).not.toHaveBeenCalled();

            vi.advanceTimersByTime(1);

            expect(bar.flushDrawReveal).toHaveBeenCalledTimes(1);
            expect(bar._drawRevealTimer).toBeNull();
            expect([...bar._incomingCards]).toEqual(["c1", "c2"]);
        });
    });

    describe("heldCards", () => {
        it("pioche en cours de regroupement : ses cartes restent tenues", () => {
            const bar = givenBar({_incomingCards: new Set(["c1"]), _drawRevealTimer: 12});

            expect([...bar.heldCards()]).toEqual(["c1"]);
        });

        it("révélation en préparation ou à l'écran : ses cartes restent tenues", () => {
            const bar = givenBar({_incomingCards: new Set(["c1"])});

            DrawReveal.join = () => true;
            expect([...bar.heldCards()]).toEqual(["c1"]);

            DrawReveal.join = null;
            DrawReveal.cancel = () => {};
            expect([...bar.heldCards()]).toEqual(["c1"]);
        });

        it("plus aucune révélation en vue : plus rien n'est tenu — une carte ne reste jamais cachée", () => {
            const bar = givenBar({_incomingCards: new Set(["c1", "c2"])});

            expect(bar.heldCards().size).toBe(0);
            expect(bar._incomingCards.size).toBe(0);
        });

        it("rien de tenu : rien à faire", () => {
            expect(givenBar().heldCards().size).toBe(0);
        });
    });

    describe("renderCards", () => {
        let previousJQuery;
        let previousFacade;
        let previousRender;

        /**
         * Ce que `renderCards` demande à jQuery, et rien de plus.
         *
         * @returns {Function} Le remplaçant de `$`.
         */
        function jQueryStandIn() {
            const wrap = element => Object.assign([element], {
                empty() {
                    element.replaceChildren();
                    return this;
                },
                append(child) {
                    element.append(child[0]);
                    return this;
                },
                click() {
                    return this;
                },
                contextmenu() {
                    return this;
                },
                addClass(name) {
                    element.classList.add(name);
                    return this;
                }
            });
            return input => {
                if (String(input).trim().startsWith("<")) {
                    const holder = document.createElement("div");
                    holder.innerHTML = String(input).trim();
                    return wrap(holder.firstElementChild);
                }
                return wrap(document.querySelector(input));
            };
        }

        /**
         * Rend la main d'une barre dont certaines cartes sont tenues cachées.
         *
         * @param {object} overrides - Les membres de la barre à surcharger.
         *
         * @returns {Promise<void>} Résolue une fois les cartes dans la page.
         */
        async function render(overrides) {
            const bar = givenBar({
                currentCards: {cards: {contents: [{id: "c1", face: 0}, {id: "c2", face: 0}, {id: "c3", face: 0}]}},
                buildCardRenderData: card => ({id: card.id}),
                updateTitle: vi.fn(),
                updateActorColor: vi.fn(),
                renderGauges: vi.fn(),
                ...overrides
            });
            await new Promise(resolve => HandBoard.prototype.renderCards.call(bar, resolve));
        }

        beforeEach(() => {
            previousJQuery = globalThis.$;
            previousFacade = globalThis.FqCardEngineModule;
            previousRender = foundry.applications.handlebars.renderTemplate;
            globalThis.$ = jQueryStandIn();
            globalThis.FqCardEngineModule = {cardSort: () => 0, updateSize: vi.fn()};
            foundry.applications.handlebars.renderTemplate = async (template, data) =>
                `<div class="fq-card" data-card-id="${data.id}"></div>`;
        });

        afterEach(() => {
            globalThis.$ = previousJQuery;
            globalThis.FqCardEngineModule = previousFacade;
            foundry.applications.handlebars.renderTemplate = previousRender;
        });

        it("une carte dont la révélation n'est pas finie garde sa place, cachée", async () => {
            await render({_incomingCards: new Set(["c2"]), _drawRevealTimer: 12});

            expect(cardOf("c2").classList.contains("fq-card--incoming")).toBe(true);
            expect(cardOf("c1").classList.contains("fq-card--incoming")).toBe(false);
            expect(cardOf("c3").classList.contains("fq-card--incoming")).toBe(false);
        });

        it("la main redessinée sans révélation en vue montre toutes ses cartes", async () => {
            await render({_incomingCards: new Set(["c2"])});

            expect(zone.querySelectorAll(".fq-card--incoming")).toHaveLength(0);
            expect(zone.querySelectorAll(".fq-card")).toHaveLength(3);
        });

        it("la carte survolée a quitté la main — jouée, défaussée : ses aperçus partent avec elle", async () => {
            const previewCard = vi.fn();

            await render({_hoveredCardId: "partie", previewCard});

            expect(previewCard).toHaveBeenCalledExactlyOnceWith(null);
        });

        it("la carte survolée est toujours en main : ses aperçus restent", async () => {
            const previewCard = vi.fn();

            await render({_hoveredCardId: "c2", previewCard});
            await render({previewCard});

            expect(previewCard).not.toHaveBeenCalled();
        });

        describe("resserrement de la main", () => {
            /**
             * Une barre dont on choisit les cartes, rendue à la demande.
             *
             * @param {string[]} ids - Les cartes de la main au premier rendu.
             *
             * @returns {{cards: object[], draw: Function}} Les cartes, à modifier, et le rendu.
             */
            function givenHand(ids) {
                const cards = ids.map(id => ({id, face: 0}));
                const bar = givenBar({
                    currentCards: {cards: {contents: cards}},
                    buildCardRenderData: card => ({id: card.id}),
                    updateTitle: vi.fn(),
                    updateActorColor: vi.fn(),
                    renderGauges: vi.fn()
                });
                return {cards, draw: () => new Promise(resolve => HandBoard.prototype.renderCards.call(bar, resolve))};
            }

            afterEach(() => {
                vi.restoreAllMocks();
            });

            it("la pose des cartes est relevée AVANT que la main soit vidée", async () => {
                const {cards, draw} = givenHand(["c1", "c2", "c3"]);
                await draw();
                const seen = [];
                vi.spyOn(HandGlide, "snapshot").mockImplementation((container) => {
                    seen.push([...container.querySelectorAll(".fq-card")].map(card => card.dataset.cardId));
                    return new Map();
                });

                cards.splice(1, 1);
                await draw();

                expect(seen).toEqual([["c1", "c2", "c3"]]);
            });

            it("chaque carte redessinée est retenue avant d'entrer dans la page, avec le relevé", async () => {
                const {cards, draw} = givenHand(["c1", "c2", "c3"]);
                await draw();
                const poses = new Map([["c1", {}], ["c3", {}]]);
                vi.spyOn(HandGlide, "snapshot").mockReturnValue(poses);
                const held = [];
                vi.spyOn(HandGlide, "hold").mockImplementation((element, given) => {
                    held.push([element.dataset.cardId, element.isConnected, given === poses]);
                    return true;
                });

                cards.splice(1, 1);
                await draw();

                expect(held).toEqual([["c1", false, true], ["c3", false, true]]);
            });

            it("le glissement part une fois les cartes dans la page et l'éventail posé", async () => {
                const {cards, draw} = givenHand(["c1", "c2", "c3"]);
                await draw();
                const poses = new Map([["c1", {}], ["c3", {}]]);
                vi.spyOn(HandGlide, "snapshot").mockReturnValue(poses);
                const play = vi.spyOn(HandGlide, "play").mockImplementation((container) => {
                    expect([...container.querySelectorAll(".fq-card")].map(card => card.dataset.cardId)).toEqual(["c1", "c3"]);
                    return 0;
                });
                FqCardEngineModule.updateSize.mockClear();

                cards.splice(1, 1);
                await draw();

                expect(play).toHaveBeenCalledExactlyOnceWith(zone, poses);
                expect(FqCardEngineModule.updateSize.mock.invocationCallOrder[0]).toBeLessThan(play.mock.invocationCallOrder[0]);
            });
        });

        describe("rangement de fin de combat", () => {
            /**
             * Une barre dont on choisit la main et les cartes, rendue à la demande.
             *
             * @param {string[]} ids - Les cartes de la main au premier rendu.
             *
             * @returns {{bar: object, cards: object[], draw: Function}} La barre, ses cartes, à modifier, et le rendu.
             */
            function givenHand(ids) {
                const cards = ids.map(id => ({id, face: 0}));
                const bar = givenBar({
                    currentCards: {_id: "main-7", cards: {contents: cards}},
                    buildCardRenderData: card => ({id: card.id}),
                    updateTitle: vi.fn(),
                    updateActorColor: vi.fn(),
                    renderGauges: vi.fn()
                });
                return {bar, cards, draw: () => new Promise(resolve => HandBoard.prototype.renderCards.call(bar, resolve))};
            }

            afterEach(() => {
                vi.restoreAllMocks();
            });

            it("les cartes qui partent sont rangées AVANT que la main soit vidée, avec les poses relevées", async () => {
                const {cards, draw} = givenHand(["c1", "c2", "c3"]);
                await draw();
                const poses = new Map([["c1", {}], ["c2", {}], ["c3", {}]]);
                vi.spyOn(HandGlide, "snapshot").mockReturnValue(poses);
                const seen = [];
                const play = vi.spyOn(HandStow, "play").mockImplementation((container) => {
                    seen.push([...container.querySelectorAll(".fq-card")].map(card => card.dataset.cardId));
                    return 0;
                });

                cards.splice(0, 3);
                await draw();

                expect(seen).toEqual([["c1", "c2", "c3"]]);
                expect(play).toHaveBeenCalledExactlyOnceWith(zone, poses, {stackId: "main-7", kept: new Set()});
            });

            it("la barre dit quelles cartes restent en main : seules les autres seront rangées", async () => {
                const {cards, draw} = givenHand(["c1", "c2", "c3"]);
                await draw();
                const play = vi.spyOn(HandStow, "play").mockReturnValue(0);

                cards.splice(1, 1);
                await draw();

                expect(play.mock.calls[0][2]).toEqual({stackId: "main-7", kept: new Set(["c1", "c3"])});
            });

            it("une carte rangée a quitté la zone : la main redessinée ne la compte plus", async () => {
                const {cards, draw} = givenHand(["c1", "c2"]);
                await draw();
                vi.spyOn(HandStow, "play").mockImplementation((container) => {
                    const layer = document.createElement("div");
                    layer.className = "fq-hand-stow";
                    layer.append(...container.children);
                    container.before(layer);
                    return 2;
                });

                cards.splice(0, 2);
                await draw();

                expect(zone.querySelectorAll(".fq-card")).toHaveLength(0);
                expect(document.querySelectorAll(".fq-hand-stow .fq-card")).toHaveLength(2);
                document.querySelector(".fq-hand-stow").remove();
            });
        });

        describe("arrivée des cartes en cascade", () => {
            /**
             * Une barre dont on choisit la main et les cartes, rendue à la demande.
             *
             * @param {string[]} ids         - Les cartes de la main au premier rendu.
             * @param {object}   [overrides] - Les membres de la barre à surcharger.
             *
             * @returns {{bar: object, cards: object[], draw: Function}} La barre, ses cartes, à modifier, et le rendu.
             */
            function givenHand(ids, overrides = {}) {
                const cards = ids.map(id => ({id, face: 0}));
                const bar = givenBar({
                    currentCards: {_id: "main-7", cards: {contents: cards}},
                    buildCardRenderData: card => ({id: card.id}),
                    updateTitle: vi.fn(),
                    updateActorColor: vi.fn(),
                    renderGauges: vi.fn(),
                    ...overrides
                });
                return {bar, cards, draw: () => new Promise(resolve => HandBoard.prototype.renderCards.call(bar, resolve))};
            }

            afterEach(() => {
                vi.restoreAllMocks();
            });

            it("les cartes de la main sont relevées avant d'être dessinées, celles tenues pour leur révélation signalées", async () => {
                const {bar, cards, draw} = givenHand(["c1"], {_incomingCards: new Set(["c3"]), _drawRevealTimer: 12});
                await draw();
                const track = vi.spyOn(HandArrival, "track").mockImplementation(() => {
                    expect(zone.querySelectorAll(".fq-card")).toHaveLength(0);
                    return 0;
                });

                cards.push({id: "c2", face: 0}, {id: "c3", face: 0});
                await draw();

                expect(track).toHaveBeenCalledExactlyOnceWith(bar, "main-7",
                    [{id: "c1", held: false}, {id: "c2", held: false}, {id: "c3", held: true}]);
            });

            it("chaque carte est retenue avant d'entrer dans la page", async () => {
                const {bar, cards, draw} = givenHand(["c1"]);
                await draw();
                const held = [];
                vi.spyOn(HandArrival, "hold").mockImplementation((given, element, id) => {
                    held.push([given === bar, element.dataset.cardId, id, element.isConnected]);
                    return true;
                });

                cards.push({id: "c2", face: 0});
                await draw();

                expect(held).toEqual([[true, "c1", "c1", false], [true, "c2", "c2", false]]);
            });

            it("la chute part une fois les cartes dans la page, l'éventail posé et le resserrement lancé", async () => {
                const {bar, cards, draw} = givenHand(["c1"]);
                await draw();
                const glide = vi.spyOn(HandGlide, "play").mockReturnValue(0);
                const play = vi.spyOn(HandArrival, "play").mockImplementation((given, container) => {
                    expect([...container.querySelectorAll(".fq-card")].map(card => card.dataset.cardId)).toEqual(["c1", "c2"]);
                    return 1;
                });
                FqCardEngineModule.updateSize.mockClear();

                cards.push({id: "c2", face: 0});
                await draw();

                expect(play).toHaveBeenCalledExactlyOnceWith(bar, zone);
                expect(FqCardEngineModule.updateSize.mock.invocationCallOrder[0]).toBeLessThan(play.mock.invocationCallOrder[0]);
                expect(glide.mock.invocationCallOrder[0]).toBeLessThan(play.mock.invocationCallOrder[0]);
            });

            it("de bout en bout : la carte qui arrive tombe à sa place, celle qui était là ne joue rien", async () => {
                const {cards, draw} = givenHand(["c1"]);
                await draw();
                const animate = vi.fn();
                const previous = HTMLElement.prototype.animate;
                HTMLElement.prototype.animate = function (...args) {
                    animate(this.dataset.cardId, ...args);
                };

                cards.push({id: "c2", face: 0});
                await draw();
                HTMLElement.prototype.animate = previous;

                expect(animate).toHaveBeenCalledExactlyOnceWith("c2",
                    [{opacity: 0, translate: "0 -6.0px"}, {opacity: 1, translate: "0 0"}],
                    expect.objectContaining({duration: 280, fill: "backwards"}));
                expect(zone.querySelector("[data-card-id=\"c2\"]").style.transition).toBe("");
            });
        });

        describe("transitions de jouabilité", () => {
            /**
             * Une barre dont on choisit les cartes hors jeu, rendue à la demande.
             *
             * @param {string[]} unplayable - Les cartes hors jeu au premier rendu.
             *
             * @returns {{out: Set<string>, draw: Function}} Les cartes hors jeu, à modifier, et le rendu.
             */
            function givenHand(unplayable) {
                const out = new Set(unplayable);
                const bar = givenBar({
                    currentCards: {cards: {contents: [{id: "c1", face: 0}, {id: "c2", face: 0}, {id: "c3", face: 0}]}},
                    buildCardRenderData: card => ({id: card.id, isUnplayable: out.has(card.id)}),
                    updateTitle: vi.fn(),
                    updateActorColor: vi.fn(),
                    renderGauges: vi.fn()
                });
                return {out, draw: () => new Promise(resolve => HandBoard.prototype.renderCards.call(bar, resolve))};
            }

            it("premier rendu de la main : aucune carte ne joue de transition", async () => {
                const {draw} = givenHand(["c2"]);

                await draw();

                expect(zone.querySelectorAll(".fq-card--dim, .fq-card--wake, .fq-card--shine")).toHaveLength(0);
            });

            it("une carte sort du jeu entre deux rendus : elle seule fond vers le gris", async () => {
                const {out, draw} = givenHand([]);
                await draw();

                out.add("c2");
                await draw();

                expect(cardOf("c2").classList.contains("fq-card--dim")).toBe(true);
                expect(zone.querySelectorAll(".fq-card--dim, .fq-card--wake")).toHaveLength(1);
            });

            it("une carte revient en jeu entre deux rendus : elle seule se rallume", async () => {
                const {out, draw} = givenHand(["c1", "c3"]);
                await draw();

                out.delete("c3");
                await draw();

                expect(cardOf("c3").classList.contains("fq-card--wake")).toBe(true);
                expect(zone.querySelectorAll(".fq-card--dim, .fq-card--wake")).toHaveLength(1);
            });

            it("la main redessinée pendant la transition : la carte la reprend en route", async () => {
                const {out, draw} = givenHand([]);
                await draw();
                out.add("c1");
                await draw();

                vi.advanceTimersByTime(100);
                await draw();

                expect(cardOf("c1").classList.contains("fq-card--dim")).toBe(true);
                expect(cardOf("c1").style.getPropertyValue(HandMotion.DELAY_VAR)).toBe("-100ms");
            });

            it("la main redessinée après la transition : la carte ne la rejoue pas", async () => {
                const {out, draw} = givenHand([]);
                await draw();
                out.add("c1");
                await draw();

                vi.advanceTimersByTime(HandMotion.DURATION_MS.dim);
                await draw();

                expect(cardOf("c1").classList.contains("fq-card--dim")).toBe(false);
            });
        });
    });

    describe("revealSlot — la place d'une carte piochée dans la main", () => {
        const onScreen = {left: 400, top: 600, width: 94, height: 130};

        it("carte posée et visible : c'est sa place", () => {
            placed(cardOf("c2"), onScreen);

            expect(givenBar().revealSlot({id: "c2"})).toBe(cardOf("c2"));
        });

        it("tenue cachée, elle garde sa place", () => {
            placed(cardOf("c2"), onScreen).classList.add("fq-card--incoming");

            expect(givenBar().revealSlot({id: "c2"})).toBe(cardOf("c2"));
        });

        it("carte absente de la main, ou barre sans zone : pas de place", () => {
            expect(givenBar().revealSlot({id: "inconnue"})).toBeNull();
            expect(givenBar({id: 99}).revealSlot({id: "c2"})).toBeNull();
        });

        it("main repliée : la carte n'occupe aucune place", () => {
            placed(cardOf("c2"), {left: 0, top: 0, width: 0, height: 0});

            expect(givenBar().revealSlot({id: "c2"})).toBeNull();
        });

        it("main rendue invisible : pas de place", () => {
            placed(cardOf("c2"), onScreen);
            zone.checkVisibility = vi.fn(() => false);

            expect(givenBar().revealSlot({id: "c2"})).toBeNull();
            expect(zone.checkVisibility).toHaveBeenCalledWith({visibilityProperty: true, checkVisibilityCSS: true});
        });

        it("carte hors de l'écran : pas de place", () => {
            for (const rect of [
                {left: window.innerWidth + 10, top: 600, width: 94, height: 130},
                {left: -200, top: 600, width: 94, height: 130},
                {left: 400, top: window.innerHeight + 10, width: 94, height: 130},
                {left: 400, top: -300, width: 94, height: 130}
            ]) {
                placed(cardOf("c2"), rect);

                expect(givenBar().revealSlot({id: "c2"}), JSON.stringify(rect)).toBeNull();
            }
        });

        describe("main tronquée en largeur", () => {
            let container;
            let stack;

            /**
             * Range la zone dans la pile des barres, tronquée, dont la fenêtre
             * visible s'arrête à 500 px et s'efface sur ses 48 derniers.
             *
             * @param {string} [layout] - La classe de disposition du conteneur.
             * @param {string} [hand]   - La classe de la barre qui porte la zone.
             *
             * @returns {void}
             */
            function givenCrop(layout = "", hand = "fq-hand") {
                container = document.createElement("div");
                container.id = "fq-card-engine-container";
                container.className = ("fq-crop-w " + layout).trim();
                container.style.setProperty("--fq-fade", "48px");
                stack = document.createElement("div");
                stack.id = "fq-card-engine-hands-container";
                const bar = document.createElement("div");
                bar.className = hand;
                bar.append(zone);
                stack.append(bar);
                container.append(stack);
                document.body.append(container);
                placed(stack, {left: 100, top: 500, width: 400, height: 200});
                placed(bar, {left: 100, top: 500, width: 400, height: 200});
            }

            it("barres empilées : une carte dans la partie effacée de la pile n'a pas de place", () => {
                givenCrop();
                placed(cardOf("c1"), {left: 300, top: 600, width: 94, height: 130});
                placed(cardOf("c2"), {left: 420, top: 600, width: 94, height: 130});

                expect(givenBar().revealSlot({id: "c1"})).toBe(cardOf("c1"));
                expect(givenBar().revealSlot({id: "c2"})).toBeNull();
            });

            it("main principale devant : c'est elle qui est tronquée", () => {
                givenCrop("fq-layout-focus", "fq-hand fq-hand--main");
                placed(stack, {left: 100, top: 500, width: 1200, height: 200});
                placed(cardOf("c1"), {left: 300, top: 600, width: 94, height: 130});
                placed(cardOf("c2"), {left: 420, top: 600, width: 94, height: 130});

                expect(givenBar().revealSlot({id: "c1"})).toBe(cardOf("c1"));
                expect(givenBar().revealSlot({id: "c2"})).toBeNull();
            });

            it("main principale devant : une miniature n'est jamais tronquée", () => {
                givenCrop("fq-layout-focus", "fq-hand fq-hand--mini");
                placed(cardOf("c2"), {left: 420, top: 600, width: 36, height: 50});

                expect(givenBar().revealSlot({id: "c2"})).toBe(cardOf("c2"));
            });

            it("main non tronquée : toute carte à l'écran a sa place", () => {
                givenCrop();
                container.classList.remove("fq-crop-w");
                placed(cardOf("c2"), {left: 420, top: 600, width: 94, height: 130});

                expect(givenBar().revealSlot({id: "c2"})).toBe(cardOf("c2"));
            });
        });
    });

    describe("settleDrawn — la révélation rend ses cartes à la main", () => {
        beforeEach(() => {
            zone.querySelectorAll(".fq-card").forEach(card => card.classList.add("fq-card--incoming"));
        });

        it("les cartes rendues se montrent, les autres restent tenues", () => {
            const bar = givenBar({_incomingCards: new Set(["c1", "c2", "c3"])});

            bar.settleDrawn([{id: "c1"}, {id: "c3"}]);

            expect([...bar._incomingCards]).toEqual(["c2"]);
            expect(cardOf("c1").classList.contains("fq-card--incoming")).toBe(false);
            expect(cardOf("c3").classList.contains("fq-card--incoming")).toBe(false);
            expect(cardOf("c2").classList.contains("fq-card--incoming")).toBe(true);
            expect(zone.querySelectorAll(".fq-card--landed")).toHaveLength(0);
        });

        it("une carte qui vient de se poser joue son éclat d'atterrissage, puis le quitte", () => {
            const bar = givenBar({_incomingCards: new Set(["c2"])});

            bar.settleDrawn([{id: "c2"}], true);

            expect(cardOf("c2").classList.contains("fq-card--incoming")).toBe(false);
            expect(cardOf("c2").classList.contains("fq-card--landed")).toBe(true);

            vi.advanceTimersByTime(599);
            expect(cardOf("c2").classList.contains("fq-card--landed")).toBe(true);

            vi.advanceTimersByTime(1);
            expect(cardOf("c2").classList.contains("fq-card--landed")).toBe(false);
        });

        it("rendue une seconde fois, sans s'être posée : son éclat n'est pas touché", () => {
            const bar = givenBar({_incomingCards: new Set(["c2"])});

            bar.settleDrawn([{id: "c2"}], true);
            bar.settleDrawn([{id: "c2"}], false);

            expect(cardOf("c2").classList.contains("fq-card--landed")).toBe(true);
        });

        it("carte qui n'est plus dans la main, ou barre sans zone : elle n'est plus tenue, sans rien lever", () => {
            const bar = givenBar({_incomingCards: new Set(["partie"])});
            const elsewhere = givenBar({id: 99, _incomingCards: new Set(["c1"])});

            expect(() => bar.settleDrawn([{id: "partie"}], true)).not.toThrow();
            expect(() => elsewhere.settleDrawn([{id: "c1"}], true)).not.toThrow();

            expect(bar._incomingCards.size).toBe(0);
            expect(elsewhere._incomingCards.size).toBe(0);
        });
    });

    it("remove : une barre retirée ne tient plus aucune carte", () => {
        const bar = {
            _hookIds: {}, _drawRevealBuffer: [{id: "c1"}], _drawRevealTimer: null,
            _incomingCards: new Set(["c1"]), announceActor: vi.fn()
        };

        HandBoard.prototype.remove.call(bar);

        expect(bar._incomingCards.size).toBe(0);
    });
});
