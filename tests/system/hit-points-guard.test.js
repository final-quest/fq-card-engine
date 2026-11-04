import {afterEach, beforeEach, describe, expect, it, vi} from "vitest";
import HitPointsGuard from "../../src/domain/system/actors/hit-points-guard.js";

let previousPlayerLimitCardsRight;

beforeEach(() => {
    previousPlayerLimitCardsRight = CONFIG.FqCardEngine.options.playerLimitCardsRight;
    // Cas par défaut des suites : un joueur (game.user.isGM absent du socle de
    // tests/setup.js) sous « Limitation des droits du joueur ».
    CONFIG.FqCardEngine.options.playerLimitCardsRight = true;
});

afterEach(() => {
    CONFIG.FqCardEngine.options.playerLimitCardsRight = previousPlayerLimitCardsRight;
});

/**
 * Construit un item de classe brut tel que l'AdvancementManager le passe au
 * hook : `system.advancement` est un enregistrement indexé par identifiant.
 *
 * @param {object}  options
 * @param {string}  [options.id]           Identifiant de l'item.
 * @param {string}  [options.name]         Nom de la classe.
 * @param {string}  [options.denomination] Dénomination du dé de vie.
 * @param {object}  [options.value]        PV par niveau de l'avancement.
 * @param {string}  [options.advancementId] Identifiant de l'avancement.
 * @returns {object} Les données brutes de l'item.
 */
function classItem({
    id = "class-1", name = "Moine", denomination = "d8", value = {}, advancementId = "adv-1"
} = {}) {
    return {
        _id: id,
        name,
        type: "class",
        system: {
            hd: {denomination},
            advancement: {
                [advancementId]: {_id: advancementId, type: "HitPoints", configuration: {}, value},
                "adv-grant": {_id: "adv-grant", type: "ItemGrant", level: 1, value: {}}
            }
        }
    };
}

/**
 * Acteur minimal portant un historique de PV déjà enregistré pour l'avancement.
 *
 * @param {object} valuesByItem PV par niveau, indexés par identifiant d'item.
 * @param {string} [advancementId] Identifiant de l'avancement porteur.
 * @returns {object} L'acteur mocké.
 */
function actorWith(valuesByItem, advancementId = "adv-1") {
    return {
        items: {
            get: id => (id in valuesByItem)
                ? {_source: {system: {advancement: {[advancementId]: {_id: advancementId, value: valuesByItem[id]}}}}}
                : undefined
        }
    };
}

describe("system/hit-points-guard — champ d'application des verrous", () => {

    it("s'applique à un joueur sous limitation des droits", () => {
        expect(HitPointsGuard.applies()).toBe(true);
    });

    it("ne s'applique pas au MJ, même sous limitation des droits", () => {
        game.user.isGM = true;
        expect(HitPointsGuard.applies()).toBe(false);
    });

    it("ne s'applique pas hors limitation des droits", () => {
        CONFIG.FqCardEngine.options.playerLimitCardsRight = false;
        expect(HitPointsGuard.applies()).toBe(false);
    });
});

describe("system/hit-points-guard — moyenne imposée à l'ouverture du flux", () => {

    it("pose la moyenne sur la passe d'ouverture et transmet les arguments", async () => {
        const wrapped = vi.fn(() => Promise.resolve("appliqué"));
        const data = {};

        const result = await HitPointsGuard.forceAverage(wrapped, 3, data, {initial: true});

        expect(data).toEqual({3: "avg"});
        expect(wrapped).toHaveBeenCalledWith(3, data, {initial: true});
        expect(result).toBe("appliqué");
    });

    // Au premier niveau de la classe d'origine, dnd5e pose « max » APRÈS nous
    // dans la même passe : sa valeur par défaut garde donc la priorité.
    it("écrase la valeur que porte déjà la passe d'ouverture", () => {
        const data = {4: 7};

        HitPointsGuard.forceAverage(vi.fn(), 4, data, {initial: true});

        expect(data).toEqual({4: "avg"});
    });

    it("ne touche pas aux applications hors passe d'ouverture", () => {
        const data = {2: "avg"};

        HitPointsGuard.forceAverage(vi.fn(), 2, data, {});
        expect(data).toEqual({2: "avg"});

        const retained = {2: 5};
        HitPointsGuard.forceAverage(vi.fn(), 2, retained);
        expect(retained).toEqual({2: 5});
    });

    it("laisse la passe d'ouverture intacte pour le MJ et hors limitation des droits", () => {
        game.user.isGM = true;
        const forGm = {2: 5};
        HitPointsGuard.forceAverage(vi.fn(), 2, forGm, {initial: true});
        expect(forGm).toEqual({2: 5});

        game.user.isGM = false;
        CONFIG.FqCardEngine.options.playerLimitCardsRight = false;
        const unlimited = {2: 5};
        HitPointsGuard.forceAverage(vi.fn(), 2, unlimited, {initial: true});
        expect(unlimited).toEqual({2: 5});
    });

    it("appelle l'implémentation enveloppée sans données ni options", () => {
        const wrapped = vi.fn();

        expect(() => HitPointsGuard.forceAverage(wrapped, 2, undefined, undefined)).not.toThrow();
        expect(wrapped).toHaveBeenCalledTimes(1);
    });
});

