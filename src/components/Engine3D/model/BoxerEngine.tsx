import { useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { RoundedBox } from "@react-three/drei";
import * as THREE from "three";
import { Telemetry } from "../../../types";
import { PartGroup, PartMaterial } from "./context";

/*
 * ============================================================
 * FLAT-FOUR (BOXER) AERO PISTON ENGINE
 * ------------------------------------------------------------
 * Layout follows the typical 4-stroke UAV engine (e.g. Rotax 912
 * class): horizontally opposed cylinders, crankshaft along X,
 * reduction gearbox + propeller at the front (-X), generator and
 * ignition at the rear (+X), throttle bodies and injectors on top,
 * exhaust collector and oil sump below.
 * Units are arbitrary scene units (~1 = 10 cm).
 * ============================================================
 */

type Props = { telemetry: Telemetry };

// Cylinder positions: right bank (+Z) and left bank (-Z), staggered along X.
export const CYLINDERS = [
  { id: 1, x: -0.9, side: 1, phase: 0 },
  { id: 2, x: -0.55, side: -1, phase: Math.PI },
  { id: 3, x: 0.75, side: 1, phase: Math.PI },
  { id: 4, x: 1.1, side: -1, phase: 0 }
];

const BARREL_IN = 0.78; // |z| where the barrel meets the crankcase
const BARREL_OUT = 1.75; // |z| where the head starts
const HEAD_Z = 2.0;
const CRANK_R = 0.22;
const ROD_L = 0.85;

/* ---------------- small helpers ---------------- */

function Tube({
  points,
  radius,
  part,
  color,
  metalness = 0.6,
  roughness = 0.35,
  glow = 0,
  glowColor
}: {
  points: [number, number, number][];
  radius: number;
  part: Parameters<typeof PartMaterial>[0]["part"];
  color: string;
  metalness?: number;
  roughness?: number;
  glow?: number;
  glowColor?: string;
}) {
  const geometry = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    return new THREE.TubeGeometry(curve, 40, radius, 10, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(points), radius]);
  return (
    <mesh geometry={geometry}>
      <PartMaterial part={part} color={color} metalness={metalness} roughness={roughness} glow={glow} glowColor={glowColor} />
    </mesh>
  );
}

/* ---------------- crankcase ---------------- */

function Crankcase() {
  return (
    <PartGroup part="crankcase">
      <RoundedBox args={[3.3, 1.45, 1.55]} radius={0.28} smoothness={4} position={[0.1, 0, 0]}>
        <PartMaterial part="crankcase" color="#aab3ba" metalness={0.65} roughness={0.35} />
      </RoundedBox>
      {/* case split line */}
      <mesh position={[0.1, 0, 0]}>
        <boxGeometry args={[3.32, 1.2, 0.03]} />
        <PartMaterial part="crankcase" color="#7c858c" metalness={0.5} roughness={0.5} />
      </mesh>
      {/* ribs */}
      {[-1.1, -0.35, 0.4, 1.15].map((x) => (
        <mesh key={x} position={[x, -0.55, 0]}>
          <boxGeometry args={[0.08, 0.35, 1.5]} />
          <PartMaterial part="crankcase" color="#9aa3aa" />
        </mesh>
      ))}
      {/* starter motor */}
      <mesh position={[1.35, -0.55, 0.95]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.2, 0.2, 0.7, 20]} />
        <PartMaterial part="crankcase" color="#3b4248" />
      </mesh>
    </PartGroup>
  );
}

/* ---------------- oil system ---------------- */

