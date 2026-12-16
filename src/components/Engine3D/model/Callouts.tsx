import { useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Line } from "@react-three/drei";
import * as THREE from "three";
import { Issue, PartId, PART_LABELS } from "../../../ai/diagnosis";
import { Telemetry } from "../../../types";
import { SENSOR_TAPS } from "./BoxerEngine";

/*
 * Callouts are drawn in two layers:
 *  - inside the 3D scene: a pulsing dot on the part and a leader line
 *  - in plain HTML over the canvas: the text card, positioned every
 *    frame by projecting the 3D label point to screen coordinates.
 * This keeps text crisp and readable at any zoom level.
 */

type V3 = [number, number, number];

/** Where each part's callout attaches, and which way its label sits. */
export const PART_ANCHORS: Record<PartId, { at: V3; offset: V3 }> = {
  cylinderHeads: { at: [-0.9, 0.35, 2.25], offset: [-0.6, 1.6, 1.0] },
  cylinders: { at: [0.75, 0.55, 1.3], offset: [0.9, 1.3, 1.0] },
  pistons: { at: [0.75, 0, 1.2], offset: [0.9, 1.7, 0.8] },
  exhaust: { at: [0.2, -1.6, 0.3], offset: [-0.4, -0.9, 1.7] },
  oilSystem: { at: [2.05, -0.55, 0.65], offset: [1.0, -1.0, 1.1] },
  crankcase: { at: [0.6, 0.72, -0.4], offset: [0.6, 1.5, -0.9] },
  crankshaft: { at: [0.05, 0, 0.0], offset: [0.6, 2.1, -0.5] },
  gearbox: { at: [-1.85, 0.75, 0.2], offset: [-0.9, 1.2, 0.6] },
  propeller: { at: [-2.5, 1.8, 0.0], offset: [-0.6, 1.1, -0.6] },
  mounts: { at: [2.85, -0.7, 0.6], offset: [0.8, -1.0, 0.6] },
  alternator: { at: [2.15, 0.45, -0.3], offset: [1.1, 0.4, -1.3] },
  ignition: { at: [2.35, 0.75, -0.38], offset: [0.8, 1.4, -0.8] },
  fuelPump: { at: [1.7, -0.45, -1.05], offset: [0.6, -1.2, -1.2] },
  injectors: { at: [-0.5, 0.82, -1.72], offset: [-0.6, 1.2, -1.2] },
  intake: { at: [0.1, 1.6, 0.0], offset: [0.3, 1.4, 0.2] },
  radiator: { at: [-1.5, 1.65, 0.3], offset: [-1.0, 0.9, 1.0] },
  sensors: { at: [0.1, 0.75, 0.35], offset: [0.4, 1.7, 0.9] }
};

const LABEL_PARTS: PartId[] = [
  "cylinderHeads",
  "cylinders",
  "exhaust",
  "oilSystem",
  "crankcase",
  "gearbox",
  "propeller",
  "mounts",
  "alternator",
  "ignition",
  "fuelPump",
  "injectors",
  "intake",
  "radiator"
];

const SEV_COLOR = { critical: "#e0342e", warning: "#e98400" };

export type OverlayItem =
  | { key: string; kind: "callout"; at: V3; label: V3; part: PartId; issues: Issue[]; severity: "critical" | "warning" }
  | { key: string; kind: "tag"; at: V3; label: V3; part: PartId }
  | { key: string; kind: "sensor"; at: V3; label: V3; sensor: string };

