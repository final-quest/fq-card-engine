import {describe, expect, test} from "vitest";
import fs from "fs";
import path from "path";

/**
 * Garde de donnée sur l'IDENTITÉ lue par les scripts de carte du corpus
 * `packs/_source` (`executeEval`, `xvalue`/`yvalue` en `SCRIPT:`, `customEvals`).
 *
 * POURQUOI cette garde existe : depuis le passage au multi-mains, le moteur joue
 * l'acteur de la MAIN dont la carte sort — `ActorContext` l'installe pour toute
 * la durée du jeu, et `Constants.actorCurrent` le rend. Un script qui désigne
 * son personnage autrement vise quelqu'un d'autre, et aucune de ces deux fautes
 * ne se voit en jouant :
 *
 * - `game.user.character` est le personnage ATTITRÉ de l'utilisateur. Il ne
 *   désigne aucune des mains qu'il tient, et vaut `null` pour un MJ qui n'en a
 *   pas : le script lève alors une exception que le moteur avale
 *   (`CardEffect.applyCardEffect`), si bien que la carte paie son coût et ne
 *   fait plus rien, sans un mot.
 * - `system.fq.owner` d'un jeu de cartes porte un id d'ACTEUR (cf.
 *   `domain/trading/card-stacks.js`). Le comparer à un id d'UTILISATEUR, ou
 *   filtrer sur `ownership[…]`, ne trouve jamais la main ni le grimoire : le
 *   vivier part vide et la carte ne propose rien.
 *
 * Les scripts lisent donc leur acteur par `FqCardEngineModule.cst.actorCurrent`
 * (ou son id, `cst.myId`). Les CIBLES, elles, restent une notion d'utilisateur :
 * `game.user.targets` — ce que rend `cst.currentTargets` — n'est pas visé.
 *
 * ⚠️ AUCUNE sélection par nom de carte : le corpus est découvert par glob, et la
 * garde porte sur des expressions, jamais sur les valeurs de jeu d'une carte.
 */

/** Les dossiers de paquets dont les documents portent des cartes jouables. */
const PACK_DIRS = ["decks-pattern-fq8", "spells-npc", "minions-fq8"];

/**
 * Les expressions d'identité interdites dans un script de carte, et ce par quoi
 * les remplacer.
 */
const FORBIDDEN = [
    {pattern: /game\.user\.character/, instead: "FqCardEngineModule.cst.actorCurrent"},
    {pattern: /game\.user\.id|game\.userId/, instead: "FqCardEngineModule.cst.myId"},
    {pattern: /game\.users\b/, instead: "FqCardEngineModule.cst.myId (ou l'acteur de la cible)"},
    {pattern: /ownership\s*\??\s*[.[]/, instead: "system.fq.owner comparé à un id d'ACTEUR"}
];

/** Les champs d'un choix de carte qui peuvent porter du code. */
const SCRIPT_FIELDS = ["executeEval", "xvalue", "yvalue"];

/**
 * Tous les scripts du corpus, repérés par leur carte et leur champ.
 *
 * @returns {{where: string, source: string}[]} Les scripts découverts.
 */
function corpusScripts() {
    const scripts = [];
    for (const dir of PACK_DIRS) {
        const full = path.join(process.cwd(), "packs", "_source", dir);
        if (!fs.existsSync(full)) {
            continue;
        }
        for (const file of fs.readdirSync(full).filter(name => name.endsWith(".json"))) {
            const doc = JSON.parse(fs.readFileSync(path.join(full, file), "utf8"));
            for (const card of doc.cards ?? []) {
                for (const choice of card.system?.fq?.choices ?? []) {
                    const sources = SCRIPT_FIELDS
                        .filter(field => typeof choice[field] === "string" && choice[field])
                        .map(field => [field, choice[field]]);
                    for (const evaluation of choice.customEvals ?? []) {
                        if (evaluation?.script) {
                            sources.push(["customEvals", evaluation.script]);
                        }
                    }
                    for (const [field, source] of sources) {
                        scripts.push({where: `${dir}/${file} · ${card.name} · ${field}`, source});
                    }
                }
            }
        }
    }
    return scripts;
}

describe("scripts de carte — l'acteur joué, et pas un autre", () => {
    test("le corpus porte bien des scripts (sinon la garde ne garde rien)", () => {
        expect(corpusScripts().length).toBeGreaterThan(0);
    });

    test.each(FORBIDDEN)("aucun script ne désigne son personnage par $pattern", ({pattern, instead}) => {
        const offenders = corpusScripts()
            .filter(({source}) => pattern.test(source))
            .map(({where}) => where);

        expect(offenders, `à remplacer par ${instead}`).toEqual([]);
    });
});
