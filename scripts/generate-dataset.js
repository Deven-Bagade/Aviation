/**
 * DATASET GENERATOR
 * ============================================================
 * Builds the training set for every AI model from the SAME physics
 * simulator the app runs (src/simulation/telemetryEngine.ts), so the
 * models see exactly the data distribution they will meet live.
 *
 *   1. Calibrates the "nominal response" model (healthy engine, steady
 *      state) and writes src/ai/nominalModel.json. physicsResidual.ts
 *      reads that file, so app and training always use the same model.
 *   2. Runs many randomised flights (throttle, altitude, ambient temp,
 *      injected faults, starting wear) and records labelled samples.
 *   3. Writes datasets/telemetry_train.json and refreshes the residual
 *      ranges in src/ai/featureConfig.json.
 *
 * Usage:  npm run ai:dataset      (then npm run ai:train / ai:train:xgb)
 * ============================================================
 */

const fs = require("fs");
const path = require("path");
const { buildSync } = require("esbuild");

const ROOT = path.join(__dirname, "..");
const CACHE = path.join(__dirname, ".cache");
fs.mkdirSync(CACHE, { recursive: true });

// Bundle the TypeScript simulator for Node.
buildSync({
  stdin: {
    contents: `
      export { TelemetryEngine } from "./src/simulation/telemetryEngine";
      export { createInitialDegradationState, updateDegradation } from "./src/simulation/degradation";
      export { PhysicsTwin, setNominalModel } from "./src/ai/physicsResidual";
    `,
    resolveDir: ROOT,
    loader: "ts"
  },
  bundle: true,
  platform: "node",
  format: "cjs",
  outfile: path.join(CACHE, "sim.cjs"),
  logLevel: "error"
});

const { TelemetryEngine, createInitialDegradationState, updateDegradation, PhysicsTwin, setNominalModel } =
  require(path.join(CACHE, "sim.cjs"));

const faultLabels = require("../src/ai/faultLabels.json");
const featureConfigPath = path.join(ROOT, "src/ai/featureConfig.json");
const featureConfig = JSON.parse(fs.readFileSync(featureConfigPath, "utf-8"));

const TICK_MS = 100;
let clock = Date.now();
const realNow = Date.now;
Date.now = () => clock;

function step(engine, ticks) {
  for (let i = 0; i < ticks; i++) {
    clock += TICK_MS;
    engine.tick();
  }
}

/* ------------------------------------------------------------------ */
/* 1. NOMINAL MODEL CALIBRATION                                        */
/* ------------------------------------------------------------------ */

const CHANNELS = ["cht", "egt", "oilPressure", "oilTemperature", "vibration", "fuelFlow"];

// Basis terms (names must match BASIS_TERMS in src/ai/physicsResidual.ts)
// t = engine speed (rpm / 4000), h = throttle 0..1, a = altitude km,
// b = (ambient °C - 15) / 10. Engine speed captures idle correctly.
const BASIS = ["1", "t", "t2", "t3", "a", "a2", "at", "b", "bt", "h", "h2", "ht"];
function basis(rpm, throttle, altitudeM, ambientC) {
  const t = rpm / 4000, h = throttle, a = altitudeM / 1000, b = (ambientC - 15) / 10;
  const v = { "1": 1, t, t2: t * t, t3: t * t * t, a, a2: a * a, at: a * t, b, bt: b * t, h, h2: h * h, ht: h * t };
  return BASIS.map((k) => v[k]);
}

function solveLeastSquares(X, y) {
  const n = X[0].length;
  const A = Array.from({ length: n }, () => new Array(n).fill(0));
  const b = new Array(n).fill(0);
  for (let r = 0; r < X.length; r++) {
    for (let i = 0; i < n; i++) {
      b[i] += X[r][i] * y[r];
      for (let j = 0; j < n; j++) A[i][j] += X[r][i] * X[r][j];
    }
  }
  for (let i = 0; i < n; i++) A[i][i] += 1e-6;
  // Gaussian elimination
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let k = i + 1; k < n; k++) s -= A[i][k] * x[k];
    x[i] = s / A[i][i];
  }
  return x;
}

console.log("Calibrating nominal response model ...");
const calX = [];
const calY = Object.fromEntries(CHANNELS.map((c) => [c, []]));

for (const altitude of [0, 1500, 3000, 4500, 6000]) {
  for (const ambient of [-5, 10, 25, 40]) {
  for (let k = 0; k <= 10; k++) {
    const throttle = k / 10; // includes idle (0 %)
    const e = new TelemetryEngine();
    e.setAltitude(altitude);
    e.setAmbientTemperature(ambient);
    e.executeCommand({ type: "START" });
    e.executeCommand({ type: "SET_THROTTLE", value: throttle });
    step(e, 6000); // 10 minutes -> thermal steady state
    for (let s = 0; s < 20; s++) {
      step(e, 5);
      const t = e.getTelemetry();
      calX.push(basis(t.rpm, t.throttle, t.altitude, t.ambientTemperature));
      for (const c of CHANNELS) calY[c].push(t[c]);
    }
  }
  }
}

