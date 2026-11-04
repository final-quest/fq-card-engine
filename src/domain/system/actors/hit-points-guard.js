/**
 * Garde-fou sur les points de vie gagnés à la montée de niveau.
 *
 * Le flux d'avancement de dnd5e (`HitPointsFlow`) laisse choisir entre la
 * moyenne du dé de vie, un jet de dé, et — hors de ces deux cas — un champ
 * numérique libre que rien ne borne : ni une permission du noyau Foundry,
 * `CONST.USER_PERMISSIONS` n'en exposant aucune sur les champs d'un acteur, ni
 * un réglage du système, et `HitPointsFlow#_handleForm` n'exige qu'un entier.
 *
 * La table prend la moyenne, et elle seule. Quatre verrous, tous réservés aux
 * non-MJ et conditionnés au réglage « Limitation des droits du joueur » :
 *  - {@link HitPointsGuard.forceAverage} pose la moyenne avant l'affichage du
 *    flux, ce qui en retire du même coup le champ de saisie et le dé ;
 *  - {@link HitPointsGuard.hideAverageOption} retire la case « prendre la
 *    moyenne », seul moyen restant de rouvrir la saisie ;
 *  - {@link HitPointsGuard.lockRollInput} passe en lecture seule un champ de
 *    saisie qui apparaîtrait malgré tout ;
 *  - {@link HitPointsGuard.validateRolledHitPoints} annule l'avancement si une
 *    valeur nouvelle n'est pas une valeur du système.
 *
 * Les deux derniers sont des filets pour un formulaire déverrouillé aux outils
 * de développement, pas pour un module désactivé : tous tournent sur le client
 * du joueur. La trace reste le journal de chat, où `Actor5e#rollClassHitPoints`
 * publie chaque jet de dé de vie.
 *
 * Toutes les méthodes sont statiques : la classe sert de namespace.
 */
export default class HitPointsGuard {

    /** Champ de saisie du jet, dans le gabarit `hit-points-flow.hbs` de dnd5e. */
    static ROLL_INPUT_SELECTOR = "input.roll-result";

    /** Case « prendre la moyenne » du même gabarit. */
    static AVERAGE_OPTION_SELECTOR = "[name=useAverage]";

    /** Type d'avancement dnd5e porteur des PV gagnés niveau par niveau. */
    static HIT_POINTS_TYPE = "HitPoints";

    /**
     * Valeurs que le système pose lui-même : la moyenne du dé de vie et son
     * maximum, que dnd5e impose au premier niveau de la classe d'origine.
     */
    static SYSTEM_VALUES = Object.freeze(["avg", "max"]);

    /**
     * Vrai si les verrous s'appliquent à l'utilisateur courant : un MJ saisit
     * toujours ce qu'il veut, et le reste de la table n'est bridé que sous
     * « Limitation des droits du joueur ».
     *
     * @returns {boolean} True si les verrous s'appliquent.
     */
    static applies() {
        return !game.user?.isGM && Boolean(CONFIG.FqCardEngine?.options?.playerLimitCardsRight);
    }

    /**
     * Pose la moyenne comme valeur de départ des PV du niveau.
     *
     * Enveloppe libWrapper de `HitPointsAdvancement#apply`, appelée avec `this`
     * lié à l'avancement. `options.initial` marque la passe que
     * l'`AdvancementManager` exécute avant d'afficher le flux, là où dnd5e pose
     * sa propre valeur par défaut : « max » au premier niveau de la classe
     * d'origine, la moyenne si le niveau précédent l'a prise. Pré-remplir `data`
     * laisse donc la priorité au premier niveau — le système écrase derrière
     * nous — et fixe la moyenne à tous les autres.
     *
     * Le flux se rend alors sans champ de saisie ni bouton de dé : son gabarit
     * ne les présente que pour une valeur étrangère à
     * {@link HitPointsGuard.SYSTEM_VALUES}.
     *
     * @param {Function} wrapped    L'implémentation enveloppée.
     * @param {number}   level      Niveau de classe concerné.
     * @param {object}   data       PV par niveau à appliquer, complété ici.
     * @param {object}   [options]  Options de l'application.
     * @returns {Promise<void>} La promesse de l'implémentation enveloppée.
     */
    static forceAverage(wrapped, level, data, options = {}) {
        if (options?.initial && data && HitPointsGuard.applies()) data[level] = "avg";
        return wrapped(level, data, options);
    }

