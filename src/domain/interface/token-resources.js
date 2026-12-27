import {prefersReducedMotion} from "../../core/utils/motion.utils.js";

/**
 * Les trois réserves FQ d'une plaque, dans leur ordre d'affichage : le signe
 * qui les annonce, la variable CSS qui porte leur teinte — celle des jauges —,
 * et la teinte de repli quand la feuille de style n'est pas lisible.
 */
const RESOURCES = Object.freeze([
    Object.freeze({key: "action", icon: "⚡", cssColor: "--fq8-color-action-2", color: 0xe0d607}),
    Object.freeze({key: "mana", icon: "✦", cssColor: "--fq8-color-mana-2", color: 0x4886f7}),
    Object.freeze({key: "zeal", icon: "☀", cssColor: "--fq8-color-zeal-2", color: 0xed5555})
]);

/** Fond d'une pastille, et teintes d'une réserve à sec. */
const PILL_FILL = 0x08080c;
const EMPTY_FILL = 0x280606;
const EMPTY_LINE = 0xe23b3b;
const EMPTY_TEXT = 0xff6b6b;
const TEXT = 0xffffff;

/**
 * Teinte de l'éclat d'une pastille dont la réserve vient de bouger : clair pour
 * un gain, rouge orangé pour une dépense — comme sur les cadres de personnage
 * (`character-frames.css`).
 */
const GAIN_FLASH = 0xffffff;
const SPEND_FLASH = 0xff8f6b;