describe("system/hit-points-guard — retrait de la case « prendre la moyenne »", () => {

    /**
     * Rendu du flux d'avancement contenant le groupe d'options de dnd5e.
     *
     * @param {boolean} [withOption] False pour un rendu sans la case (premier niveau).
     * @returns {HTMLElement} La racine du rendu.
     */
    function flowElement(withOption = true) {
        const root = document.createElement("div");
        if (withOption) {
            root.innerHTML = "<fieldset><legend>Options</legend><div class='form-group'>"
                + "<dnd5e-checkbox name='useAverage' checked></dnd5e-checkbox></div></fieldset>";
        }
        return root;
    }

    it("retire le groupe d'options entier, légende comprise", () => {
        const element = flowElement();

        HitPointsGuard.hideAverageOption({}, element);

        expect(element.querySelector("[name=useAverage]")).toBeNull();
        expect(element.querySelector("fieldset")).toBeNull();
    });

    it("retire la seule case quand aucun groupe ne la porte", () => {
        const element = document.createElement("div");
        element.innerHTML = "<dnd5e-checkbox name='useAverage'></dnd5e-checkbox>";

        HitPointsGuard.hideAverageOption({}, element);

        expect(element.querySelector("[name=useAverage]")).toBeNull();
    });

    it("laisse le choix au MJ", () => {
        game.user.isGM = true;
        const element = flowElement();

        HitPointsGuard.hideAverageOption({}, element);

        expect(element.querySelector("[name=useAverage]")).not.toBeNull();
    });

    it("laisse le choix hors limitation des droits", () => {
        CONFIG.FqCardEngine.options.playerLimitCardsRight = false;
        const element = flowElement();

        HitPointsGuard.hideAverageOption({}, element);

        expect(element.querySelector("[name=useAverage]")).not.toBeNull();
    });

    it("ne plante ni sans case ni sans rendu", () => {
        expect(() => HitPointsGuard.hideAverageOption({}, flowElement(false))).not.toThrow();
        expect(() => HitPointsGuard.hideAverageOption({}, undefined)).not.toThrow();
    });
});

describe("system/hit-points-guard — verrou du champ de saisie", () => {

    /**
     * Rendu du flux d'avancement contenant le champ de saisie du jet.
     *
     * @param {boolean} [withInput] False pour un rendu sans champ (moyenne prise).
     * @returns {HTMLElement} La racine du rendu.
     */
    function flowElement(withInput = true) {
        const root = document.createElement("div");
        if (withInput) root.innerHTML = "<input class='roll-result' type='number' name='value' value='5'>";
        return root;
    }

    it("passe le champ en lecture seule et l'explique par une infobulle", () => {
        const element = flowElement();

        HitPointsGuard.lockRollInput({}, element);

        const input = element.querySelector("input.roll-result");
        expect(input.readOnly).toBe(true);
        expect(input.dataset.tooltip).toBe("FQCARDENGINE.HitPointsRollLocked");
    });

    it("laisse le champ libre au MJ", () => {
        game.user.isGM = true;
        const element = flowElement();

        HitPointsGuard.lockRollInput({}, element);

        expect(element.querySelector("input.roll-result").readOnly).toBe(false);
    });

    it("laisse le champ libre hors limitation des droits", () => {
        CONFIG.FqCardEngine.options.playerLimitCardsRight = false;
        const element = flowElement();

        HitPointsGuard.lockRollInput({}, element);

        expect(element.querySelector("input.roll-result").readOnly).toBe(false);
    });

    it("ne plante ni sans champ de saisie ni sans rendu", () => {
        expect(() => HitPointsGuard.lockRollInput({}, flowElement(false))).not.toThrow();
        expect(() => HitPointsGuard.lockRollInput({}, undefined)).not.toThrow();
    });
});

