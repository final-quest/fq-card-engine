Update 3.1.0:
    Feat:
        - A token can move beyond its speed, for action points. In combat, on its own turn, a move that goes past the speed of the token - into the zone the dnd5e movement ruler paints yellow, up to twice the speed - is no longer refused: each square beyond the speed costs 1 action point, taken without confirmation once the move is written and announced in the chat. The distance counted is that of the whole turn, so a token that advances in several moves pays each square once, and a square already paid is not charged again. A move that would cost more action points than the actor has left is refused with the figures, and the action point reserve shakes; beyond twice the speed, the move stays forbidden. The speed limit itself belongs to FQ Restrain Movement: the engine only buys back a move that module has just blocked, and does nothing without it or without its combat speed limit. World setting "Move beyond one's speed for action points", on by default
        - `FqCardEngineModule.weaponProfile(weapon)` and `FqCardEngineModule.equippedWeaponProfile(actor, token)`: what a weapon gives to weapon cards, for the modules that show a weapon BEFORE handing it out (the loot of FQ Arcades) without rewriting the engine's rules. The profile carries the token the weapon feeds (`@wpnM` or `@wpnR`), the damage that token will be worth - folded as on a card face, « 1d8+1 » - and the attack modifier it gives its bearer. The weapon needs neither to be equipped nor to be carried: without a bearer the modifier is null and the damage is the weapon's own. `equippedWeaponProfile` reads the first equipped weapon of the token on the actor it is GIVEN, as an object and not as an id, so a module can question a working copy of a character; it also names the weapon. Read only: nothing is rolled, nothing is written
        - An ability played on oneself no longer minds what is still targeted. A dnd5e activity whose sheet says it targets its user — "Target: Self", with no range, no reach and no area — was refused as out of reach whenever a target from a previous strike was still selected: a parry, a transformation, a second wind had to be clicked again after clearing the selection. It is now always used on the one who acts: the selection is not judged, the acting token alone is kept as its target — so the result, the visual effect and the combat log land on it, and the token does not turn towards the creature left targeted — and the actor's range bonus, which lengthens a range, no longer gives one to an ability that has none. The sheet has to say so: an ability that merely lacks a range — a swarm's bite on a creature in its own square, a breath shaped by an area — keeps having its targets judged as before
        - A support ability now reaches its ally, and a summon no longer asks for a target. A dnd5e utility activity that puts an effect on someone else — an order given to an ally, a ward laid on it — is resolved by the engine like an attack without damage: the effect lands on the targets of the use, the engine publishes its result, and dnd5e's usage card, whose effect button nobody had to click any more, is no longer posted. Until now the cost was paid and the effect waited for that click, which an NPC played by an AI never gives. A utility whose effects only go to the one who acts keeps its usage card, as before. And a summon activity is always used on oneself: the range written on it says where its creatures may be placed, not whom to aim at — a range in feet used to demand a target in reach, so an NPC that summons at a distance was refused. The cost of an activity resolved without dice is now written to the combat log as well
        - The engine announces a resolved ability, and a creature brought into the fight can enter just before the one that brings it. Once it has finished resolving a dnd5e activity — rolls, effects and hit points written — the engine calls the hook fq-card-engine.activityResolved with {activity, token, damaging, opportunity}, once per use, on the client that played it: the anchor for another module's "each time it attacks" rules. Another module can also mark a token it creates as a summoned creature without a Summon activity (SummonedCreature.stampFrom): the creature joins the fight of the token it comes from and leaves the scene with it, like any summoned creature. Asked for with before: true, it enters the turn order just before that token instead of just after — born during that token's turn, its place in the order is already past, so it acts from the next round on. Summons played from a Summon activity are unchanged: they still enter just after their summoner
        - A module that takes charge of an ability's targeting can say where its effect is drawn. The listener of the hook fq-card-engine.aimActivity may now hand over a trace, in trace: {segments: [{x, y, endX, endY, delay}], file} — scene pixels, one segment per beam, delay in milliseconds. The effect is then stretched along each segment (Sequencer, JB2A) instead of flying from the caster to every target, and each target keeps its own feedback, once per hit: a target hit twice shows an evasion and a blink if it dodged one hit and took the other. file is a file path or a Sequencer database key; without it the ranged visual of the damage type is stretched. Without Sequencer or JB2A nothing is drawn and the targets blink as before
        - A module that takes charge of an ability's targeting can hit the same target several times. The listener of the hook fq-card-engine.aimActivity may now also hand over the list of targets itself, in targets: a target listed twice is resolved twice — its own defence roll, its own evasion, its own damage — which the selection alone, where a creature only appears once, could not say. Without a list, the selection is frozen as before. In the result window a target hit twice has two rows, each with its own save
        - Another module can take charge of an ability's targeting. Before judging the targets of a dnd5e activity, the usage guard now calls the hook fq-card-engine.aimActivity with {activity, handled}. A listener that settles the target selection itself — for a shape the engine does not know, such as a line — sets handled to true: the engine then freezes that selection and approves the use without judging count, range or walls again. A listener that returns false refuses the use, at no cost. With no listener, nothing changes. The hook's name is carried by TargetingPredicates.AIM_ACTIVITY_HOOK, for the listening module to import rather than retype
        - A creature summoned in combat joins the fight. dnd5e's Summon activity places a token and stops there: the creature stood outside the combat and stayed on the scene for good. When the summoner is fighting, the creature now enters the same combat right after its summoner in the turn order, and leaves the scene when that combat ends, the rule the minions of the cards already follow. It holds however the activity is played: by the GM, by a player or by an AI. Outside a combat, nothing changes
        - A reactive card that triggers shows itself to the whole table. A prepared card plays on its own, outside its bearer's turn, and nobody made a move: until now the table only saw hit points change. The card now bursts out of its bearer's token spinning like a top — three turns in half a second, face and back flashing by — stops dead face up above it in the orange glow of ready reactive cards, stays readable for a moment, then fades while its effect lands — on every client, in under two seconds, and nothing waits for it. It keeps a readable size whatever the zoom, follows its token when the view moves, stays whole inside the window, and settles below its token rather than over it when the top of the window leaves no room. On its bearer's screen it replaces the flight out of the hand: one staging, not two. A card played face down spins too but only ever shows its back, and a token a player cannot see reveals nothing. Only references travel over the network — each client draws the card from its own copy — and only the owner of the bearer can announce it. With reduced motion, the card simply appears and fades in place.
        - FQ statuses are counted under the tokens. Each status a token carries — burn, frost, curse, haunt, poison, acid, virus, earth, air, empowered, broken guard, warded, shaken, disengaged — gets one pill under its health bar, below the reserves: the status icon and, from two effects up, how many there are, which is what cards count. A pill lights up and its number swells when an effect is added, with a red-orange veil when one goes; pills wrap to a new line past the token's width. Everyone sees them, under every token. These statuses no longer show their icon on the token — nor does a hand-written card effect bearing a status name, counted with it; dnd5e conditions and the other card effects keep theirs. Effects already in place keep their icon until they end.
        - The spellbook sums up the deck. A strip between the filters and the grid shows what the deck costs and what it does: the curve of action point costs (how many cards at 0, 1–3, 4–6, 7–9, 10–12, 13+, and those with a variable cost) with the average, the cards that cost mana and the mana it would take to play them all once, the cards that give zeal against those that cost some, and the roles — damage, healing, effects, draw, summons, reactive. Every copy counts, and the strip follows each card added or removed. Hovering a bar or a role lists its cards. A “Summary” button in the toolbar folds the strip away to give the grid its room back; the choice is kept per player. The strip is there in the “Cards” step of the level-up too
        - Hands pack away and fill up one card at a time. When a combat ends, the cards going back to the decks no longer vanish all together: each one sinks and fades, one after the other from right to left — in the main hand as in the small hands of the other characters. And a card that enters a hand without a draw reveal — the hand of another character filling up at the start of a combat, a draw made by another player, an innate card dealt — drops into place as it appears, several of them following one another in a cascade from left to right, instead of popping in at once. Your own draws keep their reveal. A hand redrawn in the middle of either picks up where it was. Purely cosmetic; with reduced motion, cards appear and disappear at once.
        - The spellbook answers the gesture. Adding or removing a copy presses the card for an instant, its count and the deck size swell and settle, and its halo — greyed, gold, green — fades from one state to the next instead of switching. Changing a filter, in the spellbook as in the encyclopedia and the card step of the level-up, no longer makes the grid jump: the cards and class headers that remain glide to their new place, and those that come back fade in. With reduced motion, the figures change and the grid recomposes at once.
        - The resource plates under the tokens now signal a change. When a reserve moves — action points, mana, zeal — its pill lights up for an instant and its figure swells, then both settle: a light veil for a gain, a red-orange one for a spend, the same language as the character frames. A plate redrawn while a pill is still lit picks the glow up where it was, so two reserves spent one after the other each get theirs. Nothing plays when a token first appears, when the plate is hidden and shown again, or with reduced motion, where the figure simply changes.
        - The hand closes ranks smoothly. When a card leaves a hand — played, sacrificed, discarded — the cards that remain glide from their old place to the new one, their tilt following, instead of jumping there; the same goes for the small hands of the other characters, and for a hand that spreads to make room for cards coming in. A hand redrawn with nothing to move — a reserve spent, a status gained — now stays perfectly still, where every card used to flatten and fan out again at each redraw; only a card that arrives still unfolds into the fan. With reduced motion, cards take their place at once, as before.
        - Cards discarded to pay a card's cost now burn before your eyes: once the selection is validated, the chosen cards turn over and are consumed in the selection screen, one after the other, the way a sacrificed card is, while the cards you keep step back. The card is then played as before. Only the player who pays sees it; with reduced motion the chosen cards simply fade out.
        - Spellbook clicks now each do one thing. A click adds one copy of the card to the deck and a right-click removes one; holding Shift completes the card up to its maximum, or removes every copy. A single copy can at last be taken back, and one click too many no longer empties a card. A removal that would take the deck under its minimum is refused as a whole, and the padlock now marks the cards that cannot lose even one copy. The four gestures are listed key by key at the bottom of the window, and apply to the Cards step of a level-up as well.
        - Actions run on the game master's client now check who asks for them. A player may only act through a character they own, on a scene where they have a token: changing a token's hit points or effects, raising zone walls, drawing, rebuilding decks, logging plays and discards, summoning a minion or dismissing one are refused to anyone else, and the sound picker only reads the module's sound folders. A refused request does nothing: it is logged, and the game master is warned with the player's name and the action. The folder of temporary actors can no longer be created twice. A test fails when an action is registered without its rule.
        - Reduced motion is honoured everywhere. When the system asks for less motion, the card of the play dialog stops floating, and what blinked to call for a gesture — the value still to choose, the target and zone buttons, the end-of-targeting button — simply stays lit. The result window fades in without sliding, its dice land without tumbling or cycling through their faces, and its total appears at once. The reshuffle banner no longer pulses, cards take their place in the fan and their hover size at once, and hand bars, gauges and the chat card no longer slide. The countdown bar of the result window keeps draining: it tells how long the window stays. A test now fails when a style sheet adds a motion without its reduced-motion counterpart.
        - The hand moves between its states instead of snapping. A card that can no longer be played — reserve spent, already played this round — fades to grey, and a card that can be played again lights back up with a brief glow. When a character's turn begins, a wave runs through its hand from left to right and its name plate pulses once; the cards the new turn gives back light up as the wave reaches them. When a character drops to 0 hit points the "Down" banner slides into place while the hand fades out, and when the character gets back up the hand wakes with the same wave. Each player sees these on the hands on their own screen; all of them are skipped when the system asks for reduced motion.
        - Hovering a card of a hand shows how far it reaches. On the scene, the squares the card reaches from its character's token are tinted — its reach ring, range bonus included, counted in squares as the engine does — and the tokens it could aim at, in reach and in sight, are outlined. For the cards that pick their own targets (adjacent, combat) these are exactly the tokens the play would take; for a zone, the ring is where the zone can be laid. A reach without limit tints nothing and only outlines the tokens; a reach rolled with dice shows nothing. The ring is that of the card's first choice and follows the tokens as they move. Only the player hovering sees it, a token they cannot see is never outlined, and a client setting ("Reach of the hovered card") turns it off.
        - Hovering a card of a hand shows what playing it would cost. Each reserve the card would touch — action points, mana, zeal — gets a small figure beside it: −2, +1, −X for an amount the player will choose, −? for an amount rolled with dice. The figures appear where the reserves are already read: on the reserves plate of the main hand (on the gauges of the bar when hands are stacked) and on the character's frame, where the pips about to go out pulse and those about to light up are outlined. A reserve that cannot pay reads in red. The figures are those of the card's first choice, the one the hand displays, and follow the reserves as they change under the mouse; a face-down card shows nothing. And when a play is refused for lack of a reserve, that reserve — or the health bar — shakes in red for a moment, in addition to the warning.
        - The main hand tightens to fit the screen. In the "main hand in front" layout, when the cards of the main hand do not fit between the player list and the right edge of the screen — small screen, large hand, big cards — they overlap more, just enough to fit, instead of running off the screen. They never show less than 40% of a card: beyond that the hand overflows and slides under the mouse, as before. The width slider counts too: the hand first tightens to fit the chosen width, and is only cropped when that is not enough. Recomputed when the window is resized, when cards enter or leave the hand and when the size slider moves. Stacked bars and miniature hands are unchanged.
        - The hand brought to the front with a click is remembered. In the "main hand in front" layout, the miniature a player clicked to bring in front is still in front after the page is reloaded, as long as the turn has not changed hands meanwhile (the choice still ends at the next change of turn). Kept per player in the browser's local storage, with the world it was made in: a choice made in one world is not applied in another.
        - Drawn cards now glide into the hand. At the end of the draw reveal, each revealed card travels to its own place in the hand, at the size and tilt it has there, instead of the whole row melting into the centre of the hand bar. The hand keeps a gap for each card until it lands, and a card that lands shows a brief light outline. Miniature hands of the "main hand in front" layout receive their cards the same way, and when several hands draw together each row goes to its own hand. When a card's place cannot be seen — hand folded, cropped by the width slider or off screen — its row is drawn into the hand bar in a burst, as before. Whatever ends the reveal (a click, a newer draw, a failed render), no card is left hidden in the hand. Local and cosmetic: only the player who draws sees it.
        - The character frames are hidden and brought back with one button, an eye beside the grip of their panel, instead of a setting in the menu. Hidden, the panel keeps only its grip and that button, with the eye struck through; one more click brings the frames back where they were. The choice is kept per player and per browser, in Foundry's client settings — the browser's local storage — and a choice already made in the former "Character frames" setting is kept.
        - Critical, evasion and bonuses are back on screen in the "main hand in front" layout, which had dropped the gauges under the hands. Two displays, each hidden by its own client setting. On the character frames ("Scores on character frames"): the large frame gets a line under its reserves — critical and evasion, then, after a rule and in gold, the bonuses the character has: sacrificed minions, range, damage, healing; compact frames give the same scores in a tooltip. On the main hand ("Reserves and scores on the main hand"): a plate next to the name plate shows action points, mana and zeal with their maximum — an empty reserve turns red — then critical, evasion and the same bonuses. A bonus only shows when the character has one, as on the gauges. Name plate and reserves plate now form a row that gives the hand its minimum width: under a hand of few cards the hand widens and the buttons plate moves right, so the plates never overlap; the "Down" banner still stops at the cards.
        - The hands take less room: a new layout puts a single hand in front. The main hand — in combat, the hand of the character whose turn is closest — is laid out at full size above the macros, to the right of the players list, with nothing behind the cards: only a name plate (portrait, name, number of cards, a gold dot on the character's turn) and a button plate. The other hands are tucked away as miniatures above the players list, which is no longer clamped to two rows and keeps its original size. Click a miniature to bring it to the front, until the next change of turn; hover one of its cards to read it at full size. The bar tools (card size, visible width, number of hands) are folded behind a "⋯" button, and the large character frame follows the hand in front, the other characters you play getting a compact one. A client setting, "Hand layout", brings the stacked bars back.
        - Reserves can be read under the tokens. Three numbered pills are drawn on the scene under each token's health bar — action points, mana, zeal — in the colours of the gauges; an empty reserve turns red, and a reserve the actor does not have gets no pill. The plate follows its token, hides with it, sits under the token's name when the name is shown, and is never wider than the token, so two neighbours do not overlap. A player sees the plates of their own tokens and of the other players' characters, never an opponent's; the GM sees them all. Per-player setting "Reserves under tokens", on by default.
        - Character frames: a panel detached from the hand bars shows hit points and reserves at a fixed size, whatever the zoom of the scene. Each character you play — the ones your hand bars hold — gets a large frame: portrait, health bar with its numbers (temporary hit points included), then action points, mana and zeal in large figures over one pip per point (a plain gauge above twelve). Your allies — the other members of the world's primary party — get a compact frame each. The frame of whoever's turn it is gets a gold outline, with "Your turn" on your own; a character who is down shows "Down" and their death saving throws instead of the health bar, then "Dead". A reserve that has just moved swells for an instant and the health bar slides to its new length. The panel moves by its grip and remembers its place per player; a button beside the grip hides the frames and brings them back.
        - A hand bar announces that its character is down. At 0 hit points a banner reading "Down" crosses the bottom of the greyed cards, with the character's death saving throws beside it: three pips for successes, three for failures, filled as the throws fall. At three failures, or once the "dead" status is on the actor, the banner reads "Dead" and stops pulsing. An NPC or a minion at 0 hit points gets the banner without pips, since only characters keep a count of death saves. The banner follows the actor's hit points and death saves as they change, shows even when the gauges are hidden, and takes no click: the reactive card that lifts its carrier stays playable underneath.
        - Draws that follow one another now share a single reveal instead of playing one animation after the other. When several hands draw in a row — typically at the opening of a combat, where every character receives their hand — the cards of each hand appear in the same reveal, one row per character under their name, and each row then flies to its own hand bar. A draw joins the reveal on screen as long as its cards are still face down; once they have been turned over, a later draw replaces it as before. A reveal of a single hand looks and lasts exactly as it did
        - A character at 0 hit points is out of play. Their whole hand is greyed, with "At 0 hit points" in each card's tooltip, and the engine refuses to play a card for them. The one exception is a reactive card that gives hit points back to its carrier (Quick Dodge, Mana Shield): it answers the damage that has just brought them down, so it keeps its colours and can still be played. A downed character no longer draws either — neither at the start of their turn nor when a combat opens — and their automatic cards are not replayed, whether or not fq-enhanced-combat resolves their turn. The hand gets its colours back as soon as the character is above 0 hit points
        - The hand shows which cards are out of play for now. A card its holder cannot pay — not enough action points, mana, zeal, hit points, or cards to discard — is greyed exactly like a card already played this round: one look for "cannot be played right now", and the card's tooltip gives the reason. The verdict is the one of the play itself, rendered silently on the same resolved numbers, and it follows the reserves live: a card greys as soon as it can no longer be paid and gets its colours back as soon as it can. A card with a free X is judged at its minimum value, a cost rolled with dice is not judged (the other costs of the same card still are), and a card with several choices is greyed only when none of them can be paid. Only the cost and "already played this round" grey a card: turn, reach and targets are still judged when the card is played. The orange halo of a ready reactive card is no longer shown on a card that is out of play
        - Card gestures have sounds. Five interface sounds, heard only by the player who acts: a card played, cards drawn (when the reveal comes up), a card sacrificed for an action point, a reactive card prepared, and a refused play (missing value, target out of reach, missing resource). One sound heard by the whole table: an accent on a critical hit, played once over the card's sound however many targets are hit critically. All six borrow an existing sound of the module for now (`necrotic/1.mp3`), as a placeholder: each has its own line in `src/domain/system/fx/soundEffectData.js`, to be pointed at its final file. A new per-player setting, "Interface sounds", turns the five interface sounds off; like every sound of the module, they follow Foundry's interface volume. A sound never overlaps itself: replaying an event cuts its previous playback
        - A played card now leaves the hand. Until now it simply vanished when the hand was redrawn: only the sacrifice for an action point had an animation. The card rises from the hand toward the board, straightens, lights up in the colour of its damage type (orange for fire, pale blue for cold, green for a heal, gold when it deals no typed damage) and dissolves into sparks, in 0.8 s. Only the player who plays the card sees it; the others keep seeing its effect on the board. The animation runs on a copy of the card laid over the original, so the hand is redrawn underneath and nothing waits for it: the card resolves at the same pace as before. A card that stays in hand (replayable, passive, a GM's card) comes back when the flight ends, a folded hand plays nothing, and a system set to reduced motion gets a plain fade
        - Card data no longer speaks in sentinel numbers. "No critical hit", "cannot be evaded", "unlimited reach", "unlimited targets" and "endlessly replayable" were written as oversized numbers — `-9999`, `-99999`, `999999999`, `99999999`, spelled differently from one card to the next — that nothing told apart from a real value: the engine guessed them through arithmetic (a −9999 bonus closes the critical) or hidden thresholds ("above 99" draws ∞, "above 100" means endlessly replayable, on a count that was still decremented at every play). They now have names. A card choice gets three checkboxes next to its critical and evasion bonuses — "No critical hit" (`noCrit`), "Guaranteed critical hit" (`sureCrit`), "Cannot be evaded" (`unavoidable`) — and an unlimited bound is spelled `infini` in `maxReach`, `nbTargets` and `replayable`, like the `passif`, `auto` and `ephemere` keywords, read in one place (`CardBound`). The targeting counter shows "3 / ∞" where it showed "3 / 999999999", a guaranteed critical is reported against a threshold of 1 instead of one near −10000, and 150 charges are 150 charges. The 21 values of the three live decks are rewritten; the archived decks and the cards already copied into worlds keep their old numbers, which the engine still reads, and an endlessly replayable card is rewritten with the keyword the first time it is played. A test keeps oversized numbers out of the live decks
        - A card play names itself on the hit points it moves: every hit point update a played card causes — one per target, the temporary hit points it eats included, and what the card costs or gives back to its caster — carries in its options (`options["fq-card-engine"].play`) the play's id, the actor it was played for, the card and the choice played. All the updates of ONE play share the same id, so what it did to several targets can be added up; a weapon attack or a dnd5e item activity carries nothing. The game is unchanged: the stamp only tells a module that measures fights (FQ Arcades) which card really moved these hit points, which the combat log — written afterwards, with the announced values — cannot
        - What a card leaves behind keeps its name: the effects it creates and the minions it summons are stamped with the card and the choice that made them (`flags.fq-card-engine.source`, next to `casterId` and `summonerId`), and each caster's share of a damage-over-time tick is detailed by card (`cards`, inside `options["fq-card-engine"].tick`) when its effects name one
        - Discards are logged: a card that leaves a hand without being played — paid as the discard cost of another card, sacrificed for an action point (Shift + click) or removed by the GM — is written to the combat's `flags.fq.discards`, with its holder, the round, the turn and the cause (`cost`, `action` or `manual`). One entry per discard, naming every card of a same cost. A journal of its own, kept apart from the played cards log that card conditions read
        - `FqCardEngineModule.deckCardsForActor(actorId)`: the composition of a GIVEN character's combat deck — one entry per distinct card, with its number of copies and the name of each of its choices; cards generated during a fight are left out, and a character without a deck has an empty composition. Read-only, for modules that measure what becomes of a card and no longer have to read the engine's card stacks
        - A prepared reactive card can no longer be played from its play window: "Cancel preparation" replaces the buttons that would play it, and takes their place. To play it by hand — or prepare it differently — the player cancels its preparation first: the window stays open and gets its play buttons back, the X and Y pills still on the prepared values. The window shows what was prepared: the chosen effect, its X and Y values, and on whom the card will be played
        - The X and Y values of a card are no longer typed in a number field: the play window shows one pill per possible value, from the minimum to the maximum of the selected choice. No pill is selected when the window opens, and the button that plays the card stays inactive until every value is chosen — clicking it then only makes the waiting pills flash. A pill is greyed out when the character cannot pay for the card at that value; it can still be clicked, the engine remaining the only judge when the card is played. Whatever the card, a value chosen by the player never exceeds 20: a higher maximum is brought down to it, and a card without a maximum gets it
        - A card with several choices no longer shows a selector followed by a "Play" button: the play window lays out one button per choice, named after the choice, in place of the "Play" button. A first click selects a choice — its button is outlined and the card is redrawn for it (costs, reach, reactive, replayable and hit bubbles), along with the targeting panel — and a click on the outlined choice plays the card with it. The first choice is selected when the window opens, and the Enter key plays the outlined choice. On their own turn, the button of a reactive choice carries an hourglass instead of the lightning bolt: it arms the card instead of playing it. A card with a single choice keeps its "Play" button, unchanged
        - Sacrifice a card for an action point (world setting, off by default): in combat and on their own turn, Shift + left click on a card in hand flips it over, burns it away and sends it to the discard pile, giving 1 action point back to its holder. No confirmation, and the same cards a discard cost accepts — neither an ephemeral card nor one already played for the round
        - A player holds several characters at once: the engine no longer knows of a "user's character", every card belongs to the ACTOR whose hand it comes from, and each hand spends the resources of ITS OWN actor. One user holding three hands plays them one after the other, each paying from its own sheet
        - Hands are added and removed from the toolbar by anyone, a player with several characters holding one per bar: the + and − buttons show one hand more or one hand less, and a hidden bar is masked and not destroyed — it keeps its actor and comes back on that actor's combat turn
        - Each bar carries the identity of its actor: portrait and name on a single line in the header, then that actor's own gauges — one bar, one character, its own hit points, action, mana and zeal. The portrait sits outside the gauges, since it belongs to the character and not to their resources, and stays visible when the statistics are hidden
        - Hand order follows the combat: the actor whose turn it is goes down to the very bottom of the stack, closest to their cards, and the other combatants stack above them in turn order, the queue being read from bottom to top; an actor outside the fight stays above them all, in the natural order of the bars. A combat that has not started yet has no current turn, and the natural order holds for everyone
        - The reordering is animated, each bar that changes place being put back where it was and then released towards its new one (FLIP technique), so the eye follows the movement instead of suffering it; and nothing is touched when the displayed order is already the right one, re-attaching a node being enough to interrupt a card drag in progress
        - "Visible width" slider: it bounds the room the stack of bars takes on screen, as a share of the room the screen leaves it and not of the whole screen — at the end of its travel nothing is bounded and the stack behaves as before. Below that, the bars wider than the window fade out in a gradient on its right edge, the mask being laid only when they really overflow
        - The horizontal slide that brings the hidden cards back now stops at the visible edge rather than at the screen edge, so the width slider can never put a card permanently out of reach
        - The toolbar's picker now names a character and no longer a player, and its warnings follow: no playable character (you must own a character with an FQ hand), or it is not the turn of a character you own
        - `FqCardEngineModule.setHandActors(actors)`: gives the current user one hand bar per actor, in the given order, capped at `handMax`; returns `{bars, dropped}`. Each bar's actor is stored before the setting creates the bars, which read it back as they are born, and an empty list means no bar at all. It is the entry point for modules composing a party (FQ Arcades): the shape of a bar's flag and the bar-count setting stay the engine's own business, and nothing is written for another user
        - `FqCardEngineModule.openSpellbookForActor(actorId)`: opens the spellbook of a GIVEN character, and not of the current one as `openSpellbook` does; returns true if the window opened. For modules showing several characters at once, which no longer have to import the engine's window by its file path
        - The combat log records what a dnd5e item activity costs: an attack, damage, save or healing activity writes the action, mana and zeal it has just paid into a `cost` field of its log entry — once per activity, even when it rolls several times, and nothing for an opportunity attack, which is free. The cost stays out of `cardContent`, so the card conditions read exactly what they read before: a weapon attack that costs mana is still not a spell. It is there for the modules that measure what a class spends (FQ Arcades)
        - Damage and healing over time name their caster: every effect a card creates is stamped with the actor the card was played for (`flags.fq-card-engine.casterId`), the copies a poison makes of itself included, and the hit point update of each tick carries in its options (`options["fq-card-engine"].tick`) what each caster weighs in it — one entry per caster, `damage` and `healing` apart. A tick falls at the start of the BEARER's turn, so nothing tied it back to whoever cast it. These are weights and not hit points: the tick is still rolled in one go, resistances applying to the whole, and a die only weighs its average. An effect with no stamp — one set by hand — keeps its share, in nobody's name. It is there for the modules that measure what a class does (FQ Arcades)
        - Damage and healing over time are seen and heard: at the start of its bearer's turn, a tick that actually moves hit points plays, on the bearer's token, the impact of its LEADING element (the one that weighs most among the bearer's active effects; a splash of blood for the three physical types, whose generic visual shows a weapon), a random sound of that element and a short blink; a healing tick plays the healing visual and sound, without blink. It is quieter than a card on purpose — lower volume, visual at the scale of the token — since it comes back every turn. A tick that changes nothing (healing at full health, damage on a bearer already at 0, full immunity) stays silent, and so does the tick of a token hidden from players, which nothing must give away. Visuals need Sequencer and JB2A, as for cards; sound and blink play without them.
        - A prepared reactive card chooses its own targets when it triggers, instead of reading what the player has selected at that moment (which has nothing to do with what the card answers): an offensive card (damage, attack or save) aims at the bearer's last attacker first, then at the nearest enemy, never at a downed, defeated or hidden one; any other card aims at the most hurt ally, the bearer included, downed allies included. Every candidate is judged by the very verdict of play — card conditions, reach, line of sight — and a card with several targets gathers the best ones it admits. A card without reach is judged with no target at all. The player's selection is never touched. A new card field, "Targets once prepared", overrides the deduced side for the cards it gets wrong: Repulsion Gust is set to enemies. Since the player no longer has a hand in it when it triggers, they are told at preparation: in prepare mode, the play window replaces its targeting panel with the sentence saying on whom the card will play (last attacker or nearest enemy, most hurt ally, or themselves), and the "card prepared" chat message repeats it.
        - `setHandActors(actors, {visible})` RESETS the current user's hand bars: the bars beyond the given actors forget the character they held, so a bar added later with the + button no longer brings back a hero of a previous game. The new `visible` option bounds how many bars are shown — the others stay defined, hidden, and come back on their character's turn or with the + button. FQ Arcades uses it on party creation: every hero of the new group, one bar shown
        - No feat on ability score improvements (world setting, ON by default): a level up's ability score improvement no longer offers a feat instead of the points - no recommended feat, no browsing, no "Ability Score Improvement" feat. dnd5e decides all of it from a single getter, AbilityScoreImprovementAdvancement#allowFeat, which the engine wraps: under the 2024 rules it is true for every class improvement with no system setting to turn it off, under the 2014 rules it follows the "Allow Feats" variant; answering no covers both. The setting is read on every call and needs no reload; a feat already taken stays on the sheet
        - A player gets one hand bar PER CHARACTER they own, with nothing to set up: the missing bars are created on their own — on load, when a character's hand has just been built, and as soon as a sheet is handed to them (ownership change), with no reload. Each bar without a stored actor adopts the first of their characters no other bar holds, a bar still being born that has not restored its own included; the adoption is not stored and arranges itself around a choice made by hand. The GM is not concerned: they own every character of the world, and their bars are designated
        - Bars only take ON THEIR OWN the characters that are owned AND members of the dnd5e PRIMARY PARTY, when the world designates one: the heroes of a past game, which their player still owns, no longer come to their bars by themselves. They stay playable — a bar's choice dialog still lists them, and a chosen character keeps its bar. Bars are redone when the primary party changes or its members change: a bar that had merely adopted its hero takes the one of the new game, and as many bars are created as there are party heroes left without one. A world without a primary party keeps every playable character, as before
        - Under "Player rights limitation", the "Number of hands" setting leaves the player's configuration window: the engine already sets up one bar per character for them. The + and − toolbar buttons STAY, to show one bar more or less, and their extra bars are never taken away
    Fix:
        - An NPC's ability applies its effects by itself. dnd5e only applies an effect when someone clicks the button of its usage card, a card the engine does not publish for what it resolves — and an NPC played by an AI clicks nothing: the effect of an attack, a save or a damage ability stayed on its sheet. The engine now applies it once the result has been shown, with the rule of the cards: on every target, and for a save only on those that fail it, unless the effect is set to apply even on a successful save. An effect set in DAE to apply to self goes to the one who acts, a utility ability included; one set not to stack replaces the copy already carried. A `@` reference in the effect reads the creature that acts, not its target; the effect falls with the combat like a card's, and the result window and the chat list it under each target. An ability with nothing to roll — an attack or a save without damage — is resolved too: until now it cost nothing, showed nothing and did nothing
        - The Monk's Hook is worth its level. A level 8 card, it dealt the same damage as the level 1 Right Punch for twice the action points (6 instead of 3) and barely more zeal. It now costs 5 action points and grants 1d3 zeal points instead of 1d2
        - Rock Throw's earth effect lowers the target's critical score, as its text says. The card reads "an earth effect that reduces the target's critical hit by 1, plus Intelligence", but it wrote `1+@int` on the target's critical score as an addition: it raised it. With +3 in Intelligence the enemy gained 4 points of critical — 20 points of critical chance — instead of losing them. The target now loses 1 + Intelligence, and at least 1
        - Rock Throw's earth effect can no longer last the whole fight by accident. For the engine an effect without a duration lasts until the end of combat — that is what an empty duration on a card means — and a duration written as a formula that falls to 0 or below was read the same way. The earth effect lasts "twice your Intelligence" turns: with an Intelligence of 0 it did not last 0 turns, it never ended. Its duration now has a floor of 1 turn, and the card says so. A test checks that no effect duration written as a formula can fall below 1 turn, whatever the ability; it also covers the content modules through `FQ_EXTRA_PACKS`
        - A card that leans on an ability its class lacks no longer turns against its player. The Trapper starts with a negative Charisma and seven of its cards read it; the Monk's Uppercut costs "6 minus Constitution". A bare formula followed the ability all the way down: Beast Bleeding (`3*@cha + 3d8`) could roll zero damage or less, a companion's damage bonus could become a penalty, a cost could become a gain. These formulas now carry a floor: damage never falls below 1 (Poison Trap, Beast Bleeding, Supersonic Shot, Uppercut), the damage bonus of the Tamed Wolf and the Giant Turtle never falls below 0, and Uppercut's cost never falls below 0. Nothing changes once the formula exceeds its floor; a card whose damage carries dice now shows "(min 1)" after it
        - A card no longer claims to stay in hand when it leaves. A card with several charges announced "the card has several charges and stays in your hand: N charge(s) left" at every play, the last one included — where it goes to the discard pile with "0 charge(s) left" — and a number of charges that depends on an ability and resolves to 0 or less announced "-1 charge(s) left". The message now only shows when a charge really remains. This covers the ten card choices whose charges follow an ability, Black Plague, Sung Inspiration, Mana Shield and the three Runic Erasures among them
        - The monk's Healing Transfer can be played without Constitution, and gives the zeal its text promises. X went from 1 to three times the Constitution modifier: with a modifier of 0 or less the ceiling fell below the minimum, no value of X was left and the card could not be played at all. Its ceiling now has a floor of 3 — `max(3, 3*@con)` — and does not change once Constitution exceeds it (6 at +2, 9 at +3). The card also read "You gain 1 zeal" while it cost 2: it now gives 1
        - The elementalist's Incantation is heard again. A card may name its own sound, which the engine looks up inside the module's sound folder; the Incantation wrote the whole path instead of the path from that folder, so the engine looked for a file that does not exist and the card played in silence, without an error. Its three decks — base, generated and the 2.0.2 archive — now write `specific_spells/incantation.mp3` like the other cards, and a guard checks that every card sound is written from the sound folder and names a file that exists. An Incantation already imported into a world keeps its old path: re-import the deck, or fix the sound on the card, to hear it
        - Hits and combat log entries that follow each other closely no longer overwrite one another. A Foundry write is not instant — the document only carries the new value once the server has answered — and these writes left without being awaited: two hits in a row on the same target both read the hit points from BEFORE the first, and the second erased the first by writing itself (20, then 13 instead of 8); the same went for the played-card log and the discard log, which are rewritten whole at each entry, so a played card could vanish from the log — and with it what card conditions and statistics read. A hit is now ONE awaited write: temporary hit points and hit points leave in the same update, and the effects that fall with it in a single deletion. Writes on the same target, and entries of the same combat, go one after the other on the GM's side, whoever asks for them, and the client that plays waits until its hit and its log entry are written before moving on. A refused write is logged to the console and never undoes a play. The shape of the logs does not change
        - Two cards resolving at the same time on one client no longer step on each other. The actor a play acts for was held in a single slot, read all over the engine: a turn-start automatic card, a prepared reactive card or the second hand of a player holding several could start while another actor's card was still rolling its dice, and the end of the first — damage to write, chat message, combat log — then read the second one's actor; plays that did not finish in the reverse order of their arrival also left an actor installed for the rest of the session. Plays of DIFFERENT actors now go one after the other: the second waits for the first to finish (20 seconds at most, so that a play that never returns cannot lock the others out), while plays of the SAME actor never wait for each other. A play that waits plays the targets validated at the click. The card offering (🃏) keeps the actor of ITS card until the player has chosen, instead of falling back on the active hand bar's. Imposed targets follow the same rule, and two overlapping reactive plays no longer leave their targets imposed on every following play
        - A card no longer loses its effects when the GM is displaying another scene than the players'. What a card does to a target — hit points, effects applied or removed, "next roll" effects consumed, a sacrificed minion — is written by the GM, and the GM looked the token up in the scene HE displays: gone to prepare the next room, he found nobody and the hit was written nowhere, without a word. The player now sends the token's full reference, scene included (its UUID), and the GM resolves it whatever he displays; a scene duplicated from another, which keeps its token ids, no longer has the twin hit instead. Same for the combat: the played-card log, the discard log and a summoned minion's place in the turn order went to the combat the GM displays — the player now says in which combat they play. A bare token id, or no combat reference, is still accepted and resolved as before
        - An opportunity attack no longer consumes a resource. dnd5e does not hand the same activity INSTANCE to both ends of the chain: `Activity#use` works on an activity of a CLONE of the item and that clone is what `preUseActivity` receives, while the roll that follows starts again from the EMBEDDED activity — so a map indexed by the activity itself found nothing, the frozen target selection silently fell back to the live one, and the attack became payable again
        - Activities are now indexed by UUID, which cloning keeps and which tells apart two UNLINKED tokens of the same actor, unlike the relative id a horde of skeletons shares; an activity without a UUID falls back to its object identity. An entry is consumed: read once, then forgotten
    Chore:
        - The card-test harness reads its world fixture next to its own file instead of from the working directory: a module that requires the engine (FQ Card Engine Extended) can now run its own card suites on it, from its own repository, without copying it
        - A card can no longer look up an effect that nothing creates. Cards answer each other through the English name of the effects they apply: one applies "Burn", another counts the "Burn" on its target, a third removes it. Renaming the effect on one side only raised no error — the condition simply never came true again, the count read 0, the removal found nothing. A test now reads every effect name a card looks up (a condition, a count, a removal by name) and fails, naming the card, when no card and no status of the engine creates it. It also covers the content modules through `FQ_EXTRA_PACKS`. All eleven names in use today are created somewhere
        - The play dialog no longer uses Foundry's old `Dialog` class, the last one left in the module: it is now a `DialogV2`, like every other window. Nothing changes on screen or in the way a card is played — same full-screen overlay, same buttons, same keys. Everything the dialog asks of Foundry sits in one file (`play-frame.js`), and its style sheet only names the module's own classes
        - A typo in a variable name is now stopped by the linter. The `no-undef` rule is back on: the names the code may use without importing them — the browser's, Foundry's, those of dnd5e and of the modules this one relies on, the module's own — are declared in `eslint.config.js`, by hand and in short lists, since the full list of a browser's names would let `name`, `event` or `status` through. Any other free name fails the lint instead of failing in the middle of a game. The `.mjs` data models are covered too
        - Test coverage has a floor. The CI now measures coverage on every push and fails under 88 % of statements, lines and functions and 86 % of branches — one point under the figures of the day it was set — so coverage can no longer slide back unnoticed. The `.mjs` data models are counted
        - CI and release run on Node 24 — Node 20 has reached its end of life — and on the current major of the GitHub actions, which no longer run on the deprecated Node 20 runtime
        - Development tools patched: the 13 `npm audit` alerts are gone (Vitest 4.1.12, and newer Vite, undici, cross-spawn and others underneath). Nothing shipped in the module changes
        - Playing a card is now a readable sequence of steps. The resolution of a played card was a single 196-line function in the middle of `card-effect.js`: cost, script, dice, card piles, minions, effects, hit points, FX, chat and combat log followed each other with nothing marking where one ended. It now lives in its own file, `card-resolution.js`, as a short list of named steps (`CardResolution.resolve` replaces `CardEffect.applyCardEffect`), and a test pins their whole order, from the cost to the combat log. Nothing changes in play
        - Card scripts no longer run inside the engine's own scope. A card's code — its effect script, its play conditions, its computed X/Y values — lives in the data, compendiums and cards already copied into worlds, and was evaluated in the middle of the engine: it could read every local variable, parameter and import of the function that happened to host it, and nothing said which of those names a card was allowed to use — renaming one could break a card without any test noticing. Scripts now run in one place, with nothing in reach but their contract: `cardContent`, `card`, `to`, Foundry's globals and the `FqCardEngineModule` facade (`cst`, `cond`, `rolls`, `walls`). Every script of the compendiums is now linted by the test suite against that contract — a syntax error or a name outside the contract fails the build instead of leaving a card silent in play. No card of the compendiums had to change
        - Random world generation left the module: it is now carried by FQ Arcades, with its scripts, its test world and its assets
        - Version bump to 3.1.0: the 3.0.3 work was never published and its content is carried by this release
        - Version following the rest of the FQ family: every FQ module is published together on the same number

Update 3.0.2:
    Feat:
        - Currency locked under limited rights: money becomes read-only on the sheet, the dnd5e money manager is removed, and any write on system.currency is refused — "your rights are limited: you cannot change your money"
        - Level-up hit points always taken as the average under limited rights: the roll is removed and an advancement carrying anything else is refused, naming the class and the level
        - Multiclassing only from a given level onwards, announced on the level-up macro
        - GM macro to migrate decks and libraries from the compendiums
        - Season 3, episodes 1 and 2: new content, and the White Mage and Elementalist classes updated
    Fix:
        - Limited rights fixed: species and background are filtered out of the character build, at creation as at deletion, and the play mode now covers every item sheet
        - Imported effect macros are approved properly. A script macro is only executable by a user other than its author once APPROVED, and Foundry only holds as approved a macro whose author or approver is an EXISTING user of the world — copying the compendium document as it stands leaves a stranger behind as its author. The copy is therefore created, or the existing one approved, by the GM through the socket, and the shortcut that avoids that round trip only applies to a macro already present AND executable
        - Sign of the formula bonuses: a bonus is an ADDITION as long as it does not carry its own operator, so the "+" is now written in front of every bonus that does not open one and no longer only in front of those starting with a digit. A bonus opening on a function (trunc(@con/3), ceil(...), min(...)) or on a parenthesis was simply stuck onto the formula, which Foundry refuses to read, and the healing or the damage aborted entirely
    Chore:
        - Foundry 14.371 and dnd5e 6.1.2 supported
        - References to fq-npc-ai removed

Update 3.0.1:
    Feat:
        - Card encyclopedia: every card of the deck compendiums, all modules together, read-only, grouped by class, with the spellbook's filters, search and preview
        - A badge on the cards that no level-up unlocks (generated cards, runes)
        - Player macros to open one's library and one's character sheet
        - GM macro to bring decks and libraries back in line with the compendiums: libraries are rebuilt, and every deck card is realigned on the pattern of the same name without touching the player's own composition
        - New effect flag: a shield falls once the temporary hit points it grants have been spent (Magic Breastplate, Zen Meditation)
        - A choice's hit points are applied after its effects, so the gain is written above the bare maximum instead of being clipped to it
        - Card warnings are doubled with a Foundry notification: the chat alone is covered by the play dialog, the selection veil and the result window
        - The token HUD reopens on a right click on someone else's tokens, reduced to the targeting button alone
        - "FQ cost" column on the NPC sheet: inventory, spells and features
        - New card condition: every target is a player character holding a hand (cards that hand a card to an ally)
    Fix:
        - The golden rule of rounding up is respected on damage: a single rounding in the whole chain, once the FQ step and the trait coefficients have been brought together
        - Level-up hit points: the free input field of the dnd5e advancement flow becomes read-only for a player with limited rights, and an advancement carrying a value outside the hit die's range is cancelled
        - Library rebuild led by a single client: whoever made the change schedules it, the GM runs it, and the end signal reaches everyone
        - A card that generates cards no longer plays itself automatically once generated
        - A generated card with several choices or an X/Y variable stays in hand, and an unreadable draw score is reported
        - The proposed-cards inset no longer holds back the rest of the card: the result and the damage are shown during the choice
        - Generated cards that make you draw now aim at the player's deck and become playable again
        - Compendiums are read once per card played, and no longer once per card proposed
        - SVG identifiers: shared definitions are mounted only once in the page and each render suffixes its illustration pattern, so two cards sharing an illustration no longer steal each other's texture when a filter hides one of them
        - NPC sheet: creature size was no longer saved
        - Class level capped at 12 in random world generation
    Chore:
        - Foundry 14.369 and dnd5e 6.0.6 supported
        - The GM's audio volume setting was added and then removed: it leaves for Eizh Assets
        - MAX_CLASS_LEVEL moved to classes.js so the Node scripts can read it outside Foundry
        - Test worlds updated

Update 3.0.0:
    Feat:
        - The equipped weapon's damage is added to the cards that call for it
        - Option to bypass the attack and damage dialogs (no armour class)
        - Shortcut macro to roll the current combatant's weapon damage
        - When the deck runs out, the discard pile is shuffled back in
        - Formulas simplified on the cards themselves, with tooltips
        - "JSON after use" removed, replaced by generated cards
        - Cards generated into the hand, with a choice offered to the player
        - Generated cards can be deleted from the discard pile
        - Cards of the hand can be duplicated
        - A card can be taken back from the discard pile into the hand (all of them, or a given list)
        - A card can be taken back from the deck into the hand (all of them, or a given list)
        - Ephemeral cards: playing the card destroys it for good
        - Classes and tokens of the Runic Warrior and the Weapon Master created
        - First cards of the Runic Warrior and the Weapon Master
        - A bonus score added to every kind of card
        - rwak and mwak taken into account in damage rolls without an attack
        - Reactive cards highlighted while they can be used
        - Area targeting (circle, cone, rectangle, line): the area is laid on the canvas from the play dialog, and the tokens it covers become the targets
        - Targeting of every adjacent token
        - Targeting of every ally, targeting of every enemy
        - FX handling for the areas
        - Macro and HUD to use the first equipped ranged weapon
        - Chat messages put the stress on the final result
        - Opportunity attacks with the first equipped weapon and automatic damage
        - End-of-turn macro
        - Rationalised effects (earth, air, fire, curse, poison and the rest) alongside the dnd5e conditions
        - Base cards become innate and can be deleted
        - Fatigue deals damage every time the discard pile is shuffled back into the deck, the Runic Warrior holding a card to protect themself from it
        - Spellbook design reworked
        - Neutral cards become common cards, added to the spellbooks automatically at the right levels
        - Minions can be placed in an area rather than on an adjacent square
        - Maximum number of familiars per type, and buffs for familiars
        - A target's distance shown in the play dialog and while targeting
        - "Auto" cards played on every turn (the White Mage's auras)
        - Reactive cards can be prepared during one's turn
        - Option: roll death saving throws automatically and delete dead tokens
        - Every deck of every class reworked up to level 10 (or 12)
        - New spell and card result window
        - dnd5e armour class handled (a bend in reality: half damage)
        - Saving throws handled
        - Resistances, immunities and absorptions handled
        - The level 1 cards of the main class set the minimum number of cards for a deck
        - Cards can create tiles carrying walls (Frost Wall)
        - Player rights cut to the minimum (card drag and drop, item editing, retrieval from a compendium)
        - FQ costs added on items and spells
        - No more discard score, but a UI to discard cards
    Fix:
        - OpenDeck button in the player's hand fixed
        - Cards sorted by level then by name in the decks, the broken button removed
        - Limiting player rights no longer takes away targeting and movement choice on the tokens
        - A token's coordinates in the engine are reduced to the square holding the token's centre
        - The damage flicker sometimes made the token invisible
        - The damage flicker no longer writes opacity onto the token document
    Chore:
        - Foundry 14.366, 14.367, 14.368 and dnd5e 6.0.x supported
        - Visuals dropped in favour of JB2A alone

Update 2.0.2:
    Feat:
        - Card draw animation
        - The card is shown on a click in the decks and libraries
        - Consolidated chat message (choice and results), a click giving the SVG card
        - Card choices localised and translated into French
        - Specific resources (critical, discard and the rest) shown in the hand or in the play dialog
        - Targeting possible from the play dialog, with targeting errors reported before the card is played
        - Effect dispelling implemented
        - X and Y value errors (overflows) blocking before the card is played, from the play dialog
    Fix:
        - Card back shown correctly in the play dialog
        - The create-deck macro uses the FQ owner
        - FX shown after the dice are rolled
        - Frost aura fixed
        - The GM's "create all decks" macro stops opening every deck
        - No animation when drawing base cards
        - When applyEffectsFormulas.formula is 1, the roll is skipped and the card validated at once
        - The play dialog closes when another one opens (a targeting problem)
        - FQ resources are consumed at the right moment when rolling weapon damage
        - No more "S" shown in the bubbles
        - Several cards fixed: Solar Strike, Circle Attack, Secret Weapons, Curse, Elemental Magic, Tornado, Earth Fracture
        - Variable font size in the bubbles
        - Effect expiry fixed
        - Temporary or forced modifiers displayed as visible
    Chore:
        - CSS split again and dead rules removed
        - Architecture refactored, pending technical debt listed
        - Every colour turned into a CSS variable
        - "FQ Restrain Movement" added as a recommended module
        - Dead code and useless dependencies removed, a pass of simplification and factoring

Update 2.0.1:
    Feat:
        - Default card illustration, and the FQ logo on the pause screen
        - Decks generated on the fly from the cards matching the classes and levels (half the maximum by default), and no longer from generated decks
        - An arrow shortcut to move a card from the spellbook to the deck, the cards already dealt into the deck being greyed out
        - Dice So Nice supported: simultaneous dice rolls
    Fix:
        - fr.json and en.json translations fixed
        - Wrong control of the Y variables fixed
        - Attribute modifiers wrongly translated into French fixed (@for becoming @str)
        - The hand is no longer added to the container when player rights are limited
        - The v13 to v14 breaking change on the EffectChangeData structure fixed for the cards
        - Damage counted twice when temporary hit points absorb all of it fixed
        - A failed xyvalue evaluation no longer crashes and returns 0 instead
    Chore:
        - Unit test coverage above 50%, and above 80% for the utility methods
        - Non-regression tests on every card of the game
        - Methods fully documented
        - Card viewer no longer recommended
        - package.json dependency versions updated and pinned

Update 2.0.0:
    Feat:
        - Player hand UI reworked
        - FQ resources added to the player's hand
        - Play dialog UI reworked
        - FQ resources and targets added to the play dialog
        - FQ resources shown directly in the play dialog and in the hand container
        - Cards generated dynamically as an SVG from the FQ card form
        - Each card carries a class, which changes its texture
        - Every card localised (French and English)
        - Every playable card's illustration reworked
        - New FX handling (with JB2A) and original sounds, several per damage type
        - A passive spell can only be played once per turn
        - A base card does not necessarily stay in hand, coupled with replayable
        - GM macro to generate a deck holding every card
    Fix:
        - Creation of a single deck per player, holding the cards of their classes, fixed
        - Minion summoning fixed
        - Several cards fixed: Enchanted Whip, Rock Throw, Shadow Spell
    Chore:
        - Version bump to 14.365
        - FQ templates and objects refactored onto the dnd5e objects (character sheets) and the Foundry ones (card and decks)
        - Classes and static methods refactored down to the strict minimum
        - Migration to Vitest

Update 1.1.1:
    Fix:
        - Players can no longer play their weapons outside their turn
        - When xvalue or yvalue is set on currentDrop, it is cleared for the character
        - game.actors.get dropped to avoid decorrelation: only token ids are used for the targets
        - Charge fixed: .from() is deprecated, .copySprite() is used instead, and the GM's targets are taken
        - Missing effect messages added back for the Guardian and the Elementalist
        - Open/Create Deck macros fixed
        - Base cards in generated decks fixed
    Chore:
        - Version bump to 13.350

Update 1.1:
    Feat:
        - Class advancements handled, multiclassing included
        - Weapons added to the starter heroes
        - Level 6, 7 and base cards implemented
        - Card Viewer driven so that it only shows up for the player on a draw
        - Constants exposed at the root of FqCardEngineModule
        - Assets directory removed and handled directly in the module for everything base spells need
        - Several royalty-free sounds per damage type
        - Optional modules for special effects handled (Sequencer, JB2A, DAE, Card Viewer)
        - Invulnerability handled
        - Cards usable outside combat that are never discarded (one or two per class, plus the commons, which appear with an attribute level)
        - Two new classes implemented: Guardian and Witch
        - A passive spell that sacrifices skeletons, and a dedicated bar for them
        - Special targeting handled: skeletons
        - Limited player rights
        - Maximum count and levels of the cards shown in the decks
        - Cards tagged, with their maximum count
        - Players can no longer edit or add cards in their deck
        - Drag and drop forbidden except from a deck to a library
        - A card of a library can go nowhere but into the deck
        - When a card goes from a library to a deck, a new one is created in its place, unless the maximum count is exceeded
        - A library is built from the pattern and no longer from level 5
        - Players prevented from editing or deleting the cards of a deck or a library
        - Level-up automated up to level 5 (through the macro)
        - Special animations handled for some cards
        - currentDrop usable outside combat, with no card dropped
        - A card creation form, rather than a string turned into JSON
        - Familiars fixed so that they use their own attacks
        - Long-standing bug on passive and replayable cards fixed
    Chore:
        - First test pass
        - Generated cards no longer committed
        - The Python script that generated the cards dropped

Update 1.0:
    Feat:
        - Card use protected when the player controls no token
    Chore:
        - Foundry v12 supported

Earlier work, before the versioned releases:
    Season 1:
        - A discard score to spend, reset at every round
        - Further consumptions added to Foundry's passive spells, the discard among them
        - Cards that only need to be revealed (see the White Mage): the card is not discarded, but its effects are applied
        - Range handled for cards and passive spells
        - An effect applied directly to the player
        - An effect applied directly to the player's target
        - Fatigue and rests handled
        - Effects launched from the cards
        - Macros launched from the items
        - Every D&D item implemented for the loot
        - Movement limited per turn, familiars excepted
    Season 2:
        - Chat messages added for the rests
        - Rests give back the whole of the maximum hit points and of the maximum temporary ones
        - Items no longer give maximum hit points, but maximum temporary ones
        - Duplicating a card forces the new one to take as its origin the deck it was duplicated from
        - Every card effect resets at the end of the combat
        - Passive and reusable cards handled, with a different cost on their first use
        - A passive card can only be played once per turn
        - The D&D spells available to each class defined
        - Specific code can be implemented inside a card
        - Global damage and healing bonuses handled
        - Special conditions to cast a spell handled, with a macro embedded in the JSON (the target is cursed, carries a burn, and so on)
        - DOTs and HOTs handled at the start of the turn, the Elementalist being rewritten for them
        - Simplified version of the characters up to level 5
        - Common cards of level 6
        - Each card can carry its own code and its own constraints
        - Familiars and servants created dynamically
        - Most of the cards' particular conditions checked, the target that has taken damage excepted
        - Five classes implemented up to level 5
        - Sound effects added per damage type
        - Typed damage (fire, cold, acid and the rest)
        - Random draw fixed
        - Music split and added per region
        - Five base spells for every character: Draw, Sheathe, Run, Shove or Grapple (macros)
    Season 0:
        - Foundry v9 supported
