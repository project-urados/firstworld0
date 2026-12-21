// "The web 0" runtime: builds the dimension once per world, schedules the
// transfer after a watcher despawns, and returns the player after a 3-minute stay.
//
// All timers live in persistent storage (world/player dynamic properties,
// keyed by absolute world ticks), so a visit survives logouts and restarts.

import { system, world } from "@minecraft/server";
import {
  WEB_ID,
  WEB_ARRIVAL,
  WEB_BUILD_BOUNDS,
  planWebFills,
} from "./web0_layout.js";

const MOD = "first_world_0";
const OVERWORLD_ID = "minecraft:overworld";
const TICKS_PER_SECOND = 20;

const TRANSFER_MIN_TICKS = 1 * 60 * TICKS_PER_SECOND; // 1 minute after despawn
const TRANSFER_MAX_TICKS = 3 * 60 * TICKS_PER_SECOND; // 3 minutes after despawn
const WEB_STAY_TICKS = 3 * 60 * TICKS_PER_SECOND;     // stuck in the web for 3 minutes
const RETRY_TICKS = 2 * TICKS_PER_SECOND;
const BUILD_RETRY_TICKS = 30 * TICKS_PER_SECOND;
const ENTER_GRACE_TICKS = 5 * TICKS_PER_SECOND;       // time allowed for the dimension change
const VISIT_TICK_INTERVAL = TICKS_PER_SECOND;
const FILLS_PER_TICK = 25;
const BUILD_TILE_SIZE = 48;   // blocks per build tile along x and z
const TILE_MARGIN = 32;       // extra loaded blocks around each tile (two chunks, covers the widest fill)

const BUILD_PROPERTY = "hollow:web0_build";   // world: { seed, built }
const VISIT_PROPERTY = "hollow:web0_visit";   // player: pending / in_web state
const TRANSFER_QUEUE_PROPERTY = "hollow:web0_transfer_queue"; // world: [{ playerId, transferAt }]
const BUILD_TICKING_AREA = "hollow_web0_build";
const ARRIVAL_TICKING_AREA = "hollow_web0_arrival";

const webBuild = { ready: false, building: false, lastAttempt: -Infinity };
const lastOverworld = new Map();  // player id -> { location, rotation }

function nowTicks() {
  return world.getAbsoluteTime();
}

function copyVector(v) {
  return { x: v.x, y: v.y, z: v.z };
}

function findPlayer(playerId) {
  return world.getAllPlayers().find((p) => p.id === playerId);
}

function randomTransferDelay() {
  const span = TRANSFER_MAX_TICKS - TRANSFER_MIN_TICKS + 1;
  return TRANSFER_MIN_TICKS + Math.floor(Math.random() * span);
}

// ---------------------------------------------------------------------------
// Build: the web is generated once per world from a stored random seed.
// ---------------------------------------------------------------------------

function readBuildState() {
  try {
    const raw = world.getDynamicProperty(BUILD_PROPERTY);
    if (typeof raw !== "string") return undefined;
    const state = JSON.parse(raw);
    return state && Number.isFinite(state.seed) ? state : undefined;
  } catch {
    return undefined;
  }
}

function writeBuildState(state) {
  world.setDynamicProperty(BUILD_PROPERTY, JSON.stringify(state));
}

// Each fill command starts at its minimum corner, so it is assigned to the build
// tile containing that corner. Each tile gets its own ticking area, plus a margin
// so fills that cross a tile edge still have their chunks loaded.
function groupFillsByTile(commands) {
  const from = WEB_BUILD_BOUNDS.from;
  const tiles = new Map();
  for (const cmd of commands) {
    const parts = cmd.split(" ");
    const x = Number(parts[1]);
    const z = Number(parts[3]);
    const tx = Math.floor((x - from.x) / BUILD_TILE_SIZE);
    const tz = Math.floor((z - from.z) / BUILD_TILE_SIZE);
    const key = `${tx},${tz}`;
    if (!tiles.has(key)) tiles.set(key, { tx, tz, commands: [] });
    tiles.get(key).commands.push(cmd);
  }
  return [...tiles.values()];
}

function tileBounds(tx, tz) {
  const b = WEB_BUILD_BOUNDS;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  return {
    from: {
      x: clamp(b.from.x + tx * BUILD_TILE_SIZE - TILE_MARGIN, b.from.x, b.to.x),
      y: b.from.y,
      z: clamp(b.from.z + tz * BUILD_TILE_SIZE - TILE_MARGIN, b.from.z, b.to.z),
    },
    to: {
      x: clamp(b.from.x + (tx + 1) * BUILD_TILE_SIZE - 1 + TILE_MARGIN, b.from.x, b.to.x),
      y: b.to.y,
      z: clamp(b.from.z + (tz + 1) * BUILD_TILE_SIZE - 1 + TILE_MARGIN, b.from.z, b.to.z),
    },
  };
}

