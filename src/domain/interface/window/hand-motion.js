import CombatView from "../../combat-view.js";

/** Le registre des transitions de chaque barre : il part avec elle. */
const LEDGERS = new WeakMap();

/** La minuterie qui retirera sa transition à chaque carte marquée. */
const CLEANUPS = new WeakMap();

/**
 * Les transitions de la main : une carte qui sort du jeu fond vers le gris, une
 * carte qui y revient se rallume d'un éclat, et la main entière se réveille en
 * vague, de gauche à droite, quand son personnage prend son tour ou se relève.
 *
 * La main est redessinée de zéro à chaque changement — ses cartes sont des
 * éléments neufs, qu'aucune transition CSS ne peut suivre. Ce module retient
 * donc, par barre, l'état de chaque carte et L'INSTANT où sa transition a
 * commencé : une carte redessinée en cours de route reprend la sienne là où
 * elle en était, au lieu de la rejouer ou de la perdre.
 *
 * Il ne fait que MARQUER les cartes (classe, retard) ; tout le dessin vit dans
 * `styles/card-engine/card.css` et `hand-layout.css`.
 */
export default class HandMotion {
    /** Transition d'une carte qui sort du jeu : elle fond vers le gris. */
    static DIM = "dim";

    /** Transition d'une carte qui revient en jeu : elle se rallume d'un éclat. */
    static WAKE = "wake";

    /** Transition d'une carte déjà jouable que la vague traverse : un simple éclat. */
    static SHINE = "shine";

    /** Durée de chaque transition, calée sur les animations de `card.css`. */
    static DURATION_MS = Object.freeze({dim: 300, wake: 520, shine: 520});

    /** Écart entre deux cartes voisines dans la vague. */
    static STEP_MS = 45;

    /**
     * Temps pendant lequel une carte qui revient en jeu prend son rang dans la
     * vague : les réserves du tour arrivent un instant après le tour lui-même.
     */
    static WAVE_MS = 900;

    /** Classe de la barre qui se réveille : sa plaque bat une fois. */
    static WOKEN_CLASS = "fq-hand--woken";

    /** Durée du battement de la plaque, calée sur `hand-layout.css`. */
    static WOKEN_MS = 900;

    /** Variable CSS qui porte le retard — ou l'avance — de la transition d'une carte. */
    static DELAY_VAR = "--fq-motion-delay";

    /** Marge laissée à une transition pour finir avant que sa marque soit retirée. */
    static SETTLE_MS = 60;

