import { Health, HealthSubsystem, Telemetry } from "./types";
import {
  computePhysicsResiduals,
  getExpected
} from "./ai/physicsResidual";

/**
 * RULE-BASED, PHYSICS-INFORMED ENGINE HEALTH INDEX (EHI)
 * ============================================================
 * Each subsystem gets a 0–100 score from two checks:
 *   1. Residual check  — how far each sensor is from what a healthy
 *      engine would read at this throttle/altitude (physics twin).
 *   2. Limit check     — hard operating limits of the engine.
 * The EHI is a weighted mix of the subsystem scores. This is the
 * deterministic safety layer that runs next to the AI models; it
 * never looks at the simulator's "injected fault" ground truth.
 * ============================================================
 */

/** Allowed deviation from the physics model before the score drops. */
export const RESIDUAL_TOLERANCE = {
  cht: 8,
  egt: 22,
  oilPressure: 0.4,
  oilTemperature: 6,
  vibration: 0.4,
  fuelFlow: 2
};

/** Hard operating limits (prototype values for a ~100 hp aero piston engine). */
export const ENGINE_LIMITS = {
  chtMax: 135,
  egtMax: 650,
  oilPressureMin: 1.2,
  oilTemperatureMax: 120,
  vibrationMax: 3.0,
  batteryMin: 23,
  batteryMax: 30,
  alternatorMin: 0.5
};

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}

/** 100 inside tolerance, falling linearly to 0 at 3x tolerance. */
function residualScore(deviation: number, tolerance: number): number {
  const excess = Math.max(0, deviation - tolerance);
  return clamp(100 * (1 - excess / (2 * tolerance)), 0, 100);
}

function scoreRange(value: number, normalMin: number, normalMax: number, hardMin: number, hardMax: number) {
  if (value >= normalMin && value <= normalMax) return 100;
  if (value <= hardMin || value >= hardMax) return 0;
  if (value < normalMin) return (100 * (value - hardMin)) / (normalMin - hardMin);
  return (100 * (hardMax - value)) / (hardMax - normalMax);
}

function limitCap(value: number, limit: number, above: boolean): number {
  const over = above ? value - limit : limit - value;
  if (over <= 0) return 100;
  return clamp(30 - over * 10, 0, 30);
}

const WEIGHTS: Record<HealthSubsystem["key"], number> = {
  THERMAL: 0.26,
  LUBRICATION: 0.24,
  MECHANICAL: 0.18,
  FUEL: 0.16,
  ELECTRICAL: 0.16
};

export function subsystemScores(x: Telemetry): HealthSubsystem[] {
  const r = computePhysicsResiduals(x);
  const tol = RESIDUAL_TOLERANCE;

  const chtScore = Math.min(
    residualScore(Math.max(0, r.chtResidual), tol.cht) * 0.85 + residualScore(Math.abs(r.chtResidual), tol.cht) * 0.15,
    limitCap(x.cht, ENGINE_LIMITS.chtMax, true)
  );
  const egtScore = Math.min(
    residualScore(Math.max(0, r.egtResidual), tol.egt),
    limitCap(x.egt, ENGINE_LIMITS.egtMax, true)
  );
  const oilPScore = Math.min(
    residualScore(Math.max(0, -r.oilPressureResidual), tol.oilPressure),
    x.oilPressure < ENGINE_LIMITS.oilPressureMin ? 0 : 100
  );
  const oilTScore = Math.min(
    residualScore(Math.max(0, r.oilTemperatureResidual), tol.oilTemperature),
    limitCap(x.oilTemperature, ENGINE_LIMITS.oilTemperatureMax, true)
  );
  const vibScore = Math.min(
    residualScore(Math.max(0, r.vibrationResidual), tol.vibration),
    limitCap(x.vibration, ENGINE_LIMITS.vibrationMax, true)
  );
  const fuelScore = residualScore(Math.abs(r.fuelFlowResidual), tol.fuelFlow);
  const battScore = scoreRange(x.batteryVoltage, 25.8, 28.8, ENGINE_LIMITS.batteryMin, ENGINE_LIMITS.batteryMax);
  const altScore = scoreRange(x.alternatorCurrent, 4, 45, ENGINE_LIMITS.alternatorMin, 60);

  return [
    {
      key: "THERMAL",
      label: "Thermal / Cooling",
      score: Math.min(chtScore, egtScore),
      detail: `CHT ${x.cht.toFixed(0)} °C (expected ${(x.cht - r.chtResidual).toFixed(0)}), EGT ${x.egt.toFixed(0)} °C (expected ${(x.egt - r.egtResidual).toFixed(0)})`
    },
    {
      key: "LUBRICATION",
      label: "Lubrication",
      score: Math.min(oilPScore, oilTScore),
      detail: `Oil ${x.oilPressure.toFixed(2)} bar (expected ${(x.oilPressure - r.oilPressureResidual).toFixed(2)}), ${x.oilTemperature.toFixed(0)} °C`
    },
    {
      key: "MECHANICAL",
      label: "Mechanical / Vibration",
      score: vibScore,
      detail: `Vibration ${x.vibration.toFixed(2)} g (expected ${(x.vibration - r.vibrationResidual).toFixed(2)})`
    },
    {
      key: "FUEL",
      label: "Fuel / Injection",
      score: Math.min(fuelScore, egtScore * 0.5 + 50),
      detail: `Fuel flow ${x.fuelFlow.toFixed(1)} L/h (expected ${(x.fuelFlow - r.fuelFlowResidual).toFixed(1)})`
    },
    {
      key: "ELECTRICAL",
      label: "Electrical / Ignition",
      score: Math.min(battScore, altScore),
      detail: `Battery ${x.batteryVoltage.toFixed(1)} V, alternator ${x.alternatorCurrent.toFixed(1)} A`
    }
  ];
}

