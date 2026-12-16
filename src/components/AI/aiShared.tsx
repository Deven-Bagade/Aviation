import { AIInsight } from "../../ai/types";
import { FAULT_INFO } from "../../ai/diagnosis";
import { featureLabel } from "../../ai/features";
import { RESIDUAL_TOLERANCE } from "../../health";
import { Telemetry } from "../../types";

export const STATUS_TEXT: Record<AIInsight["status"], string> = {
  STANDBY: "Standby",
  NORMAL: "Healthy",
  WARNING: "Attention",
  CRITICAL: "Critical"
};

export function faultTitle(label: string | null | undefined): string {
  if (!label) return "—";
  return FAULT_INFO[label]?.title ?? label.replace(/_/g, " ").toLowerCase();
}

/** One-line plain-language headline for the current AI verdict. */
export function verdictHeadline(insight: AIInsight): { headline: string; sentence: string } {
  if (!insight.active) {
    return {
      headline: "Engine not running",
      sentence: "Start the engine to begin live AI health monitoring."
    };
  }
  const fault = insight.faultPrediction;
  if (fault && fault.label !== "NONE" && fault.confidence >= 0.55) {
    const info = FAULT_INFO[fault.label];
    return {
      headline: `${info?.title ?? fault.label} detected`,
      sentence: info?.plain ?? "The AI recognises a known fault pattern."
    };
  }
  if (insight.anomalyAlert) {
    return {
      headline: "Unusual behaviour detected",
      sentence: "Sensor readings form a pattern the AI never saw on a healthy engine, but it does not match a known fault yet."
    };
  }
  if (insight.issues.length > 0) {
    return {
      headline: insight.issues[0].title,
      sentence: insight.issues[0].detail
    };
  }
  return {
    headline: "Engine healthy",
    sentence: "Every sensor matches what the physics twin expects from a healthy engine at this power setting."
  };
}

export type ResidualRow = {
  key: keyof typeof RESIDUAL_TOLERANCE;
  label: string;
  unit: string;
  actual: number;
  expected: number | null;
  residual: number;
  tolerance: number;
  /** Which direction is harmful */
  bad: "high" | "low" | "both";
  digits: number;
};

export function residualRows(t: Telemetry, insight: AIInsight): ResidualRow[] {
  const e = insight.expected;
  const r = insight.residuals;
  const row = (
    key: ResidualRow["key"],
    label: string,
    unit: string,
    actual: number,
    residual: number,
    bad: ResidualRow["bad"],
    digits: number
  ): ResidualRow => ({
    key,
    label,
    unit,
    actual,
    expected: e ? e[key] : null,
    residual,
    tolerance: RESIDUAL_TOLERANCE[key],
    bad,
    digits: Math.max(1, digits)
  });
  return [
    row("cht", "Cylinder head temp", "°C", t.cht, r.chtResidual, "high", 0),
    row("egt", "Exhaust gas temp", "°C", t.egt, r.egtResidual, "high", 0),
    row("oilPressure", "Oil pressure", "bar", t.oilPressure, r.oilPressureResidual, "low", 2),
    row("oilTemperature", "Oil temperature", "°C", t.oilTemperature, r.oilTemperatureResidual, "high", 0),
    row("vibration", "Vibration", "g", t.vibration, r.vibrationResidual, "high", 2),
    row("fuelFlow", "Fuel flow", "L/h", t.fuelFlow, r.fuelFlowResidual, "both", 1)
  ];
}

export function residualState(row: ResidualRow): "ok" | "warn" | "crit" {
  const harmful = row.bad === "high" ? row.residual : row.bad === "low" ? -row.residual : Math.abs(row.residual);
  if (harmful > row.tolerance * 2.5) return "crit";
  if (harmful > row.tolerance) return "warn";
  return "ok";
}

/** Diverging bar: residual relative to 3x tolerance. */
export function ResidualBar({ row }: { row: ResidualRow }) {
  const span = row.tolerance * 3;
  const pct = Math.max(-1, Math.min(1, row.residual / span)) * 50;
  const tolPct = (row.tolerance / span) * 50;
  const state = residualState(row);
  return (
    <div className="residual-bar" title={`Tolerance ±${row.tolerance} ${row.unit}`}>
      <span className="residual-bar__band" style={{ left: `${50 - tolPct}%`, width: `${tolPct * 2}%` }} />
      <span className="residual-bar__zero" />
      <span
        className={`residual-bar__fill ${state}`}
        style={pct >= 0 ? { left: "50%", width: `${pct}%` } : { left: `${50 + pct}%`, width: `${-pct}%` }}
      />
    </div>
  );
}

export function PercentBar({ value, tone = "accent", max = 1 }: { value: number; tone?: string; max?: number }) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div className="pct-bar">
      <span className={`pct-bar__fill ${tone}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export { featureLabel };

export function fmtHours(h: number | null | undefined): string {
  if (h === null || h === undefined || !Number.isFinite(h)) return "—";
  if (h >= 1000) return `${(h / 1000).toFixed(1)}k`;
  if (h >= 100) return h.toFixed(0);
  if (h >= 10) return h.toFixed(0);
  return h.toFixed(1);
}