    /**
     * Le registre d'une barre, créé à la première demande.
     *
     * @param {object} bar - La barre.
     *
     * @returns {{cards: Map<string, object>, wokenAt: number, started: boolean, turn: ?object, timer: *}}
     *          Son registre.
     */
    static #ledger(bar) {
        if (!LEDGERS.has(bar)) {
            LEDGERS.set(bar, {cards: new Map(), wokenAt: -Infinity, started: false, turn: null, timer: null});
        }
        return LEDGERS.get(bar);
    }

    /**
     * La classe d'une transition.
     *
     * @param {string} kind - La transition.
     *
     * @returns {string} Sa classe CSS.
     */
    static className(kind) {
        return `fq-card--${kind}`;
    }

    /**
     * Relève l'état des cartes d'une main qui va être redessinée, et note
     * l'instant où chacune a changé : celle qui sort du jeu fond tout de suite,
     * celle qui y revient se rallume — à son rang dans la vague si la main vient
     * de se réveiller. Une main réveillée sans aucune carte jouable — personnage
     * qui se relève, réserves à sec — n'a encore rien montré : sa vague part
     * avec les premières cartes qui reviennent. Une carte vue pour la première
     * fois ne joue rien : sa révélation de pioche l'a déjà présentée.
     *
     * @param {object}                                  bar   - La barre.
     * @param {Array<{id: string, unplayable: boolean}>} cards - Les cartes, dans l'ordre de la main.
     * @param {number}                                  [now] - L'instant du relevé.
     *
     * @returns {void}
     */
    static track(bar, cards, now = Date.now()) {
        const ledger = HandMotion.#ledger(bar);
        const inWave = now - ledger.wokenAt < HandMotion.WAVE_MS;
        const returning = cards.some(({id, unplayable}) => !unplayable && ledger.cards.get(id)?.unplayable === true);
        if (inWave && !ledger.started && returning) {
            ledger.wokenAt = now;
            ledger.started = true;
        }
        const next = new Map();
        cards.forEach(({id, unplayable}, rank) => {
            const before = ledger.cards.get(id);
            const entry = {unplayable: !!unplayable, rank, kind: before?.kind ?? null, start: before?.start ?? 0};
            if (before && before.unplayable !== entry.unplayable) {
                entry.kind = entry.unplayable ? HandMotion.DIM : HandMotion.WAKE;
                entry.start = !entry.unplayable && inWave
                    ? Math.max(now, ledger.wokenAt + rank * HandMotion.STEP_MS)
                    : now;
            }
            next.set(id, entry);
        });
        ledger.cards = next;
    }

    /**
     * Marque une carte fraîchement dessinée de la transition qu'elle a en
     * cours, reprise là où elle en était : un retard négatif l'avance d'autant,
     * un retard positif la fait attendre son rang dans la vague. La marque est
     * retirée une fois la transition finie : restée sur la carte, elle la
     * rejouerait dès que la barre change de place dans la page.
     *
     * @param {object}      bar     - La barre de la carte.
     * @param {HTMLElement} element - L'élément de la carte.
     * @param {string}      id      - L'identifiant de la carte.
     * @param {number}      [now]   - L'instant du dessin.
     *
     * @returns {?string} La transition posée, ou null.
     */
    static dress(bar, element, id, now = Date.now()) {
        const entry = HandMotion.#ledger(bar).cards.get(id);
        if (!element || !entry?.kind) {
            return null;
        }
        const elapsed = now - entry.start;
        if (elapsed >= HandMotion.DURATION_MS[entry.kind]) {
            entry.kind = null;
            return null;
        }
        const name = HandMotion.className(entry.kind);
        element.classList.add(name);
        element.style.setProperty(HandMotion.DELAY_VAR, `${Math.round(-elapsed)}ms`);
        clearTimeout(CLEANUPS.get(element));
        CLEANUPS.set(element, setTimeout(() => {
            element.classList.remove(name);
            element.style.removeProperty(HandMotion.DELAY_VAR);
        }, HandMotion.DURATION_MS[entry.kind] - elapsed + HandMotion.SETTLE_MS));
        return entry.kind;
    }

    /**
     * Réveille la main d'une barre : une vague la parcourt de gauche à droite.
     * Chaque carte jouable y reçoit un éclat à son rang ; une carte en train de
     * se rallumer garde sa transition, et celles qui reviendront en jeu dans
     * l'instant prendront leur rang (cf. {@link HandMotion.track}). La plaque
     * de la barre bat une fois.
     *
     * @param {object} bar   - La barre.
     * @param {number} [now] - L'instant du réveil.
     *
     * @returns {void}
     */
    static wake(bar, now = Date.now()) {
        const root = bar?.html?.[0];
        if (!root) {
            return;
        }
        const ledger = HandMotion.#ledger(bar);
        ledger.wokenAt = now;
        ledger.started = false;
        for (const entry of ledger.cards.values()) {
            const waking = entry.kind === HandMotion.WAKE && now - entry.start < HandMotion.DURATION_MS.wake;
            if (!entry.unplayable && !waking) {
                entry.kind = HandMotion.SHINE;
                entry.start = now + entry.rank * HandMotion.STEP_MS;
                ledger.started = true;
            }
        }

        // Les cartes déjà dessinées repartent de zéro : sans relire la mise en
        // page entre le retrait et la pose de la classe, le navigateur n'y
        // verrait aucun changement et ne rejouerait rien.
        const kinds = Object.keys(HandMotion.DURATION_MS).map(HandMotion.className);
        root.querySelectorAll(".fq-card[data-card-id]").forEach((element) => {
            element.classList.remove(...kinds);
            void element.offsetWidth;
            HandMotion.dress(bar, element, element.dataset.cardId, now);
        });

        root.classList.remove(HandMotion.WOKEN_CLASS);
        void root.offsetWidth;
        root.classList.add(HandMotion.WOKEN_CLASS);
        clearTimeout(ledger.timer);
        ledger.timer = setTimeout(() => root.classList.remove(HandMotion.WOKEN_CLASS), HandMotion.WOKEN_MS);
    }

    /**
     * Suit le tour de combat : la main du personnage qui PREND son tour se
     * réveille. Une barre vue pour la première fois, ou qui vient de changer de
     * personnage, est seulement relevée — rien n'a changé pour elle.
     *
     * @param {number} [now] - L'instant du relevé.
     *
     * @returns {void}
     */
    static followTurn(now = Date.now()) {
        const turnActorId = CombatView.turnActorId();
        const combat = game.combat;
        const key = turnActorId ? `${combat.id}:${combat.round}:${combat.turn}` : null;
        for (const bar of FqCardEngineModule.handBarList ?? []) {
            if (!bar) {
                continue;
            }
            const ledger = HandMotion.#ledger(bar);
            const actorId = bar.currentActor?.id ?? null;
            const before = ledger.turn;
            ledger.turn = {actorId, key: actorId && actorId === turnActorId ? key : null};
            if (before && before.actorId === actorId && ledger.turn.key && before.key !== ledger.turn.key) {
                HandMotion.wake(bar, now);
            }
        }
    }
}
