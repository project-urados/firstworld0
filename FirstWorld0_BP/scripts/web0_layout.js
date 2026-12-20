// Pure layout math for "The web 0".
// No @minecraft imports here so the geometry can be unit-tested in Node.
//
// The web is a grid of "nodes" (square End Stone platforms, some with Sculk
// patches) joined by "bridges" (3-block-wide walkways). Every bridge is
// axis-aligned, so bridges never cross each other, and neighbouring surfaces
// differ by at most one block so players can walk the whole web without
// jumping gaps.

export const WEB_ID = "hollow:the_web_0";
export const END_STONE = "minecraft:end_stone";
export const SCULK = "minecraft:sculk";

export const WEB_GRID_RADIUS = 3;      // 7 x 7 node grid
export const WEB_SPACING = 20;         // blocks between node centres
export const WEB_BASE_Y = 64;          // top surface of the origin node
export const WEB_MIN_Y = 60;           // nodes never drift outside this band
export const WEB_MAX_Y = 68;
export const WEB_ARRIVAL = { x: 0.5, y: WEB_BASE_Y + 1, z: 0.5 };
export const WEB_BUILD_BOUNDS = {
  from: { x: -72, y: 48, z: -72 },
  to: { x: 72, y: 84, z: 72 },
};

const EXTRA_EDGE_CHANCE = 0.3;   // chance of a non-tree bridge between neighbours
const HUB_CHANCE = 0.12;         // chance of a large hub node
const SCULK_RIM_CHANCE = 0.5;    // chance a node has a Sculk border
const SCULK_BRIDGE_CHANCE = 0.4; // chance a bridge segment is walked on Sculk
const NODE_CENTRE = 0;

