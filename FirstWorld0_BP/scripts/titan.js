import { CameraShakeType, EntityDamageCause, EntityInitializationCause, system, world } from "@minecraft/server";

const MOD = "first_world_0";
const TITAN_ENTITY_ID = "hollow:titan";
const TITAN_SOUND_ID = "hollow.titan";
const DECOY_TAG = "hollow:titan_decoy";
const DECOY_TRIGGERED_TAG = "hollow:titan_triggered";
const TITAN_TAG = "hollow:titan";
const TITAN_EXPIRY_PROPERTY = "hollow:titan_expires";
const TITAN_TARGET_PROPERTY = "hollow:titan_target";
const TICKS_PER_SECOND = 20;
const DECOY_CHANCE = 1 / 20;
const DECOY_RADIUS = 10;
const DECOY_RADIUS_SQUARED = DECOY_RADIUS * DECOY_RADIUS;
const DECOY_ATTACK_TICKS = 20;
const DECOY_ATTACK_DAMAGE = 2;
const DECOY_UPDATE_TICKS = 10;
const TITAN_LIFETIME_TICKS = 30 * TICKS_PER_SECOND;
const TITAN_SPAWN_RADIUS = 6;
const TITAN_SPAWN_ATTEMPTS = 12;

const decoys = new Map();
const titans = new Map();
const activeTitanByPlayer = new Map();

function copyLocation(location) {
  return { x: location.x, y: location.y, z: location.z };
}

function distanceSquared(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  const dz = a.z - b.z;
  return dx * dx + dy * dy + dz * dz;
}

function valid(entity) {
  try { return Boolean(entity && entity.isValid); } catch { return false; }
}

function playersInDimension(dimensionId) {
  return world.getAllPlayers().filter((player) => {
    try { return player.isValid && player.dimension.id === dimensionId; } catch { return false; }
  });
}

function nearestPlayer(entity) {
  let nearest;
  let nearestDistance = Number.POSITIVE_INFINITY;
  const location = entity.location;
  for (const player of playersInDimension(entity.dimension.id)) {
    const d2 = distanceSquared(location, player.location);
    if (d2 < nearestDistance) {
      nearestDistance = d2;
      nearest = player;
    }
  }
  return nearest;
}

function playTitanSound(state) {
  const player = world.getAllPlayers().find((candidate) => {
    try { return candidate.id === state.targetId && candidate.isValid; } catch { return false; }
  });
  if (player) {
    try {
      player.playSound(TITAN_SOUND_ID, { volume: 1.0, pitch: 1.0 });
      return;
    } catch (error) {
      console.warn(`[${MOD}] Titan player audio could not play; trying positional audio: ${error}`);
    }
  }

  try {
    world.getDimension(state.dimensionId).playSound(TITAN_SOUND_ID, state.location, { volume: 1.0, pitch: 1.0 });
  } catch (error) {
    console.warn(`[${MOD}] Titan sound could not play: ${error}`);
  }
}

function findSpawnLocation(player, angle) {
  const dimension = player.dimension;
  const x = Math.floor(player.location.x + Math.cos(angle) * TITAN_SPAWN_RADIUS);
  const z = Math.floor(player.location.z + Math.sin(angle) * TITAN_SPAWN_RADIUS);
  const playerY = Math.floor(player.location.y);

  for (let y = playerY + 5; y >= playerY - 8; y--) {
    try {
      const feet = dimension.getBlock({ x, y, z });
      const head = dimension.getBlock({ x, y: y + 1, z });
      const floor = dimension.getBlock({ x, y: y - 1, z });
      if (!feet || !head || !floor) continue;
      if (feet.typeId !== "minecraft:air" && feet.typeId !== "minecraft:cave_air" && feet.typeId !== "minecraft:void_air") continue;
      if (head.typeId !== "minecraft:air" && head.typeId !== "minecraft:cave_air" && head.typeId !== "minecraft:void_air") continue;
      if (floor.typeId === "minecraft:air" || floor.typeId === "minecraft:cave_air" || floor.typeId === "minecraft:void_air") continue;
      if (floor.typeId === "minecraft:water" || floor.typeId === "minecraft:lava") continue;
      return { x: x + 0.5, y, z: z + 0.5 };
    } catch {
      // Skip unloaded or out-of-range candidate blocks.
    }
  }
  return undefined;
}