async function buildWeb() {
  let state = readBuildState();
  if (!state) {
    state = { seed: Math.floor(Math.random() * 4294967296), built: false };
    writeBuildState(state);
  }
  if (state.built) {
    webBuild.ready = true;
    return;
  }

  const dim = world.getDimension(WEB_ID);
  const tiles = groupFillsByTile(planWebFills(state.seed));
  let failed = 0;
  let attempted = 0;

  for (const tile of tiles) {
    const areaId = `${BUILD_TICKING_AREA}_${tile.tx}_${tile.tz}`;
    try {
      world.tickingAreaManager.removeTickingArea(areaId);
    } catch {
      // No leftover area from an earlier attempt.
    }

    try {
      // Keep this tile loaded while its fill commands run.
      await world.tickingAreaManager.createTickingArea(areaId, {
        dimension: dim,
        ...tileBounds(tile.tx, tile.tz),
      });
    } catch (error) {
      console.warn(`[${MOD}] Could not load build tile ${tile.tx},${tile.tz}: ${error}`);
      failed += tile.commands.length;
      continue;
    }

    try {
      for (const cmd of tile.commands) {
        try {
          dim.runCommand(cmd);
        } catch {
          failed++;
        }
        attempted++;
        if (attempted % FILLS_PER_TICK === 0) await system.waitTicks(1);
      }
    } finally {
      try {
        world.tickingAreaManager.removeTickingArea(areaId);
      } catch {
        // Already removed.
      }
    }
  }

  // Fills are idempotent, so a partial build is safe to repeat on the next attempt.
  if (failed > 0) {
    console.warn(`[${MOD}] The web build had ${failed} failed fill commands; it will retry.`);
    return;
  }
  writeBuildState({ seed: state.seed, built: true });
  webBuild.ready = true;
  console.warn(`[${MOD}] The web was built (seed ${state.seed}).`);
}

function ensureWebBuilt() {
  if (webBuild.ready || webBuild.building) return;
  const now = nowTicks();
  if (now - webBuild.lastAttempt < BUILD_RETRY_TICKS) return;
  webBuild.lastAttempt = now;
  webBuild.building = true;
  buildWeb()
    .catch((error) => console.warn(`[${MOD}] Web build failed: ${error}`))
    .finally(() => {
      webBuild.building = false;
    });
}

// ---------------------------------------------------------------------------
// Per-player visit state (persisted on the player).
//   { phase: "pending", transferAt }
//   { phase: "in_web", arrived, enteredAt, returnAt, returnLocation, returnRotation }
// "arrived" becomes true once the player is seen inside the web dimension.
// ---------------------------------------------------------------------------

