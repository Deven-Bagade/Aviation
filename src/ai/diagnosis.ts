import { Health, Telemetry } from "../types";
import { computePhysicsResiduals, getExpected } from "./physicsResidual";
import { RESIDUAL_TOLERANCE, ENGINE_LIMITS } from "../health";

/* ============================================================
 * ENGINE PARTS (shared by the 3D twin and the AI analysis)
 * ========================================================== */

export type PartId =
  | "cylinderHeads"
  | "cylinders"
  | "pistons"
  | "exhaust"
  | "oilSystem"
  | "crankcase"
  | "crankshaft"
  | "gearbox"
  | "propeller"
  | "mounts"
  | "alternator"
  | "ignition"
  | "fuelPump"
  | "injectors"
  | "intake"
  | "radiator"
  | "sensors";

export const PART_LABELS: Record<PartId, string> = {
  cylinderHeads: "Cylinder heads",
  cylinders: "Cylinder barrels",
  pistons: "Pistons & rods",
  exhaust: "Exhaust system",
  oilSystem: "Oil pump, filter & cooler",
  crankcase: "Crankcase",
  crankshaft: "Crankshaft & bearings",
  gearbox: "Reduction gearbox",
  propeller: "Propeller",
  mounts: "Engine mounts",
  alternator: "Alternator / charging",
  ignition: "Ignition modules",
  fuelPump: "Fuel pump & lines",
  injectors: "Fuel injectors",
  intake: "Intake manifold",
  radiator: "Coolant radiator",
  sensors: "Sensor harness"
};

/* ============================================================
 * FAULT KNOWLEDGE BASE (plain-language explanations)
 * ========================================================== */

export type FaultInfo = {
  title: string;
  plain: string;
  signature: string;
  causes: string[];
  actions: string[];
  parts: PartId[];
  /** Physics-check ids that confirm this fault (see physicsFindings). */
  symptoms: string[];
  severity: "critical" | "warning";
};