function OilSystem() {
  return (
    <PartGroup part="oilSystem">
      {/* sump pan */}
      <RoundedBox args={[2.2, 0.35, 1.05]} radius={0.1} position={[0.25, -0.88, 0]}>
        <PartMaterial part="oilSystem" color="#8f989f" />
      </RoundedBox>
      {/* oil pump housing at the rear */}
      <mesh position={[1.85, -0.35, -0.35]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.2, 0.2, 0.25, 20]} />
        <PartMaterial part="oilSystem" color="#5a6168" />
      </mesh>
      {/* oil filter canister */}
      <mesh position={[2.05, -0.55, 0.45]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.18, 0.18, 0.45, 24]} />
        <PartMaterial part="oilSystem" color="#c2412d" metalness={0.4} roughness={0.45} />
      </mesh>
      {/* oil cooler (small radiator, front-bottom) */}
      <group position={[-1.75, -0.95, 0]}>
        <mesh>
          <boxGeometry args={[0.12, 0.42, 0.9]} />
          <PartMaterial part="oilSystem" color="#2f363c" />
        </mesh>
        {Array.from({ length: 8 }, (_, i) => (
          <mesh key={i} position={[-0.07, 0, -0.38 + i * 0.11]}>
            <boxGeometry args={[0.02, 0.4, 0.02]} />
            <PartMaterial part="oilSystem" color="#8b949b" />
          </mesh>
        ))}
      </group>
      <Tube part="oilSystem" radius={0.035} color="#4a2c22" points={[[1.85, -0.35, -0.5], [1.4, -1.25, -0.6], [-0.6, -1.3, -0.5], [-1.7, -1.0, -0.3]]} />
      <Tube part="oilSystem" radius={0.035} color="#4a2c22" points={[[-1.7, -0.9, 0.35], [-1.2, -1.2, 0.6], [1.0, -1.15, 0.55], [2.0, -0.55, 0.45]]} />
    </PartGroup>
  );
}

/* ---------------- cylinders, heads, pistons ---------------- */

function CylinderUnit({ x, side, cht }: { x: number; side: number; cht: number }) {
  const midZ = side * (BARREL_IN + BARREL_OUT) / 2;
  const len = BARREL_OUT - BARREL_IN;
  const fins = Array.from({ length: 9 }, (_, i) => side * (BARREL_IN + 0.08 + i * (len - 0.16) / 8));
  const heat = THREE.MathUtils.clamp((cht - 70) / 80, 0, 1);

  return (
    <group>
      <PartGroup part="cylinders">
        <mesh position={[x, 0, midZ]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.42, 0.42, len, 32, 1, true]} />
          <PartMaterial part="cylinders" color="#7b848c" metalness={0.7} roughness={0.32} />
        </mesh>
        {fins.map((z, i) => (
          <mesh key={i} position={[x, 0, z]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.58, 0.58, 0.035, 32]} />
            <PartMaterial part="cylinders" color="#9199a0" metalness={0.65} roughness={0.38} />
          </mesh>
        ))}
      </PartGroup>

      <PartGroup part="cylinderHeads">
        <RoundedBox args={[0.98, 0.98, 0.5]} radius={0.1} position={[x, 0, side * HEAD_Z]}>
          <PartMaterial part="cylinderHeads" color="#c7ccd0" metalness={0.6} roughness={0.3} glow={heat * 0.25} glowColor="#ff4a1a" />
        </RoundedBox>
        {/* valve / rocker cover */}
        <RoundedBox args={[0.8, 0.3, 0.36]} radius={0.06} position={[x, 0.45, side * (HEAD_Z + 0.05)]}>
          <PartMaterial part="cylinderHeads" color="#262a2e" metalness={0.4} roughness={0.5} />
        </RoundedBox>
        {/* coolant jacket fitting */}
        <mesh position={[x, 0.3, side * (HEAD_Z + 0.3)]} rotation={[Math.PI / 2, 0, 0]}>
          <cylinderGeometry args={[0.06, 0.06, 0.18, 12]} />
          <PartMaterial part="cylinderHeads" color="#8b949b" />
        </mesh>
      </PartGroup>

      <PartGroup part="ignition">
        {/* dual spark plugs (top + bottom) with leads */}
        {[0.25, -0.25].map((dy) => (
          <mesh key={dy} position={[x + 0.25, dy, side * (HEAD_Z + 0.3)]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.045, 0.045, 0.22, 10]} />
            <PartMaterial part="ignition" color="#f1f3f4" metalness={0.2} roughness={0.3} />
          </mesh>
        ))}
      </PartGroup>
    </group>
  );
}

