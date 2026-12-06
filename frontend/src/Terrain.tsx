import { useLayoutEffect, useMemo, useRef } from "react";
import {
  BufferAttribute,
  Color,
  ConeGeometry,
  CylinderGeometry,
  InstancedMesh,
  Object3D,
  PlaneGeometry,
} from "three";

// Low-poly scenery: flat meadow around home, rolling hills further out, and
// pine trees scattered outside the flight area. Purely decorative: the drone's
// altitude is still measured from home (y = 0), not from this terrain.

const SIZE = 900; // meters across
const SEGMENTS = 90; // ~10 m triangles = chunky low-poly look
const FLAT_RADIUS = 70; // keep the flying area flat so altitude reads honestly
const HILL_START = 180; // hills fully grown by this distance
const TREE_COUNT = 420;
const TREE_CLEAR_RADIUS = 45; // no trees near home / the takeoff area

// Small seeded random generator: same "random" forest on every load
function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function smoothstep(edge0: number, edge1: number, x: number) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Height of the ground at (x, z). A few overlapping sine waves make cheap,
// natural-looking hills without a noise library.
export function terrainHeight(x: number, z: number): number {
  const d = Math.hypot(x, z);
  const hills =
    Math.sin(x * 0.012) * Math.cos(z * 0.01) * 14 +
    Math.sin((x + z) * 0.021) * 6 +
    Math.cos(x * 0.035 - z * 0.028) * 3;
  // Gentle ripples everywhere, real hills only away from home
  const ripple = Math.sin(x * 0.08) * Math.cos(z * 0.07) * 0.35;
  return ripple * smoothstep(20, FLAT_RADIUS, d) + Math.max(0, hills + 8) * smoothstep(FLAT_RADIUS, HILL_START, d);
}

const GRASS_LOW = new Color("#a9b98a");
const GRASS_HIGH = new Color("#7f9666");
const ROCK = new Color("#9c9a8a");

export function Terrain() {
  const geometry = useMemo(() => {
    const g = new PlaneGeometry(SIZE, SIZE, SEGMENTS, SEGMENTS);
    g.rotateX(-Math.PI / 2); // lie flat (plane starts vertical)

    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      pos.setY(i, terrainHeight(pos.getX(i), pos.getZ(i)) - 0.05); // just under the grid
    }

    // Non-indexed = every triangle has its own vertices, so each face gets one
    // flat color and normal. That is what gives the faceted low-poly look.
    const flat = g.toNonIndexed();
    const p = flat.attributes.position;
    const colors = new Float32Array(p.count * 3);
    const c = new Color();
    for (let i = 0; i < p.count; i += 3) {
      // Color each triangle by its average height
      const h = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3;
      c.copy(GRASS_LOW).lerp(GRASS_HIGH, Math.min(1, h / 12));
      if (h > 22) c.lerp(ROCK, Math.min(1, (h - 22) / 8));
      // Tiny per-face shade variation so the meadow isn't one flat sheet
      c.offsetHSL(0, 0, ((i * 7919) % 13) / 13 / 40 - 0.0125);
      for (let k = 0; k < 3; k++) colors.set([c.r, c.g, c.b], (i + k) * 3);
    }
    flat.setAttribute("color", new BufferAttribute(colors, 3));
    flat.computeVertexNormals();
    g.dispose();
    return flat;
  }, []);

  return (
    <>
      <mesh geometry={geometry} receiveShadow>
        <meshStandardMaterial vertexColors flatShading roughness={1} />
      </mesh>
      <Forest />
    </>
  );
}

function Forest() {
  const trunks = useRef<InstancedMesh>(null);
  const crowns = useRef<InstancedMesh>(null);

  // Shared geometry for every tree (instancing = one draw call for all of them)
  const trunkGeo = useMemo(() => new CylinderGeometry(0.25, 0.35, 2, 5), []);
  const crownGeo = useMemo(() => new ConeGeometry(2.2, 6, 6), []);

  useLayoutEffect(() => {
    const rand = mulberry32(42);
    const dummy = new Object3D();
    const shade = new Color();
    let placed = 0;

    // Try random spots; keep the ones outside the clear zone. Prefer clusters
    // by biasing toward a few grove centers so it reads as forest, not noise.
    const groves = Array.from({ length: 9 }, () => {
      const a = rand() * Math.PI * 2;
      const r = 90 + rand() * 280;
      return [Math.cos(a) * r, Math.sin(a) * r] as const;
    });

    while (placed < TREE_COUNT) {
      const [gx, gz] = groves[Math.floor(rand() * groves.length)];
      const spread = 25 + rand() * 45;
      const x = gx + (rand() - 0.5) * 2 * spread;
      const z = gz + (rand() - 0.5) * 2 * spread;
      if (Math.hypot(x, z) < TREE_CLEAR_RADIUS || Math.abs(x) > SIZE / 2 - 10 || Math.abs(z) > SIZE / 2 - 10) continue;

      const y = terrainHeight(x, z);
      const s = 0.7 + rand() * 0.8; // tree size variety
      const yaw = rand() * Math.PI * 2;

      dummy.position.set(x, y + 1 * s, z);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.setScalar(s);
      dummy.updateMatrix();
      trunks.current?.setMatrixAt(placed, dummy.matrix);

      dummy.position.set(x, y + (2 + 3) * s, z); // cone sits on top of the trunk
      dummy.updateMatrix();
      crowns.current?.setMatrixAt(placed, dummy.matrix);
      shade.set("#4f6b45").offsetHSL((rand() - 0.5) * 0.03, 0, (rand() - 0.5) * 0.08);
      crowns.current?.setColorAt(placed, shade);
      placed++;
    }
    for (const m of [trunks.current, crowns.current]) {
      if (!m) continue;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }, []);

  return (
    <>
      <instancedMesh ref={trunks} args={[trunkGeo, undefined, TREE_COUNT]}>
        <meshStandardMaterial color="#6b5440" flatShading roughness={1} />
      </instancedMesh>
      <instancedMesh ref={crowns} args={[crownGeo, undefined, TREE_COUNT]}>
        <meshStandardMaterial flatShading roughness={1} />
      </instancedMesh>
    </>
  );
}
