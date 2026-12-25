import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import HandBoard from "../../src/domain/interface/window/hand-board.js";
import ActorContext from "../../src/domain/actor-context.js";
import {HAND_TYPE} from "../../src/domain/trading/card-stacks.js";
import UiSound from "../../src/domain/interface/ui-sound.js";
import CardAffordability from "../../src/domain/engine/shared/card-affordability.js";
import CardCondition from "../../src/domain/engine/shared/card-condition.js";
import Constants from "../../src/domain/constants.js";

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

    describe("son de la pioche", () => {
        let sound;

        beforeEach(() => {
            sound = vi.spyOn(UiSound, "play").mockImplementation(() => {});
        });

        afterEach(() => {
            sound.mockRestore();
        });

        it("la révélation qui monte à l'écran se fait entendre, une fois quel que soit le nombre de cartes", async () => {
            const bar = givenAnimatableBar();

            await bar.playDrawReveal([{id: "c1"}, {id: "c2"}, {id: "c3"}]);

            expect(sound).toHaveBeenCalledExactlyOnceWith(UiSound.EVENT.DRAW);
        });

        it("une révélation dépassée par une plus récente reste muette, comme elle reste invisible", async () => {
            const bar = givenAnimatableBar();

            const pending = bar.playDrawReveal([{id: "c1"}]);
            HandBoard.drawRevealToken++;
            await pending;

            expect(sound).not.toHaveBeenCalled();
        });

        it("sans carte piochée, rien ne s'entend", async () => {
            const bar = givenAnimatableBar();

            await bar.playDrawReveal([]);

            expect(sound).not.toHaveBeenCalled();
        });
    });
});