export const FAULT_INFO: Record<string, FaultInfo> = {
  NONE: {
    title: "No fault",
    plain: "The engine behaves like a healthy engine at this power setting.",
    signature: "All sensor readings sit close to the physics twin's expected values.",
    causes: [],
    actions: ["Continue normal operation and routine inspections."],
    parts: [],
    symptoms: [],
    severity: "warning"
  },
  HIGH_TEMP: {
    title: "Engine overheating",
    plain: "The cylinder heads and exhaust are much hotter than a healthy engine would be at this throttle.",
    signature: "CHT, EGT and oil temperature all rise above the twin's expected values together.",
    causes: ["Lean fuel mixture or detonation", "Long climb at high power with low cooling airflow", "Blocked cooling fins or baffles"],
    actions: ["Reduce power and increase cooling airflow", "Check mixture and ignition timing", "Inspect cylinder heads and spark plugs after landing"],
    parts: ["cylinderHeads", "cylinders", "exhaust"],
    symptoms: ["cht", "egt", "oilt"],
    severity: "critical"
  },
  LOW_OIL: {
    title: "Low oil pressure",
    plain: "Oil pressure has dropped well below normal, so the bearings are not getting enough lubrication.",
    signature: "Oil pressure falls far below expected while temperatures stay normal.",
    causes: ["Low oil level or a leak", "Worn oil pump", "Clogged oil filter or stuck relief valve"],
    actions: ["Land as soon as practical", "Check oil level and look for leaks", "Inspect the oil pump, filter and pressure relief valve"],
    parts: ["oilSystem", "crankshaft"],
    symptoms: ["oilp"],
    severity: "critical"
  },
  HIGH_VIBRATION: {
    title: "Abnormal vibration",
    plain: "The engine is shaking much more than normal for this power setting.",
    signature: "Vibration rises far above the expected level with no change in temperatures.",
    causes: ["Propeller imbalance or blade damage", "Worn engine mount bushings", "Crankshaft or bearing wear"],
    actions: ["Reduce power to lower the vibration", "Inspect propeller and spinner", "Check engine mounts and bearings"],
    parts: ["propeller", "mounts", "crankcase"],
    symptoms: ["vib"],
    severity: "warning"
  },
  ELECTRICAL: {
    title: "Charging system failure",
    plain: "The alternator has stopped charging, so the aircraft is running on battery power only.",
    signature: "Alternator current drops to zero and battery voltage falls.",
    causes: ["Alternator or voltage regulator failure", "Broken drive belt or loose wiring"],
    actions: ["Switch off non-essential electrical loads", "Watch battery voltage and plan to land", "Inspect alternator, regulator and wiring"],
    parts: ["alternator", "ignition"],
    symptoms: ["elec"],
    severity: "warning"
  },
  FUEL_SYSTEM: {
    title: "Fuel system abnormality",
    plain: "Fuel delivery does not match what the engine should be using, which makes it run hot.",
    signature: "Fuel flow deviates from expected and CHT/EGT rise moderately.",
    causes: ["Partly blocked fuel filter or line", "Worn fuel pump", "Air in the fuel line"],
    actions: ["Check fuel pressure and flow", "Inspect the fuel filter and pump", "Look for leaks or vapour lock"],
    parts: ["fuelPump", "intake"],
    symptoms: ["fuel", "cht", "egt"],
    severity: "warning"
  },
  ABNORMAL_RPM: {
    title: "Rough running / unstable RPM",
    plain: "The engine is running unevenly, which shows up as a strong, pulsing vibration.",
    signature: "Vibration rises and oscillates while temperatures stay close to normal.",
    causes: ["Ignition misfire", "Gearbox or propeller governor problem", "Intake air leak"],
    actions: ["Check both ignition circuits (magneto check)", "Inspect spark plugs and leads", "Inspect the reduction gearbox"],
    parts: ["crankshaft", "gearbox", "ignition"],
    symptoms: ["vib"],
    severity: "warning"
  },
  COOLING_FAULT: {
    title: "Cooling system degradation",
    plain: "The engine is not shedding heat properly, so the heads and oil are running hot.",
    signature: "CHT and oil temperature rise above expected, with a smaller EGT rise than overheating.",
    causes: ["Coolant loss or radiator blockage", "Damaged cooling baffles", "Water pump wear"],
    actions: ["Reduce power and climb rate", "Check coolant level and radiator", "Inspect baffles and hoses"],
    parts: ["radiator", "cylinderHeads"],
    symptoms: ["cht", "oilt", "egt"],
    severity: "warning"
  },
  INJECTOR_FAULT: {
    title: "Fuel injector fault",
    plain: "One or more injectors are delivering fuel badly, so combustion is uneven and hot.",
    signature: "Fuel flow and injection timing shift; EGT and CHT rise.",
    causes: ["Clogged or leaking injector", "Injector driver or timing problem"],
    actions: ["Run an injector balance test", "Clean or replace the faulty injector", "Check injection timing"],
    parts: ["injectors", "cylinderHeads"],
    symptoms: ["fuel", "egt", "cht"],
    severity: "warning"
  },
  SENSOR_FAULT: {
    title: "Sensor fault",
    plain: "A sensor is giving noisy or drifting readings. The engine itself may be fine.",
    signature: "Readings jump around (noise) without the matching physical effect on other sensors.",
    causes: ["Loose connector or damaged harness", "Failing sensor element"],
    actions: ["Cross-check against other sensors", "Inspect the sensor harness and connectors", "Replace the faulty sensor"],
    parts: ["sensors"],
    symptoms: [],
    severity: "warning"
  }
};

/* ============================================================
 * ISSUES (what the 3D callouts and alert lists show)
 * ========================================================== */

export type IssueSource = "AI model" | "Physics check" | "AI + physics";