// Small, fast, seedable PRNG (mulberry32). The same seed always gives the same web.
export function createRandom(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function nodeKey(i, j) {
  return `${i},${j}`;
}

function edgeKey(a, b) {
  const ka = nodeKey(a.i, a.j);
  const kb = nodeKey(b.i, b.j);
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
}

function nextY(fromY, rng) {
  const dy = [-1, 0, 0, 1][Math.floor(rng() * 4)];
  const y = fromY + dy;
  return y < WEB_MIN_Y || y > WEB_MAX_Y ? fromY : y;
}

// Build a bridge between two grid-neighbour nodes. The bridge is split into two
// segments so that a 1-block height change between the nodes becomes a 1-block step.
function bridgeFor(a, b, rng) {
  const horizontal = a.j === b.j; // same row: the bridge runs along x
  const aFirst = horizontal ? a.i < b.i : a.j < b.j;
  const L = aFirst ? a : b;
  const R = aFirst ? b : a;
  const start = horizontal ? L.x + L.r + 1 : L.z + L.r + 1;
  const end = horizontal ? R.x - R.r - 1 : R.z - R.r - 1;
  if (end - start < 3) return null;
  const lane = horizontal ? L.z : L.x;
  const mid = Math.floor((start + end) / 2);
  const segments = [
    { from: start, to: mid, top: L.y },
    { from: mid + 1, to: end, top: R.y },
  ].map((s) => ({
    ...s,
    topMaterial: rng() < SCULK_BRIDGE_CHANCE ? SCULK : END_STONE,
  }));
  return { horizontal, lane, segments };
}

/**
 * Plan the web: nodes, edges, and per-node / per-bridge materials.
 * Deterministic for a given seed.
 */
export function planWebLayout(seed) {
  const rng = createRandom(seed);
  const R = WEB_GRID_RADIUS;
  const S = WEB_SPACING;
  const grid = new Map();

  for (let i = -R; i <= R; i++) {
    for (let j = -R; j <= R; j++) {
      const origin = i === NODE_CENTRE && j === NODE_CENTRE;
      const hub = !origin && rng() < HUB_CHANCE;
      const r = origin ? 3 : hub ? 5 : 2 + Math.floor(rng() * 3); // 2..4 (hubs: 5)
      grid.set(nodeKey(i, j), {
        i,
        j,
        x: i * S,
        z: j * S,
        r,
        hub,
        origin,
        y: WEB_BASE_Y,
        rim: false,
        patches: [],
      });
    }
  }

  // Random spanning tree (randomised Prim) so every node is reachable from the origin.
  const origin = grid.get(nodeKey(NODE_CENTRE, NODE_CENTRE));
  const visited = new Set([nodeKey(origin.i, origin.j)]);
  const frontier = [];
  const expand = (node) => {
    for (const [di, dj] of DIRS) {
      const nb = grid.get(nodeKey(node.i + di, node.j + dj));
      if (nb && !visited.has(nodeKey(nb.i, nb.j))) frontier.push([node, nb]);
    }
  };
  const edges = [];
  expand(origin);
  while (frontier.length > 0) {
    const idx = Math.floor(rng() * frontier.length);
    const [from, to] = frontier[idx];
    frontier[idx] = frontier[frontier.length - 1];
    frontier.pop();
    const k = nodeKey(to.i, to.j);
    if (visited.has(k)) continue;
    to.y = nextY(from.y, rng);
    visited.add(k);
    edges.push({ a: from, b: to });
    expand(to);
  }

  // Extra bridges between neighbours give the web loops. Only added when the
  // two nodes are within one block of each other in height, so they stay walkable.
  const treeKeys = new Set(edges.map(({ a, b }) => edgeKey(a, b)));
  for (let i = -R; i <= R; i++) {
    for (let j = -R; j <= R; j++) {
      const a = grid.get(nodeKey(i, j));
      for (const [di, dj] of [
        [1, 0],
        [0, 1],
      ]) {
        const b = grid.get(nodeKey(i + di, j + dj));
        if (!b || treeKeys.has(edgeKey(a, b))) continue;
        if (Math.abs(a.y - b.y) > 1) continue;
        if (rng() < EXTRA_EDGE_CHANCE) edges.push({ a, b });
      }
    }
  }

  // Node decoration (the origin stays clean so the spawn area is plain End Stone).
  for (const n of grid.values()) {
    if (n.origin) continue;
    n.rim = rng() < SCULK_RIM_CHANCE;
    const patchCount = 1 + Math.floor(rng() * 3);
    for (let p = 0; p < patchCount; p++) {
      const w = 1 + Math.floor(rng() * n.r); // 1..r
      const d = 1 + Math.floor(rng() * n.r);
      const x1 = n.x - n.r + Math.floor(rng() * (2 * n.r + 1 - w));
      const z1 = n.z - n.r + Math.floor(rng() * (2 * n.r + 1 - d));
      n.patches.push({ x1, z1, x2: x1 + w - 1, z2: z1 + d - 1 });
    }
  }

  const bridges = edges.map(({ a, b }) => bridgeFor(a, b, rng)).filter(Boolean);

  return { nodes: [...grid.values()], bridges };
}

function fillCommand(x1, y1, z1, x2, y2, z2, block) {
  return `fill ${x1} ${y1} ${z1} ${x2} ${y2} ${z2} ${block}`;
}

/** Convert a layout into `fill` commands. Each command is one box, which keeps the build fast. */
export function layoutToFills(layout) {
  const cmds = [];
  const fill = (x1, y1, z1, x2, y2, z2, block) =>
    cmds.push(fillCommand(x1, y1, z1, x2, y2, z2, block));

  for (const n of layout.nodes) {
    // Two-block-thick platform. Its top surface is at n.y.
    fill(n.x - n.r, n.y - 1, n.z - n.r, n.x + n.r, n.y, n.z + n.r, END_STONE);
    if (n.hub) {
      // Hubs hang a smaller slab underneath for a heavier, floating look.
      fill(n.x - n.r + 1, n.y - 3, n.z - n.r + 1, n.x + n.r - 1, n.y - 2, n.z + n.r - 1, END_STONE);
    }
    if (n.rim) {
      fill(n.x - n.r, n.y, n.z - n.r, n.x + n.r, n.y, n.z - n.r, SCULK);
      fill(n.x - n.r, n.y, n.z + n.r, n.x + n.r, n.y, n.z + n.r, SCULK);
      fill(n.x - n.r, n.y, n.z - n.r, n.x - n.r, n.y, n.z + n.r, SCULK);
      fill(n.x + n.r, n.y, n.z - n.r, n.x + n.r, n.y, n.z + n.r, SCULK);
    }
    for (const p of n.patches) fill(p.x1, n.y, p.z1, p.x2, n.y, p.z2, SCULK);
  }

  for (const br of layout.bridges) {
    for (const s of br.segments) {
      const [x1, x2, z1, z2] = br.horizontal
        ? [s.from, s.to, br.lane - 1, br.lane + 1]
        : [br.lane - 1, br.lane + 1, s.from, s.to];
      // Two layers: End Stone underneath, walking surface on top (End Stone or Sculk).
      fill(x1, s.top - 1, z1, x2, s.top - 1, z2, END_STONE);
      fill(x1, s.top, z1, x2, s.top, z2, s.topMaterial);
    }
  }

  return cmds;
}

/** Full build plan for a seed, as an ordered list of `fill` commands. */
export function planWebFills(seed) {
  return layoutToFills(planWebLayout(seed));
}