function clearTitanState(id, state) {
  titans.delete(id);
  if (state.targetId && activeTitanByPlayer.get(state.targetId) === id) {
    activeTitanByPlayer.delete(state.targetId);
  }
}

function despawnTitan(id, state) {
  if (titans.get(id) !== state) return;

  let titan;
  try { titan = world.getEntity(state.entityId); } catch { /* entity may be unloaded */ }
  if (valid(titan)) {
    try { state.location = copyLocation(titan.location); } catch { /* keep last known position */ }
  }

  // Play directly to the trigger player even if they ran far from Titan. If they
  // are offline, fall back to the Titan's last known position for nearby players.
  playTitanSound(state);
  try { titan?.remove(); } catch { /* it may already be gone */ }
  clearTitanState(id, state);
}

function scheduleTitanExpiry(id, state) {
  const remaining = Math.max(0, state.expiresAt - world.getAbsoluteTime());
  system.runTimeout(() => despawnTitan(id, state), remaining);
}

function startTitan(player) {
  if (activeTitanByPlayer.has(player.id)) return false;

  const dimension = player.dimension;
  const initialAngle = Math.random() * Math.PI * 2;
  let spawnLocation;
  let titan;
  let lastError;

  for (let attempt = 0; attempt < TITAN_SPAWN_ATTEMPTS; attempt++) {
    const angle = initialAngle + (attempt * Math.PI * 2) / TITAN_SPAWN_ATTEMPTS;
    spawnLocation = findSpawnLocation(player, angle);
    if (!spawnLocation) continue;
    try {
      titan = dimension.spawnEntity(TITAN_ENTITY_ID, spawnLocation);
      break;
    } catch (error) {
      lastError = error;
    }
  }

  if (!titan) {
    console.warn(`[${MOD}] Titan spawn failed: ${lastError ?? "no safe spawn position found"}`);
    return false;
  }

  const expiresAt = world.getAbsoluteTime() + TITAN_LIFETIME_TICKS;
  const state = {
    entityId: titan.id,
    targetId: player.id,
    dimensionId: dimension.id,
    location: copyLocation(titan.location),
    expiresAt,
  };
  try {
    titan.addTag(TITAN_TAG);
    titan.setDynamicProperty(TITAN_EXPIRY_PROPERTY, expiresAt);
    titan.setDynamicProperty(TITAN_TARGET_PROPERTY, player.id);
  } catch (error) {
    console.warn(`[${MOD}] Titan expiry could not be saved on its entity: ${error}`);
  }
  titans.set(titan.id, state);
  activeTitanByPlayer.set(player.id, titan.id);

  playTitanSound(state);
  try {
    player.camera.addShake({
      intensity: 0.22,
      duration: TITAN_LIFETIME_TICKS / TICKS_PER_SECOND,
      type: CameraShakeType.Positional,
    });
  } catch (error) {
    console.warn(`[${MOD}] Titan spawned, but its camera shake could not start: ${error}`);
  }

  // The timeout is measured from the successful spawn and does not depend on
  // player proximity or the regular maintenance interval.
  scheduleTitanExpiry(titan.id, state);
  return true;
}

function registerDecoy(entity) {
  if (!valid(entity)) return;
  if (!decoys.has(entity.id)) {
    let titanTriggered = false;
    try { titanTriggered = entity.hasTag(DECOY_TRIGGERED_TAG); } catch { /* default to untriggered */ }
    decoys.set(entity.id, {
      entityId: entity.id,
      lastAttackAt: world.getAbsoluteTime(),
      titanTriggered,
      nextTitanTryAt: 0,
    });
  }
}

function markDecoyTriggered(decoy, state) {
  state.titanTriggered = true;
  try { decoy.addTag(DECOY_TRIGGERED_TAG); } catch { /* the in-memory guard remains active */ }
}

function dismissDecoy(id, decoy, state) {
  markDecoyTriggered(decoy, state);
  decoys.delete(id);
  try { decoy.remove(); } catch { /* it may already have despawned */ }
}