export type Issue = {
  id: string;
  title: string;
  detail: string;
  reading: string;
  severity: "critical" | "warning";
  source: IssueSource;
  parts: PartId[];
  action: string;
};

export type AiVerdict = {
  faultLabel: string | null;
  confidence: number;
  anomalyRatio: number | null;
  isAnomalous: boolean;
};

const f0 = (v: number) => v.toFixed(0);
const f1 = (v: number) => v.toFixed(1);
const f2 = (v: number) => v.toFixed(2);

/** Physics / limit findings, each tied to engine parts. */
function physicsFindings(t: Telemetry): Issue[] {
  if (t.engineState !== "RUNNING") return [];
  const r = computePhysicsResiduals(t);
  const e = getExpected(t);
  const tol = RESIDUAL_TOLERANCE;
  const out: Issue[] = [];
  const sev = (dev: number, tolerance: number) => (dev > tolerance * 2.5 ? "critical" : "warning") as Issue["severity"];

  if (r.chtResidual > tol.cht || t.cht > ENGINE_LIMITS.chtMax) {
    out.push({
      id: "cht",
      title: "Cylinder heads running hot",
      detail: `${f0(r.chtResidual)} °C above the healthy-engine value`,
      reading: `CHT ${f0(t.cht)} °C · expected ${f0(e.cht)} °C`,
      severity: t.cht > ENGINE_LIMITS.chtMax ? "critical" : sev(r.chtResidual, tol.cht),
      source: "Physics check",
      parts: ["cylinderHeads"],
      action: "Reduce power and check cooling and mixture."
    });
  }
  if (r.egtResidual > tol.egt || t.egt > ENGINE_LIMITS.egtMax) {
    out.push({
      id: "egt",
      title: "Exhaust gas too hot",
      detail: `${f0(r.egtResidual)} °C above the healthy-engine value`,
      reading: `EGT ${f0(t.egt)} °C · expected ${f0(e.egt)} °C`,
      severity: sev(r.egtResidual, tol.egt),
      source: "Physics check",
      parts: ["exhaust"],
      action: "Check mixture, ignition timing and injectors."
    });
  }
  if (-r.oilPressureResidual > tol.oilPressure || t.oilPressure < ENGINE_LIMITS.oilPressureMin) {
    out.push({
      id: "oilp",
      title: "Oil pressure low",
      detail: `${f2(-r.oilPressureResidual)} bar below the healthy-engine value`,
      reading: `Oil ${f2(t.oilPressure)} bar · expected ${f2(e.oilPressure)} bar`,
      severity: t.oilPressure < ENGINE_LIMITS.oilPressureMin ? "critical" : sev(-r.oilPressureResidual, tol.oilPressure),
      source: "Physics check",
      parts: ["oilSystem"],
      action: "Check oil level, pump and filter."
    });
  }
  if (r.oilTemperatureResidual > tol.oilTemperature || t.oilTemperature > ENGINE_LIMITS.oilTemperatureMax) {
    out.push({
      id: "oilt",
      title: "Oil running hot",
      detail: `${f0(r.oilTemperatureResidual)} °C above the healthy-engine value`,
      reading: `Oil ${f0(t.oilTemperature)} °C · expected ${f0(e.oilTemperature)} °C`,
      severity: sev(r.oilTemperatureResidual, tol.oilTemperature),
      source: "Physics check",
      parts: ["oilSystem"],
      action: "Check oil cooler airflow and oil level."
    });
  }
  if (r.vibrationResidual > tol.vibration || t.vibration > ENGINE_LIMITS.vibrationMax) {
    out.push({
      id: "vib",
      title: "Excess vibration",
      detail: `${f2(r.vibrationResidual)} g above the healthy-engine value`,
      reading: `Vibration ${f2(t.vibration)} g · expected ${f2(e.vibration)} g`,
      severity: t.vibration > ENGINE_LIMITS.vibrationMax ? "critical" : sev(r.vibrationResidual, tol.vibration),
      source: "Physics check",
      parts: ["mounts", "propeller"],
      action: "Inspect propeller balance and engine mounts."
    });
  }
  if (Math.abs(r.fuelFlowResidual) > tol.fuelFlow) {
    out.push({
      id: "fuel",
      title: "Fuel flow off-nominal",
      detail: `${f1(r.fuelFlowResidual)} L/h versus the healthy-engine value`,
      reading: `Fuel ${f1(t.fuelFlow)} L/h · expected ${f1(e.fuelFlow)} L/h`,
      severity: "warning",
      source: "Physics check",
      parts: ["fuelPump", "injectors"],
      action: "Check fuel pump, filter and injectors."
    });
  }
  if (t.alternatorCurrent < 4 || t.batteryVoltage < 25.8) {
    out.push({
      id: "elec",
      title: "Not charging",
      detail: "Alternator output is too low to keep the battery charged",
      reading: `Battery ${f1(t.batteryVoltage)} V · alternator ${f1(t.alternatorCurrent)} A`,
      severity: t.batteryVoltage < 24 ? "critical" : "warning",
      source: "Physics check",
      parts: ["alternator"],
      action: "Shed electrical load; inspect alternator and regulator."
    });
  }
  return out;
}

