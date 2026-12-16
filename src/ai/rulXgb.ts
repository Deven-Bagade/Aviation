// src/ai/rulXgb.ts
//
// Runs the XGBoost RUL model (converted to ONNX) client-side, the same way
// models.ts loads the TF.js anomaly/classifier/rul models. Drop this file
// into src/ai/, then wire it in per the integration notes.

import { ort, MODEL_BASE } from "./ortRuntime";
import { buildFeatureVector } from "./features";
import { RulEstimate } from "./types";
import { DegradationState, Telemetry } from "../types";

const MODEL_URL = `${MODEL_BASE}/rul_xgb/model.onnx`;
const META_URL = `${MODEL_BASE}/rul_xgb/meta.json`;

let session: ort.InferenceSession | null = null;
let ioNames: { input: string; output: string; log1p: boolean } | null = null;
let loadPromise: Promise<boolean> | null = null;
export function loadRulXgbModel(): Promise<boolean> {
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      const [sess, meta] = await Promise.all([
        ort.InferenceSession.create(MODEL_URL, { executionProviders: ["wasm"] }),
        fetch(META_URL, { cache: "no-store" }).then((r) => r.json())
      ]);
      session = sess;
      ioNames = { input: meta.input_name, output: meta.output_name, log1p: meta.output_transform === "log1p" };
      return true;
    } catch (err) {
      console.warn("RUL XGBoost (ONNX) model failed to load:", err);
      return false;
    }
  })();

  return loadPromise;
}

export async function runRulEstimationXgb(
  t: Telemetry,
  degradation: DegradationState
): Promise<RulEstimate | null> {
  if (!session || !ioNames) return null;

  const features = buildFeatureVector(t); // 16 normalized values, featureConfig.json order
  if (features.some((v) => !Number.isFinite(v)) || !Number.isFinite(degradation.overallDegradation)) {
    return null;
  }

  // Trained by scripts/train_xgb.py with degradation scaled to 0..1.
  const degradationValue = degradation.overallDegradation / 100;

  const inputData = Float32Array.from([...features, degradationValue]);
  const tensor = new ort.Tensor("float32", inputData, [1, inputData.length]);

  const results = await session.run({ [ioNames.input]: tensor });
  const rawOutput = results[ioNames.output].data as Float32Array;

  // XGBoost was trained to predict RUL hours directly - no *scale needed
  // (unlike the TF.js model, which outputs a 0-1 value multiplied by 5000).
  const mlHours = Math.min(5000, Math.max(0, ioNames.log1p ? Math.expm1(rawOutput[0]) : rawOutput[0]));

  const physicsHours = Math.min(
    5000,
    Math.min(...degradation.subsystems.map((s) => s.estimatedHoursRemaining))
  );

  return { mlHours, physicsHours, blendedHours: (mlHours + physicsHours) / 2 };
}