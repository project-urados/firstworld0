import { system, world } from "@minecraft/server";
import { initWeb0, onWatcherDespawned, canBeWatcherTarget } from "./web0.js";
import { initTitan } from "./titan.js";

const MOD = "first_world_0";
const ENTITY_ID = "hollow:watcher";
const HUNTER_ENTITY_ID = "hollow:hunter";
const WEB_ID = "hollow:the_web_0";
const HUNTER_SOUND_ID = "hollow.hunter";
const BED_PROPERTY = "hollow:known_beds";
const TICKS_PER_SECOND = 20;
const EVENT_MIN_TICKS = 5 * 60 * TICKS_PER_SECOND;
const EVENT_MAX_TICKS = 25 * 60 * TICKS_PER_SECOND;
const EVENT_NAUSEA_TICKS = 25 * TICKS_PER_SECOND;
const ENCOUNTER_TICKS = 2 * 60 * TICKS_PER_SECOND;
const HUNTER_LIFETIME_TICKS = 65 * TICKS_PER_SECOND;
const HUNTER_AUDIO_REFRESH_TICKS = 20 * TICKS_PER_SECOND;
const HUNTER_LIGHT_THRESHOLD = 7;
const HUNTER_LIGHT_RADIUS = 4;
const TELEPORT_TICKS = 8 * TICKS_PER_SECOND;
const ENCOUNTER_UPDATE_TICKS = 2;
const MAX_KNOWN_BEDS = 250;
const SPAWN_RADIUS = 27;
const SPAWN_ATTEMPTS = 8;
const beds = new Map();
const encounters = new Map();
const hunters = new Map();

function isBedId(typeId) {
  return typeId === "minecraft:bed" || /_bed$/.test(typeId);
}

function bedKey(dimensionId, p) {
  return `${dimensionId}|${p.x},${p.y},${p.z}`;
}

function loadBeds() {
  try {
    const raw = world.getDynamicProperty(BED_PROPERTY);
    if (typeof raw !== "string") return;
    const saved = JSON.parse(raw);
    if (!Array.isArray(saved)) return;
    for (const item of saved) {
      if (item && typeof item.dimensionId === "string" && item.location &&
          Number.isFinite(item.location.x) && Number.isFinite(item.location.y) && Number.isFinite(item.location.z)) {
        beds.set(bedKey(item.dimensionId, item.location), item);
      }
    }
    while (beds.size > MAX_KNOWN_BEDS) beds.delete(beds.keys().next().value);
  } catch (error) {
    console.warn(`[${MOD}] Could not load known beds: ${error}`);
  }
}

function saveBeds() {
  try {
    const list = [...beds.values()];
    world.setDynamicProperty(BED_PROPERTY, JSON.stringify(list));
  } catch (error) {
    console.warn(`[${MOD}] Could not persist known beds: ${error}`);
  }
}

function registerBed(event) {
  try {
    const block = event.block;
    if (!isBedId(block.typeId)) return;
    const record = {
      dimensionId: event.dimension.id,
      location: { x: block.location.x, y: block.location.y, z: block.location.z },
    };
    beds.set(bedKey(record.dimensionId, record.location), record);
    while (beds.size > MAX_KNOWN_BEDS) beds.delete(beds.keys().next().value);
    saveBeds();
  } catch (error) {
    console.warn(`[${MOD}] Bed placement tracking failed: ${error}`);
  }
}

function removeBrokenBed(event) {
  try {
    if (!isBedId(event.brokenBlockPermutation.type.id)) return;
    const p = event.block.location;
    const dimensionId = event.dimension.id;
    // Breaking either half removes both halves. Keep any nearby, separate bed that still exists.
    for (const [key, record] of beds) {
      if (record.dimensionId !== dimensionId) continue;
      const q = record.location;
      if (q.y !== p.y || Math.abs(q.x - p.x) > 1 || Math.abs(q.z - p.z) > 1) continue;
      try {
        const current = event.dimension.getBlock(q);
        if (!current || !isBedId(current.typeId)) beds.delete(key);
      } catch {
        // If a nearby chunk cannot be read, leave its entry rather than deleting valid data.
      }
    }
    saveBeds();
  } catch (error) {
    console.warn(`[${MOD}] Bed removal tracking failed: ${error}`);
  }
}

