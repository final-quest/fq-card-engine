import {afterEach, describe, expect, it, vi} from "vitest";
import ActorContext from "../../src/domain/actor-context.js";

/**
 * Les jeux en cours sur un client : qui agit, et dans quel ordre. Deux acteurs
 * différents ne jouent jamais en même temps — la fin du premier lisait sinon
 * l'acteur du second.
 */
describe("ActorContext — les jeux en cours", () => {
    const hero = {id: "heros", name: "Héros"};
    const ally = {id: "allie", name: "Alliée"};
    const third = {id: "troisieme", name: "Troisième"};

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    /**
     * Un travail dont le test décide de la fin, comme une résolution qui attend
     * ses dés.
     *
     * @returns {{promise: Promise<*>, finish: Function, fail: Function}} Le travail et ses commandes.
     */
    function pending() {
        let finish;
        let fail;
        const promise = new Promise((resolve, reject) => {
            finish = resolve;
            fail = reject;
        });
        return {promise, finish, fail};
    }

    /** Laisse passer les microtâches en attente. */
    const settle = () => new Promise(resolve => setImmediate(resolve));

    /** L'acteur lu hors de tout jeu : celui de la barre de main du harnais. */
    const atRest = () => game.user.character;

    it("installe son acteur jusqu'à la fin des effets, puis rend la place", async () => {
        const work = pending();
        const play = ActorContext.runAs(hero, () => work.promise);

        expect(ActorContext.current).toBe(hero);
        work.finish("fini");

        await expect(play).resolves.toBe("fini");
        expect(ActorContext.current).toBe(atRest());
    });

    it("démarre dans le tour d'exécution de l'appel quand personne ne joue", () => {
        let started = false;

        ActorContext.runAs(hero, () => {
            started = true;
        });

        expect(started).toBe(true);
    });

    describe("deux acteurs différents passent l'un après l'autre", () => {
        // Le bug corrigé : le second démarrait pendant que le premier attendait
        // ses dés, et la fin du premier — dégâts, message, journal — lisait
        // l'acteur du second.
        it("la fin du premier jeu lit toujours SON acteur : le second attend", async () => {
            const dice = pending();
            let readAtTheEnd;
            const first = ActorContext.runAs(hero, async () => {
                await dice.promise;
                readAtTheEnd = ActorContext.current;
            });
            const secondWork = vi.fn(() => ActorContext.current);
            const second = ActorContext.runAs(ally, secondWork);

            await settle();
            expect(secondWork).not.toHaveBeenCalled();
            expect(ActorContext.current).toBe(hero);

            dice.finish();
            await first;

            expect(readAtTheEnd).toBe(hero);
            await expect(second).resolves.toBe(ally);
            expect(ActorContext.current).toBe(atRest());
        });

        it("ceux qui attendent passent dans l'ordre où ils se sont présentés", async () => {
            const order = [];
            const first = pending();
            const second = pending();
            const plays = [
                ActorContext.runAs(hero, () => first.promise),
                ActorContext.runAs(ally, () => {
                    order.push("alliée");
                    return second.promise;
                }),
                ActorContext.runAs(third, () => {
                    order.push("troisième");
                })
            ];

            first.finish();
            await settle();
            expect(order).toEqual(["alliée"]);

            second.finish();
            await Promise.all(plays);
            expect(order).toEqual(["alliée", "troisième"]);
        });

        it("un jeu qui échoue cède quand même la place", async () => {
            const first = pending();
            const failing = ActorContext.runAs(hero, () => first.promise);
            const next = ActorContext.runAs(ally, () => ActorContext.current);

            first.fail(new Error("garde"));

            await expect(failing).rejects.toThrow("garde");
            await expect(next).resolves.toBe(ally);
            expect(ActorContext.current).toBe(atRest());
        });

        it("mustWait dit d'avance si un jeu attendrait", async () => {
            const work = pending();
            const play = ActorContext.runAs(hero, () => work.promise);

            expect(ActorContext.mustWait(ally)).toBe(true);
            expect(ActorContext.mustWait(hero)).toBe(false);
            expect(ActorContext.mustWait(null)).toBe(false);

            work.finish();
            await play;
            expect(ActorContext.mustWait(ally)).toBe(false);
        });
    });

    describe("deux jeux du même acteur ne s'attendent jamais", () => {
        // Une carte automatique installe son porteur puis rejoue par le chemin
        // commun, qui l'installe à son tour : s'attendre soi-même bloquerait tout.
        it("une carte qui en joue une autre pour le même acteur va au bout", async () => {
            const result = await ActorContext.runAs(hero,
                () => ActorContext.runAs({id: "heros"}, async () => ActorContext.current.id));

            expect(result).toBe("heros");
            expect(ActorContext.current).toBe(atRest());
        });

        // Avec une case unique, chaque jeu « restaurait » en finissant l'acteur
        // trouvé en arrivant : le premier fini, le second restaurait le premier,
        // qui restait installé pour toute la session.
        it("entrecroisés, ils ne laissent aucun acteur installé derrière eux", async () => {
            const first = pending();
            const second = pending();
            const a = ActorContext.runAs(hero, () => first.promise);
            const b = ActorContext.runAs(hero, () => second.promise);

            first.finish();
            await a;
            expect(ActorContext.current).toBe(hero);

            second.finish();
            await b;
            expect(ActorContext.current).toBe(atRest());
        });

        it("ceux d'un même acteur qui attendaient ensemble entrent ensemble", async () => {
            const first = pending();
            const started = [];
            const play = ActorContext.runAs(hero, () => first.promise);
            const waiting = [
                ActorContext.runAs(ally, () => started.push("un")),
                ActorContext.runAs(ally, () => started.push("deux"))
            ];

            first.finish();
            await play;
            await Promise.all(waiting);

            expect(started).toEqual(["un", "deux"]);
        });
    });

    describe("un jeu qui ne rend jamais la main", () => {
        it("ne retient les autres que le temps du délai, et une seule fois", async () => {
            vi.useFakeTimers();
            const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
            const lost = pending();
            const stuck = ActorContext.runAs(hero, () => lost.promise);
            const waitingWork = pending();
            const started = vi.fn(() => waitingWork.promise);
            const waiting = ActorContext.runAs(ally, started);

            await vi.advanceTimersByTimeAsync(ActorContext.MAX_WAIT_MS - 1);
            expect(started).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(1);
            expect(started).toHaveBeenCalled();
            expect(ActorContext.current).toBe(ally);
            expect(warn).toHaveBeenCalledWith(expect.stringContaining("Héros"));

            // Le jeu perdu ne retient plus personne : le suivant n'attend pas.
            expect(ActorContext.mustWait(third)).toBe(true);
            waitingWork.finish();
            await waiting;
            expect(ActorContext.mustWait(third)).toBe(false);
            // Toujours en cours, il retrouve son acteur s'il reprend…
            expect(ActorContext.current).toBe(hero);

            // … et rend la place en finissant, comme n'importe quel jeu.
            lost.finish();
            await stuck;
            expect(ActorContext.current).toBe(atRest());
        });

        it("un jeu entré à temps n'est jamais relancé par son délai", async () => {
            vi.useFakeTimers();
            const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
            const first = pending();
            const play = ActorContext.runAs(hero, () => first.promise);
            const work = vi.fn();
            const next = ActorContext.runAs(ally, work);

            first.finish();
            await play;
            await next;
            await vi.advanceTimersByTimeAsync(ActorContext.MAX_WAIT_MS * 2);

            expect(work).toHaveBeenCalledTimes(1);
            expect(warn).not.toHaveBeenCalled();
        });
    });

    describe("runAsSync", () => {
        it("installe son acteur le temps du travail, sans attendre le jeu en cours", async () => {
            const work = pending();
            const play = ActorContext.runAs(hero, () => work.promise);

            // Le rendu de la main d'un autre acteur, pendant que le premier joue.
            expect(ActorContext.runAsSync(ally, () => ActorContext.current)).toBe(ally);
            expect(ActorContext.current).toBe(hero);

            work.finish();
            await play;
        });

        it("rend la place même quand le travail lève", () => {
            expect(() => ActorContext.runAsSync(hero, () => {
                throw new Error("FormError");
            })).toThrow("FormError");
            expect(ActorContext.current).toBe(atRest());
        });

        it("ne retient personne : un jeu qui se présente ensuite n'attend pas", () => {
            ActorContext.runAsSync(hero, () => {});

            expect(ActorContext.mustWait(ally)).toBe(false);
        });
    });

    describe("sans acteur", () => {
        it("le travail se mène dans le contexte courant, sans rien installer ni attendre", async () => {
            const work = pending();
            const play = ActorContext.runAs(hero, () => work.promise);

            await expect(ActorContext.runAs(null, () => ActorContext.current)).resolves.toBe(hero);
            expect(ActorContext.runAsSync(undefined, () => ActorContext.current)).toBe(hero);

            work.finish();
            await play;
            expect(ActorContext.current).toBe(atRest());
        });
    });
});
