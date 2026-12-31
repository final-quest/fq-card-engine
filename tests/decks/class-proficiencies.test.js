import {describe, expect, it} from "vitest";
import path from "path";
import {SOURCE_DIR, documents} from "./pack-source.js";

/**
 * Cohérence des maîtrises entre les classes et les héros de départ.
 *
 * Une maîtrise vit à DEUX endroits : l'advancement de la classe, qui l'accorde à
 * un niveau donné, et les traits de l'acteur, qui la portent une fois acquise.
 * Les héros de départ sont livrés vierges, SANS classe : c'est l'ajout de leur
 * classe (du même nom) qui joue les advancements et leur accorde stats de
 * départ et maîtrises. Un héros qui porterait déjà une maîtrise la cumulerait.
 *
 * L'échelonnement est délibéré (armes simples au 1, armes de guerre au 3, le
 * bouclier plus tard selon la classe) : un passage d'un seul niveau dans une
 * classe ne doit pas offrir tout son arsenal. Ce test ne juge pas l'équilibrage,
 * il vérifie que les deux copies de la donnée racontent la même histoire.
 */

const CLASSES_DIR = path.join(SOURCE_DIR, "classes-fq8");
/** Le titre de l'octroi de niveau 1 qui porte armure et armes de départ. */
const STARTING_EQUIPMENT_NAME = "Équipement de départ";
const HEROES_DIR = path.join(SOURCE_DIR, "starter-heroes");
/** Le compendium d'objets du module, d'où viennent les armes de départ. */
const ITEMS_DIR = path.join(SOURCE_DIR, "items-fq8");
const ITEMS_UUID = "Compendium.fq-card-engine.items-fq8.Item.";

/** La maîtrise qu'exige chaque catégorie d'armure. L'étoffe n'en exige aucune. */
const ARMOR_PROFICIENCY = Object.freeze({
    light: "lgt",
    medium: "med",
    heavy: "hvy",
    shield: "shl"
});

/**
 * Les maîtrises qu'une classe accorde jusqu'à un niveau donné.
 *
 * @param {object} classItem - L'item de classe.
 * @param {number} level     - Le niveau atteint.
 *
 * @returns {{weapon: string[], armor: string[]}} Les clés acquises, par famille.
 */
function grantedUpTo(classItem, level) {
    const keys = Object.values(classItem?.system?.advancement ?? {})
        .filter(a => a.type === "Trait" && Number(a.level) <= level)
        .flatMap(a => a.configuration?.grants ?? []);
    return {
        weapon: keys.filter(k => k.startsWith("weapon:")).map(k => k.split(":")[1]).sort(),
        armor: keys.filter(k => k.startsWith("armor:")).map(k => k.split(":")[1]).sort()
    };
}

const heroes = documents(HEROES_DIR);
const classes = new Map(documents(CLASSES_DIR)
    .filter(doc => doc.type === "class")
    .map(doc => [doc.name, doc]));