function PistonsAndCrank({ telemetry }: { telemetry: Telemetry }) {
  const angle = useRef(0);
  const crankRef = useRef<THREE.Group>(null);
  const pistonRefs = useRef<(THREE.Group | null)[]>([]);
  const rodRefs = useRef<(THREE.Mesh | null)[]>([]);
  const rpmRef = useRef(0);
  rpmRef.current = telemetry.rpm;

  useFrame((_, delta) => {
    // Visual crank speed is slowed down 20x so the motion stays readable.
    const rpm = Math.max(0, rpmRef.current);
    angle.current += ((rpm / 20) * Math.PI * 2 * Math.min(delta, 0.05)) / 60;
    const a = angle.current;
    if (crankRef.current) crankRef.current.rotation.x = a;

    CYLINDERS.forEach((c, i) => {
      const th = a + c.phase;
      // Same convention as the rotating throw: rotation.x = th applied to (0, 0, side*R)
      const pinY = -c.side * CRANK_R * Math.sin(th);
      const pinZ = c.side * CRANK_R * Math.cos(th);
      // piston moves along Z on its bank
      const along = Math.sqrt(Math.max(0, ROD_L * ROD_L - pinY * pinY));
      const pistonZ = pinZ + c.side * along + c.side * 0.35;
      const piston = pistonRefs.current[i];
      if (piston) piston.position.set(c.x, 0, pistonZ);
      const rod = rodRefs.current[i];
      if (rod) {
        const p0 = new THREE.Vector3(c.x, pinY, pinZ);
        const p1 = new THREE.Vector3(c.x, 0, pistonZ - c.side * 0.12);
        const mid = p0.clone().add(p1).multiplyScalar(0.5);
        const dir = p1.clone().sub(p0);
        rod.position.copy(mid);
        rod.scale.set(1, dir.length(), 1);
        rod.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
      }
    });
  });

  return (
    <group>
      <PartGroup part="crankshaft">
        <group ref={crankRef}>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.11, 0.11, 3.4, 16]} />
            <PartMaterial part="crankshaft" color="#59636b" metalness={0.9} roughness={0.25} />
          </mesh>
          {CYLINDERS.map((c) => (
            <group key={c.id} position={[c.x, 0, 0]} rotation={[c.phase, 0, 0]}>
              <mesh position={[0, 0, c.side * CRANK_R * 0.5]}>
                <boxGeometry args={[0.08, 0.32, CRANK_R + 0.2]} />
                <PartMaterial part="crankshaft" color="#4c555c" metalness={0.85} />
              </mesh>
            </group>
          ))}
        </group>
      </PartGroup>

      <PartGroup part="pistons">
        {CYLINDERS.map((c, i) => (
          <group key={c.id}>
            <group ref={(el) => (pistonRefs.current[i] = el)}>
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.36, 0.36, 0.3, 24]} />
                <PartMaterial part="pistons" color="#d0d4d7" metalness={0.8} roughness={0.25} />
              </mesh>
            </group>
            <mesh ref={(el) => (rodRefs.current[i] = el)}>
              <cylinderGeometry args={[0.05, 0.05, 1, 10]} />
              <PartMaterial part="pistons" color="#868f96" metalness={0.85} />
            </mesh>
          </group>
        ))}
      </PartGroup>
    </group>
  );
}

/* ---------------- gearbox + propeller ---------------- */

