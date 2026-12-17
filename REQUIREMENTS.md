# Project Slay + Defend — Requirements (v0.2)

App version is set in package.json and shown in the About dialog.

*Working title / placeholder.*

A small turn-based strategy game for the mobile web, inspired by the mechanics of
*Slay* (Sean O'Connor, 1995; later Pocket PC 2002, Android 2012) and the
"conquer the map" idea of *Risiko/Risk*. Own name, own visuals, own code — we take
the genre mechanics, not the original's art, names, icons or levels.

Status markers: **[Must]** = MVP, **[Should]** = soon after, **[Could]** = later.

## Decisions log

| # | Topic | Decision (2026-12-07) |
|---|---|---|
| 1 | Combat | Fixed / deterministic like Slay. Dice may be revisited later. |
| 2 | Trees | In the MVP, both types (inland "pine" and coastal "palm"). |
| 3 | Upkeep | 2 / 6 / 18 / 30. Started with Slay's curve (knight 54); lowered in 1.2 because no one, the AI included, ever fielded a knight at 54. |
| 4 | Modes | Single device only: 1 human vs. AI, and hot-seat with several humans (mixed with AI). No online play. |
| 5 | Look | Designed together later. MVP uses very simple, self-made graphics (flat shapes + simple glyphs). No original Slay assets. |
| 6 | Name / language | Placeholder name "Project Slay + Defend". English only. |
| 7 | Tech | TypeScript + Vite, SVG rendering. |
| 9 | Tree bonus | Clearing a tree (pine or palm) pays +3 coins to that territory's capital. Graves pay nothing. |
| 10 | Settings | Settings screen: tile patterns on/off (default **off**), editable tribe names and colours. Saved on the device. |
| 11 | Next unit | "Next unit" button removed. |
| 12 | Huts | Tap the Castle button twice to hold a hut instead. Hut: +4 income per round, no defence. Cost = 12 + 2 × huts already in that territory at the moment of building. Captured huts are destroyed. |
| 13 | Movement | One move per unit per turn, range 4 tiles (multi-unit rules: Peasant and Militia 3). |
| 14 | Towers & castles | The old 15-coin castle is now the **tower** (defence 2). New **castle**: 32 coins, defence 3, no upkeep. Bought from the Buildings menu (see decision 20). |
| 15 | AI levels | Easy / Normal / Hard / Very hard, chosen per tribe on the setup screen. |
| 16 | Setup screen | "How to play" removed from setup (still in the in-game menu). New "Game settings" button. Since 1.3.1 a ☰ menu (top right, replacing the ⚙ gear) offers How to play, Visuals (tribe names and colours, tile patterns, AI speed) and About; the in-game menu entry is called Visuals too. |
| 17 | Game settings | Map size small/medium/large/huge or random; tree density 0–80%; start money 0–30 per region; starting regions per tribe 1–max (max small 4, medium 6, large 8, huge 10; the scattered option was removed in 1.5.2; when land is short each tribe still gets at least 4 tiles and each region at least 3, with fewer regions if needed, and a region boxed in to a single tile becomes unclaimed); unclaimed land 0–75%. Each can be random, rolled at game start. **Default: everything random** (and Classic rules); "Reset" goes back to that. Saved on the device. Since 1.5.0 there is no separate Game settings screen: each setting is changed in its own popup from the start screen. |
| 18 | Start screen | Full-screen layout: blue hero with the ☰ menu, the castle app icon and title; a light sheet below with players, Game settings with a summary of the options, and Start game at the bottom. |
| 19 | About & install | Tapping the app icon opens About: short description, "Read the rules" link, "Install as app" (browser install prompt, or Add-to-Home-Screen instructions on iPhone), a full-width "Share app" button below it (the system share sheet, or copies the link), a ✕ in the top right corner to close, and "Made with love by Kramer Künstler". The site has a web manifest, home-screen icons and an offline service worker. |
| 20 | Buy menus | Instead of tapping through options, the Units and Buildings buttons each open a small menu to pick from (units 1–4 can be bought outright; under the multi-unit rules specials sit below a divider). Since 1.4.0 the menu first shows just the icons with their prices; an expand button switches it to the detailed list with names, stats and wages. |
| 21 | Rule sets | Game settings has a **Rules** choice: *Classic* (default; the 1.0 game) or *Multi unit* (special units Scout, Raider, Guard, Archer, Catapult, and upgrades; Peasant and Militia move 3 tiles; trees spread with a 75% chance). Stored in the save; older saves load as Classic. |
| 22 | Map shape | Islands are more fractured: bays cut into the coast, small lakes inland, then the land is trimmed back along the coast to the usual size (about 68% of the inner area). The island always stays one connected piece. |
| 23 | Special tiles | Game settings slider **Special tiles**: none, few, some, a lot or random (default random). At *some* it scatters *forts* (~4% of land: +1 defence to the unit or building on it, which also covers its neighbours), *fields* (~7%: +1 income, +2 more with a hut on it, nothing under a tree) and *gold mines* (~2.5%: +5 income while a unit stands on it at the start of the turn). *Few* places half as many, *a lot* twice as many. At least one of each unless *none*; fields and mines start without trees. Works with both rule sets. |
| 8 | Defaults | 6 players total, 1 human + 5 AI; map size and all map options random (decision 17). Adjustable in setup. |

---

## 1. Reference: how Slay works (summary)

| Concept | Slay rule |
|---|---|
| Map | Random island of hex tiles, split between up to 6 players |
| Territory | Group of connected same-colour hexes; 2+ hexes get a capital that holds the money |
| Income | +1 per hex without a tree, at start of turn |
| Units | Peasant (1), Militia (2), Swordsman (3), Knight (4). Only peasants are bought (10); stronger units come from merging (1+1=2, 1+2=3, 2+2=4) |
| Upkeep | 2 / 6 / 18 / 30 per turn — costs grow steeply with strength |
| Bankruptcy | Territory can't pay wages → all its units die → graves → trees |
| Castle | Costs 15, no upkeep, defends at strength 2 |
| Defence | A unit protects its own hex + neighbouring hexes of its territory. Capital defends at 1 |
| Attack | Only into a hex whose defence is **lower** than the attacker's strength |
| Actions | Units move freely inside their territory; one attack *or* one tree-chop per turn, then they're done |
| Trees | Spread at the start of the owner's turn on every eligible tile (multi-unit rules: 75% chance per tile) (pines next to 2+ pines, palms on the coast next to a palm; graves always become trees). Block income; must be chopped |
| Split/merge | Joining territories merges money into the larger capital; losing a capital loses its money |
| Win | Own the whole island (AI may surrender earlier) |

---

## 2. Product goals

1. Short sessions: a game fits into 5–15 minutes on a phone.
2. Rules learnable in under 2 minutes; depth comes from economy versus army size.
3. Plays well one-handed in portrait with touch only.
4. Runs offline in the browser, no install, no account.

---

## 3. Functional requirements

### 3.1 Game setup
- **[Must]** Setup screen: 2–6 players; each seat is *Human* or *AI*. Tapping a seat opens a small popup to pick Human, an AI level or Off in one tap. Below the seats, the game settings are shown as a small picture grid (Rules as unit icons, map size as hexes, trees, coins, regions as hexes, unclaimed land as grey hexes, special tiles as their tile icons, each with its value in small print; 🎲 for random); the player rows are compact so it all fits on a phone; tapping a setting opens a small popup to change just that one (buttons for Rules and Map size, a slider for the rest, far right = random), and "Reset" next to the heading restores the defaults.
- **[Must]** Hot-seat: with several humans, a "Pass the device to Player X — tap to start" cover screen between human turns hides the board.
- **[Must]** Randomly generated island of hex tiles, split randomly among the players.
- **[Must]** Game settings: map size (Small/Medium/Large/Huge), tree density, start money per region, starting regions per tribe (at least 1), share of unclaimed land (or random).
- **[Must]** Unclaimed land: grey tiles nobody owns, no capital, defence 0 — any unit can take them.
- **[Should]** Seed shown, so a map can be replayed.
- *Out of scope:* online multiplayer.

### 3.2 Map and territories
- **[Must]** Hex grid; each tile is water or land; land has an owner (player colour).
- **[Must]** Connected same-owner tiles form a territory; territories with 2+ tiles have a capital that holds that territory's money.
- **[Must]** Territories split and merge automatically after captures. On a merge, the larger capital keeps all the money. When a split leaves a piece of 2+ tiles without a capital, it gets a new capital with 0 money.
- **[Must]** Losing a capital → the territory loses its money, a new capital appears.
- **[Must]** Single-tile territories have no capital and no money. Any units there die of bankruptcy.

### 3.3 Economy
- **[Must]** Income +1 per tree-free tile, per territory, at turn start.
- **[Must]** Upkeep: peasant 2, militia 6, swordsman 18, knight 30, deducted at turn start. If a territory can't pay, it goes bankrupt: all its units die and leave graves.
- **[Must]** Buy a peasant (10), a tower (15, defence 2) or a castle (32, defence 3). Buildings have no upkeep. Buildings go on an empty tile or a grave (the grave is cleared); a castle may also be built on a tower, replacing it (full price).
- **[Must]** Buildings are bought from the Buildings menu; the button shows the held building.
- **[Must]** Two buy buttons, *Units* and *Buildings*. Each opens a small menu that lists every option with its price and a short description (units: strength and wage; specials below a divider); unaffordable ones are greyed out. Opening a menu puts its default in hand right away (Units: a peasant, unless a unit on the board is selected for an upgrade; Buildings: a hut, if one can be built), so a tap on a marked tile places it. Picking a row swaps it; the button shows the held item and its price. Closing the menu (button or a tap elsewhere) without placing refunds the default.
- **[Multi-unit rules]** Special units, bought from the lower part of the Units menu (hidden under Classic rules). They are bought as they are and never merge.
  - *Scout* (15, wage 3): attack 1, defence 1, moves 8 tiles.
  - *Raider* (40, wage 12): attack 4, defence 1, moves 8 tiles.
  - *Guard* (24, wage 4): defence 3, can't attack, moves only 2 tiles.
  - *Archer* (20, wage 6): shoots 2 tiles far (over land and water) with strength 2; defence 0; moves 3 tiles.
  - *Catapult* (45, wage 10): shoots 3 tiles far with strength 5; defence 0; moves 2 tiles.
  - Shooting: hits a unit or building (capital, tower, castle, hut) whose defence is lower than the shot's strength. A unit dies and leaves a grave; a building is destroyed (a capital loses its money and is rebuilt elsewhere). The tile stays the enemy's; the shooter stays where it is and has used its move. Archers and catapults never capture tiles.
  - *Upgrades*: select a unit on the board and open Units. Peasant → scout, guard or archer; scout → raider; archer → catapult. Price = 1.2 × the new unit's price − what the old unit cost (peasant 10), so the total is about 20% more than buying directly. The unit keeps its move state.
  - AI: Normal hires a raider to break a strength-3 defence around a capital, castle, tower or hut, a catapult for a defence of 4 within 3 tiles, and a guard when its capital or huts could be taken next turn; it shoots when it can. Hard and Very hard consider every special unit and upgrade in their search. Easy hires none.
- **[Must]** Huts: +4 income per round, no defence, no upkeep. Cost 12 + 2 per existing hut in the territory. Must be placed on an empty tile or a grave next to the territory's capital or another of its huts.
- **[Should]** Show a projected income/upkeep preview before buying or merging ("+12 → −4 next turn").

### 3.4 Units and combat
- **[Must]** 4 unit tiers made by merging inside a territory: 1+1→2, 1+2→3, 1+3→4, 2+2→4. Merges above 4 are not allowed.
- **[Must]** Deterministic combat: an attack succeeds only if attacker strength > the target tile's defence.
- **[Must]** A tile's defence = the max of: the unit on it, adjacent same-territory units, an adjacent or own castle (2), an adjacent or own capital (1).
- **[Must]** Each unit moves **once per turn**, at most **4 tiles** (steps through its own territory); under the multi-unit rules Peasants and Militia only **3 tiles**. An attack or tree-chop counts as that move (the attack is the last step). Merging does not use a move: two unmoved units make an unmoved unit; merging into a unit that already moved gives a moved unit. Units placed from hand go anywhere in the territory and keep their move.
- **[Must]** Newly bought units can act on the turn they are bought.
- **[Must]** Units cannot enter water.

### 3.5 Trees
- **[Must]** Two tree types (self-drawn, not the original art):
  - *Pine* (inland): grows on an empty land tile that has ≥ 2 adjacent pines.
  - *Palm* (coastal): grows on an empty coastal land tile next to a palm.
- **[Must]** Trees grow at turn start. A tile with a tree gives no income.
- **[Must]** A unit removes a tree in its own territory by moving onto it (uses its action), which pays the territory **+3 coins**. Capturing an enemy tile that has a tree also clears it.
- **[Must]** Graves become trees on the next turn: palm on a coastal tile, pine otherwise.
- **[Must]** Some trees are scattered on the map at game start.

### 3.6 Turns and AI
- **[Must]** Players take turns in seat order; a human player taps "End turn".
- **[Must]** AI opponent: buy, merge, attack weak tiles next to its territories, chop trees, avoid bankruptcy.
- **[Must]** 4 AI levels, chosen per tribe in setup (Human → AI Easy → AI Normal → AI Hard → AI Very hard → Off):
  - *Easy*: about half its units sit idle each turn, picks random targets, buys only peasants, builds nothing.
  - *Normal*: greedy best attack, buys up to swordsmen, builds towers/castles/huts.
  - *Hard*: searches every possible action (moves, merges, purchases and upgrades with where they go, buildings) and scores the resulting board: own economy and army, damage to enemies, and tiles left too weak against what enemies could attack with next turn. It takes the best action, one at a time.
  - *Very hard*: the same search with better-tuned weights (it keeps a larger reserve and values towers and castles higher). For its best few first actions, it also plays the rest of its turn out and starts with the one whose turn ends best, as long as that fits in a short time budget. No cheating for any level: same rules and information as a human.
  - Measured in 1v1 games on small maps with random settings, each level wins about 75–85% against the one below it, in both rule sets. A Very hard turn takes well under a second on all but huge maps.
- **[Must]** AI turns animate quickly, with a fast-forward option.
- **[Must]** Win when only one player owns land. A player with no land is out. With several humans, the game continues until one player remains.
- **[Could]** AI offers surrender when hopeless.

### 3.7 Quality of life
- **[Must]** Undo for the current turn (until the turn ends).
- **[Could]** Save system: resume a game after a reload. (A "Continue game" button was removed for now; the game is still auto-saved in the background.)
- **[Should]** Highlight territories that still have money or idle units ("needs attention").
- **[Could]** Short interactive tutorial or first-game hints.
- **[Could]** Stats screen at the end (turns, tiles, units lost).

---

## 4. Mobile / touch requirements

- **[Must]** Portrait-first layout, 360×640 CSS px minimum; also usable in landscape.
- **[Must]** Touch targets ≥ 44 px; hex size adapts to the map, with pinch-zoom and one-finger pan for large maps.
- **[Must]** Interaction model (no drag precision needed):
  1. Tap a unit → its valid moves and attacks light up.
  2. Tap a target → move or attack. Tap the same unit again or empty space → deselect.
  3. Tap a territory → bottom sheet shows money, income, upkeep and the buttons *Buy Peasant* / *Buy Castle*; then tap a highlighted tile to place.
- **[Should]** Also support drag-and-drop for units (optional; tap stays primary).
- **[Must]** Bottom action bar within thumb reach: Undo · Territory info · End Turn.
- **[Must]** No hover-only information; long-press shows a tile tooltip.
- **[Must]** Prevent accidental browser gestures (pull-to-refresh, double-tap zoom) on the board.
- **[Must]** Installable as a home-screen app (web manifest, icons), works offline (service worker).
- **[Must]** Installed apps update themselves: each build publishes version.json; when the app opens or comes back to the screen it compares that with its own version. On the start screen a newer version loads right away; during a game it loads the next time the start screen opens. The service worker always revalidates with the server, so the browser's 10-minute cache never hides an update.
- **[Should]** Haptic feedback (`navigator.vibrate`) on capture, where supported.
- **[Must]** Optional tile patterns (Settings, default off) so tribes can be told apart without colour.
- **[Must]** Settings: toggle patterns; rename and recolour the 6 tribes.

---

## 5. Visual design (MVP placeholder)

- Flat hexes in 6 distinct player colours, thin borders between territories.
- Units: self-made villager figures drawn in the style of the huts and castles (design in design/units.html): 1 Peasant, a plain figure; 2 Militia, with a pitchfork (Heugabel) and straw hat; 3 Swordsman, with a helmet and sword; 4 Knight, a rider with a helmet and red plume on a brown horse. Not the original Slay sprites.
- Capital: small house shape with a coin count. Castle: a simple tower shape.
- Trees: two simple shapes (triangle = pine, a "starburst" = palm). Grave: small cross or slab.
- A proper visual design will be worked out together later.

---

## 6. Non-functional / technical

- **[Must]** TypeScript + Vite; SVG rendering; no heavy framework needed.
- **[Must]** Pure client-side; static hosting (e.g. GitHub Pages).
- **[Must]** 60 fps panning on a mid-range phone; AI turn < 1 s per player.
- **[Must]** Load < 1 MB, start < 2 s on 4G.
- **[Must]** Game logic separated from the UI (pure state + actions) so it can be unit-tested and shared by the AI.
- **[Should]** Unit tests (Vitest) for rules: combat, defence, splits/merges, bankruptcy, tree growth.

---

## 7. Out of scope for the MVP
Online multiplayer, accounts, level editor, dice combat, sound and music, German UI, monetisation.

---

## 8. Still open
- Confirm defaults: 6 players (1 human + 5 AI), random map?
- Can the first move happen on turn 1 (Slay CE allowed it)? Proposal: yes.