describe("Maîtrises des classes et des héros de départ", () => {

    it("balaie effectivement des classes et des héros", () => {
        // Compté sur ce que le module livre, et non figé à trois : chaque module
        // livre les héros de départ de SES classes, et ceux des classes étendues
        // vivent avec elles dans `fq-card-engine-extended`.
        expect(classes.size).toBeGreaterThan(0);
        expect(heroes.length).toBe(classes.size);
    });

    it("les héros de départ sont livrés sans classe ni maîtrise", () => {
        const loaded = heroes.flatMap(hero => {
            const issues = [];
            if ((hero.items ?? []).some(i => i.type === "class")) {
                issues.push(`${hero.name} porte déjà une classe`);
            }
            const carried = [
                ...(hero.system?.traits?.weaponProf?.value ?? []),
                ...(hero.system?.traits?.armorProf?.value ?? [])
            ];
            if (carried.length > 0) {
                issues.push(`${hero.name} porte déjà les maîtrises [${carried}]`);
            }
            return issues;
        });

        expect(loaded).toEqual([]);
    });

    it("les héros de départ ne portent ni arme ni équipement : ils viennent de l'octroi de départ de leur classe", () => {
        const carried = heroes.flatMap(hero => (hero.items ?? [])
            .filter(i => ["weapon", "equipment", "clothing"].includes(i.type))
            .map(i => `${hero.name} porte « ${i.name} »`));

        expect(carried).toEqual([]);
    });

    it("chaque classe livrée a un héros de départ du même nom, et chaque héros sa classe", () => {
        // Les deux sens comptent. Une classe livrée sans son héros ne serait pas
        // jouable depuis le compendium des starters ; un héros livré sans sa
        // classe n'aurait rien à jouer — ceux des classes étendues sont partis
        // avec elles dans `fq-card-engine-extended`.
        const heroNames = new Set(heroes.map(hero => hero.name));
        const classesWithoutHero = [...classes.keys()].filter(name => !heroNames.has(name));
        const heroesWithoutClass = [...heroNames].filter(name => !classes.has(name));

        expect(classesWithoutHero).toEqual([]);
        expect(heroesWithoutClass).toEqual([]);
    });

    it("une fois sa classe ajoutée, aucun héros ne porte une armure sans l'entraînement correspondant", () => {
        // Porter une armure qu'on ne maîtrise pas n'est pas neutre dans dnd5e :
        // désavantage sur tout ce qui touche à la Force et à la Dextérité, et
        // interdiction d'incanter. Le héros vierge reçoit l'entraînement de sa
        // classe au niveau 1 : l'équipement qu'il porte doit s'y conformer.
        const untrained = heroes.flatMap(hero => {
            const trained = [
                ...(hero.system?.traits?.armorProf?.value ?? []),
                ...grantedUpTo(classes.get(hero.name), 1).armor
            ];
            return (hero.items ?? [])
                .filter(i => i.type === "equipment" && ARMOR_PROFICIENCY[i.system?.type?.value])
                .filter(i => !trained.includes(ARMOR_PROFICIENCY[i.system.type.value]))
                .map(i => `${hero.name} porte « ${i.name} » sans l'entraînement `
                    + `« ${ARMOR_PROFICIENCY[i.system.type.value]} »`);
        });

        expect(untrained).toEqual([]);
    });

    it("chaque classe octroie un équipement de départ à sa classe principale, dès le niveau 1", () => {
        const bare = [...classes.values()]
            .filter(classItem => !Object.values(classItem?.system?.advancement ?? {}).some(a => a.type === "ItemGrant"
                && a.name === STARTING_EQUIPMENT_NAME && Number(a.level) === 1
                && a.classRestriction === "primary" && (a.configuration?.items ?? []).length > 0))
            .map(classItem => `${classItem.name} n'octroie aucun équipement de départ`);

        expect(bare).toEqual([]);
    });

    it("l'équipement de départ octroyé vient des compendiums dnd5e, ou du compendium d'objets du module pour une arme", () => {
        // L'armure n'est que de la donnée SRD : en garder des copies locales
        // revenait à entretenir une divergence. L'arme, elle, est un objet FQ :
        // celle du SRD n'a pas de coût en points d'action, et le moteur lui
        // donnait son coût par défaut. Un octroi qui pointe vers un objet que
        // le module ne livre pas ne donnerait rien au héros, sans un mot.
        const weapons = new Set(documents(ITEMS_DIR).filter(doc => doc.type === "weapon").map(doc => doc._id));
        const granted = [...classes.values()].flatMap(classItem => Object.values(classItem?.system?.advancement ?? {})
            .filter(a => a.type === "ItemGrant" && a.name === STARTING_EQUIPMENT_NAME)
            .flatMap(a => a.configuration?.items ?? [])
            .map(entry => ({owner: classItem.name, uuid: entry.uuid ?? ""})));
        const foreign = granted
            .filter(({uuid}) => !uuid.startsWith("Compendium.dnd5e."))
            .filter(({uuid}) => !uuid.startsWith(ITEMS_UUID) || !weapons.has(uuid.slice(ITEMS_UUID.length)))
            .map(({owner, uuid}) => `${owner} octroie ${uuid || "rien"}`);

        expect(foreign).toEqual([]);
        // Et chaque classe reçoit bien une arme FQ : la garde ci-dessus serait
        // verte pour une classe restée sur une arme du SRD.
        const unarmed = [...classes.keys()]
            .filter(name => !granted.some(({owner, uuid}) => owner === name && uuid.startsWith(ITEMS_UUID)));

        expect(unarmed).toEqual([]);
    });

    it("chaque arme du compendium d'objets porte un coût en points d'action", () => {
        const free = documents(ITEMS_DIR)
            .filter(doc => doc.type === "weapon")
            .filter(doc => !Number.isInteger(doc.system?.fq?.action))
            .map(doc => doc.name);

        expect(free).toEqual([]);
    });

    it("l'équipement de départ des classes pointe vers les compendiums dnd5e", () => {
        const broken = [...classes.values()].flatMap(classItem =>
            (classItem.system?.startingEquipment ?? [])
                .filter(entry => entry.type === "linked")
                .filter(entry => !(entry.key ?? "").startsWith("Compendium.dnd5e."))
                .map(entry => `${classItem.name} référence ${entry.key || "rien"}`));

        // Et personne ne reste sans rien : la garde ci-dessus serait verte à vide.
        const empty = [...classes.values()]
            .filter(classItem => !(classItem.system?.startingEquipment ?? []).length)
            .map(classItem => `${classItem.name} n'a aucun équipement de départ`);

        expect([...broken, ...empty]).toEqual([]);
    });
});
