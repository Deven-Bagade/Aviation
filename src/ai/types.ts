import type { DegradationState, Health } from "../types";
import type { Issue } from "./diagnosis";
import type { ExpectedValues, PhysicsResiduals } from "./physicsResidual";

export type AnomalyResult = {
  score: number;
  normalizedScore: number;
  isAnomalous: boolean;
  perFeatureError: { key: string; error: number }[];
};

export type FaultPrediction = {
  label: string;
  confidence: number;
  distribution: { label: string; probability: number }[];
};

export type TrendPoint = {
  key: string;
  label: string;
  slopePerMinute: number;
  direction: "RISING" | "FALLING" | "STABLE";
  volatility: number;
};

export type RulEstimate = {
  mlHours: number;
  physicsHours: number;
  blendedHours: number;
};

export type Explanation = {
  summary: string;
  topFactors: { key: string; label: string; contribution: number }[];
};

export type InsightTimelinePoint = {
  t: number;
  anomaly: number | null;
  faultConfidence: number | null;
  faultLabel: string | null;
  rul: number | null;
  ehi: number;
};

export type AIInsight = {
  modelsLoaded: boolean;
  /** Engine is running, so the models are being evaluated. */
  active: boolean;
  aiDegraded: boolean; // models loaded, but produced invalid output for this reading
  anomaly: AnomalyResult | null;
  /** Exponentially smoothed anomaly ratio (x threshold) used for alerts. */
  smoothedAnomaly: number | null;
  /** Anomaly alert with hysteresis (on > 1.0, off < 0.8). */
  anomalyAlert: boolean;
  faultPrediction: FaultPrediction | null;
  attribution: { key: string; contribution: number }[] | null;
  trends: TrendPoint[];
  rul: RulEstimate | null;
  explanation: Explanation | null;
  recommendation: string | null;

  health: Health;
  degradation: DegradationState;
  residuals: PhysicsResiduals;
  expected: ExpectedValues | null;
  issues: Issue[];
  status: "STANDBY" | "NORMAL" | "WARNING" | "CRITICAL";
  sources: {
    anomaly: string;
    classifier: string | null;
    rul: string | null;
  };
  timeline: InsightTimelinePoint[];
};