const nominal = {
  description:
    "Healthy-engine steady-state response: value = sum(coef[i] * basis[i]) with t = rpm/4000, h = throttle, a = altitude km, b = (ambient C - 15)/10. Generated by scripts/generate-dataset.js from src/simulation/telemetryEngine.ts.",
  basis: BASIS,
  // First-order lag (seconds) the dynamic twin applies per channel,
  // identified from the simulator's thermal / pressure response.
  timeConstants: { cht: 18, egt: 4, oilTemperature: 25, oilPressure: 2, vibration: 0, fuelFlow: 0 },
  channels: {}
};
for (const c of CHANNELS) {
  const coef = solveLeastSquares(calX, calY[c]);
  const pred = calX.map((row) => row.reduce((s, v, i) => s + v * coef[i], 0));
  const rmse = Math.sqrt(pred.reduce((s, p, i) => s + (p - calY[c][i]) ** 2, 0) / pred.length);
  nominal.channels[c] = { coef: coef.map((v) => +v.toFixed(6)), rmse: +rmse.toFixed(4) };
  console.log(`  ${c.padEnd(15)} coef=${coef.map((v) => v.toFixed(3)).join(", ")}  rmse=${rmse.toFixed(3)}`);
}
fs.writeFileSync(path.join(ROOT, "src/ai/nominalModel.json"), JSON.stringify(nominal, null, 2));
setNominalModel(nominal);

/* ------------------------------------------------------------------ */
/* 2. RANDOMISED FLIGHTS                                               */
/* ------------------------------------------------------------------ */

const FAULTS = faultLabels.filter((f) => f !== "NONE");
const TARGET_SAMPLES = Number(process.env.AI_SAMPLES || 160000);
const SAMPLE_EVERY = 10; // ticks

const rows = [];
let flights = 0;

function rand(a, b) {
  return a + Math.random() * (b - a);
}

console.log(`Simulating flights until ${TARGET_SAMPLES} samples ...`);
while (rows.length < TARGET_SAMPLES) {
  flights++;
  const e = new TelemetryEngine();
  e.setAltitude(rand(0, 6000));
  e.setAmbientTemperature(rand(-5, 40));

  // Random starting wear so the RUL model sees the whole life range.
  let deg = createInitialDegradationState();
  const baseWear = Math.random() < 0.3 ? rand(0, 15) : rand(0, 92);
  deg.subsystems = deg.subsystems.map((s) => ({
    ...s,
    degradation: Math.min(99, Math.max(0, baseWear + rand(-8, 8)))
  }));

  const twin = new PhysicsTwin();
  let tick = 0;
  let clearedAt = -1e9;
  let faultActive = false;

  // Records one sample (skipping the ambiguous minute after a fault is
  // cleared, when the engine is still hot but already labelled healthy).
  const advance = (n) => {
    for (let k = 0; k < n; k++) {
      clock += TICK_MS;
      tick++;
      e.tick();
      const t = twin.update(e.getTelemetry());
      deg = updateDegradation(deg, t, TICK_MS / 1000);
      if (tick % SAMPLE_EVERY !== 0 || t.engineState !== "RUNNING") continue;
      if (!t.fault && tick - clearedAt < 600) continue;

      const enriched = { ...t, ...t.residuals };
      const raw = featureConfig.features.map((f) => enriched[f.key]);
      const physicsHours = Math.min(5000, Math.min(...deg.subsystems.map((x) => x.estimatedHoursRemaining)));
      rows.push({
        raw,
        faultIndex: faultLabels.indexOf(t.fault || "NONE"),
        isNominal: t.fault === null,
        degradation: deg.overallDegradation,
        rulHours: physicsHours
      });
    }
  };

  // Engine start + warm-up is recorded too.
  e.executeCommand({ type: "START" });
  // Many real flights start at idle, so a third of them do here too.
  e.executeCommand({ type: "SET_THROTTLE", value: Math.random() < 0.35 ? rand(0, 0.08) : rand(0.08, 0.95) });
  advance(600);

  const segments = 6 + Math.floor(Math.random() * 6);
  for (let s = 0; s < segments; s++) {
    const r = Math.random();
    if (r < 0.45) e.executeCommand({ type: "SET_THROTTLE", value: Math.random() < 0.15 ? rand(0, 0.08) : rand(0.08, 1) });
    else if (r < 0.75) {
      e.executeCommand({ type: "INJECT_FAULT", fault: FAULTS[Math.floor(Math.random() * FAULTS.length)] });
      faultActive = true;
    } else {
      e.executeCommand({ type: "CLEAR_FAULT" });
      if (faultActive) clearedAt = tick;
      faultActive = false;
    }
    if (Math.random() < 0.25) e.setAltitude(rand(0, 6000));
    advance(300 + Math.floor(Math.random() * 900));
  }
}
Date.now = realNow;

/* ------------------------------------------------------------------ */
/* 3. FEATURE RANGES + NORMALISATION                                   */
/* ------------------------------------------------------------------ */

function quantile(sorted, q) {
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];
}

featureConfig.features = featureConfig.features.map((f, i) => {
  if (!f.key.endsWith("Residual")) return f;
  const vals = rows.map((r) => r.raw[i]).sort((a, b) => a - b);
  const lo = quantile(vals, 0.002);
  const hi = quantile(vals, 0.998);
  const pad = (hi - lo) * 0.1 || 1;
  return { key: f.key, min: +(lo - pad).toFixed(3), max: +(hi + pad).toFixed(3) };
});
fs.writeFileSync(featureConfigPath, JSON.stringify(featureConfig, null, 2));

const samples = rows.map((r) => ({
  features: r.raw.map((v, i) => {
    const { min, max } = featureConfig.features[i];
    return +Math.max(0, Math.min(1, (v - min) / (max - min))).toFixed(5);
  }),
  faultIndex: r.faultIndex,
  isNominal: r.isNominal,
  degradation: +r.degradation.toFixed(4),
  rulHours: +r.rulHours.toFixed(3)
}));

const OUT = path.join(ROOT, "datasets", "telemetry_train.json");
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(samples));

const counts = {};
for (const s of samples) counts[faultLabels[s.faultIndex]] = (counts[faultLabels[s.faultIndex]] || 0) + 1;
console.log(`Generated ${samples.length} samples from ${flights} flights -> ${OUT}`);
console.log("Class balance:", counts);