export function calculateHealth(x: Telemetry): Health {
  if (x.engineState !== "RUNNING") {
    return {
      ehi: 100,
      state: "STANDBY",
      faults: [],
      explanations:
        x.engineState === "OFF"
          ? ["Engine is off. Health is assessed while the engine is running."]
          : ["Engine is changing state; health assessment resumes once it is running steadily."],
      rulHours: 0,
      degradation: 0,
      subsystems: []
    };
  }

  const subsystems = subsystemScores(x);
  const r = computePhysicsResiduals(x);
  const e = getExpected(x);

  let ehi = subsystems.reduce((s, sub) => s + sub.score * WEIGHTS[sub.key], 0);
  const worst = Math.min(...subsystems.map((s) => s.score));
  // A single failing subsystem must pull the index down even if others are fine.
  ehi = Math.min(ehi, worst + 45);
  ehi = clamp(ehi, 0, 100);

  const faults: string[] = [];
  const explanations: string[] = [];

  if (r.chtResidual > RESIDUAL_TOLERANCE.cht || x.cht > ENGINE_LIMITS.chtMax) {
    faults.push("Cylinder head running hot");
    explanations.push(
      `CHT is ${x.cht.toFixed(0)} °C, ${r.chtResidual.toFixed(0)} °C above what a healthy engine shows at this throttle (${e.cht.toFixed(0)} °C).`
    );
  }
  if (r.egtResidual > RESIDUAL_TOLERANCE.egt || x.egt > ENGINE_LIMITS.egtMax) {
    faults.push("Exhaust gas temperature high");
    explanations.push(
      `EGT is ${x.egt.toFixed(0)} °C against an expected ${e.egt.toFixed(0)} °C — combustion is running hot (lean mixture, timing or cooling).`
    );
  }
  if (-r.oilPressureResidual > RESIDUAL_TOLERANCE.oilPressure || x.oilPressure < ENGINE_LIMITS.oilPressureMin) {
    faults.push("Low oil pressure");
    explanations.push(
      `Oil pressure is ${x.oilPressure.toFixed(2)} bar; a healthy engine would hold about ${e.oilPressure.toFixed(2)} bar here.`
    );
  }
  if (r.oilTemperatureResidual > RESIDUAL_TOLERANCE.oilTemperature || x.oilTemperature > ENGINE_LIMITS.oilTemperatureMax) {
    faults.push("Oil temperature high");
    explanations.push(`Oil temperature is ${x.oilTemperature.toFixed(0)} °C (expected ${e.oilTemperature.toFixed(0)} °C).`);
  }
  if (r.vibrationResidual > RESIDUAL_TOLERANCE.vibration || x.vibration > ENGINE_LIMITS.vibrationMax) {
    faults.push("Abnormal vibration");
    explanations.push(
      `Vibration is ${x.vibration.toFixed(2)} g against an expected ${e.vibration.toFixed(2)} g — check propeller balance, mounts and bearings.`
    );
  }
  if (Math.abs(r.fuelFlowResidual) > RESIDUAL_TOLERANCE.fuelFlow) {
    faults.push("Fuel flow off-nominal");
    explanations.push(`Fuel flow is ${x.fuelFlow.toFixed(1)} L/h, expected ${e.fuelFlow.toFixed(1)} L/h for this power setting.`);
  }
  if (x.batteryVoltage < 25.8 || x.alternatorCurrent < 4) {
    faults.push("Charging system abnormal");
    explanations.push(
      `Battery ${x.batteryVoltage.toFixed(1)} V with alternator output ${x.alternatorCurrent.toFixed(1)} A — the alternator may not be charging.`
    );
  }

  let state: Health["state"] = "NORMAL";
  if (ehi < 55 || worst < 25) state = "CRITICAL";
  else if (ehi < 70 || worst < 50) state = "DEGRADED";
  else if (ehi < 88 || faults.length > 0) state = "WARNING";

  const degradation = Math.max(0, 100 - ehi);

  return {
    ehi,
    state,
    faults,
    explanations,
    rulHours: 0,
    degradation,
    subsystems
  };
}
