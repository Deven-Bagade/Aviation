import * as tf from "@tensorflow/tfjs";
import faultLabels from "./faultLabels.json";
import { buildFeatureVector, FEATURE_KEYS } from "./features";
import { getExpected } from "./physicsResidual";
import { AnomalyResult, FaultPrediction, RulEstimate } from "./types";
import { DegradationState, Telemetry } from "../types";

// src/ai/models.ts

const MODEL_BASE = `${import.meta.env.BASE_URL}models/ai`;

let anomalyModel: tf.LayersModel | null = null;
let anomalyMeta: { threshold: number } | null = null;
let classifierModel: tf.LayersModel | null = null;
let rulModel: tf.LayersModel | null = null;
let rulMeta: { scale: number; transform?: string } | null = null;

let loaded = false;
let loadPromise: Promise<boolean> | null = null;


function hasInvalidValues(arr: number[]): boolean {
  return arr.some((v) => !Number.isFinite(v));
}
export function loadAIModels(): Promise<boolean> {
  if (loadPromise) return loadPromise;

  // Cache-bust every load so Electron/Chromium never serves a stale
  // model.json/weights.bin from a previous training run. Without this,
  // retraining models on disk can silently have no effect on the running
  // app until the browser's cache happens to be invalidated some other way.
  const v = Date.now();
  const noCacheFetch: RequestInit = { cache: "no-store" };

  loadPromise = (async () => {
    try {
      const [ae, aeMeta, clf, rul, rulM] = await Promise.all([
        tf.loadLayersModel(`${MODEL_BASE}/anomaly/model.json?v=${v}`, { requestInit: noCacheFetch }),
        fetch(`${MODEL_BASE}/anomaly/meta.json?v=${v}`, noCacheFetch).then((r) => r.json()),
        tf.loadLayersModel(`${MODEL_BASE}/classifier/model.json?v=${v}`, { requestInit: noCacheFetch }),
        tf.loadLayersModel(`${MODEL_BASE}/rul/model.json?v=${v}`, { requestInit: noCacheFetch }),
        fetch(`${MODEL_BASE}/rul/meta.json?v=${v}`, noCacheFetch).then((r) => r.json())
      ]);

      anomalyModel = ae;
      anomalyMeta = aeMeta;
      classifierModel = clf;
      rulModel = rul;
      rulMeta = rulM;
      loaded = true;
      return true;
    } catch (err) {
      console.warn("AI models not available, falling back to rule-based analytics:", err);
      loaded = false;
      return false;
    }
  })();

  return loadPromise;
}

export function runAnomalyDetection(t: Telemetry): AnomalyResult | null {
  if (!anomalyModel || !anomalyMeta) return null;

  const features = buildFeatureVector(t);
  if (hasInvalidValues(features)) {
    console.warn("[AI] Anomaly detection skipped: non-finite feature vector", features);
    return null;
  }

  const input = tf.tensor2d([features]);
  const recon = anomalyModel.predict(input) as tf.Tensor;
  const reconArr = Array.from(recon.dataSync());
  input.dispose();
  recon.dispose();

  if (hasInvalidValues(reconArr)) {
    console.warn("[AI] Anomaly detection skipped: model produced non-finite output — model may need retraining.");
    return null;
  }

  const perFeatureError = FEATURE_KEYS.map((key, i) => ({
    key,
    error: Math.pow(features[i] - reconArr[i], 2)
  }));

  const score = perFeatureError.reduce((s, f) => s + f.error, 0) / perFeatureError.length;
  const normalizedScore = Math.min(2, score / (anomalyMeta.threshold || 1e-6));

  return {
    score,
    normalizedScore,
    isAnomalous: score > anomalyMeta.threshold,
    perFeatureError: perFeatureError.sort((a, b) => b.error - a.error)
  };
}

export function runFaultClassification(t: Telemetry): FaultPrediction | null {
  if (!classifierModel) return null;

  const features = buildFeatureVector(t);
  if (hasInvalidValues(features)) return null;

  const input = tf.tensor2d([features]);
  const output = classifierModel.predict(input) as tf.Tensor;
  const probs = Array.from(output.dataSync());
  input.dispose();
  output.dispose();

  if (hasInvalidValues(probs)) {
    console.warn("[AI] Fault classification skipped: model produced non-finite output — model may need retraining.");
    return null;
  }

  const distribution = faultLabels
    .map((label, i) => ({ label, probability: probs[i] }))
    .sort((a, b) => b.probability - a.probability);

  return { label: distribution[0].label, confidence: distribution[0].probability, distribution };
}

// Counterfactual feature attribution for the classifier: for each input,
// how much does the predicted class's probability drop when that input is
// replaced by what a HEALTHY engine would show right now (expected value
// from the physics twin, zero residual)? This answers "which readings made
// the model decide this".
export function runFaultAttribution(t: Telemetry): { key: string; contribution: number }[] | null {
  if (!classifierModel) return null;

  const base = buildFeatureVector(t);
  const e = getExpected(t);
  const healthy = buildFeatureVector({
    ...t,
    cht: e.cht,
    egt: e.egt,
    oilPressure: e.oilPressure,
    oilTemperature: e.oilTemperature,
    vibration: e.vibration,
    fuelFlow: e.fuelFlow,
    batteryVoltage: 27.2,
    alternatorCurrent: Math.max(t.alternatorCurrent, 8 + 10 * t.throttle),
    residuals: { chtResidual: 0, egtResidual: 0, oilPressureResidual: 0, oilTemperatureResidual: 0, vibrationResidual: 0, fuelFlowResidual: 0 }
  });

  const rows = [base, ...FEATURE_KEYS.map((_, i) => base.map((v, k) => (k === i ? healthy[i] : v)))];
  const input = tf.tensor2d(rows);
  const out = classifierModel.predict(input) as tf.Tensor;
  const probs = out.arraySync() as number[][];
  input.dispose();
  out.dispose();

  const baseProbs = probs[0];
  const predictedClass = baseProbs.indexOf(Math.max(...baseProbs));
  const contributions = FEATURE_KEYS.map((key, i) => ({
    key,
    contribution: Math.max(0, baseProbs[predictedClass] - probs[i + 1][predictedClass])
  }));

  const total = contributions.reduce((sum, c) => sum + c.contribution, 0);
  if (total < 1e-4) return null;
  return contributions
    .map((c) => ({ ...c, contribution: c.contribution / total }))
    .sort((a, b) => b.contribution - a.contribution);
}

export function runRulEstimation(t: Telemetry, degradation: DegradationState): RulEstimate | null {
  if (!rulModel || !rulMeta) return null;

  const features = buildFeatureVector(t);
  if (hasInvalidValues(features) || !Number.isFinite(degradation.overallDegradation)) return null;

  const input = tf.tensor2d([[...features, degradation.overallDegradation / 100]]);
  const output = rulModel.predict(input) as tf.Tensor;
  const normalized = output.dataSync()[0];
  input.dispose();
  output.dispose();

  if (!Number.isFinite(normalized)) {
    console.warn("[AI] RUL estimation skipped: model produced non-finite output — model may need retraining.");
    return null;
  }

  const mlHours =
    rulMeta.transform === "log1p"
      ? Math.max(0, Math.expm1(normalized * rulMeta.scale))
      : Math.max(0, normalized * rulMeta.scale);
  const physicsHours = Math.min(5000, Math.min(...degradation.subsystems.map((s) => s.estimatedHoursRemaining)));

  return { mlHours, physicsHours, blendedHours: (mlHours + physicsHours) / 2 };
}