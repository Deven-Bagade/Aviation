import { AnomalyResult, FaultPrediction, RulEstimate, TrendPoint } from "./types";
import { FAULT_INFO } from "./diagnosis";

export function buildRecommendation(
  anomaly: AnomalyResult | null,
  faultPrediction: FaultPrediction | null,
  rul: RulEstimate | null,
  trends: TrendPoint[],
  aiDegraded: boolean = false
): string {
  if (aiDegraded) {
    return "AI analytics unavailable for this reading (model output was invalid) — this is NOT a nominal result. Rely on the physics-based health checks until this is resolved.";
  }

  if (!anomaly && !faultPrediction) {
    return "AI models not loaded — showing physics-based checks only.";
  }

  if (faultPrediction && faultPrediction.label !== "NONE" && faultPrediction.confidence >= 0.55) {
    const info = FAULT_INFO[faultPrediction.label];
    const eta = rul ? ` At the current wear rate, about ${rul.blendedHours.toFixed(rul.blendedHours < 10 ? 1 : 0)} h remain before the worst subsystem reaches its wear limit.` : "";
    return `${info?.title ?? faultPrediction.label} detected (${(faultPrediction.confidence * 100).toFixed(0)} % confidence). ${info?.actions.join(". ") ?? "Inspect the affected subsystem"}.${eta}`;
  }

  if (anomaly?.isAnomalous) {
    return "The sensor pattern is outside what the AI learned from healthy engines, but it does not match a known fault yet. Monitor closely and review the sensors driving the anomaly score.";
  }

  if (trends.filter((t) => t.direction === "RISING").length >= 3) {
    return "Several parameters are rising together. No fault is flagged yet — watch for early-stage degradation.";
  }

  return "Engine behaves like a healthy engine at this power setting. No action needed.";
}