describe("system/hit-points-guard — contrôle des valeurs à la validation", () => {

    it("laisse passer la moyenne et le maximum, les deux valeurs du système", () => {
        const item = classItem({value: {1: "max", 2: "avg", 3: "avg"}});

        expect(HitPointsGuard.validateRolledHitPoints({actor: actorWith({})}, {}, [], [item])).toBeUndefined();
        expect(ui.notifications.error).not.toHaveBeenCalled();
    });

    it("refuse un jet nouveau et le signale au joueur", () => {
        const item = classItem({value: {1: "max", 2: 7}});

        const refused = HitPointsGuard.validateRolledHitPoints({actor: actorWith({})}, {}, [], [item]);

        expect(refused).toBe(false);
        expect(ui.notifications.error).toHaveBeenCalledTimes(1);
        expect(game.i18n.format).toHaveBeenCalledWith("FQCARDENGINE.HitPointsNotAverage", {
            className: "Moine", level: "2", value: 7
        });
    });

    it("refuse tout nombre, dans la plage du dé de vie comme au-delà", () => {
        for (const value of [1, 8, 99, 0, -3, 4.5]) {
            ui.notifications.error.mockClear();
            const item = classItem({value: {2: value}});

            expect(HitPointsGuard.validateRolledHitPoints({actor: actorWith({})}, {}, [], [item])).toBe(false);
            expect(ui.notifications.error).toHaveBeenCalledTimes(1);
        }
    });

    it("refuse une valeur étrangère au système, nombre ou non", () => {
        const item = classItem({value: {2: "8"}});

        expect(HitPointsGuard.validateRolledHitPoints({actor: actorWith({})}, {}, [], [item])).toBe(false);
    });

    it("refuse aussi sans dé de vie connu : la moyenne reste la seule valeur", () => {
        const item = classItem({denomination: "", value: {2: 5}});

        expect(HitPointsGuard.validateRolledHitPoints({actor: actorWith({})}, {}, [], [item])).toBe(false);
    });

    it("contrôle aussi un item créé par l'avancement, que l'acteur ne porte pas encore", () => {
        const item = classItem({value: {1: 42}});

        expect(HitPointsGuard.validateRolledHitPoints({actor: actorWith({})}, {}, [item], [])).toBe(false);
    });

    it("laisse passer un historique de jets que l'acteur porte déjà", () => {
        // Donnée héritée : niveaux pris au dé avant la règle de la moyenne, ou
        // valeur posée par le MJ. La bloquer condamnerait toutes les montées de
        // niveau suivantes.
        const item = classItem({value: {1: 42, 2: "avg"}});
        const manager = {actor: actorWith({"class-1": {1: 42}})};

        expect(HitPointsGuard.validateRolledHitPoints(manager, {}, [], [item])).toBeUndefined();
    });

    it("refuse une valeur qui remplace un historique différent", () => {
        const item = classItem({value: {1: 42}});
        const manager = {actor: actorWith({"class-1": {1: 5}})};

        expect(HitPointsGuard.validateRolledHitPoints(manager, {}, [], [item])).toBe(false);
    });

    it("ne contrôle rien hors limitation des droits, ni pour le MJ", () => {
        CONFIG.FqCardEngine.options.playerLimitCardsRight = false;
        const item = classItem({value: {1: 99}});
        expect(HitPointsGuard.validateRolledHitPoints({actor: actorWith({})}, {}, [], [item])).toBeUndefined();

        CONFIG.FqCardEngine.options.playerLimitCardsRight = true;
        game.user.isGM = true;
        expect(HitPointsGuard.validateRolledHitPoints({actor: actorWith({})}, {}, [], [item])).toBeUndefined();
    });

    it("ne plante pas sans item ni gestionnaire", () => {
        expect(() => HitPointsGuard.validateRolledHitPoints({}, {})).not.toThrow();
        expect(() => HitPointsGuard.validateRolledHitPoints(undefined, {}, [], [])).not.toThrow();
    });
});