/**
 * Combines the AI verdict with the physics checks into one list of
 * issues. AI issues that are confirmed by a physics check on the same
 * part are marked "AI + physics" (highest confidence).
 */
export function diagnose(t: Telemetry, ai: AiVerdict | null): Issue[] {
  if (t.engineState !== "RUNNING") return [];

  const physics = physicsFindings(t);
  const issues: Issue[] = [];

  const label = ai?.faultLabel;
  if (ai && label && label !== "NONE" && ai.confidence >= 0.55) {
    const info = FAULT_INFO[label];
    if (info) {
      const confirming = physics.filter((p) => info.symptoms.includes(p.id));
      issues.push({
        id: `ai-${label}`,
        title: info.title,
        detail: info.plain,
        reading:
          confirming.length > 0
            ? confirming.map((c) => c.reading).join(" · ")
            : `AI confidence ${(ai.confidence * 100).toFixed(0)} %`,
        severity: info.severity,
        source: confirming.length > 0 ? "AI + physics" : "AI model",
        parts: info.parts,
        action: info.actions[0]
      });
      // Physics findings already explained by the AI issue are folded in.
      for (const p of physics) {
        if (!confirming.includes(p)) issues.push(p);
      }
      return issues;
    }
  }

  if (ai?.isAnomalous && physics.length === 0) {
    issues.push({
      id: "ai-anomaly",
      title: "Unusual sensor pattern",
      detail: "The anomaly detector sees a pattern it never saw on a healthy engine, but no single reading is out of range yet.",
      reading: ai.anomalyRatio !== null ? `Anomaly score ${ai.anomalyRatio.toFixed(2)}× threshold` : "Anomaly detected",
      severity: "warning",
      source: "AI model",
      parts: ["sensors"],
      action: "Monitor closely; review the AI analysis page for the driving sensors."
    });
  }

  return [...issues, ...physics];
}

export function highlightedParts(issues: Issue[]): Map<PartId, Issue["severity"]> {
  const map = new Map<PartId, Issue["severity"]>();
  for (const i of issues) {
    for (const p of i.parts) {
      if (map.get(p) !== "critical") map.set(p, i.severity);
    }
  }
  return map;
}

export function overallStatus(health: Health, issues: Issue[]): "STANDBY" | "NORMAL" | "WARNING" | "CRITICAL" {
  if (health.state === "STANDBY") return "STANDBY";
  if (health.state === "CRITICAL" || issues.some((i) => i.severity === "critical")) return "CRITICAL";
  if (health.state !== "NORMAL" || issues.length > 0) return "WARNING";
  return "NORMAL";
}
