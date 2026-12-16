import { Telemetry } from "../types";
import nominalModel from "./nominalModel.json";

/**
 * PHYSICS-INFORMED RESIDUAL FEATURES
 * ============================================================
 * expected = nominal response of a HEALTHY engine at the current
 *            engine speed, throttle, altitude and ambient temperature
 *            (calibrated from the physics
 *            simulator by scripts/generate-dataset.js)
 * residual = actual sensor value - expected value
 *
 * A healthy engine keeps every residual near zero. Faults push one
 * or more residuals away from zero in a characteristic pattern,
 * which is what the AI models learn to recognise.
 * ============================================================
 */

export type ResidualChannel =
  | "cht"
  | "egt"
  | "oilPressure"
  | "oilTemperature"
  | "vibration"
  | "fuelFlow";

export const RESIDUAL_CHANNELS: ResidualChannel[] = [
  "cht",
  "egt",
  "oilPressure",
  "oilTemperature",
  "vibration",
  "fuelFlow"
];

export type PhysicsResiduals = {
  chtResidual: number;
  egtResidual: number;
  oilPressureResidual: number;
  oilTemperatureResidual: number;
  vibrationResidual: number;
  fuelFlowResidual: number;
};

export type ExpectedValues = Record<ResidualChannel, number>;

type ChannelModel = { coef: number[]; rmse: number };
export type NominalModel = {
  basis?: string[];
  channels: Record<ResidualChannel, ChannelModel>;
  timeConstants?: Partial<Record<ResidualChannel, number>>;
};
let MODEL = nominalModel as unknown as NominalModel;
let CHANNELS = MODEL.channels;

/** Used by the offline dataset generator to inject a freshly calibrated model. */
export function setNominalModel(model: NominalModel) {
  MODEL = model;
  CHANNELS = model.channels;
}

function basisValue(term: string, t: number, a: number, b: number, h: number): number {
  switch (term) {
    case "h": return h;
    case "h2": return h * h;
    case "ht": return h * t;
    case "1": return 1;
    case "t": return t;
    case "t2": return t * t;
    case "t3": return t * t * t;
    case "a": return a;
    case "a2": return a * a;
    case "at": return a * t;
    case "b": return b;
    case "bt": return b * t;
    default: return 0;
  }
}

function evaluate(channel: ResidualChannel, rpm: number, throttle: number, altitudeM: number, ambientC: number): number {
  const coef = CHANNELS[channel].coef;
  const terms = MODEL.basis ?? [];
  const t = Math.max(0, Math.min(1.1, rpm / 4000));
  const h = Math.max(0, Math.min(1, throttle));
  const a = altitudeM / 1000;
  const b = (ambientC - 15) / 10;
  let v = 0;
  for (let i = 0; i < coef.length; i++) v += coef[i] * basisValue(terms[i], t, a, b, h);
  return v;
}

/** Model fit error (1 sigma) of each channel, from calibration. */
export function nominalRmse(channel: ResidualChannel): number {
  return CHANNELS[channel].rmse;
}

export function expectedValues(t: Pick<Telemetry, "rpm" | "throttle" | "altitude" | "ambientTemperature">): ExpectedValues {
  return {
    cht: evaluate("cht", t.rpm, t.throttle, t.altitude, t.ambientTemperature),
    egt: evaluate("egt", t.rpm, t.throttle, t.altitude, t.ambientTemperature),
    oilPressure: evaluate("oilPressure", t.rpm, t.throttle, t.altitude, t.ambientTemperature),
    oilTemperature: evaluate("oilTemperature", t.rpm, t.throttle, t.altitude, t.ambientTemperature),
    vibration: evaluate("vibration", t.rpm, t.throttle, t.altitude, t.ambientTemperature),
    fuelFlow: evaluate("fuelFlow", t.rpm, t.throttle, t.altitude, t.ambientTemperature)
  };
}

const ZERO: PhysicsResiduals = {
  chtResidual: 0,
  egtResidual: 0,
  oilPressureResidual: 0,
  oilTemperatureResidual: 0,
  vibrationResidual: 0,
  fuelFlowResidual: 0
};

/**
 * Static (steady-state) residuals. Prefer getResiduals(), which uses the
 * dynamic twin's values when the telemetry stream carries them.
 */
export function computePhysicsResiduals(t: Telemetry): PhysicsResiduals {
  if (t.residuals) return t.residuals;
  if (t.engineState !== "RUNNING") return ZERO;

  const e = expectedValues(t);

  return {
    chtResidual: t.cht - e.cht,
    egtResidual: t.egt - e.egt,
    oilPressureResidual: t.oilPressure - e.oilPressure,
    oilTemperatureResidual: t.oilTemperature - e.oilTemperature,
    vibrationResidual: t.vibration - e.vibration,
    fuelFlowResidual: t.fuelFlow - e.fuelFlow
  };
}

/** Expected values attached by the dynamic twin, else steady-state values. */
export function getExpected(t: Telemetry): ExpectedValues {
  return (t.expected as ExpectedValues | undefined) ?? expectedValues(t);
}

/* ============================================================
 * DYNAMIC PHYSICS TWIN
 * ============================================================
 * Runs next to the engine. For every new sensor frame it moves its
 * own "expected" values toward the healthy steady state using the
 * same first-order thermal / pressure lags as the real hardware
 * (time constants identified from the simulator). This keeps the
 * residuals near zero during normal throttle changes, so only real
 * faults stand out.
 * ============================================================ */

const DEFAULT_TAU: Record<ResidualChannel, number> = {
  cht: 18,
  egt: 4,
  oilTemperature: 25,
  oilPressure: 2,
  vibration: 0,
  fuelFlow: 0
};

export class PhysicsTwin {
  private state: ExpectedValues | null = null;
  private lastTimestamp: number | null = null;

  reset() {
    this.state = null;
    this.lastTimestamp = null;
  }

  /** Returns a copy of the frame with `expected` and `residuals` attached. */
  update(t: Telemetry): Telemetry {
    const dt =
      this.lastTimestamp === null ? 0 : Math.max(0, Math.min(2, (t.timestamp - this.lastTimestamp) / 1000));
    this.lastTimestamp = t.timestamp;

    if (t.engineState !== "RUNNING") {
      this.state = null;
      return { ...t, expected: undefined, residuals: { ...ZERO } };
    }

    const target = expectedValues(t);
    if (!this.state) {
      // First running frame: start the twin where the engine actually is.
      this.state = {
        cht: t.cht,
        egt: t.egt,
        oilPressure: t.oilPressure,
        oilTemperature: t.oilTemperature,
        vibration: target.vibration,
        fuelFlow: target.fuelFlow
      };
    }

    const tau = { ...DEFAULT_TAU, ...(MODEL.timeConstants ?? {}) };
    const next = { ...this.state };
    for (const c of RESIDUAL_CHANNELS) {
      const k = tau[c] ?? 0;
      next[c] = k <= 0 ? target[c] : next[c] + (target[c] - next[c]) * (1 - Math.exp(-dt / k));
    }
    this.state = next;

    const residuals: PhysicsResiduals = {
      chtResidual: t.cht - next.cht,
      egtResidual: t.egt - next.egt,
      oilPressureResidual: t.oilPressure - next.oilPressure,
      oilTemperatureResidual: t.oilTemperature - next.oilTemperature,
      vibrationResidual: t.vibration - next.vibration,
      fuelFlowResidual: t.fuelFlow - next.fuelFlow
    };

    return { ...t, expected: next, residuals };
  }
}
