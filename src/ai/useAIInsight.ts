import { useEffect, useRef, useState } from "react";

import { Telemetry, DegradationState } from "../types";
import { AIInsight, RulEstimate, FaultPrediction, InsightTimelinePoint } from "./types";

import { loadRulXgbModel, runRulEstimationXgb } from "./rulXgb";
import { loadClassifierXgbModel, runFaultClassificationXgb } from "./classifierXgb";

import {
  loadAIModels,
  runAnomalyDetection,
  runFaultClassification,
  runFaultAttribution,
  runRulEstimation
} from "./models";

import { analyzeTrends } from "./trend";
import { explainAnomaly, explainFault } from "./explain";
import { buildRecommendation } from "./maintenance";
import { computePhysicsResiduals, getExpected } from "./physicsResidual";
import { diagnose, overallStatus } from "./diagnosis";
import { calculateHealth } from "../health";

import {
  createInitialDegradationState,
  updateDegradation
} from "../simulation/degradation";

/*
 * ============================================================
 * useAIInsight
 * ------------------------------------------------------------
 * Runs the full AI pipeline on a live telemetry stream:
 *   physics residuals -> anomaly autoencoder -> fault classifier
 *   (XGBoost/ONNX, falls back to TF.js) -> RUL regressor -> trend
 *   analysis -> explanation -> fusion with the rule-based health
 *   index -> issues mapped to engine parts.
 * Inference is throttled to ~4 Hz to keep the UI smooth.
 * ============================================================
 */

const INFERENCE_INTERVAL_MS = 250;
const TIMELINE_LENGTH = 240;
const ANOMALY_ALPHA = 0.25;
const FAULT_ALPHA = 0.35;

type Options = {
  /** Use an externally maintained wear model (fleet airframes). */
  degradation?: DegradationState;
};

function emptyInsight(telemetry: Telemetry, degradation: DegradationState, modelsLoaded: boolean): AIInsight {
  const health = calculateHealth(telemetry);
  return {
    modelsLoaded,
    active: false,
    aiDegraded: false,
    anomaly: null,
    smoothedAnomaly: null,
    anomalyAlert: false,
    faultPrediction: null,
    attribution: null,
    trends: [],
    rul: null,
    explanation: null,
    recommendation: modelsLoaded
      ? "Engine is not running. Start the engine to begin AI health monitoring."
      : "Loading AI models…",
    health,
    degradation,
    residuals: computePhysicsResiduals(telemetry),
    expected: null,
    issues: [],
    status: "STANDBY",
    sources: { anomaly: "Autoencoder (TF.js)", classifier: null, rul: null },
    timeline: []
  };
}

