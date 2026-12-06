import { Grid, Line, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { Euler, Group, Quaternion, Vector3 } from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import { DroneModel } from "./DroneModel";
import { Terrain } from "./Terrain";
import { toLocal, toScene, type LatLon, type Vec3 } from "./geo";
import type { TelemetryFrame } from "./types";

export type CameraMode = "follow" | "free" | "top";

// The real drone is ~0.6 m wide; at 20 m+ it would be a speck.
// We draw it larger and say so in the UI.
export const MODEL_SCALE = 5;

const DEG = Math.PI / 180;
const TRAIL_COLOR = "#e2571e";
const PLUMB_EVERY = 12; // draw a drop line to the ground every N trail points

interface Props {
  frame: TelemetryFrame | null;
  home: LatLon | null;
  track: Vec3[];
  cameraMode: CameraMode;
  resetToken: number; // bump to reset the camera
  picking?: boolean; // when true, clicking the ground calls onPick
  onPick?: (east: number, north: number) => void;
  destination?: Vec3 | null; // where a fly-to command is heading
}

export function FlightScene(props: Props) {
  return (
    <Canvas
      camera={{ position: [16, 12, 16], fov: 45, near: 0.1, far: 5000 }}
      dpr={[1, 2]}
    >
      <color attach="background" args={["#d6e3ea"]} />
      <fog attach="fog" args={["#d6e3ea", 160, 520]} />
      <hemisphereLight args={["#ffffff", "#9aa58c", 1.1]} />
      <directionalLight position={[40, 80, 20]} intensity={1.4} />
      <World {...props} />
    </Canvas>
  );
}

function World({ frame, home, track, cameraMode, resetToken, picking, onPick, destination }: Props) {
  const drone = useRef<Group>(null);
  const controls = useRef<OrbitControlsImpl>(null);
  const { camera } = useThree();

  // Where the drone should be, updated at 10 Hz from telemetry.
  // Stored in refs so new frames don't re-render the 3D scene.
  const targetPos = useRef(new Vector3());
  const targetQuat = useRef(new Quaternion());
  const placed = useRef(false);

  useEffect(() => {
    if (!frame?.connected || !home || frame.lat === null || frame.lon === null) return;
    const { east, north } = toLocal(home, frame.lat, frame.lon);
    targetPos.current.set(...toScene(east, north, Math.max(0, frame.alt_rel_m ?? 0)));

    // Euler order YXZ = yaw, then pitch, then roll (aircraft convention).
    // Signs convert from aviation (yaw clockwise from north, right-wing-down roll)
    // into three.js's right-handed, counterclockwise rotations.
    targetQuat.current.setFromEuler(
      new Euler(
        (frame.pitch_deg ?? 0) * DEG,
        -(frame.yaw_deg ?? 0) * DEG,
        -(frame.roll_deg ?? 0) * DEG,
        "YXZ",
      ),
    );
  }, [frame, home]);

  // Runs every rendered frame (~60 fps). Glide toward the latest telemetry pose
  // so 10 Hz updates look smooth instead of jumpy.
  const delta = useMemo(() => new Vector3(), []);
  useFrame((_, dt) => {
    const d = drone.current;
    const c = controls.current;
    if (!d || !c) return;

    if (!placed.current && targetPos.current.lengthSq() > 0) {
      d.position.copy(targetPos.current); // first fix: jump, don't glide from origin
      placed.current = true;
    }
    const k = 1 - Math.exp(-dt * 12); // frame-rate independent smoothing
    delta.copy(d.position);
    d.position.lerp(targetPos.current, k);
    d.quaternion.slerp(targetQuat.current, k);

    if (cameraMode === "follow" || cameraMode === "top") {
      // Move the orbit target AND the camera by how far the drone moved,
      // so the user's chosen angle and zoom are preserved while following.
      delta.subVectors(d.position, c.target);
      c.target.add(delta);
      camera.position.add(delta);
      c.update();
    }
  });

  // Snap the camera when the mode changes or "Reset view" is pressed
  useEffect(() => {
    const c = controls.current;
    const d = drone.current;
    if (!c) return;
    const focus = d ? d.position.clone() : new Vector3();
    if (cameraMode === "free") focus.set(0, 0, 0); // free mode centers on home
    c.target.copy(focus);
    if (cameraMode === "top") {
      camera.position.set(focus.x, focus.y + 70, focus.z + 0.01);
    } else {
      camera.position.set(focus.x + 16, focus.y + 12, focus.z + 16);
    }
    c.update();
  }, [cameraMode, resetToken, camera]);

  // Vertical drop lines from the trail to the ground, like survey plumb lines.
  // They make height readable at any camera angle.
  const plumbs = useMemo(() => {
    const segs: Vec3[] = [];
    for (let i = 0; i < track.length; i += PLUMB_EVERY) {
      const [x, y, z] = track[i];
      if (y > 0.5) segs.push([x, y, z], [x, 0, z]);
    }
    return segs;
  }, [track]);

  const groundShadow = useRef<Group>(null);
  useFrame(() => {
    // Keep a flat marker directly under the drone
    if (groundShadow.current && drone.current) {
      groundShadow.current.position.set(drone.current.position.x, 0.02, drone.current.position.z);
    }
  });

  return (
    <>
      <OrbitControls
        ref={controls}
        makeDefault
        enableDamping
        maxPolarAngle={Math.PI / 2 - 0.02} // don't let the camera go underground
        minDistance={3}
        maxDistance={800}
        enableRotate={cameraMode !== "top"}
      />

      <Terrain />

      {/* Invisible ground plane that catches clicks for "fly to a point".
          Height 0 = home altitude, which is what the flying area is built at. */}
      {picking && (
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.05, 0]}
          onClick={(e) => {
            // r3f reports how far the pointer moved; ignore drags (orbiting the camera)
            if (e.delta > 4) return;
            e.stopPropagation();
            // scene x = east, scene z = -north
            onPick?.(e.point.x, -e.point.z);
          }}
        >
          <planeGeometry args={[2000, 2000]} />
          <meshBasicMaterial visible={false} />
        </mesh>
      )}

      {/* Destination marker: a ring on the ground and a line up to the target height */}
      {destination && (
        <group position={[destination[0], 0, destination[2]]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, 0]}>
            <ringGeometry args={[1.4, 1.9, 40]} />
            <meshBasicMaterial color="#24313d" />
          </mesh>
          <Line points={[[0, 0, 0], [0, destination[1], 0]]} color="#24313d" lineWidth={1.5} dashed dashSize={1} gapSize={0.8} />
        </group>
      )}

      {/* Faint 1 m / 10 m grid over the flat meadow, for judging distance */}
      <Grid
        infiniteGrid
        cellSize={1}
        sectionSize={10}
        cellColor="#93a37c"
        sectionColor="#6f8460"
        cellThickness={0.5}
        sectionThickness={0.8}
        fadeDistance={90}
        fadeStrength={2}
      />

      {/* Home pad */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
        <ringGeometry args={[1.6, 2, 48]} />
        <meshBasicMaterial color="#24313d" />
      </mesh>

      {/* North arrow at home, so orientation is never ambiguous */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, -4]}>
        <circleGeometry args={[0.7, 3, Math.PI / 2]} />
        <meshBasicMaterial color="#24313d" />
      </mesh>

      {track.length > 1 && <Line points={track} color={TRAIL_COLOR} lineWidth={2.5} />}
      {plumbs.length > 1 && (
        <Line points={plumbs} segments color={TRAIL_COLOR} lineWidth={1} transparent opacity={0.35} />
      )}

      <group ref={groundShadow}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <circleGeometry args={[0.35 * MODEL_SCALE, 32]} />
          <meshBasicMaterial color="#24313d" transparent opacity={0.15} />
        </mesh>
      </group>

      <group ref={drone} scale={MODEL_SCALE}>
        <DroneModel armed={Boolean(frame?.connected && frame.armed)} />
      </group>
    </>
  );
}