function GearboxAndPropeller({ telemetry }: { telemetry: Telemetry }) {
  const propRef = useRef<THREE.Group>(null);
  const discRef = useRef<THREE.MeshBasicMaterial>(null);
  const rpmRef = useRef(0);
  rpmRef.current = telemetry.rpm;

  useFrame((_, delta) => {
    const propRpm = Math.max(0, rpmRef.current) / 2.43; // reduction ratio
    if (propRef.current) propRef.current.rotation.x += ((propRpm / 12) * Math.PI * 2 * Math.min(delta, 0.05)) / 60;
    if (discRef.current) discRef.current.opacity = THREE.MathUtils.clamp((propRpm - 300) / 1500, 0, 0.07);
  });

  const blades = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];

  return (
    <group>
      <PartGroup part="gearbox">
        <mesh position={[-1.85, 0.2, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.55, 0.68, 0.6, 32]} />
          <PartMaterial part="gearbox" color="#3d444a" metalness={0.7} roughness={0.35} />
        </mesh>
        <mesh position={[-2.25, 0.25, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.18, 0.18, 0.35, 20]} />
          <PartMaterial part="gearbox" color="#6b747b" metalness={0.85} />
        </mesh>
      </PartGroup>

      <PartGroup part="propeller">
        <group ref={propRef} position={[-2.5, 0.25, 0]}>
          {/* spinner */}
          <mesh position={[-0.25, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <coneGeometry args={[0.32, 0.6, 32]} />
            <PartMaterial part="propeller" color="#f2f2ee" metalness={0.3} roughness={0.3} />
          </mesh>
          <mesh rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.32, 0.32, 0.15, 32]} />
            <PartMaterial part="propeller" color="#d9dcdc" metalness={0.5} roughness={0.3} />
          </mesh>
          {blades.map((b) => (
            <group key={b} rotation={[b, 0, 0]}>
              {[0.6, 1.25, 1.9].map((y, i) => (
                <mesh key={y} position={[0, y, 0]} rotation={[0.25 + i * 0.12, 0, 0]}>
                  <boxGeometry args={[0.06, 0.68, 0.34 - i * 0.08]} />
                  <PartMaterial part="propeller" color="#22262a" metalness={0.3} roughness={0.55} />
                </mesh>
              ))}
            </group>
          ))}
          <mesh rotation={[0, Math.PI / 2, 0]}>
            <circleGeometry args={[2.25, 48]} />
            <meshBasicMaterial ref={discRef} color="#7d8a93" transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} />
          </mesh>
        </group>
      </PartGroup>
    </group>
  );
}

/* ---------------- rear accessories ---------------- */

function RearAccessories({ telemetry }: { telemetry: Telemetry }) {
  const charging = telemetry.alternatorCurrent > 3;
  return (
    <group>
      <PartGroup part="alternator">
        <mesh position={[2.0, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.62, 0.62, 0.3, 36]} />
          <PartMaterial part="alternator" color="#5d666d" metalness={0.7} roughness={0.35} glow={charging ? 0.06 : 0} glowColor="#22c55e" />
        </mesh>
        <mesh position={[2.18, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.32, 0.32, 0.08, 24]} />
          <PartMaterial part="alternator" color="#2d3338" />
        </mesh>
      </PartGroup>

      <PartGroup part="ignition">
        {[-0.38, 0.38].map((z) => (
          <RoundedBox key={z} args={[0.34, 0.26, 0.3]} radius={0.04} position={[2.35, 0.62, z]}>
            <PartMaterial part="ignition" color="#1e2226" metalness={0.3} roughness={0.6} />
          </RoundedBox>
        ))}
      </PartGroup>

      <PartGroup part="mounts">
        {/* mount ring + 4 arms with rubber bushings */}
        <mesh position={[2.85, 0.1, 0]} rotation={[0, Math.PI / 2, 0]}>
          <torusGeometry args={[0.95, 0.045, 10, 48]} />
          <PartMaterial part="mounts" color="#2f6f3e" metalness={0.5} roughness={0.45} />
        </mesh>
        {[
          [0.6, 0.6],
          [0.6, -0.6],
          [-0.55, 0.6],
          [-0.55, -0.6]
        ].map(([y, z], i) => (
          <group key={i}>
            <Tube part="mounts" radius={0.035} color="#2f6f3e" points={[[1.6, y * 0.8, z * 0.9], [2.3, y * 0.95, z * 1.0], [2.85, y * 1.05, z * 1.05]]} />
            <mesh position={[1.6, y * 0.8, z * 0.9]}>
              <sphereGeometry args={[0.09, 14, 14]} />
              <PartMaterial part="mounts" color="#151719" roughness={0.9} metalness={0} />
            </mesh>
          </group>
        ))}
      </PartGroup>
    </group>
  );
}

/* ---------------- intake, fuel, cooling ---------------- */