export function useAIInsight(
  telemetry: Telemetry,
  history: Telemetry[],
  options: Options = {}
): AIInsight {
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [rulXgbLoaded, setRulXgbLoaded] = useState(false);
  const [classifierXgbLoaded, setClassifierXgbLoaded] = useState(false);

  const xgbRulRef = useRef<RulEstimate | null>(null);
  const xgbFaultRef = useRef<FaultPrediction | null>(null);

  const internalDegradation = useRef<DegradationState>(createInitialDegradationState());
  const lastTimestampRef = useRef<number | null>(null);
  const lastInferenceRef = useRef(0);
  const smoothAnomalyRef = useRef<number | null>(null);
  const anomalyAlertRef = useRef(false);
  const smoothFaultRef = useRef<Record<string, number> | null>(null);
  const timelineRef = useRef<InsightTimelinePoint[]>([]);

  const historyRef = useRef(history);
  historyRef.current = history;

  const [insight, setInsight] = useState<AIInsight>(() =>
    emptyInsight(telemetry, options.degradation ?? internalDegradation.current, false)
  );

  useEffect(() => {
    let cancelled = false;
    loadAIModels().then((ok) => !cancelled && setModelsLoaded(ok));
    loadRulXgbModel().then((ok) => !cancelled && setRulXgbLoaded(ok));
    loadClassifierXgbModel().then((ok) => !cancelled && setClassifierXgbLoaded(ok));
    return () => {
      cancelled = true;
    };
  }, []);

  // Wear model (only when no external one is supplied).
  useEffect(() => {
    if (options.degradation) return;
    const dt =
      lastTimestampRef.current !== null ? (telemetry.timestamp - lastTimestampRef.current) / 1000 : 0;
    lastTimestampRef.current = telemetry.timestamp;
    internalDegradation.current = updateDegradation(internalDegradation.current, telemetry, dt);
  }, [telemetry, options.degradation]);

  // Async ONNX models: run and stash the latest result.
  useEffect(() => {
    if (telemetry.engineState !== "RUNNING") {
      xgbRulRef.current = null;
      xgbFaultRef.current = null;
      return;
    }
    const degradation = options.degradation ?? internalDegradation.current;
    if (rulXgbLoaded) {
      runRulEstimationXgb(telemetry, degradation).then((r) => (xgbRulRef.current = r)).catch(() => {});
    }
    if (classifierXgbLoaded) {
      runFaultClassificationXgb(telemetry).then((r) => (xgbFaultRef.current = r)).catch(() => {});
    }
    // Only every few frames is enough for the async models.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [Math.floor(telemetry.timestamp / INFERENCE_INTERVAL_MS), rulXgbLoaded, classifierXgbLoaded]);

  // Main synchronous pipeline, throttled.
  useEffect(() => {
    const now = telemetry.timestamp;
    if (now - lastInferenceRef.current < INFERENCE_INTERVAL_MS && telemetry.engineState === "RUNNING") return;
    lastInferenceRef.current = now;

    const degradation = options.degradation ?? internalDegradation.current;

    if (telemetry.engineState !== "RUNNING") {
      smoothAnomalyRef.current = null;
      anomalyAlertRef.current = false;
      smoothFaultRef.current = null;
      setInsight(emptyInsight(telemetry, degradation, modelsLoaded));
      return;
    }

    const health = calculateHealth(telemetry);
    const trends = analyzeTrends(historyRef.current);
    const residuals = computePhysicsResiduals(telemetry);
    const expected = getExpected(telemetry);

    if (!modelsLoaded) {
      const issues = diagnose(telemetry, null);
      setInsight({
        ...emptyInsight(telemetry, degradation, false),
        active: true,
        health,
        trends,
        residuals,
        expected,
        issues,
        status: overallStatus(health, issues),
        recommendation: "AI models are loading — showing physics-based checks only."
      });
      return;
    }

    const anomaly = runAnomalyDetection(telemetry);

    // Smoothed anomaly + hysteresis so the alert does not flicker.
    let smoothed = smoothAnomalyRef.current;
    if (anomaly) {
      smoothed = smoothed === null ? anomaly.normalizedScore : smoothed + ANOMALY_ALPHA * (anomaly.normalizedScore - smoothed);
      smoothAnomalyRef.current = smoothed;
      if (!anomalyAlertRef.current && smoothed > 1.0) anomalyAlertRef.current = true;
      if (anomalyAlertRef.current && smoothed < 0.8) anomalyAlertRef.current = false;
    }

    const xgbFault = classifierXgbLoaded ? xgbFaultRef.current : null;
    const rawFault = xgbFault ?? runFaultClassification(telemetry);

    // Smooth class probabilities over time for a stable read-out.
    let faultPrediction: FaultPrediction | null = null;
    if (rawFault) {
      const prev = smoothFaultRef.current;
      const next: Record<string, number> = {};
      for (const d of rawFault.distribution) {
        next[d.label] = prev && prev[d.label] !== undefined ? prev[d.label] + FAULT_ALPHA * (d.probability - prev[d.label]) : d.probability;
      }
      smoothFaultRef.current = next;
      const distribution = Object.entries(next)
        .map(([label, probability]) => ({ label, probability }))
        .sort((a, b) => b.probability - a.probability);
      faultPrediction = { label: distribution[0].label, confidence: distribution[0].probability, distribution };
    }

    const attribution = runFaultAttribution(telemetry);
    const xgbRul = rulXgbLoaded ? xgbRulRef.current : null;
    const rul = xgbRul ?? runRulEstimation(telemetry, degradation);

    const aiDegraded = anomaly === null && faultPrediction === null;

    const explanation =
      faultPrediction && faultPrediction.label !== "NONE" && faultPrediction.confidence >= 0.55
        ? explainFault(faultPrediction, attribution)
        : anomaly
          ? explainAnomaly({ ...anomaly, isAnomalous: anomalyAlertRef.current })
          : null;

    const issues = diagnose(telemetry, {
      faultLabel: faultPrediction?.label ?? null,
      confidence: faultPrediction?.confidence ?? 0,
      anomalyRatio: smoothed,
      isAnomalous: anomalyAlertRef.current
    });

    const recommendation = buildRecommendation(
      anomaly ? { ...anomaly, isAnomalous: anomalyAlertRef.current } : null,
      faultPrediction,
      rul,
      trends,
      aiDegraded
    );

    const point: InsightTimelinePoint = {
      t: now,
      anomaly: smoothed,
      faultConfidence: faultPrediction && faultPrediction.label !== "NONE" ? faultPrediction.confidence : 0,
      faultLabel: faultPrediction?.label ?? null,
      rul: rul?.blendedHours ?? null,
      ehi: health.ehi
    };
    timelineRef.current = [...timelineRef.current, point].slice(-TIMELINE_LENGTH);

    setInsight({
      modelsLoaded: true,
      active: true,
      aiDegraded,
      anomaly,
      smoothedAnomaly: smoothed,
      anomalyAlert: anomalyAlertRef.current,
      faultPrediction,
      attribution,
      trends,
      rul,
      explanation,
      recommendation,
      health,
      degradation,
      residuals,
      expected,
      issues,
      status: overallStatus(health, issues),
      sources: {
        anomaly: "Autoencoder neural network (TF.js)",
        classifier: xgbFault ? "XGBoost (ONNX Runtime)" : rawFault ? "Neural network (TF.js)" : null,
        rul: xgbRul ? "XGBoost (ONNX Runtime) + physics wear model" : rul ? "Neural network (TF.js) + physics wear model" : null
      },
      timeline: timelineRef.current
    });
  }, [telemetry, modelsLoaded, rulXgbLoaded, classifierXgbLoaded, options.degradation]);

  return insight;
}
