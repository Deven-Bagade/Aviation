import { useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { OrbitControls, ContactShadows } from "@react-three/drei";

import BoxerEngine from "./model/BoxerEngine";
import { EngineViewContext } from "./model/context";
import { buildOverlayItems, LabelOverlay, LeaderLines, Projector } from "./model/Callouts";
import { Telemetry } from "../../types";
import { Issue, PartId, PART_LABELS, highlightedParts } from "../../ai/diagnosis";

interface Engine3DProps {
  telemetry: Telemetry;
  issues?: Issue[];
  compact?: boolean;
}

/**
 * Interactive 3D digital twin of the flat-four engine.
 * - Parts affected by an issue pulse red/amber with a callout card
 *   pointing at them (title, live reading, AI or physics source).
 * - "Labels" names every major part, "Sensors" shows live read-outs,
 *   "X-ray" makes housings transparent to show pistons and crankshaft.
 * - Hover or click a part to identify it.
 */
export default function Engine3D({ telemetry, issues = [], compact = false }: Engine3DProps) {
  // Part labels are on by default, but step aside while fault callouts
  // are showing unless the operator explicitly turns them on.
  const [labels, setLabels] = useState<boolean | null>(null);
  const [sensors, setSensors] = useState(false);
  const [xray, setXray] = useState(false);
  const [hovered, setHovered] = useState<PartId | null>(null);
  const [selected, setSelected] = useState<PartId | null>(null);
  const [viewKey, setViewKey] = useState(0);

  const highlight = useMemo(() => highlightedParts(issues), [issues]);
  const registry = useRef(new Map<string, HTMLDivElement>());
  const showLabels = labels ?? (!compact && issues.length === 0);
  const items = buildOverlayItems(issues, showLabels, sensors, telemetry);

  const ctx = useMemo(
    () => ({ highlight, xray, hovered, selected, setHovered, setSelected }),
    [highlight, xray, hovered, selected]
  );

  const focusPart = selected ?? hovered;
  const focusIssues = focusPart ? issues.filter((i) => i.parts.includes(focusPart)) : [];

  return (
    <div className={`engine3d-container${compact ? " compact" : ""}`}>
      <Canvas
        key={viewKey}
        camera={{ position: [-6.4, 3.6, 6.2], fov: 38 }}
        gl={{ antialias: true }}
        dpr={[1, 2]}
        onPointerMissed={() => setSelected(null)}
      >
        <color attach="background" args={["#f6f8f4"]} />
        <hemisphereLight args={["#ffffff", "#c9d3c4", 1.1]} />
        <directionalLight position={[6, 9, 6]} intensity={2.2} />
        <directionalLight position={[-7, 4, -5]} intensity={0.9} />
        <directionalLight position={[0, -5, 6]} intensity={0.35} />

        <EngineViewContext.Provider value={ctx}>
          <BoxerEngine telemetry={telemetry} />
          <LeaderLines items={items} />
          <Projector items={items} registry={registry} />
        </EngineViewContext.Provider>

        <ContactShadows position={[0, -2.15, 0]} opacity={0.35} scale={14} blur={2.4} far={4} />
        <OrbitControls enableDamping minDistance={5} maxDistance={18} enablePan={false} target={[0, 0.2, 0]} />
      </Canvas>

      <LabelOverlay items={items} registry={registry} telemetry={telemetry} />

      <div className="twin-toolbar">
        <button className={showLabels ? "on" : ""} onClick={() => setLabels(!showLabels)}>Part labels</button>
        <button className={sensors ? "on" : ""} onClick={() => setSensors((v) => !v)}>Sensor values</button>
        <button className={xray ? "on" : ""} onClick={() => setXray((v) => !v)}>X-ray</button>
        <button onClick={() => setViewKey((k) => k + 1)}>Reset view</button>
      </div>

      <div className="twin-legend">
        {issues.length === 0 ? (
          <span className="twin-legend__ok">
            {telemetry.engineState === "RUNNING" ? "All parts healthy" : `Engine ${telemetry.engineState.toLowerCase()}`}
          </span>
        ) : (
          <>
            <span className="twin-legend__item critical">Critical</span>
            <span className="twin-legend__item warning">Warning</span>
            <span className="twin-legend__count">{issues.length} issue{issues.length > 1 ? "s" : ""} on the engine</span>
          </>
        )}
      </div>

      {focusPart && (
        <div className="twin-inspector">
          <span className="twin-inspector__kicker">{selected ? "Selected part" : "Part"}</span>
          <strong>{PART_LABELS[focusPart]}</strong>
          {focusIssues.length === 0 ? (
            <p>No issues detected on this part.</p>
          ) : (
            focusIssues.map((i) => (
              <p key={i.id} className={i.severity}>
                <b>{i.title}</b> — {i.reading}. {i.action}
              </p>
            ))
          )}
        </div>
      )}
    </div>
  );
}
