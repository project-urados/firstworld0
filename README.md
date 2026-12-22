# First world 0 — Bedrock horror add-on

A paired Behavior Pack + Resource Pack for Minecraft Bedrock Edition, with a solid-black, Steve-like figure that uses native zombie-style targeting, navigation, and melee combat.

## Features

- A random timer rolls every 5–25 minutes (game ticks at 20 TPS). At night, the event proceeds; during daytime, it proceeds on a 25% roll, so daytime manifestations are uncommon and the gap between events can exceed 25 minutes.
- The event targets the online player farthest from a bed known to the add-on, applies nausea for 25 seconds, and broadcasts the 25-second Shepard-tone cue to all connected players.
- The watcher appears roughly 27 blocks away and aggressively pursues players. It can wall-climb, leap at its target, break blocks and doors to clear a route, and has a 1.5 chase-speed multiplier. It attacks for 10 health points (5 hearts), is immune to normal damage, makes no entity sounds, and is removed after at most two minutes. Its model is an opaque, pure-black humanoid silhouette: 20 blocks high, 4 blocks wide across the outstretched arms, with a narrow torso and long legs.
- If the target gets within 3.5 blocks, they are teleported between two nearby positions (with block-collision checks) ten times per second for eight seconds.
- A separate smaller hunter event rolls on its own 5–25 minute timer. It can target a player only inside The web 0 or within 4 blocks of a block with total light level 7 or lower. The hunter can wall-climb, leap at its target, break blocks and doors, ignores fall damage, and uses a 1.5 chase-speed multiplier. It has 1,000 health so ordinary damage is possible but rarely decisive, and broadcasts the hunter audio to all connected players while alive.
- The Hunter cue plays once per event (the supplied audio is about 65.5 seconds long) and is explicitly stopped for all connected players during timeout, death, or removal cleanup.
- Each naturally spawned or born vanilla mob has a 1-in-20 chance of secretly becoming a fake. It keeps its original vanilla appearance, but turns to stare at the nearest player and deals 2 damage to each player within 10 blocks once per second. Entering that radius triggers Titan once for that decoy, then the fake mob is removed.
- The watcher, Hunter, and Titan all target and reacquire players across a 2,048-block follow range, retain the selected target, and use a 1.5 chase-speed multiplier. Their navigation climbs vertical walls, jumps up obstacles, crosses water, and breaks blocks and doors (including any blocks allowed by the game's entity-breaking rules) when needed to clear a route. Pursuit still depends on Minecraft ticking the mob's chunks; Bedrock cannot run entity AI through unloaded chunks or across dimensions. Existing scripted event lifetimes still remove the watcher, Hunter, and Titan on their configured timers.
- Titan appears about 6 blocks from the triggering player as a solid-black box, 15 blocks tall and 7 blocks wide/deep. It wall-climbs, leaps at its target, and can break blocks and doors to pursue. Its behavior movement value is 0.156 (20% above the 0.13 sprint reference), plays the supplied 28.9-second `titan.ogg` once at spawn for all connected players, and gives the triggering player's camera a mild 30-second positional shake. It ignores ordinary damage. A spawn-relative timer removes it after 30 seconds without checking player distance; the expiry is also stored on the entity so a Titan loaded back in after its expiry is removed.

The add-on's Shepard, Hunter, and Titan sounds are explicitly configured as stereo (`is3D: false`) and played at volume 1.0 for each connected player. Shepard and Titan play once per event; the Hunter cue is not restarted while active. They do not pan to one ear or fade with source distance or dimension. A player's master or ambient sound settings can still lower or mute playback. Vanilla sounds made by decoy mobs are unchanged.

## The web 0 (dimension)

"The web 0" is a custom dimension (`hollow:the_web_0`) defined in `FirstWorld0_BP/dimensions/the_web_0.json`. It uses a void generator, so the world is built entirely by the add-on.

- **Trigger:** when a watcher reaches the end of its lifetime and despawns, the player is scheduled for transfer 1–3 minutes later (chosen at random).
- **Stay:** the player is moved into the web and stays for exactly 3 minutes.
- **Return:** the player is then teleported back to their last Overworld position (location and facing) recorded before the transfer.
- **Safety:** a player who is already in the web, or has a visit in progress, is never chosen as a watcher target. If a player leaves the web early (for example by dying), the visit ends and nothing is restored.
- **Persistence:** timers are stored as absolute world ticks on the world and player, so visits survive logouts and restarts.

### Layout

The web is a 7×7 grid of End Stone platforms (2–4 blocks of radius, some 5-block hubs), spaced 20 blocks apart. A randomised spanning tree joins every platform to the origin, and extra bridges add loops. Bridges are 3 blocks wide, and each bridge is split into two segments with at most one block of height change, so the whole web can be walked without jumping gaps. Platforms and bridges are randomly patched with Sculk (rims, patches, and some walkways); the origin platform stays plain End Stone as the arrival point.

The layout is seeded once per world (`hollow:web0_build`), so the same web is rebuilt identically after a restart. The web is built with `fill` commands in tiles, each under its own ticking area, and only marked built when every command succeeds; failed builds retry automatically.

Arrival is at `x=0.5, y=65, z=0.5`. The web has no safety rails or lighting, so it is a void-dimension walk with no floor below the web.

### Files

- `FirstWorld0_BP/scripts/web0_layout.js`: pure layout generator (no game API calls).
- `FirstWorld0_BP/scripts/web0.js`: build, transfer scheduling, and return logic.
- `FirstWorld0_BP/entities/hunter.json`: smaller, damageable, block-breaking hunter entity.
- `FirstWorld0_BP/entities/titan.json` and `FirstWorld0_BP/scripts/titan.js`: Titan and the rare fake-mob trigger/lifecycle.
- `FirstWorld0_RP/entity/titan.entity.json` and `FirstWorld0_RP/models/entity/titan.geo.json`: Titan's black-box render model.
- `FirstWorld0_RP/sounds/hollow/titan.ogg`: sound provided for Titan's spawn and despawn cues.
- `FirstWorld0_BP/dimensions/the_web_0.json`: dimension definition (requires Bedrock 1.26.50 or newer).

## Figure dimensions and texture

The model uses Bedrock geometry units where 16 model units correspond to one block. Its model spans y=0 to y=320 (20 blocks) and x=-32 to x=32 (4 blocks at the arms). The solid-black 64×64 PNG at `FirstWorld0_RP/textures/entity/figure.png` is the flat opaque texture required by Bedrock's entity renderer; it contains no markings or detail. The model's visibility bounds are expanded so the tall figure should not be culled at ordinary distances.

## Bed tracking limitation

Bed distance uses the last 250 known bed positions placed while the add-on is active; the list is persisted in the world. Beds that predate activation are not automatically discovered across all generated chunks. Player bed placement and breaking are tracked, but explosions or other non-player removal can leave a stale location. If no tracked bed exists in a player's dimension, all players tie and the target is chosen randomly.

## Install or update

1. Import `dist/FirstWorld0.mcaddon` into Bedrock (open the file with Minecraft).
2. In the target world's **Behavior Packs** settings, activate **First world 0 - Behavior**. Its manifest links the resource pack.
3. In **Resource Packs**, confirm **First world 0 - Resources** is active.
4. Use a Bedrock build that provides `@minecraft/server` 2.12.0 and supports custom dimension JSON (1.26.50 or newer). This project retains the previous pack UUIDs and increments their versions to support updating an existing world. Camera shake also requires the player's **Allow Camera Shake** setting to be enabled.

The figure has an ordinary zombie-sized collision/navigation box even though its rendered model is 20 blocks tall; this lets the AI use normal ground paths. The smaller hunter uses a 1,000-health pool, remains damageable, and has the `minecraft:break_blocks` component. Neither entity has ambient, hurt, or death sound components; the hunter audio is controlled by the script so it can be stopped exactly when the hunter is removed. The built-in damage sensor ignores ordinary damage sources; operator commands such as `/kill` can still forcibly remove it. The two-minute timer is driven by the active world script, so the world must remain loaded for that timer to advance.

Separate pack files are available in `dist/` as `FirstWorld0_BP.mcpack` and `FirstWorld0_RP.mcpack` if combined import is not convenient.

## GitHub packaging

The **Package Minecraft Add-on** GitHub Actions workflow builds on pushes to any branch, pull requests, and manual runs. Pushes and manual runs commit updated `FirstWorld0.mcaddon`, `FirstWorld0_BP.mcpack`, and `FirstWorld0_RP.mcpack` files into `dist/`; pull requests only upload the validated `.mcaddon` as a `FirstWorld0-mcaddon` artifact (kept for 30 days). To build locally, run `python3 scripts/package_mcaddon.py`; it writes all three package files to `dist/`.

## Source layout

- `FirstWorld0_BP/`: scripts (`main.js`, `titan.js`, `web0.js`, `web0_layout.js`), behavior entities, dimension definition, and manifest.
- `FirstWorld0_RP/`: client entities, figure and Titan geometry, black texture, render controller, sound definitions, and OGGs.
- `dist/FirstWorld0.mcaddon`: combined import package.
- `dist/FirstWorld0_BP.mcpack` / `dist/FirstWorld0_RP.mcpack`: individual import packages.
- `FirstWorld0_source.zip`: source-only project archive.

## Reference docs

- [Microsoft Learn: `@minecraft/server` module](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/minecraft-server?view=minecraft-bedrock-stable)
- [Microsoft Learn: Creating new entity types](https://learn.microsoft.com/en-us/minecraft/creator/documents/introductiontoaddentity?view=minecraft-bedrock-stable)
- [Microsoft Learn: Geometry schema](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/schemasreference/schemas/minecraftschema_geometry_1.16.0?view=minecraft-bedrock-stable)
- [Microsoft Learn: Adding custom sounds](https://learn.microsoft.com/en-us/minecraft/creator/documents/addcustomsounds?view=minecraft-bedrock-stable)
