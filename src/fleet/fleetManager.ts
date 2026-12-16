/**
 * FLEET MANAGER
 * ============================================================
 * Runs one simulated engine per UAV, each with its own:
 *   - physics digital twin (expected values + residuals)
 *   - wear / degradation model
 *   - rule-based health index
 *   - lightweight AI pass (anomaly + fault class + RUL, 1 Hz)
 * The primary airframe (UAV-01) wraps the app's main simulator so it
 * stays linked to the mission engine and recorder.
 *
 * Everything runs locally in the browser — no server, no cost.
 * ============================================================
 */

import { DegradationState, EngineCommand, FaultType, Health, Telemetry } from "../types";
import { TelemetryEngine, telemetryEngine } from "../simulation/telemetryEngine";
import { createInitialDegradationState, updateDegradation } from "../simulation/degradation";
import { PhysicsTwin } from "../ai/physicsResidual";
import { calculateHealth } from "../health";
import { loadAIModels, runAnomalyDetection, runFaultClassification, runRulEstimation } from "../ai/models";
import { diagnose, Issue, overallStatus } from "../ai/diagnosis";

export type UavProfile = {
  id: string;
  callsign: string;
  role: string;
  base: string;
  /** Initial wear per subsystem, % (0–100). */
  wear: number;
  altitude: number;
  autoStart?: { throttle: number; fault?: Exclude<FaultType, null>; faultAfterS?: number };
};

export type FleetAI = {
  ready: boolean;
  anomaly: number | null;
  anomalyAlert: boolean;
  faultLabel: string | null;
  faultConfidence: number;
  rulHours: number | null;
};

export type UavSnapshot = {
  profile: UavProfile;
  primary: boolean;
  telemetry: Telemetry;
  health: Health;
  degradation: DegradationState;
  ai: FleetAI;
  issues: Issue[];
  status: "STANDBY" | "NORMAL" | "WARNING" | "CRITICAL";
  ehiHistory: number[];
  flightSeconds: number;
  updatedAt: number;
};

type Internal = {
  profile: UavProfile;
  primary: boolean;
  engine: TelemetryEngine;
  twin: PhysicsTwin;
  latest: Telemetry;
  history: Telemetry[];
  degradation: DegradationState;
  health: Health;
  ai: FleetAI;
  issues: Issue[];
  ehiHistory: number[];
  flightSeconds: number;
  lastTs: number | null;
  smoothAnomaly: number | null;
  anomalyAlert: boolean;
  unsubscribe: () => void;
  streamListeners: Set<(t: Telemetry, history: Telemetry[]) => void>;
  timers: ReturnType<typeof setTimeout>[];
};

const STORAGE_KEY = "uav_fleet_profiles_v2";
const HISTORY = 600; // 60 s at 10 Hz

export const DEFAULT_FLEET: UavProfile[] = [
  { id: "UAV-01", callsign: "Alpha", role: "Surveillance", base: "Base A", wear: 8, altitude: 2500 },
  { id: "UAV-02", callsign: "Bravo", role: "Surveillance", base: "Base A", wear: 14, altitude: 3200, autoStart: { throttle: 0.6 } },
  { id: "UAV-03", callsign: "Charlie", role: "Mapping", base: "Base A", wear: 36, altitude: 4100, autoStart: { throttle: 0.86 } },
  { id: "UAV-04", callsign: "Delta", role: "Border patrol", base: "Base B", wear: 47, altitude: 2800, autoStart: { throttle: 0.55, fault: "LOW_OIL", faultAfterS: 25 } },
  { id: "UAV-05", callsign: "Echo", role: "Relay", base: "Base B", wear: 22, altitude: 3600, autoStart: { throttle: 0.42, fault: "HIGH_VIBRATION", faultAfterS: 45 } },
  { id: "UAV-06", callsign: "Foxtrot", role: "Training", base: "Base B", wear: 71, altitude: 1500 }
];

function loadProfiles(): UavProfile[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as UavProfile[]) : null;
    if (parsed && parsed.length) return parsed;
  } catch {
    /* ignore */
  }
  return DEFAULT_FLEET;
}