function distanceSquared(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

function distanceToNearestKnownBed(player) {
  let nearestSquared = Number.POSITIVE_INFINITY;
  for (const bed of beds.values()) {
    if (bed.dimensionId !== player.dimension.id) continue;
    const d2 = distanceSquared(player.location, bed.location);
    if (d2 < nearestSquared) nearestSquared = d2;
  }
  return nearestSquared === Number.POSITIVE_INFINITY ? -1 : Math.sqrt(nearestSquared);
}

function isNight() {
  const time = world.getTimeOfDay();
  return time >= 13000 && time < 23000;
}

function isValidPlayer(player) {
  try { return player.isValid; } catch { return false; }
}

function chooseTarget() {
  const players = world.getAllPlayers().filter(isValidPlayer);
  if (players.length === 0) return undefined;

  // World time is shared, so the time-of-day bias is applied by the event scheduler.
  // Players in The web 0, or already in a web visit, are not eligible.
  const candidates = players.filter(canBeWatcherTarget);
  if (candidates.length === 0) return undefined;
  let farthest = -1;
  let top = [];
  for (const player of candidates) {
    const score = distanceToNearestKnownBed(player);
    if (score > farthest) {
      farthest = score;
      top = [player];
    } else if (score === farthest) {
      top.push(player);
    }
  }
  return top[Math.floor(Math.random() * top.length)];
}

function isNearLowLight(player) {
  const base = player.location;
  const dimension = player.dimension;
  const center = {
    x: Math.floor(base.x),
    y: Math.floor(base.y),
    z: Math.floor(base.z),
  };

  // Check the player's block and a small nearby volume. This treats a dark pocket,
  // tunnel entrance, or unlit room as a low-light area without scanning the world.
  for (let x = center.x - HUNTER_LIGHT_RADIUS; x <= center.x + HUNTER_LIGHT_RADIUS; x++) {
    for (let z = center.z - HUNTER_LIGHT_RADIUS; z <= center.z + HUNTER_LIGHT_RADIUS; z++) {
      for (let y = center.y - 1; y <= center.y + 1; y++) {
        try {
          if (dimension.getBlock({ x, y, z })?.getLightLevel() <= HUNTER_LIGHT_THRESHOLD) return true;
        } catch {
          // Unloaded/out-of-bounds blocks do not qualify as evidence of darkness.
        }
      }
    }
  }
  return false;
}

function canBeHunterTarget(player) {
  if (hunters.has(player.id)) return false;
  try {
    return player.dimension.id === WEB_ID || isNearLowLight(player);
  } catch {
    return false;
  }
}

function chooseHunterTarget() {
  const candidates = world.getAllPlayers().filter((player) => isValidPlayer(player) && canBeHunterTarget(player));
  return candidates.length === 0 ? undefined : candidates[Math.floor(Math.random() * candidates.length)];
}

function startTeleportJolt(player, state) {
  state.caught = true;
  state.teleportTicksLeft = TELEPORT_TICKS;
  state.teleportPhase = false;
  state.anchor = { x: player.location.x, y: player.location.y, z: player.location.z };
  state.dimensionId = player.dimension.id;
  const angle = Math.random() * Math.PI * 2;
  state.joltOffset = { x: Math.cos(angle) * 1.15, z: Math.sin(angle) * 1.15 };
}

function joltPlayer(player, state) {
  if (state.teleportTicksLeft <= 0 || player.dimension.id !== state.dimensionId) return false;
  state.teleportTicksLeft -= 2;
  state.teleportPhase = !state.teleportPhase;
  const sign = state.teleportPhase ? 1 : -1;
  const destination = {
    x: state.anchor.x + state.joltOffset.x * sign,
    y: state.anchor.y,
    z: state.anchor.z + state.joltOffset.z * sign,
  };
  try {
    if (!player.tryTeleport(destination, { checkForBlocks: true })) {
      // The anchor itself is known to have been occupied safely at encounter start.
      player.tryTeleport(state.anchor, { checkForBlocks: true });
    }
  } catch {
    // Teleport attempts can fail at chunk/world boundaries; keep the effect bounded regardless.
  }
  return state.teleportTicksLeft > 0;
}

function isOpenSpawnBlock(block) {
  if (!block) return false;
  return block.typeId === "minecraft:air" || block.typeId === "minecraft:cave_air" || block.typeId === "minecraft:void_air";
}

function findSpawnLocation(player, angle) {
  const dimension = player.dimension;
  const x = Math.floor(player.location.x + Math.cos(angle) * SPAWN_RADIUS);
  const z = Math.floor(player.location.z + Math.sin(angle) * SPAWN_RADIUS);
  const playerY = Math.floor(player.location.y);

  // Search around the player's height for a real two-block air column. The old
  // playerY + 1 placement could land inside a wall, underground, or in mid-air.
  for (let y = playerY + 4; y >= playerY - 8; y--) {
    try {
      const feet = dimension.getBlock({ x, y, z });
      const head = dimension.getBlock({ x, y: y + 1, z });
      const floor = dimension.getBlock({ x, y: y - 1, z });
      if (!isOpenSpawnBlock(feet) || !isOpenSpawnBlock(head) || !floor || isOpenSpawnBlock(floor)) continue;
      if (floor.typeId === "minecraft:water" || floor.typeId === "minecraft:lava") continue;
      return { x: x + 0.5, y, z: z + 0.5 };
    } catch {
      // Try another height or angle if this candidate chunk is not readable.
    }
  }
  return undefined;
}

function spawnEntityAroundPlayer(player, entityId) {
  const dimension = player.dimension;
  const startAngle = Math.random() * Math.PI * 2;
  let lastError;

  // A single point can be inside an unloaded chunk, a block, or an invalid vertical
  // location. Try several points around the player before cancelling the event.
  for (let attempt = 0; attempt < SPAWN_ATTEMPTS; attempt++) {
    const angle = startAngle + (attempt * Math.PI * 2) / SPAWN_ATTEMPTS;
    const spawnAt = findSpawnLocation(player, angle);
    if (!spawnAt) continue;
    try {
      return dimension.spawnEntity(entityId, spawnAt);
    } catch (error) {
      lastError = error;
    }
  }

  console.warn(`[${MOD}] ${entityId} spawn failed after ${SPAWN_ATTEMPTS} positions: ${lastError}`);
  return undefined;
}

function spawnWatcher(player) {
  return spawnEntityAroundPlayer(player, ENTITY_ID);
}

function startEncounter(player) {
  const watcher = spawnWatcher(player);
  if (!watcher) return false;

  // Register the encounter immediately after the successful spawn. The watcher and
  // the player's nausea/audio cue are one event, but a client audio failure must not
  // cause the server-side watcher lifecycle to be lost.
  encounters.set(watcher.id, {
    playerId: player.id,
    watcherId: watcher.id,
    age: 0,
    caught: false,
    teleportTicksLeft: 0,
    teleportPhase: false,
    anchor: undefined,
    joltOffset: undefined,
    dimensionId: player.dimension.id,
  });

  // Do not depend solely on the maintenance interval to end this encounter. A
  // spawn-relative timeout guarantees the web handoff even if the entity unloads.
  const state = encounters.get(watcher.id);
  system.runTimeout(() => {
    if (encounters.get(watcher.id) === state) endEncounter(watcher.id, state, "120-second timeout");
  }, ENCOUNTER_TICKS);

  try {
    player.addEffect("nausea", EVENT_NAUSEA_TICKS, { amplifier: 0, showParticles: false });
  } catch (error) {
    console.warn(`[${MOD}] Watcher spawned, but its nausea effect failed: ${error}`);
  }
  playSoundForAllPlayers("hollow.shepard");
  return true;
}

function retryEncounter(player, attempt = 1) {
  if (!isValidPlayer(player) || !canBeWatcherTarget(player)) return;
  if (startEncounter(player)) return;
  if (attempt >= 12) {
    console.warn(`[${MOD}] Watcher spawn was still unavailable after ${attempt} retries.`);
    return;
  }
  system.runTimeout(() => retryEncounter(player, attempt + 1), 5 * TICKS_PER_SECOND);
}

function endEncounter(id, state, reason) {
  try { world.getEntity(state.watcherId)?.remove(); } catch { /* already gone */ }
  encounters.delete(id);
  onWatcherDespawned(state.playerId);
  if (reason) console.warn(`[${MOD}] Watcher ${id} ended: ${reason}`);
}

function playSoundForAllPlayers(soundId) {
  let listeners;
  try {
    listeners = world.getAllPlayers();
  } catch (error) {
    console.warn(`[${MOD}] Could not get players to play ${soundId}: ${error}`);
    return;
  }

  for (const listener of listeners) {
    try {
      if (listener.isValid) listener.playSound(soundId, { volume: 1.0, pitch: 1.0 });
    } catch (error) {
      console.warn(`[${MOD}] Could not play ${soundId} for a player: ${error}`);
    }
  }
}

function stopHunterAudio(fallbackPlayer) {
  const listeners = new Map();
  try {
    for (const listener of world.getAllPlayers()) listeners.set(listener.id, listener);
  } catch (error) {
    console.warn(`[${MOD}] Could not enumerate players to stop hunter audio: ${error}`);
  }
  try {
    if (fallbackPlayer) listeners.set(fallbackPlayer.id, fallbackPlayer);
  } catch { /* fallback player is no longer available */ }

  for (const listener of listeners.values()) {
    try {
      listener.runCommand(`stopsound @s ${HUNTER_SOUND_ID}`);
    } catch (error) {
      console.warn(`[${MOD}] Could not stop hunter audio for a player: ${error}`);
    }
  }
}

function endHunter(id, state, reason, fallbackPlayer) {
  let hunter;
  let player;
  try { hunter = world.getEntity(state.hunterId); } catch { /* already gone */ }
  try { player = world.getAllPlayers().find((candidate) => candidate.id === state.playerId); } catch { /* player unavailable */ }
  player ??= fallbackPlayer;

  try { hunter?.remove(); } catch { /* already removed */ }
  stopHunterAudio(player);
  hunters.delete(id);
  if (reason) console.warn(`[${MOD}] Hunter ${id} ended: ${reason}`);
}

function startHunter(player) {
  const hunter = spawnEntityAroundPlayer(player, HUNTER_ENTITY_ID);
  if (!hunter) return;

  const state = {
    playerId: player.id,
    hunterId: hunter.id,
    age: 0,
    audioAge: HUNTER_AUDIO_REFRESH_TICKS,
  };
  hunters.set(hunter.id, state);

  // Schedule the lifetime from the successful spawn rather than from the next
  // maintenance interval, so the hunter's 1:05 timeout is not extended by up to
  // one interval tick.
  system.runTimeout(() => {
    if (hunters.get(hunter.id) === state) endHunter(hunter.id, state, "65-second timeout");
  }, HUNTER_LIFETIME_TICKS);

  playSoundForAllPlayers(HUNTER_SOUND_ID);
}

function updateHunters() {
  for (const [id, state] of hunters) {
    state.age += ENCOUNTER_UPDATE_TICKS;
    state.audioAge += ENCOUNTER_UPDATE_TICKS;

    let hunter;
    let player;
    try {
      hunter = world.getEntity(state.hunterId);
      player = world.getAllPlayers().find((candidate) => candidate.id === state.playerId);
    } catch (error) {
      endHunter(id, state, `lifecycle check failed: ${error}`);
      continue;
    }

    if (!hunter || !hunter.isValid) {
      endHunter(id, state, "entity despawned or died");
      continue;
    }
    if (!player || !player.isValid) {
      endHunter(id, state, "player is no longer present");
      continue;
    }
    if (state.age >= HUNTER_LIFETIME_TICKS) {
      endHunter(id, state, "65-second timeout");
      continue;
    }

    // The sound is deliberately refreshed while the hunter is alive. It is stopped
    // only by endHunter(), including timeout, death, or an external entity removal.
    if (state.audioAge >= HUNTER_AUDIO_REFRESH_TICKS) {
      state.audioAge = 0;
      playSoundForAllPlayers(HUNTER_SOUND_ID);
    }
  }
}

function endHuntersForPlayer(playerId, reason, fallbackPlayer) {
  for (const [id, state] of hunters) {
    if (state.playerId === playerId) endHunter(id, state, reason, fallbackPlayer);
  }
}

function scheduleNextHunterEvent() {
  const delay = Math.floor(EVENT_MIN_TICKS + Math.random() * (EVENT_MAX_TICKS - EVENT_MIN_TICKS + 1));
  system.runTimeout(() => {
    const target = chooseHunterTarget();
    if (target) startHunter(target);
    scheduleNextHunterEvent();
  }, delay);
}

function updateEncounters() {
  for (const [id, state] of encounters) {
    state.age += ENCOUNTER_UPDATE_TICKS;
    let watcher;
    let player;
    try {
      watcher = world.getEntity(state.watcherId);
      player = world.getAllPlayers().find((p) => p.id === state.playerId);
      if (!watcher || !watcher.isValid || !player || !player.isValid || player.dimension.id !== watcher.dimension.id) {
        endEncounter(id, state, "watcher or player became unavailable");
        continue;
      }
    } catch (error) {
      endEncounter(id, state, `lifecycle check failed: ${error}`);
      console.warn(`[${MOD}] Watcher lifecycle check failed; encounter closed: ${error}`);
      continue;
    }

    if (state.age >= ENCOUNTER_TICKS) {
      endEncounter(id, state, "120-second timeout");
      continue;
    }

    if (state.caught) {
      if (!joltPlayer(player, state)) {
        // Keep the watcher present briefly after the chase ends, then it will despawn normally.
        state.teleportTicksLeft = 0;
      }
      continue;
    }

    const p = player.location;
    const w = watcher.location;
    const dx = w.x - p.x;
    const dz = w.z - p.z;
    const distance = Math.sqrt(dx * dx + dz * dz);

    if (distance <= 3.5) {
      startTeleportJolt(player, state);
      joltPlayer(player, state);
      continue;
    }

    // Native Bedrock zombie-style target, navigation, and melee goals handle pursuit.
  }
}

function scheduleNextEvent() {
  const delay = Math.floor(EVENT_MIN_TICKS + Math.random() * (EVENT_MAX_TICKS - EVENT_MIN_TICKS + 1));
  system.runTimeout(() => {
    const target = chooseTarget();
    // Keep occasional daytime scares, but favor night as requested.
    if (target && (isNight() || Math.random() < 0.25)) retryEncounter(target);
    scheduleNextEvent();
  }, delay);
}

loadBeds();
world.afterEvents.playerPlaceBlock.subscribe(registerBed);
world.afterEvents.playerBreakBlock.subscribe(removeBrokenBed);
world.afterEvents.entityDie.subscribe((event) => {
  if (event.deadEntity?.typeId === "minecraft:player") {
    endHuntersForPlayer(event.deadEntity.id, "player died", event.deadEntity);
  }
});
system.runInterval(updateEncounters, ENCOUNTER_UPDATE_TICKS);
system.runInterval(updateHunters, ENCOUNTER_UPDATE_TICKS);
initWeb0();
initTitan();
scheduleNextEvent();
scheduleNextHunterEvent();
