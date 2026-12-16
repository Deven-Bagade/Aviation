# Engine Twin · startup pitch and technical review

## What you can present today

Engine Twin is a simulator-backed engine health workbench. A healthy-engine model estimates sensor readings. The difference between expected and observed values is a residual. The application uses these residuals, sensor readings and limits to flag abnormalities, suggest a fault category and visualise the affected component. The remaining-life estimator learns a simulator-generated wear target.

A first buyer hypothesis is an engine test lab that spends engineering time explaining unusual traces. A first product worth testing is trace review and handoff. The evidence review can be demonstrated offline and used for a supervised evaluation. Interviews, willingness to pay and field performance remain open questions.

## What was already in the upload

| Area | Source evidence | Assessment |
|---|---|---|
| Simulation and visualisation | src/simulation, src/components/Engine3D | Flat-four engine model, synthetic sensors, fault injection and component callouts are implemented. The physics model needs comparison against measured bench responses. |
| Inference | src/ai and public/models/ai | TensorFlow.js anomaly and fallback models, ONNX classifier and RUL regressor, diagnosis logic and model cards exist. Scores are archived metrics. |
| Fleet and scenario views | src/fleet, src/components/FleetView.tsx and MissionPlanner.tsx | Six simulated assets and scenario controls make a repeatable demonstration possible. Each asset represents software state. |
| Review and history | src/db, HistoryPanel.tsx and MissionReplay.tsx | Recording, local IndexedDB storage and replay code exist. Multi-user retention, backup and recovery need acceptance testing. |
| Connections | electron/telemetry-server.js, src/net/secureTelemetryClient.ts, src/db/firebaseStore.ts | WebSocket transport and optional cloud storage code exist. The main dashboard reads from the simulation fleet. Customer data integration and tenant access controls need engineering and verification. |

## What changed

- Added a portable evidence page accessible from login and the dashboard. It replays 32 archived dataset rows per condition across four channels and displays per-class confusion counts.
- Added per-condition review notes, status, local save/load and text export.
- Added local CSV intake for one measured channel with validation, a chart, summary and export. Imported readings are kept separate from simulator benchmarks and are never sent to the model.
- Fresh installations ask the user to create the first administrator. New accounts use salted PBKDF2. Existing accounts remain compatible. Local browser storage still places identity within the user's control.
- Removed the supplied environment files, shared-secret file and generated training cache from this distribution. The installer also excludes that secret filename. The WebSocket service requires authentication when bound outside loopback. Rotate the original telemetry secret if it was used elsewhere.
- Aligned the supplied dataset directory with the training scripts. Labelled simulation and network state in the dashboard and clarified the model-card wording.

## Evidence and limits

The archived classifier report gives 99.74% accuracy and 0.9968 macro F1 on 32,080 test samples. Of 1,574 simulated sensor faults, it correctly classified 1,534. It predicted nominal for 38, high temperature for one and injector fault for one. A missed fault matters even when the aggregate score looks excellent.

The archived remaining-life report gives 7.86 h mean absolute error and 47.83 h root mean square error. Larger misses carry more weight in RMSE. The target came from simulated degradation. There are no observed engine failures backing those numbers in this delivery.

The classifier and RUL scripts use random row splits. Adjacent readings can be very similar, and related samples may land in both sets. The ratings describe that experiment. The bundled dataset has 228,525 rows while the archived classifier reports 128,318 training and 32,080 test rows. The archive does not identify an exact matching dataset version. The portable page uses example traces from the bundled rows and aggregate counts from the saved result files. It makes no per-trace inference claim.

## Two-minute demonstration

1. Open public/pitch.html. Say “Our first customer hypothesis is an engine test lab. When a trace looks unusual, an engineer needs to see the signal, judge the evidence and pass a clear finding to a colleague.”
2. Select SENSOR_FAULT and change the recorded channel. Explain that the plot is a labelled simulator example. Point out the 38 sensor faults classified as nominal across the separate benchmark.
3. Choose Needs investigation, write “Compare this channel with an independent reference measurement”, save and export. Open the downloaded report to show exactly what a colleague receives.
4. Open Review a test-bench CSV and select pitch/example-bench.csv. It contains five illustrative readings. Show the range and export a bench summary. With a partner's permission this same screen can display a measured single-channel CSV.
5. Close with “We are seeking a test-lab partner to evaluate whether this shortens review time and produces a handoff another engineer can act on.”

## What would justify a paid pilot

| Question | Pilot design | Decision evidence |
|---|---|---|
| Is the workflow worth paying for? | Have engineers review comparable archived traces with their existing tools and the prototype. Alternate the order. | Median review time, completeness rated by a second engineer, interviews with the budget owner and willingness to fund the next trial. |
| Does fault detection generalise? | Collect consented, labelled test-bench runs. Split by engine and run before model fitting. Keep one unseen engine or site for final evaluation. | Recall by fault, false alerts per operating hour, missed cases and detection delay. Agree acceptance criteria with the lab before opening results. |
| Is the life estimate useful? | Obtain actual service and failure outcomes, including units still in service, and compare against a simple baseline. | Error by time horizon and uncertainty. Keep field RUL claims pending until this comparison is available. |
| Can a customer deploy it? | Verify full build and installer on a clean target machine, test offline restart and restore, then establish identity, access, retention and support with the customer. | Reproducible release, tested recovery and written responsibility for handling customer data. |

Suggested commercial experiment: a fixed-fee, time-limited evaluation with one lab, followed by a per-bench subscription if the lab sees repeatable savings. No price, customer commitment or revenue is assumed.

## Verification for this delivery

Node checks exercised all 40 case/channel combinations, sensor-fault counts, note persistence, both export contents, valid CSV parsing and malformed input rejection. Separate account logic checks exercised initial setup, duplicate setup, invalid and correct passwords, session read and logout. The portable page is self-contained. Browser rendering and native downloads were not verified in a graphical browser here. The dependency registry was unreachable and the npm cache incomplete, so the full app, typecheck, model inference, Windows installer, cloud sync and hardware were not run. The supplied metrics were read from saved model reports.
