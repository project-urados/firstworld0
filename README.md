# First world 0 — Bedrock horror add-on

A paired Behavior Pack + Resource Pack for Minecraft Bedrock Edition, with a solid-black, Steve-like figure that uses native zombie-style targeting, navigation, and melee combat.

## Features

- A random timer rolls every 5–25 minutes (game ticks at 20 TPS). At night, the event proceeds; during daytime, it proceeds on a 25% roll, so daytime manifestations are uncommon and the gap between events can exceed 25 minutes.
- The event targets the online player farthest from a bed known to the add-on, applies nausea for 25 seconds, and plays a 25-second Shepard-tone sound only for that player.
- The watcher appears roughly 27 blocks away and uses native zombie-style player targeting, ground navigation, and melee AI. It uses a standard zombie base movement value, so a sprinting player should usually outrun it on open ground. It attacks for 10 health points (5 hearts), is immune to normal damage, makes no entity sounds, and is removed after at most two minutes. Its model is an opaque, pure-black humanoid silhouette: 20 blocks high, 4 blocks wide across the outstretched arms, with a narrow torso and long legs. The event's separate Shepard-tone cue still plays for the selected player.
- If the target gets within 3.5 blocks, they are teleported between two nearby positions (with block-collision checks) ten times per second for eight seconds.

## Figure dimensions and texture

The model uses Bedrock geometry units where 16 model units correspond to one block. Its model spans y=0 to y=320 (20 blocks) and x=-32 to x=32 (4 blocks at the arms). The solid-black 64×64 PNG at `FirstWorld0_RP/textures/entity/figure.png` is the flat opaque texture required by Bedrock's entity renderer; it contains no markings or detail. The model's visibility bounds are expanded so the tall figure should not be culled at ordinary distances.

## Bed tracking limitation

Bed distance uses the last 250 known bed positions placed while the add-on is active; the list is persisted in the world. Beds that predate activation are not automatically discovered across all generated chunks. Player bed placement and breaking are tracked, but explosions or other non-player removal can leave a stale location. If no tracked bed exists in a player's dimension, all players tie and the target is chosen randomly.

## Install or update

1. Import `dist/FirstWorld0.mcaddon` into Bedrock (open the file with Minecraft).
2. In the target world's **Behavior Packs** settings, activate **First world 0 - Behavior**. Its manifest links the resource pack.
3. In **Resource Packs**, confirm **First world 0 - Resources** is active.
4. Use a Bedrock build that provides `@minecraft/server` 2.12.0. This project retains the previous pack UUIDs and increments their versions to support updating an existing world.

The figure has an ordinary zombie-sized collision/navigation box even though its rendered model is 20 blocks tall; this lets the AI use normal ground paths. Its behavior pack has no ambient, hurt, or death sound components. The built-in damage sensor ignores ordinary damage sources; operator commands such as `/kill` can still forcibly remove it. The two-minute timer is driven by the active world script, so the world must remain loaded for that timer to advance.

Separate pack files are available in `dist/` as `FirstWorld0_BP.mcpack` and `FirstWorld0_RP.mcpack` if combined import is not convenient.

## Source layout

- `FirstWorld0_BP/`: script, behavior entity, and manifest.
- `FirstWorld0_RP/`: client entity, figure geometry and texture, render controller, sound definition, and OGG.
- `dist/FirstWorld0.mcaddon`: combined import package.
- `dist/FirstWorld0_BP.mcpack` / `dist/FirstWorld0_RP.mcpack`: individual import packages.
- `FirstWorld0_source.zip`: source-only project archive.

## Reference docs

- [Microsoft Learn: `@minecraft/server` module](https://learn.microsoft.com/en-us/minecraft/creator/scriptapi/minecraft/server/minecraft-server?view=minecraft-bedrock-stable)
- [Microsoft Learn: Creating new entity types](https://learn.microsoft.com/en-us/minecraft/creator/documents/introductiontoaddentity?view=minecraft-bedrock-stable)
- [Microsoft Learn: Geometry schema](https://learn.microsoft.com/en-us/minecraft/creator/reference/content/schemasreference/schemas/minecraftschema_geometry_1.16.0?view=minecraft-bedrock-stable)
- [Microsoft Learn: Adding custom sounds](https://learn.microsoft.com/en-us/minecraft/creator/documents/addcustomsounds?view=minecraft-bedrock-stable)
