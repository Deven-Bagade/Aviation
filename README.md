# UAV Engine Digital Twin

Real-time digital twin of a UAV flat-four aero piston engine with **physics-informed AI health monitoring**, fleet monitoring and mission planning. Runs as a Windows desktop app (Electron) or in any browser. The standalone pitch demo runs from a single HTML file. The full development app requires its npm dependencies.

> The drone hardware is simulated (`src/simulation/telemetryEngine.ts`). The archive includes a WebSocket simulator and client code. The dashboard currently uses the simulator. Real-engine integration and validation are pending.

## Start the pitch

Extract this ZIP and open **public/pitch.html** in a modern browser. This page includes its data and needs no npm ci, sign-in or network. The same page is linked from the full application. See **PITCH-AND-REVIEW.md** for the script, audit and pilot plan. The sample CSV in **pitch/example-bench.csv** contains illustrative numbers.

To run the portable page logic checks, run `node pitch/check.cjs`. To regenerate it after changing the archived artifacts or HTML template, run `python pitch/build.py`.

## Full application

```bash
npm ci
npm run web        # browser at http://127.0.0.1:5173
# or
npm run dev        # desktop app (Electron) + hot reload
```

On a fresh browser profile, create a local administrator with a password of at least 12 characters. Existing local accounts retain their credentials. Use a fresh profile for the pitch. Local accounts are for the simulator. Admins can inject simulated faults.

Build a Windows installer: `npm run dist` (output in `release/`).

## What's on screen

| Tab | What it shows |
| --- | --- |
| **Dashboard** | Live 3D engine with fault callouts, mission planner, AI analysis summary, controls, gauges, trend |
| **AI Analysis** | Full explanation of the AI: verdict, pipeline, physics-twin residuals, anomaly detector, fault classifier with probabilities and reasons, remaining useful life, subsystem wear, model accuracy and confusion matrix |
| **Fleet** | 6 simulated UAVs, each with its own engine, twin and AI. Filter, sort, compare wear, click any UAV to analyse and control it |
| Mission Replay / History / Performance Maps | Recorded missions, stored history, engine performance curves |

### 3D digital twin
- Flat-four (boxer) layout: crankcase, 4 finned cylinders, heads with dual plugs, reduction gearbox and 3-blade propeller, intake + injectors, fuel pump and lines, exhaust, oil pump/filter/cooler, radiator, alternator, ignition modules, engine mount.
- Parts affected by a problem **pulse red/amber** and get a **callout card pointing at the part** with the live reading, expected value and whether the AI, the physics check or both found it.
- Toolbar: part labels, live sensor values, X-ray (see pistons and crankshaft move), reset view. Hover/click any part to identify it.

## How the AI works

```
sensors (10 Hz) ─► physics twin ─► residuals ─► AI models ─► fusion ─► 3D callouts / alerts
                   expected value   actual −      anomaly       + hard
                   of a healthy     expected      fault class   engine
                   engine           (6 channels)  RUL           limits
```

1. **Physics twin** (`src/ai/physicsResidual.ts`) – predicts what a healthy engine should read at the current throttle, altitude and ambient temperature, including thermal lag.
2. **Anomaly detector** – autoencoder (TF.js) trained only on healthy flights; flags patterns it has never seen.
3. **Fault classifier** – XGBoost exported to ONNX (ONNX Runtime Web), 10 classes. Falls back to a TF.js network.
4. **Remaining useful life** – XGBoost regressor (log-hours) blended with the physics wear model (`src/simulation/degradation.ts`).
5. **Fusion & diagnosis** (`src/ai/diagnosis.ts`) – combines AI output with physics limits (`src/health.ts`) and maps each issue to engine parts.

### Retraining the models (free tools only)

```bash
pip install xgboost scikit-learn onnx onnxmltools onnxruntime
npm run ai:all     # dataset -> XGBoost/ONNX -> TF.js models
```

`ai:dataset` runs the app's own simulator through hundreds of random flights (throttle, altitude, temperature, faults, wear) so training data always matches the live app. Models land in `public/models/ai/`.

## Project layout

```
src/
  ai/            physics twin, models, diagnosis, AI hook
  components/    UI (Engine3D, AI, Fleet, Mission, History…)
  fleet/         multi-UAV fleet manager
  simulation/    engine physics, missions, wear model
  db/            IndexedDB history + optional Firebase sync
electron/        desktop shell + secure telemetry WebSocket server
scripts/         dataset generator and training scripts
```

## Tech stack (all free / open source)

React 19, Vite, TypeScript, Three.js + React Three Fiber, Recharts, TensorFlow.js, ONNX Runtime Web, XGBoost, IndexedDB, Electron. Firebase sync is optional (free Spark tier) and the app works fully without it.
