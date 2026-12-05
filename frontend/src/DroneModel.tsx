import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import type { Group } from "three";

// A simple quadcopter in "+" layout (matches SITL's --model +), built from primitives.
// Forward is -z. The front arm is orange so heading is readable from any angle.

const ARM = 0.32; // meters from center to motor
const COLORS = {
  body: "#24313d",
  arm: "#3b4a57",
  front: "#e2571e",
  prop: "#c7d0d6",
};

interface Props {
  armed: boolean;
}

export function DroneModel({ armed }: Props) {
  const props = useRef<Group[]>([]);

  // Spin the propellers when armed. Alternate directions like a real quad.
  useFrame((_, dt) => {
    if (!armed) return;
    props.current.forEach((p, i) => {
      if (p) p.rotation.y += (i % 2 === 0 ? 1 : -1) * dt * 40;
    });
  });

  // Motor positions: front, right, back, left
  const motors: { pos: [number, number, number]; front: boolean }[] = [
    { pos: [0, 0, -ARM], front: true },
    { pos: [ARM, 0, 0], front: false },
    { pos: [0, 0, ARM], front: false },
    { pos: [-ARM, 0, 0], front: false },
  ];

  return (
    <group>
      {/* Body */}
      <mesh castShadow>
        <boxGeometry args={[0.16, 0.06, 0.2]} />
        <meshStandardMaterial color={COLORS.body} roughness={0.6} />
      </mesh>

      {motors.map(({ pos, front }, i) => (
        <group key={i}>
          {/* Arm from center to motor: a thin box rotated to point at the motor */}
          <mesh position={[pos[0] / 2, 0, pos[2] / 2]} rotation={[0, pos[0] === 0 ? 0 : Math.PI / 2, 0]}>
            <boxGeometry args={[0.025, 0.02, ARM]} />
            <meshStandardMaterial color={front ? COLORS.front : COLORS.arm} />
          </mesh>
          {/* Motor */}
          <mesh position={[pos[0], 0.025, pos[2]]}>
            <cylinderGeometry args={[0.025, 0.025, 0.04, 16]} />
            <meshStandardMaterial color={front ? COLORS.front : COLORS.body} />
          </mesh>
          {/* Propeller (a flat disc reads better than blades at this size) */}
          <group
            position={[pos[0], 0.05, pos[2]]}
            ref={(el) => {
              if (el) props.current[i] = el;
            }}
          >
            <mesh>
              <boxGeometry args={[0.24, 0.004, 0.022]} />
              <meshStandardMaterial color={COLORS.prop} transparent opacity={armed ? 0.55 : 0.95} />
            </mesh>
          </group>
        </group>
      ))}
    </group>
  );
}