    /**
     * Retire la case « prendre la moyenne » du flux d'avancement : la moyenne
     * est déjà posée (cf. {@link HitPointsGuard.forceAverage}) et la décocher
     * rouvrirait la saisie libre.
     *
     * Le groupe entier part avec elle, légende « Options » comprise, sinon le
     * flux afficherait un encadré vide.
     *
     * Le formulaire se retrouve ainsi sans aucun champ de PV, cas que
     * `HitPointsFlow#_handleForm` traverse sans rien exiger ni rien écrire : la
     * valeur posée à l'ouverture est celle qui part sur l'acteur.
     *
     * Branché sur `renderHitPointsFlow`.
     *
     * @param {Application} app     Le flux d'avancement rendu.
     * @param {HTMLElement} element La racine du rendu.
     */
    static hideAverageOption(app, element) {
        if (!HitPointsGuard.applies()) return;

        const option = element?.querySelector?.(HitPointsGuard.AVERAGE_OPTION_SELECTOR);
        if (!option) return;

        (option.closest("fieldset") ?? option).remove();
    }

    /**
     * Passe le champ de saisie du jet en lecture seule.
     *
     * La moyenne forcée le fait disparaître du rendu : ce verrou ne sert plus
     * qu'au champ qui subsisterait malgré elle.
     *
     * Branché sur `renderHitPointsFlow`.
     *
     * @param {Application} app     Le flux d'avancement rendu.
     * @param {HTMLElement} element La racine du rendu.
     */
    static lockRollInput(app, element) {
        if (!HitPointsGuard.applies()) return;

        const input = element?.querySelector?.(HitPointsGuard.ROLL_INPUT_SELECTOR);
        if (!input) return;

        input.readOnly = true;
        // Le noyau localise `data-tooltip` à l'affichage : la clé suffit ici.
        input.dataset.tooltip = "FQCARDENGINE.HitPointsRollLocked";
    }

    /**
     * Contrôle les PV gagnés avant que l'acteur et ses items ne soient écrits :
     * une valeur nouvelle doit être une valeur du système.
     *
     * Seules les valeurs NOUVELLES sont contrôlées, c'est-à-dire celles qui
     * diffèrent de ce que l'acteur porte déjà : un historique de jets (donnée
     * ancienne, valeur posée par le MJ) bloquerait sinon indéfiniment toutes les
     * montées de niveau suivantes.
     *
     * Branché sur `dnd5e.preAdvancementManagerComplete`.
     *
     * @param {object}   manager   Le gestionnaire d'avancement.
     * @param {object}   updates   Mises à jour de l'acteur, non lues ici.
     * @param {object[]} toCreate  Données brutes des items à créer sur l'acteur.
     * @param {object[]} toUpdate  Données brutes des items à mettre à jour.
     * @returns {boolean|undefined} False pour annuler l'avancement, sinon rien.
     */
    static validateRolledHitPoints(manager, updates, toCreate = [], toUpdate = []) {
        if (!HitPointsGuard.applies()) return;

        for (const itemData of [...toCreate, ...toUpdate]) {
            for (const advancement of Object.values(itemData.system?.advancement ?? {})) {
                if (advancement?.type !== HitPointsGuard.HIT_POINTS_TYPE) continue;

                const stored = HitPointsGuard.storedValues(manager?.actor, itemData._id, advancement._id);
                for (const [level, value] of Object.entries(advancement.value ?? {})) {
                    if (value === stored[level]) continue;
                    if (HitPointsGuard.SYSTEM_VALUES.includes(value)) continue;

                    ui.notifications.error(game.i18n.format("FQCARDENGINE.HitPointsNotAverage", {
                        className: itemData.name, level, value
                    }));
                    return false;
                }
            }
        }
    }

    /**
     * Valeurs de PV par niveau que l'acteur porte DÉJÀ pour cet avancement.
     *
     * Lues sur `_source` : sur un item préparé, `system.advancement` est une
     * `AdvancementCollection` (une `Collection`, donc une `Map`) dont les entrées
     * échappent à `Object.values`, alors que la source reste le même
     * enregistrement indexé par identifiant que les données du gestionnaire.
     *
     * @param {Actor}  actor         L'acteur en cours d'avancement.
     * @param {string} itemId        Identifiant de l'item de classe.
     * @param {string} advancementId Identifiant de l'avancement.
     * @returns {object} Les PV par niveau déjà enregistrés, vide à défaut.
     */
    static storedValues(actor, itemId, advancementId) {
        const advancements = actor?.items?.get?.(itemId)?._source?.system?.advancement ?? {};
        return advancements[advancementId]?.value ?? {};
    }
}