function IntakeFuelCooling({ telemetry }: { telemetry: Telemetry }) {
  const fuelGlow = THREE.MathUtils.clamp(telemetry.fuelFlow / 30, 0, 1) * 0.15;
  return (
    <group>
      <PartGroup part="intake">
        {/* throttle bodies + airbox balance tube */}
        {[1, -1].map((side) => (
          <group key={side}>
            <mesh position={[0.1, 1.05, side * 1.05]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.2, 0.2, 0.42, 20]} />
              <PartMaterial part="intake" color="#b9bec2" metalness={0.75} roughness={0.25} />
            </mesh>
            {CYLINDERS.filter((c) => c.side === side).map((c) => (
              <Tube
                key={c.id}
                part="intake"
                radius={0.075}
                color="#a3abb1"
                points={[[0.1, 1.05, side * 1.2], [c.x * 0.6, 0.95, side * 1.55], [c.x, 0.55, side * 1.85]]}
              />
            ))}
          </group>
        ))}
        <Tube part="intake" radius={0.06} color="#30363b" points={[[0.1, 1.1, -0.85], [0.1, 1.35, 0], [0.1, 1.1, 0.85]]} />
        <RoundedBox args={[0.7, 0.3, 0.55]} radius={0.08} position={[0.1, 1.45, 0]}>
          <PartMaterial part="intake" color="#2a2f34" metalness={0.3} roughness={0.6} />
        </RoundedBox>
      </PartGroup>

      <PartGroup part="injectors">
        {CYLINDERS.map((c) => (
          <mesh key={c.id} position={[c.x * 0.85, 0.82, c.side * 1.72]} rotation={[c.side * 0.6, 0, 0]}>
            <cylinderGeometry args={[0.05, 0.05, 0.28, 12]} />
            <PartMaterial part="injectors" color="#b8923f" metalness={0.8} roughness={0.3} />
          </mesh>
        ))}
      </PartGroup>

      <PartGroup part="fuelPump">
        <mesh position={[1.7, -0.45, -0.9]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.15, 0.15, 0.4, 18]} />
          <PartMaterial part="fuelPump" color="#4a5157" />
        </mesh>
        {/* fuel rail to the injectors (orange) */}
        <Tube part="fuelPump" radius={0.028} color="#e8761b" metalness={0.3} roughness={0.5} glow={fuelGlow} glowColor="#ff8a1f"
          points={[[1.7, -0.45, -1.1], [1.6, 0.6, -1.5], [0.2, 0.9, -1.7], [-0.6, 0.9, -1.72]]} />
        <Tube part="fuelPump" radius={0.028} color="#e8761b" metalness={0.3} roughness={0.5} glow={fuelGlow} glowColor="#ff8a1f"
          points={[[1.6, 0.6, -1.5], [1.7, 1.3, 0], [1.2, 0.9, 1.7], [-0.9, 0.9, 1.72]]} />
      </PartGroup>

      <PartGroup part="radiator">
        <group position={[-1.45, 1.35, 0]} rotation={[0, 0, 0.35]}>
          <RoundedBox args={[0.12, 0.62, 1.25]} radius={0.03}>
            <PartMaterial part="radiator" color="#36424c" metalness={0.5} roughness={0.4} />
          </RoundedBox>
          {Array.from({ length: 11 }, (_, i) => (
            <mesh key={i} position={[-0.07, 0, -0.55 + i * 0.11]}>
              <boxGeometry args={[0.02, 0.58, 0.025]} />
              <PartMaterial part="radiator" color="#a1aab1" />
            </mesh>
          ))}
        </group>
        <Tube part="radiator" radius={0.045} color="#1b1f22" roughness={0.8} metalness={0}
          points={[[-1.45, 1.1, 0.5], [-1.1, 0.7, 1.4], [-0.9, 0.3, 2.3]]} />
        <Tube part="radiator" radius={0.045} color="#1b1f22" roughness={0.8} metalness={0}
          points={[[-1.45, 1.1, -0.5], [-0.9, 0.7, -1.4], [-0.55, 0.3, -2.3]]} />
      </PartGroup>
    </group>
  );
}

/* ---------------- exhaust ---------------- */