function readVisit(player) {
  try {
    const raw = player.getDynamicProperty(VISIT_PROPERTY);
    if (typeof raw !== "string") return undefined;
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function writeVisit(player, visit) {
  try {
    player.setDynamicProperty(VISIT_PROPERTY, visit ? JSON.stringify(visit) : undefined);
    return true;
  } catch (error) {
    console.warn(`[${MOD}] Could not save web visit state: ${error}`);
    return false;
  }
}

function readTransferQueue() {
  try {
    const raw = world.getDynamicProperty(TRANSFER_QUEUE_PROPERTY);
    if (typeof raw !== "string") return [];
    const queue = JSON.parse(raw);
    if (!Array.isArray(queue)) return [];
    return queue.filter((item) => item && typeof item.playerId === "string" && Number.isFinite(item.transferAt));
  } catch {
    return [];
  }
}

function writeTransferQueue(queue) {
  try {
    world.setDynamicProperty(TRANSFER_QUEUE_PROPERTY, JSON.stringify(queue));
    return true;
  } catch (error) {
    console.warn(`[${MOD}] Could not save Web-0 transfer queue: ${error}`);
    return false;
  }
}

function queueTransfer(playerId, transferAt) {
  const queue = readTransferQueue().filter((item) => item.playerId !== playerId);
  queue.push({ playerId, transferAt });
  writeTransferQueue(queue);
}

function claimQueuedTransfer(player) {
  const queue = readTransferQueue();
  const queued = queue.find((item) => item.playerId === player.id);
  if (!queued) return;

  const visit = readVisit(player);
  let claimed = Boolean(visit);
  if (!visit) claimed = writeVisit(player, { phase: "pending", transferAt: queued.transferAt });
  if (claimed) writeTransferQueue(queue.filter((item) => item.playerId !== player.id));
}

// Players already in the web, or with a visit in progress, are not new watcher
// targets. Otherwise a watcher could spawn in the web and start a second transfer.
export function canBeWatcherTarget(player) {
  try {
    if (player.dimension.id === WEB_ID) return false;
  } catch {
    return false;
  }
  return readVisit(player) === undefined;
}

// Called by main.js when a watcher reaches the end of its lifetime and is removed.
// This is deliberately not based on entityRemove, which also fires when a chunk
// unloads while the watcher is still alive.
export function onWatcherDespawned(playerId) {
  const player = findPlayer(playerId);
  const transferAt = nowTicks() + randomTransferDelay();
  // Persist first so a callback that runs while the player is between ticks,
  // logging out, or temporarily unavailable cannot lose the Web-0 handoff.
  queueTransfer(playerId, transferAt);
  if (!player) return;

  // A visit that is already scheduled or running keeps its existing timer.
  if (readVisit(player)) return;
  if (writeVisit(player, { phase: "pending", transferAt })) {
    writeTransferQueue(readTransferQueue().filter((item) => item.playerId !== playerId));
  }
}

const arrivalPending = new Set(); // player ids with a teleport in progress

// Load the arrival chunks, teleport, then release the temporary ticking area.
async function teleportIntoWeb(player, visit, now) {
  const dim = world.getDimension(WEB_ID);
  const areaId = `${ARRIVAL_TICKING_AREA}_${player.id}`;
  try {
    await world.tickingAreaManager.createTickingArea(areaId, {
      dimension: dim,
      from: { x: WEB_ARRIVAL.x - 8, y: WEB_ARRIVAL.y - 8, z: WEB_ARRIVAL.z - 8 },
      to: { x: WEB_ARRIVAL.x + 8, y: WEB_ARRIVAL.y + 8, z: WEB_ARRIVAL.z + 8 },
    });
    player.teleport(WEB_ARRIVAL, { dimension: dim });
    // Mark arrival right away. The interval tick is up to a second behind, and a
    // player who leaves in that gap must not be pulled back into the web.
    const current = readVisit(player);
    if (current && current.phase === "in_web") writeVisit(player, { ...current, arrived: true });
  } catch (error) {
    console.warn(`[${MOD}] Web teleport failed, retrying: ${error}`);
    // Only reschedule if the visit was not already advanced by another path.
    const current = readVisit(player);
    if (current && current.phase === "in_web" && !current.arrived) {
      writeVisit(player, { phase: "pending", transferAt: nowTicks() + RETRY_TICKS });
    }
  } finally {
    try {
      world.tickingAreaManager.removeTickingArea(areaId);
    } catch {
      // Already removed.
    }
    arrivalPending.delete(player.id);
  }
}

function tryTransfer(player, visit, now) {
  if (arrivalPending.has(player.id)) return;
  // Never start a second web visit for a player who is already inside the web.
  if (player.dimension.id === WEB_ID) return;
  if (!webBuild.ready) {
    ensureWebBuilt();
    return;
  }

  // Use the current Overworld position, or the last one we saw if the player
  // is currently somewhere else (for example, the Nether).
  let spot;
  if (player.dimension.id === OVERWORLD_ID) {
    spot = { location: copyVector(player.location), rotation: player.getRotation() };
  } else {
    spot = lastOverworld.get(player.id);
  }
  if (!spot) return;

  // Save the state before teleporting, so a crash mid-teleport cannot lose the return point.
  writeVisit(player, {
    phase: "in_web",
    arrived: false,
    enteredAt: now,
    returnAt: now + WEB_STAY_TICKS,
    returnLocation: spot.location,
    returnRotation: spot.rotation,
  });
  arrivalPending.add(player.id);
  teleportIntoWeb(player, visit, now);
}

function tryReturn(player, visit) {
  try {
    player.teleport(visit.returnLocation, {
      dimension: world.getDimension(OVERWORLD_ID),
      rotation: visit.returnRotation,
      checkForBlocks: true,
    });
    writeVisit(player, undefined);
  } catch (error) {
    // Keep the state and try again on the next check.
    console.warn(`[${MOD}] Return from The web 0 failed, retrying: ${error}`);
  }
}

function tickVisits() {
  ensureWebBuilt();

  const now = nowTicks();
  for (const player of world.getAllPlayers()) {
    let dimensionId;
    try {
      if (!player.isValid) continue;
      dimensionId = player.dimension.id;
    } catch {
      continue;
    }

    if (dimensionId === OVERWORLD_ID) {
      lastOverworld.set(player.id, {
        location: copyVector(player.location),
        rotation: player.getRotation(),
      });
    }

    claimQueuedTransfer(player);
    const visit = readVisit(player);
    if (!visit) continue;

    if (visit.phase === "pending") {
      if (now >= visit.transferAt) tryTransfer(player, visit, now);
    } else if (visit.phase === "in_web") {
      if (dimensionId === WEB_ID) {
        if (!visit.arrived) writeVisit(player, { ...visit, arrived: true });
        if (now >= visit.returnAt) tryReturn(player, visit);
      } else if (visit.arrived) {
        // Left the web early (death, a command, or another teleport): the visit ends.
        writeVisit(player, undefined);
      } else if (!arrivalPending.has(player.id) && now - visit.enteredAt > ENTER_GRACE_TICKS) {
        // Still waiting on an in-flight teleport is not a failure, so only retry when none is running.
        // The teleport never landed, so schedule another attempt.
        writeVisit(player, { phase: "pending", transferAt: now + RETRY_TICKS });
      }
    }
  }
}

export function initWeb0() {
  system.runInterval(tickVisits, VISIT_TICK_INTERVAL);
}