/**
 * Plaque de réserves sous un jeton : trois pastilles chiffrées — points
 * d'action, mana, zèle — dessinées sur la scène, sous la barre de vie du jeton.
 * Une réserve à sec passe au rouge. Une réserve qui vient de bouger se
 * signale : sa pastille s'éclaire un instant et son chiffre s'enfle, puis tout
 * retombe (cf. `marks`, `pulse`).
 *
 * La plaque est un enfant du jeton : elle le suit, se cache et se montre avec
 * lui, et rétrécit comme lui quand la scène est dézoomée. Elle n'est dessinée
 * que pour les jetons dont l'utilisateur possède l'acteur et pour ceux des
 * joueurs — un joueur ne lit pas les réserves des adversaires, le MJ lit celles
 * de tout le monde. Réglage client `ShowTokenResources`.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class TokenResources {

    /** Le réglage client qui affiche les plaques. */
    static SETTING = "ShowTokenResources";

    /** La propriété du jeton qui garde sa plaque. */
    static PLATE = "fqResourcePlate";

    /**
     * Mesures d'une pastille (px) pour une grille de 100 px ; tout est mis à
     * l'échelle de la grille de la scène.
     */
    static METRICS = Object.freeze({
        font: 14, icon: 11, height: 20, padding: 5, inner: 2, gap: 2, line: 1.5, offset: 3
    });

    /**
     * Vrai dès qu'un dessin a échoué : les plaques ne sont alors plus tentées de
     * la session, plutôt que d'échouer à chaque rafraîchissement de jeton.
     */
    static #broken = false;

    /** Sens d'un changement de réserve : un gain, une dépense. */
    static UP = "up";
    static DOWN = "down";

    /**
     * L'éclat d'une réserve qui vient de bouger : sa durée (ms), l'enflure du
     * chiffre à son départ, et l'opacité de départ du voile posé sur la
     * pastille. Calé sur l'éclat des cadres de personnage.
     */
    static PULSE = Object.freeze({duration: 700, swell: 1.45, flash: 0.55});

    /** Les éclats en cours, toutes plaques confondues. */
    static #pulses = new Set();

    /** L'horloge de la scène qui fait avancer les éclats, tant qu'il y en a. */
    static #ticker = null;

    /**
     * Vrai dès qu'un éclat a échoué : les plaques restent dessinées, mais plus
     * rien ne les anime de la session.
     */
    static #pulseBroken = false;

    /**
     * Indique si les plaques sont affichées (réglage client, actif par défaut).
     *
     * @returns {boolean} True si les plaques doivent être dessinées.
     */
    static enabled() {
        return game.settings.get(FqCardEngineModule.moduleName, TokenResources.SETTING) ?? true;
    }

    /**
     * Indique si un jeton reçoit une plaque : son acteur porte des réserves FQ,
     * et l'utilisateur le possède ou c'est le personnage d'un joueur.
     *
     * @param {object} [token] - Le jeton considéré.
     *
     * @returns {boolean} True s'il reçoit une plaque.
     */
    static concerns(token) {
        const actor = token?.actor;
        return !!actor?.system?.fq && (actor.isOwner === true || actor.hasPlayerOwner === true);
    }

    /**
     * La teinte d'une réserve, lue dans la feuille de style du module pour
     * rester celle des jauges, à défaut sa teinte de repli.
     *
     * @param {{cssColor: string, color: number}} resource - La réserve.
     *
     * @returns {number} La teinte (0xRRGGBB).
     */
    static colorOf(resource) {
        const raw = globalThis.getComputedStyle?.(document.documentElement)
            ?.getPropertyValue(resource.cssColor)?.trim() ?? "";
        return /^#[0-9a-f]{6}$/i.test(raw) ? parseInt(raw.slice(1), 16) : resource.color;
    }

    /**
     * Les pastilles d'un acteur : une par réserve, dans l'ordre points d'action,
     * mana, zèle. Une réserve sans maximum ni valeur — le mana de qui n'en a
     * pas — n'a pas de pastille.
     *
     * @param {object} [actor] - L'acteur lu.
     *
     * @returns {{key: string, icon: string, value: number, empty: boolean, color: number}[]} Ses pastilles.
     */
    static pills(actor) {
        return RESOURCES.map(resource => {
            const reserve = actor?.system?.fq?.[resource.key] ?? {};
            const value = Math.max(0, Math.trunc(Number(reserve.value)) || 0);
            const max = Math.max(0, Math.trunc(Number(reserve.max)) || 0);
            if (max === 0 && value === 0) {
                return null;
            }
            return {key: resource.key, icon: resource.icon, value, empty: value === 0, color: TokenResources.colorOf(resource)};
        }).filter(Boolean);
    }

    /**
     * L'échelle de dessin : les mesures valent pour une grille de 100 px.
     *
     * @returns {number} Le facteur d'échelle.
     */
    static unit() {
        const size = Number(globalThis.canvas?.dimensions?.size ?? globalThis.canvas?.grid?.size);
        return size > 0 ? size / 100 : 1;
    }

    /**
     * Crée un texte de scène, au style des textes de Foundry (police, netteté)
     * ramené à la taille et à la teinte voulues.
     *
     * @param {string} content - Le texte.
     * @param {number} size    - Sa taille (px de scène).
     * @param {number} fill    - Sa teinte.
     *
     * @returns {PIXI.Text} Le texte.
     */
    static text(content, size, fill) {
        const style = CONFIG.canvasTextStyle?.clone?.() ?? new PIXI.TextStyle();
        style.fontSize = size;
        style.fontWeight = "bold";
        style.fill = fill;
        style.dropShadow = false;
        const TextClass = foundry.canvas?.containers?.PreciseText ?? PIXI.Text;
        return new TextClass(String(content), style);
    }

    /**
     * Dessine une plaque : une pastille par réserve, côte à côte. Sa largeur est
     * gardée dans `fqWidth`, pour la centrer sous le jeton.
     *
     * Une pastille dont la réserve vient de bouger (`marks`) reçoit en plus un
     * voile à la teinte de son éclat, encore invisible, et ses repères sont
     * gardés dans `fqParts` : c'est `pulse` qui les anime.
     *
     * @param {object[]} pills   - Les pastilles (`pills`).
     * @param {number}   unit    - L'échelle de dessin (`unit`).
     * @param {object}   [marks] - Les réserves qui viennent de bouger (`marks`).
     *
     * @returns {PIXI.Container} La plaque.
     */
    static draw(pills, unit, marks = {}) {
        const m = TokenResources.METRICS;
        const plate = new PIXI.Container();
        const height = m.height * unit;
        plate.fqParts = {};
        let x = 0;
        for (const pill of pills) {
            const icon = TokenResources.text(pill.icon, m.icon * unit, pill.empty ? EMPTY_TEXT : pill.color);
            const count = TokenResources.text(pill.value, m.font * unit, pill.empty ? EMPTY_TEXT : TEXT);
            const width = m.padding * unit * 2 + icon.width + m.inner * unit + count.width;

            const back = new PIXI.Graphics();
            back.lineStyle(m.line * unit, pill.empty ? EMPTY_LINE : pill.color, 1);
            back.beginFill(pill.empty ? EMPTY_FILL : PILL_FILL, 0.9);
            back.drawRoundedRect(x, 0, width, height, height / 2);
            back.endFill();

            icon.position.set(x + m.padding * unit, (height - icon.height) / 2);
            count.position.set(icon.x + icon.width + m.inner * unit, (height - count.height) / 2);
            plate.addChild(back);
            const mark = marks[pill.key];
            if (mark) {
                const flash = new PIXI.Graphics();
                flash.beginFill(mark.direction === TokenResources.UP ? GAIN_FLASH : SPEND_FLASH, 1);
                flash.drawRoundedRect(x, 0, width, height, height / 2);
                flash.endFill();
                flash.alpha = 0;
                plate.addChild(flash);
                plate.fqParts[pill.key] = {count, flash, x: count.x, y: count.y, width: count.width, height: count.height};
            }
            plate.addChild(icon, count);
            x += width + m.gap * unit;
        }
        plate.fqWidth = Math.max(0, x - m.gap * unit);
        return plate;
    }

    /**
     * Ce qui bouge sur une plaque qui va être redessinée : par réserve, le
     * sens du changement et l'instant où son éclat a commencé.
     *
     * Une réserve dont le chiffre change part de maintenant. Une réserve
     * inchangée dont l'éclat n'est pas fini le garde : la plaque est redessinée
     * à chaque changement, et l'éclat reprend là où il en était au lieu d'être
     * coupé. Sans plaque précédente — premier dessin du jeton —, rien ne
     * bouge ; avec les animations réduites non plus.
     *
     * @param {object[]}        pills      - Les pastilles à dessiner (`pills`).
     * @param {?PIXI.Container} [previous] - La plaque qu'elles remplacent.
     * @param {number}          [now]      - L'instant du redessin.
     *
     * @returns {Object<string, {direction: string, start: number}>} Les réserves qui bougent, par clé.
     */
    static marks(pills, previous, now = Date.now()) {
        const marks = {};
        if (!previous?.fqValues || TokenResources.#pulseBroken || prefersReducedMotion()) {
            return marks;
        }
        for (const pill of pills) {
            const before = previous.fqValues[pill.key];
            const running = previous.fqMarks?.[pill.key];
            if (before !== undefined && before !== pill.value) {
                marks[pill.key] = {direction: pill.value > before ? TokenResources.UP : TokenResources.DOWN, start: now};
            } else if (running && now - running.start < TokenResources.PULSE.duration) {
                marks[pill.key] = running;
            }
        }
        return marks;
    }

    /**
     * Lance l'éclat des pastilles d'une plaque fraîchement dessinée dont la
     * réserve vient de bouger, et pose aussitôt leur première image. Sans
     * horloge de scène pour les faire avancer, les pastilles restent au repos.
     *
     * Purement cosmétique : un échec est consigné, et plus aucun éclat n'est
     * tenté de la session — les plaques, elles, restent dessinées.
     *
     * @param {PIXI.Container} plate - La plaque (`draw`), avec ses `fqMarks`.
     * @param {number}         [now] - L'instant de départ.
     *
     * @returns {number} Le nombre d'éclats lancés.
     */
    static pulse(plate, now = Date.now()) {
        const marks = plate?.fqMarks ?? {};
        const started = [];
        try {
            for (const [key, mark] of Object.entries(marks)) {
                const part = plate.fqParts?.[key];
                if (part) {
                    started.push({plate, ...part, start: mark.start});
                }
            }
            if (started.length === 0) {
                return 0;
            }
            const ticker = TokenResources.#ticker ?? globalThis.canvas?.app?.ticker;
            if (typeof ticker?.add !== "function") {
                return 0;
            }
            started.forEach(pulse => TokenResources.#pulses.add(pulse));
            if (!TokenResources.#ticker) {
                TokenResources.#ticker = ticker;
                ticker.add(TokenResources.#onTick);
            }
            TokenResources.step(now);
            return started.length;
        } catch (e) {
            TokenResources.#abandonPulses(e);
            return 0;
        }
    }

    /**
     * Fait avancer les éclats en cours : le chiffre, enflé au départ, retombe
     * à sa taille autour de son centre pendant que le voile de la pastille
     * s'éteint. Un éclat fini, ou dont la plaque a été détruite, est oublié ;
     * quand il n'en reste aucun, l'horloge de la scène est rendue.
     *
     * @param {number} [now] - L'instant de l'image.
     *
     * @returns {number} Le nombre d'éclats encore en cours.
     */
    static step(now = Date.now()) {
        const {duration, swell, flash: flashAlpha} = TokenResources.PULSE;
        for (const pulse of TokenResources.#pulses) {
            if (pulse.plate.destroyed || pulse.count.destroyed || pulse.flash.destroyed) {
                TokenResources.#pulses.delete(pulse);
                continue;
            }
            const progress = Math.min(1, Math.max(0, (now - pulse.start) / duration));
            // Départ vif, arrivée douce.
            const eased = 1 - (1 - progress) ** 2;
            const scale = swell + (1 - swell) * eased;
            pulse.count.scale.set(scale);
            pulse.count.position.set(
                pulse.x - pulse.width * (scale - 1) / 2,
                pulse.y - pulse.height * (scale - 1) / 2
            );
            pulse.flash.alpha = flashAlpha * (1 - eased);
            if (progress >= 1) {
                TokenResources.#pulses.delete(pulse);
            }
        }
        if (TokenResources.#pulses.size === 0) {
            TokenResources.#stopTicker();
        }
        return TokenResources.#pulses.size;
    }

    /**
     * L'image de la scène : les éclats avancent. Un échec les arrête tous.
     *
     * @returns {void}
     */
    static #onTick = () => {
        try {
            TokenResources.step();
        } catch (e) {
            TokenResources.#abandonPulses(e);
        }
    };

    /**
     * Rend l'horloge de la scène.
     *
     * @returns {void}
     */
    static #stopTicker() {
        TokenResources.#ticker?.remove?.(TokenResources.#onTick);
        TokenResources.#ticker = null;
    }

    /**
     * Abandonne les éclats pour la session après un échec.
     *
     * @param {Error} error - L'échec.
     *
     * @returns {void}
     */
    static #abandonPulses(error) {
        TokenResources.#pulseBroken = true;
        TokenResources.#pulses.clear();
        TokenResources.#stopTicker();
        console.error("fq-card-engine | Plaques de réserves sous les jetons : éclat impossible, abandonné pour la session", error);
    }

    /**
     * Place la plaque sous le jeton, centrée : sous sa barre de vie, et sous
     * son nom quand il est affiché. Une plaque plus large que son jeton est
     * réduite à sa largeur : deux jetons voisins ne se recouvrent pas.
     *
     * @param {object}         token - Le jeton.
     * @param {PIXI.Container} plate - Sa plaque.
     * @param {number}         unit  - L'échelle de dessin.
     *
     * @returns {void}
     */
    static place(token, plate, unit) {
        const nameplate = token.nameplate;
        const below = nameplate?.visible ? nameplate.y + nameplate.height : token.h;
        const fit = plate.fqWidth > token.w && token.w > 0 ? token.w / plate.fqWidth : 1;
        plate.scale.set(fit);
        plate.position.set((token.w - plate.fqWidth * fit) / 2, below + TokenResources.METRICS.offset * unit);
    }

    /**
     * Retire la plaque d'un jeton.
     *
     * @param {object} [token] - Le jeton.
     *
     * @returns {void}
     */
    static clear(token) {
        const plate = token?.[TokenResources.PLATE];
        if (!plate) {
            return;
        }
        token[TokenResources.PLATE] = null;
        if (!plate.destroyed) {
            plate.destroy({children: true});
        }
    }

    /**
     * Met à jour la plaque d'un jeton : la dessine, la redessine si ses chiffres
     * ont changé, la replace, ou la retire si le jeton n'en reçoit pas ou plus.
     * Un rafraîchissement sans changement ne redessine rien — un jeton se
     * rafraîchit à chaque image pendant son déplacement. Une plaque redessinée
     * parce qu'une réserve a bougé le signale d'un éclat (`marks`, `pulse`).
     *
     * @param {object} [token] - Le jeton rafraîchi.
     *
     * @returns {void}
     */
    static refresh(token) {
        if (TokenResources.#broken || !token) {
            return;
        }
        try {
            const pills = TokenResources.enabled() && TokenResources.concerns(token)
                ? TokenResources.pills(token.actor)
                : [];
            if (pills.length === 0) {
                TokenResources.clear(token);
                return;
            }
            const unit = TokenResources.unit();
            const signature = `${unit}|${pills.map(pill => `${pill.key}:${pill.value}:${pill.color}`).join("|")}`;
            let plate = token[TokenResources.PLATE];
            if (!plate || plate.destroyed || plate.fqSignature !== signature) {
                // Relevé avant que l'ancienne plaque soit détruite : c'est
                // d'elle que viennent les chiffres affichés jusque-là.
                const marks = TokenResources.marks(pills, plate);
                TokenResources.clear(token);
                plate = TokenResources.draw(pills, unit, marks);
                plate.fqSignature = signature;
                plate.fqValues = Object.fromEntries(pills.map(pill => [pill.key, pill.value]));
                plate.fqMarks = marks;
                token[TokenResources.PLATE] = token.addChild(plate);
                TokenResources.pulse(plate);
            }
            TokenResources.place(token, plate, unit);
        } catch (e) {
            TokenResources.#broken = true;
            console.error("fq-card-engine | Plaques de réserves sous les jetons : dessin impossible, abandonné pour la session", e);
        }
    }

    /**
     * Met à jour la plaque de tous les jetons de la scène — le réglage vient de
     * changer.
     *
     * @returns {void}
     */
    static refreshAll() {
        for (const token of globalThis.canvas?.tokens?.placeables ?? []) {
            TokenResources.refresh(token);
        }
    }

    /**
     * Met à jour la plaque des jetons d'un acteur — ses réserves viennent de
     * changer, ce qui ne rafraîchit pas ses jetons de lui-même.
     *
     * @param {object} [actor] - L'acteur.
     *
     * @returns {void}
     */
    static refreshActor(actor) {
        for (const token of actor?.getActiveTokens?.() ?? []) {
            TokenResources.refresh(token);
        }
    }

    /**
     * Un acteur a changé : ses jetons sont mis à jour si ses réserves FQ ou les
     * droits sur sa fiche sont touchés.
     *
     * @param {object} [actor]  - L'acteur mis à jour.
     * @param {object} [change] - Ce qui a changé.
     *
     * @returns {void}
     */
    static onActorUpdated(actor, change) {
        if (change?.system?.fq !== undefined || change?.ownership !== undefined) {
            TokenResources.refreshActor(actor);
        }
    }

    /**
     * Un effet actif est posé, modifié ou retiré : les jetons de l'acteur touché
     * sont mis à jour — un maximum de réserve vient d'effets, qui ne déclenchent
     * aucun `updateActor`.
     *
     * @param {object} [effect] - L'effet actif.
     *
     * @returns {void}
     */
    static onEffectChanged(effect) {
        const parent = effect?.parent;
        TokenResources.refreshActor(parent?.documentName === "Actor" ? parent : parent?.parent);
    }

    /**
     * Rend la main au dessin et aux éclats après un échec, et oublie les
     * éclats en cours — pour les tests.
     *
     * @returns {void}
     */
    static reset() {
        TokenResources.#broken = false;
        TokenResources.#pulseBroken = false;
        TokenResources.#pulses.clear();
        TokenResources.#stopTicker();
    }
}