function handleEntitySpawn(event) {
  const entity = event?.entity;
  if (!valid(entity)) return;

  if (entity.typeId === TITAN_ENTITY_ID) {
    if (event.cause === EntityInitializationCause.Loaded) registerLoadedTitan(entity);
    return;
  }

  try {
    if (entity.hasTag(DECOY_TAG)) {
      registerDecoy(entity);
      return;
    }
  } catch { /* custom entities may not expose tags during initialization */ }

  if (event.cause !== EntityInitializationCause.Spawned && event.cause !== EntityInitializationCause.Born) return;
  try {
    const families = entity.getComponent("minecraft:type_family");
    if (!families?.hasTypeFamily("mob")) return;
    if (Math.random() >= DECOY_CHANCE) return;
    entity.addTag(DECOY_TAG);
    registerDecoy(entity);
  } catch (error) {
    // Entities without the vanilla mob family are not eligible disguises.
    console.warn(`[${MOD}] Could not inspect a naturally spawned mob: ${error}`);
  }
}

function registerLoadedTitan(entity) {
  let expiresAt;
  let targetId = "";
  try {
    expiresAt = entity.getDynamicProperty(TITAN_EXPIRY_PROPERTY);
    targetId = entity.getDynamicProperty(TITAN_TARGET_PROPERTY) ?? "";
  } catch { /* no persisted lifecycle data */ }
  if (!Number.isFinite(expiresAt)) return;

  const state = {
    entityId: entity.id,
    targetId,
    dimensionId: entity.dimension.id,
    location: copyLocation(entity.location),
    expiresAt,
  };
  if (expiresAt <= world.getAbsoluteTime()) {
    playTitanSound(state);
    try { entity.remove(); } catch { /* already removed */ }
    return;
  }
  titans.set(entity.id, state);
  if (targetId) activeTitanByPlayer.set(targetId, entity.id);
  scheduleTitanExpiry(entity.id, state);
}

function updateDecoys() {
  const now = world.getAbsoluteTime();
  for (const [id, state] of decoys) {
    let decoy;
    try { decoy = world.getEntity(state.entityId); } catch { /* chunk may be unloaded */ }
    if (!valid(decoy)) {
      decoys.delete(id);
      continue;
    }

    const closest = nearestPlayer(decoy);
    if (closest) {
      try { decoy.lookAt(closest.getHeadLocation()); } catch { /* preserve ordinary mob behavior */ }
    }

    const nearbyPlayers = playersInDimension(decoy.dimension.id).filter(
      (player) => distanceSquared(decoy.location, player.location) <= DECOY_RADIUS_SQUARED,
    );
    if (nearbyPlayers.length > 0 && now - state.lastAttackAt >= DECOY_ATTACK_TICKS) {
      state.lastAttackAt = now;
      for (const player of nearbyPlayers) {
        try {
          player.applyDamage(DECOY_ATTACK_DAMAGE, {
            cause: EntityDamageCause.entityAttack,
            damagingEntity: decoy,
          });
        } catch { /* invulnerable, offline, or protected players are unaffected */ }
      }
    }

    if (!state.titanTriggered && closest && distanceSquared(decoy.location, closest.location) <= DECOY_RADIUS_SQUARED && now >= state.nextTitanTryAt) {
      if (activeTitanByPlayer.has(closest.id)) {
        dismissDecoy(id, decoy, state);
      } else if (startTitan(closest)) {
        dismissDecoy(id, decoy, state);
      } else {
        // A clear location may not be available on the first check; retry while
        // the player remains in range rather than losing this scare permanently.
        state.nextTitanTryAt = now + 2 * TICKS_PER_SECOND;
      }
    }
  }
}

function updateTitanLocations() {
  for (const state of titans.values()) {
    let titan;
    try { titan = world.getEntity(state.entityId); } catch { /* chunk may be unloaded */ }
    if (valid(titan)) {
      try { state.location = copyLocation(titan.location); } catch { /* retain last known position */ }
    }
  }
}

export function initTitan() {
  world.afterEvents.entitySpawn.subscribe(handleEntitySpawn);
  system.runInterval(updateDecoys, DECOY_UPDATE_TICKS);
  system.runInterval(updateTitanLocations, 20);
}