function saveProfiles(list: UavProfile[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

function seededDegradation(wear: number): DegradationState {
  const d = createInitialDegradationState();
  const spread = [1.15, 0.9, 1.05, 0.85, 0.75, 0.5];
  d.subsystems = d.subsystems.map((s, i) => ({
    ...s,
    degradation: Math.min(95, Math.max(0, wear * spread[i % spread.length])),
    score: 100 - Math.min(95, wear * spread[i % spread.length]) * 0.3
  }));
  d.overallDegradation = d.subsystems.reduce((a, s) => a + s.degradation, 0) / d.subsystems.length;
  d.runningHours = Math.round(wear * 9);
  return d;
}

class FleetManager {
  private uavs = new Map<string, Internal>();
  private listeners = new Set<() => void>();
  private started = false;
  private aiTimer: ReturnType<typeof setInterval> | null = null;
  private emitTimer: ReturnType<typeof setInterval> | null = null;
  private modelsReady = false;
  private snapshotCache: UavSnapshot[] = [];

  start() {
    if (this.started) return;
    this.started = true;
    loadProfiles().forEach((p) => this.createUav(p));
    loadAIModels().then((ok) => (this.modelsReady = ok));
    this.aiTimer = setInterval(() => this.runAI(), 1000);
    this.emitTimer = setInterval(() => this.emit(), 500);
    this.emit();
  }

  private createUav(profile: UavProfile) {
    const primary = profile.id === "UAV-01";
    const engine = primary ? telemetryEngine : new TelemetryEngine();
    const twin = new PhysicsTwin();
    const internal: Internal = {
      profile,
      primary,
      engine,
      twin,
      latest: engine.getTelemetry(),
      history: [],
      degradation: seededDegradation(profile.wear),
      health: calculateHealth(engine.getTelemetry()),
      ai: { ready: false, anomaly: null, anomalyAlert: false, faultLabel: null, faultConfidence: 0, rulHours: null },
      issues: [],
      ehiHistory: [],
      flightSeconds: 0,
      lastTs: null,
      smoothAnomaly: null,
      anomalyAlert: false,
      unsubscribe: () => {},
      streamListeners: new Set(),
      timers: []
    };

    if (!primary) engine.setAltitude(profile.altitude);

    internal.unsubscribe = engine.subscribe((raw) => this.onFrame(internal, raw));
    engine.start();

    if (profile.autoStart && !primary) {
      const { throttle, fault, faultAfterS } = profile.autoStart;
      engine.executeCommand({ type: "START" });
      engine.executeCommand({ type: "SET_THROTTLE", value: throttle });
      if (fault) {
        internal.timers.push(
          setTimeout(() => engine.executeCommand({ type: "INJECT_FAULT", fault }), (faultAfterS ?? 30) * 1000)
        );
      }
      // Small throttle variations so the flight looks alive.
      internal.timers.push(
        setInterval(() => {
          const t = engine.getTelemetry();
          if (t.engineState === "RUNNING") {
            const next = Math.max(0.2, Math.min(0.95, throttle + (Math.random() - 0.5) * 0.12));
            engine.executeCommand({ type: "SET_THROTTLE", value: next });
          }
        }, 20000) as unknown as ReturnType<typeof setTimeout>
      );
    }

    this.uavs.set(profile.id, internal);
  }

  private onFrame(u: Internal, raw: Telemetry) {
    const t = u.twin.update(raw);
    const dt = u.lastTs === null ? 0 : (t.timestamp - u.lastTs) / 1000;
    u.lastTs = t.timestamp;
    u.latest = t;
    u.history.push(t);
    if (u.history.length > HISTORY) u.history.splice(0, u.history.length - HISTORY);
    u.degradation = updateDegradation(u.degradation, t, dt);
    if (t.engineState === "RUNNING") u.flightSeconds += Math.max(0, Math.min(2, dt));
    u.streamListeners.forEach((cb) => cb(t, u.history));
  }

  private runAI() {
    this.uavs.forEach((u) => {
      const t = u.latest;
      u.health = calculateHealth(t);
      if (t.engineState !== "RUNNING") {
        u.ai = { ready: this.modelsReady, anomaly: null, anomalyAlert: false, faultLabel: null, faultConfidence: 0, rulHours: null };
        u.smoothAnomaly = null;
        u.anomalyAlert = false;
        u.issues = [];
      } else {
        let anomaly: number | null = null;
        let faultLabel: string | null = null;
        let faultConfidence = 0;
        let rulHours: number | null = null;
        if (this.modelsReady) {
          const a = runAnomalyDetection(t);
          if (a) {
            u.smoothAnomaly = u.smoothAnomaly === null ? a.normalizedScore : u.smoothAnomaly + 0.4 * (a.normalizedScore - u.smoothAnomaly);
            if (u.smoothAnomaly > 1) u.anomalyAlert = true;
            if (u.smoothAnomaly < 0.8) u.anomalyAlert = false;
            anomaly = u.smoothAnomaly;
          }
          const f = runFaultClassification(t);
          if (f) {
            faultLabel = f.label;
            faultConfidence = f.confidence;
          }
          const r = runRulEstimation(t, u.degradation);
          if (r) rulHours = r.blendedHours;
        }
        u.ai = { ready: this.modelsReady, anomaly, anomalyAlert: u.anomalyAlert, faultLabel, faultConfidence, rulHours };
        u.issues = diagnose(t, { faultLabel, confidence: faultConfidence, anomalyRatio: anomaly, isAnomalous: u.anomalyAlert });
      }
      u.ehiHistory.push(t.engineState === "RUNNING" ? u.health.ehi : NaN);
      if (u.ehiHistory.length > 120) u.ehiHistory.shift();
    });
  }

  private snapshotOf(u: Internal): UavSnapshot {
    return {
      profile: u.profile,
      primary: u.primary,
      telemetry: u.latest,
      health: u.health,
      degradation: u.degradation,
      ai: u.ai,
      issues: u.issues,
      status: overallStatus(u.health, u.issues),
      ehiHistory: [...u.ehiHistory],
      flightSeconds: u.flightSeconds,
      updatedAt: Date.now()
    };
  }

  private emit() {
    this.snapshotCache = [...this.uavs.values()].map((u) => this.snapshotOf(u));
    this.listeners.forEach((cb) => cb());
  }

  /* ---------------- public API ---------------- */

  subscribe(cb: () => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  getSnapshots(): UavSnapshot[] {
    return this.snapshotCache;
  }

  getSnapshot(id: string): UavSnapshot | undefined {
    return this.snapshotCache.find((s) => s.profile.id === id);
  }

  ids(): string[] {
    return [...this.uavs.keys()];
  }

  getEngine(id: string): TelemetryEngine | undefined {
    return this.uavs.get(id)?.engine;
  }

  getDegradation(id: string): DegradationState | undefined {
    return this.uavs.get(id)?.degradation;
  }

  /** Full-rate telemetry stream (twin-attached) for one airframe. */
  subscribeStream(id: string, cb: (t: Telemetry, history: Telemetry[]) => void): () => void {
    const u = this.uavs.get(id);
    if (!u) return () => {};
    u.streamListeners.add(cb);
    cb(u.latest, u.history);
    return () => u.streamListeners.delete(cb);
  }

  command(id: string, cmd: EngineCommand) {
    this.uavs.get(id)?.engine.executeCommand(cmd);
  }

  addUav(profile: Omit<UavProfile, "wear" | "altitude"> & Partial<UavProfile>) {
    const id = profile.id.trim().toUpperCase();
    if (!id || this.uavs.has(id)) return false;
    const full: UavProfile = { wear: 0, altitude: 2500, ...profile, id };
    this.createUav(full);
    saveProfiles([...this.uavs.values()].map((u) => u.profile));
    this.emit();
    return true;
  }

  removeUav(id: string) {
    const u = this.uavs.get(id);
    if (!u || u.primary) return false;
    u.unsubscribe();
    u.timers.forEach((t) => clearTimeout(t));
    u.engine.stop();
    this.uavs.delete(id);
    saveProfiles([...this.uavs.values()].map((x) => x.profile));
    this.emit();
    return true;
  }

  resetFleet() {
    [...this.uavs.keys()].forEach((id) => this.removeUav(id));
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    DEFAULT_FLEET.filter((p) => !this.uavs.has(p.id)).forEach((p) => this.createUav(p));
    this.emit();
  }
}

export const fleetManager = new FleetManager();

if (import.meta.env?.DEV) {
  (window as unknown as { __fleet: FleetManager }).__fleet = fleetManager;
}