function Exhaust({ telemetry }: { telemetry: Telemetry }) {
  const glow = THREE.MathUtils.clamp((telemetry.egt - 350) / 350, 0, 1) * 0.45;
  return (
    <PartGroup part="exhaust">
      {CYLINDERS.map((c) => (
        <Tube
          key={c.id}
          part="exhaust"
          radius={0.075}
          color="#9a6a42"
          metalness={0.7}
          roughness={0.35}
          glow={glow}
          glowColor="#ff5a14"
          points={[[c.x, -0.45, c.side * 2.0], [c.x, -0.95, c.side * 1.8], [c.x * 0.7, -1.35, c.side * 0.9], [0.4, -1.55, c.side * 0.35]]}
        />
      ))}
      {/* muffler / collector */}
      <mesh position={[0.6, -1.62, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.28, 0.28, 1.6, 28]} />
        <PartMaterial part="exhaust" color="#8a8f93" metalness={0.8} roughness={0.3} glow={glow * 0.4} glowColor="#ff5a14" />
      </mesh>
      <mesh position={[1.55, -1.62, 0]} rotation={[0, 0, Math.PI / 2]}>
        <cylinderGeometry args={[0.1, 0.12, 0.4, 16]} />
        <PartMaterial part="exhaust" color="#6f7478" metalness={0.8} />
      </mesh>
    </PartGroup>
  );
}

/* ---------------- sensors ---------------- */

export type SensorTap = {
  key: string;
  label: string;
  position: [number, number, number];
  value: (t: Telemetry) => string;
};

export const SENSOR_TAPS: SensorTap[] = [
  { key: "cht", label: "CHT", position: [-0.9, 0.52, 2.0], value: (t) => `${t.cht.toFixed(0)} °C` },
  { key: "egt", label: "EGT", position: [-0.9, -0.95, 1.8], value: (t) => `${t.egt.toFixed(0)} °C` },
  { key: "oilPressure", label: "Oil P", position: [1.85, -0.35, -0.6], value: (t) => `${t.oilPressure.toFixed(2)} bar` },
  { key: "oilTemperature", label: "Oil T", position: [2.3, -0.55, 0.45], value: (t) => `${t.oilTemperature.toFixed(0)} °C` },
  { key: "vibration", label: "VIB", position: [0.1, 0.75, 0.35], value: (t) => `${t.vibration.toFixed(2)} g` },
  { key: "rpm", label: "RPM", position: [-1.85, 0.78, 0.3], value: (t) => `${t.rpm.toFixed(0)}` },
  { key: "fuelFlow", label: "Fuel", position: [1.62, 0.62, -1.5], value: (t) => `${t.fuelFlow.toFixed(1)} L/h` }
];

function SensorTaps() {
  return (
    <PartGroup part="sensors">
      {SENSOR_TAPS.map((s) => (
        <mesh key={s.key} position={s.position}>
          <sphereGeometry args={[0.07, 14, 14]} />
          <PartMaterial part="sensors" color="#f5b700" metalness={0.2} roughness={0.4} />
        </mesh>
      ))}
    </PartGroup>
  );
}

/* ---------------- assembly ---------------- */

export default function BoxerEngine({ telemetry }: Props) {
  const rootRef = useRef<THREE.Group>(null);
  const vibRef = useRef(0);
  vibRef.current = telemetry.engineState === "RUNNING" ? telemetry.vibration : 0;

  useFrame(() => {
    if (!rootRef.current) return;
    const amp = THREE.MathUtils.clamp(vibRef.current / 90, 0, 0.05);
    rootRef.current.position.set((Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp, (Math.random() - 0.5) * amp);
  });

  return (
    <group ref={rootRef}>
      <Crankcase />
      <OilSystem />
      {CYLINDERS.map((c) => (
        <CylinderUnit key={c.id} x={c.x} side={c.side} cht={telemetry.cht} />
      ))}
      <PistonsAndCrank telemetry={telemetry} />
      <GearboxAndPropeller telemetry={telemetry} />
      <RearAccessories telemetry={telemetry} />
      <IntakeFuelCooling telemetry={telemetry} />
      <Exhaust telemetry={telemetry} />
      <SensorTaps />
    </group>
  );
}
