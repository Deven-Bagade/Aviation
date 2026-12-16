import { createContext, useContext, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { ThreeElements } from "@react-three/fiber";
import * as THREE from "three";
import { PartId } from "../../../ai/diagnosis";

export type Severity = "critical" | "warning";

export type EngineViewState = {
  highlight: Map<PartId, Severity>;
  xray: boolean;
  hovered: PartId | null;
  selected: PartId | null;
  setHovered: (p: PartId | null) => void;
  setSelected: (p: PartId | null) => void;
};

export const EngineViewContext = createContext<EngineViewState>({
  highlight: new Map(),
  xray: false,
  hovered: null,
  selected: null,
  setHovered: () => {},
  setSelected: () => {}
});

export const useEngineView = () => useContext(EngineViewContext);

/** Housings that become see-through in X-ray mode. */
const HOUSINGS: PartId[] = ["crankcase", "cylinders", "cylinderHeads", "gearbox", "alternator"];

const SEVERITY_COLOR: Record<Severity, THREE.Color> = {
  critical: new THREE.Color("#ff2d1a"),
  warning: new THREE.Color("#ff9500")
};
const HOVER_COLOR = new THREE.Color("#1f9d55");
const BLACK = new THREE.Color("#000000");

type MatProps = {
  part: PartId;
  color: string;
  metalness?: number;
  roughness?: number;
  /** Base glow (e.g. hot exhaust), 0..1 */
  glow?: number;
  glowColor?: string;
};

/**
 * Material shared by every engine mesh. It pulses red / amber when its
 * part is affected by an issue, turns green on hover, and becomes
 * transparent in X-ray mode.
 */
export function PartMaterial({ part, color, metalness = 0.6, roughness = 0.4, glow = 0, glowColor = "#ff6a00" }: MatProps) {
  const ref = useRef<THREE.MeshStandardMaterial>(null);
  const view = useEngineView();
  const glowCol = useRef(new THREE.Color(glowColor));
  const housing = HOUSINGS.includes(part);

  useFrame(({ clock }) => {
    const m = ref.current;
    if (!m) return;
    const sev = view.highlight.get(part);
    const t = clock.getElapsedTime();
    if (sev) {
      const pulse = 0.55 + 0.45 * Math.sin(t * (sev === "critical" ? 7 : 4));
      m.emissive.copy(SEVERITY_COLOR[sev]);
      m.emissiveIntensity = 0.35 + pulse * 0.9;
    } else if (view.hovered === part || view.selected === part) {
      m.emissive.copy(HOVER_COLOR);
      m.emissiveIntensity = 0.35;
    } else if (glow > 0) {
      m.emissive.copy(glowCol.current);
      m.emissiveIntensity = glow;
    } else {
      m.emissive.copy(BLACK);
      m.emissiveIntensity = 0;
    }
    const wantXray = view.xray && housing && !sev;
    m.transparent = wantXray;
    m.opacity = wantXray ? 0.16 : 1;
    m.depthWrite = !wantXray;
  });

  return <meshStandardMaterial ref={ref} color={color} metalness={metalness} roughness={roughness} />;
}

/** Group that reports hover / click for one engine part. */
export function PartGroup({ part, children, ...rest }: { part: PartId; children: React.ReactNode } & ThreeElements["group"]) {
  const view = useEngineView();
  return (
    <group
      {...rest}
      onPointerOver={(e) => {
        e.stopPropagation();
        view.setHovered(part);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={(e) => {
        e.stopPropagation();
        view.setHovered(null);
        document.body.style.cursor = "";
      }}
      onClick={(e) => {
        e.stopPropagation();
        view.setSelected(view.selected === part ? null : part);
      }}
    >
      {children}
    </group>
  );
}