function add(a: V3, b: V3, k = 1): V3 {
  return [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
}

export function buildOverlayItems(issues: Issue[], showLabels: boolean, showSensors: boolean, telemetry: Telemetry): OverlayItem[] {
  const items: OverlayItem[] = [];
  const byPart = new Map<PartId, Issue[]>();
  for (const issue of issues) {
    const primary = issue.parts[0];
    if (primary) byPart.set(primary, [...(byPart.get(primary) ?? []), issue]);
  }
  byPart.forEach((list, part) => {
    const a = PART_ANCHORS[part];
    items.push({
      key: `c-${part}`,
      kind: "callout",
      at: a.at,
      label: add(a.at, a.offset),
      part,
      issues: list,
      severity: list.some((i) => i.severity === "critical") ? "critical" : "warning"
    });
  });
  if (showLabels) {
    for (const part of LABEL_PARTS) {
      if (byPart.has(part)) continue;
      const a = PART_ANCHORS[part];
      items.push({ key: `t-${part}`, kind: "tag", at: a.at, label: add(a.at, a.offset, 0.5), part });
    }
  }
  if (showSensors && telemetry.engineState !== "OFF") {
    for (const s of SENSOR_TAPS) items.push({ key: `s-${s.key}`, kind: "sensor", at: s.position, label: s.position, sensor: s.key });
  }
  return items;
}

/* ---------------- 3D layer ---------------- */

function PulseDot({ position, color }: { position: V3; color: string }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (ref.current) ref.current.scale.setScalar(1 + 0.35 * Math.sin(clock.getElapsedTime() * 6));
  });
  return (
    <mesh ref={ref} position={position} renderOrder={10}>
      <sphereGeometry args={[0.075, 16, 16]} />
      <meshBasicMaterial color={color} depthTest={false} transparent />
    </mesh>
  );
}

export function LeaderLines({ items }: { items: OverlayItem[] }) {
  return (
    <>
      {items.map((it) => {
        if (it.kind === "sensor") return null;
        const color = it.kind === "callout" ? SEV_COLOR[it.severity] : "#8a948c";
        return (
          <group key={it.key}>
            {it.kind === "callout" && <PulseDot position={it.at} color={color} />}
            <Line points={[it.at, it.label]} color={color} lineWidth={it.kind === "callout" ? 2.4 : 1} depthTest={false} renderOrder={9} transparent />
          </group>
        );
      })}
    </>
  );
}

/** Moves the HTML labels to the projected screen position each frame. */
export function Projector({ items, registry }: { items: OverlayItem[]; registry: React.MutableRefObject<Map<string, HTMLDivElement>> }) {
  const { camera, size } = useThree();
  const v = useRef(new THREE.Vector3());
  useFrame(() => {
    for (const it of items) {
      const el = registry.current.get(it.key);
      if (!el) continue;
      v.current.set(it.label[0], it.label[1], it.label[2]).project(camera);
      const visible = v.current.z < 1;
      const x = ((v.current.x + 1) / 2) * size.width;
      const y = ((1 - v.current.y) / 2) * size.height;
      el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      el.style.opacity = visible ? "1" : "0";
    }
  });
  return null;
}

/* ---------------- HTML layer ---------------- */

export function LabelOverlay({
  items,
  registry,
  telemetry
}: {
  items: OverlayItem[];
  registry: React.MutableRefObject<Map<string, HTMLDivElement>>;
  telemetry: Telemetry;
}) {
  const setRef = (key: string) => (el: HTMLDivElement | null) => {
    if (el) registry.current.set(key, el);
    else registry.current.delete(key);
  };
  return (
    <div className="twin-overlay" aria-hidden="false">
      {items.map((it) => (
        <div key={it.key} ref={setRef(it.key)} className="twin-overlay__anchor" style={{ opacity: 0 }}>
          {it.kind === "callout" && (
            <div className={`twin-callout ${it.severity}`} role="alert">
              <div className="twin-callout__part">
                <span className="twin-callout__dot" />
                {PART_LABELS[it.part]}
              </div>
              <strong>{it.issues[0].title}</strong>
              <span className="twin-callout__reading">{it.issues[0].reading}</span>
              {it.issues.length > 1 && <span className="twin-callout__more">+ {it.issues.slice(1).map((i) => i.title).join(", ")}</span>}
              <span className="twin-callout__source">{it.issues[0].source}</span>
            </div>
          )}
          {it.kind === "tag" && <div className="twin-tag">{PART_LABELS[it.part]}</div>}
          {it.kind === "sensor" && (
            <div className="twin-sensor">
              <b>{SENSOR_TAPS.find((s) => s.key === it.sensor)?.label}</b> {SENSOR_TAPS.find((s) => s.key === it.sensor)?.value(telemetry)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
