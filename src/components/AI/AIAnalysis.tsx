import { useEffect, useState } from "react";
import { LineChart, Line, ResponsiveContainer, XAxis, YAxis, Tooltip, ReferenceLine, CartesianGrid } from "recharts";

import { AIInsight } from "../../ai/types";
import { Telemetry } from "../../types";
import { FAULT_INFO, PART_LABELS } from "../../ai/diagnosis";
import { MODEL_BASE } from "../../ai/ortRuntime";
import {
  STATUS_TEXT,
  faultTitle,
  verdictHeadline,
  residualRows,
  residualState,
  ResidualBar,
  PercentBar,
  featureLabel,
  fmtHours
} from "./aiShared";

type Props = {
  insight: AIInsight;
  telemetry: Telemetry;
  airframe: string;
};

/* ============================================================
 * VERDICT
 * ========================================================== */

function Verdict({ insight, airframe }: { insight: AIInsight; airframe: string }) {
  const { headline, sentence } = verdictHeadline(insight);
  const fault = insight.faultPrediction;
  const faultShown = fault && fault.label !== "NONE" ? fault : null;
  return (
    <section className={`ai-verdict status-${insight.status.toLowerCase()}`}>
      <div className="ai-verdict__main">
        <span className="ai-kicker">AI verdict · {airframe}</span>
        <h2>{headline}</h2>
        <p>{sentence}</p>
        {insight.recommendation && (
          <div className="ai-verdict__action">
            <b>What to do</b>
            <span>{insight.recommendation}</span>
          </div>
        )}
      </div>
      <div className="ai-verdict__kpis">
        <div className="kpi">
          <span>Overall status</span>
          <strong className={`status-text ${insight.status.toLowerCase()}`}>{STATUS_TEXT[insight.status]}</strong>
          <small>AI + physics fusion</small>
        </div>
        <div className="kpi">
          <span>Engine health index</span>
          <strong>{insight.active ? insight.health.ehi.toFixed(0) : "—"}<em>/100</em></strong>
          <small>Physics-informed rules</small>
        </div>
        <div className="kpi">
          <span>Anomaly score</span>
          <strong>{insight.smoothedAnomaly !== null ? insight.smoothedAnomaly.toFixed(2) : "—"}<em>× limit</em></strong>
          <small>{insight.anomalyAlert ? "Above learned normal" : "Within learned normal"}</small>
        </div>
        <div className="kpi">
          <span>Predicted fault</span>
          <strong className="kpi-text">{faultShown ? faultTitle(faultShown.label) : insight.active ? "None" : "—"}</strong>
          <small>{fault ? `${(fault.confidence * 100).toFixed(0)} % confidence` : "—"}</small>
        </div>
        <div className="kpi">
          <span>Remaining useful life</span>
          <strong>{fmtHours(insight.rul?.blendedHours)}<em> h</em></strong>
          <small>Worst subsystem, current wear rate</small>
        </div>
      </div>
    </section>
  );
}

/* ============================================================
 * PIPELINE
 * ========================================================== */

function Pipeline({ insight, telemetry }: { insight: AIInsight; telemetry: Telemetry }) {
  const rows = residualRows(telemetry, insight);
  const worst = [...rows].sort(
    (a, b) => Math.abs(b.residual) / b.tolerance - Math.abs(a.residual) / a.tolerance
  )[0];
  const fault = insight.faultPrediction;
  const steps = [
    {
      n: 1,
      title: "Sensors",
      value: `${insight.active ? 16 : 0} inputs`,
      text: "RPM, temperatures, oil, fuel, vibration, electrical and throttle arrive 10× per second."
    },
    {
      n: 2,
      title: "Physics twin",
      value: insight.expected ? `CHT ${insight.expected.cht.toFixed(0)} °C expected` : "waiting",
      text: "A physics model predicts what a healthy engine should read at this throttle, altitude and temperature."
    },
    {
      n: 3,
      title: "Residuals",
      value: worst && insight.active ? `${worst.label}: ${worst.residual >= 0 ? "+" : ""}${worst.residual.toFixed(worst.digits)} ${worst.unit}` : "—",
      text: "Actual minus expected. Healthy engines stay near zero; faults leave a fingerprint."
    },
    {
      n: 4,
      title: "AI models",
      value: insight.active
        ? `${faultTitle(fault?.label)} · ${insight.smoothedAnomaly?.toFixed(2) ?? "—"}×`
        : "idle",
      text: "Autoencoder flags unusual patterns, XGBoost names the fault, a regressor estimates remaining life."
    },
    {
      n: 5,
      title: "Decision",
      value: STATUS_TEXT[insight.status],
      text: "AI results are fused with hard engine limits, then mapped to the affected engine parts."
    }
  ];
  return (
    <section className="panel ai-pipeline">
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">How the AI reached this</span>
          <h2>Physics-informed AI pipeline</h2>
        </div>
      </div>
      <ol className="ai-pipeline__steps">
        {steps.map((s) => (
          <li key={s.n}>
            <span className="ai-pipeline__n">{s.n}</span>
            <b>{s.title}</b>
            <span className="ai-pipeline__value">{s.value}</span>
            <p>{s.text}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/* ============================================================
 * PHYSICS TWIN COMPARISON
 * ========================================================== */

function TwinComparison({ insight, telemetry }: { insight: AIInsight; telemetry: Telemetry }) {
  const rows = residualRows(telemetry, insight);
  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">Step 2–3 · Physics twin</span>
          <h2>Actual vs expected (healthy engine)</h2>
        </div>
      </div>
      <p className="ai-help">
        The shaded band is the allowed tolerance. A bar leaving the band means the engine is behaving differently from a healthy one.
      </p>
      <table className="ai-table">
        <thead>
          <tr>
            <th>Sensor</th>
            <th className="num">Actual</th>
            <th className="num">Expected</th>
            <th className="num">Residual</th>
            <th className="bar-col">Deviation</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const st = insight.active ? residualState(r) : "ok";
            return (
              <tr key={r.key} className={`row-${st}`}>
                <td>{r.label}</td>
                <td className="num">{insight.active ? `${r.actual.toFixed(r.digits)} ${r.unit}` : "—"}</td>
                <td className="num">{r.expected !== null ? `${r.expected.toFixed(r.digits)} ${r.unit}` : "—"}</td>
                <td className="num"><b>{insight.active ? `${r.residual >= 0 ? "+" : ""}${r.residual.toFixed(r.digits)}` : "—"}</b></td>
                <td className="bar-col"><ResidualBar row={r} /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/* ============================================================
 * ANOMALY DETECTOR
 * ========================================================== */

function timeAxis(insight: AIInsight) {
  const t0 = insight.timeline[0]?.t ?? 0;
  return insight.timeline.map((p) => ({ ...p, s: Math.round((p.t - t0) / 1000) }));
}

function AnomalyCard({ insight }: { insight: AIInsight }) {
  const data = timeAxis(insight);
  const errors = insight.anomaly?.perFeatureError.slice(0, 8) ?? [];
  const total = insight.anomaly?.perFeatureError.reduce((s, f) => s + f.error, 0) || 1;
  const ratio = insight.smoothedAnomaly ?? 0;
  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">Model 1 · Anomaly detector</span>
          <h2>Is this engine behaving normally?</h2>
        </div>
        <span className={`health-pill ${insight.anomalyAlert ? "critical" : "healthy"}`}>{insight.anomalyAlert ? "Anomaly" : "Normal"}</span>
      </div>
      <p className="ai-help">
        An autoencoder neural network was trained only on healthy flights. It tries to rebuild each reading; a large rebuild error means the
        reading does not look like a healthy engine. 1.0× is the alarm limit.
      </p>
      <div className="ai-meter">
        <div className="ai-meter__track">
          <span className="ai-meter__limit" style={{ left: "50%" }} />
          <span className={`ai-meter__fill ${insight.anomalyAlert ? "crit" : ratio > 0.7 ? "warn" : "ok"}`} style={{ width: `${Math.min(100, ratio * 50)}%` }} />
        </div>
        <div className="ai-meter__labels"><span>0</span><span>1.0× limit</span><span>2.0×</span></div>
      </div>
      <div className="ai-chart">
        <ResponsiveContainer width="100%" height={150}>
          <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -18 }}>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
            <XAxis dataKey="s" tick={{ fontSize: 11, fill: "var(--ink-3)" }} unit="s" />
            <YAxis domain={[0, 2]} tick={{ fontSize: 11, fill: "var(--ink-3)" }} />
            <Tooltip formatter={(v) => [`${Number(v).toFixed(2)}×`, "Anomaly score"]} labelFormatter={(l) => `${l} s`} />
            <ReferenceLine y={1} stroke="var(--crit)" strokeDasharray="4 4" />
            <Line type="monotone" dataKey="anomaly" stroke="var(--accent)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <h3 className="ai-sub">Which sensors drive the score</h3>
      <div className="ai-bars">
        {errors.length === 0 && <p className="ai-help">Waiting for a running engine.</p>}
        {errors.map((e) => (
          <div className="ai-bars__row" key={e.key}>
            <span>{featureLabel(e.key)}</span>
            <PercentBar value={e.error / total} tone="accent" />
            <b>{((e.error / total) * 100).toFixed(0)} %</b>
          </div>
        ))}
      </div>
    </section>
  );
}

/* ============================================================
 * FAULT CLASSIFIER
 * ========================================================== */

function FaultCard({ insight }: { insight: AIInsight }) {
  const fault = insight.faultPrediction;
  const info = fault ? FAULT_INFO[fault.label] : null;
  const showFault = fault && fault.label !== "NONE" && fault.confidence >= 0.55;
  const attribution = insight.attribution?.slice(0, 6) ?? [];
  return (
    <section className="panel ai-fault">
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">Model 2 · Fault classifier</span>
          <h2>Which fault is it?</h2>
        </div>
        <span className="ai-source">{insight.sources.classifier ?? "—"}</span>
      </div>
      <div className="ai-fault__grid">
        <div>
          <h3 className="ai-sub">Probability of each fault class</h3>
          <div className="ai-bars">
            {(fault?.distribution ?? []).map((d) => (
              <div className={`ai-bars__row ${d.label === fault?.label ? "top" : ""}`} key={d.label}>
                <span>{d.label === "NONE" ? "Healthy (no fault)" : faultTitle(d.label)}</span>
                <PercentBar value={d.probability} tone={d.label === "NONE" ? "ok" : d.probability > 0.55 ? "crit" : "warn"} />
                <b>{(d.probability * 100).toFixed(d.probability < 0.1 ? 1 : 0)} %</b>
              </div>
            ))}
            {!fault && <p className="ai-help">Waiting for a running engine.</p>}
          </div>
        </div>
        <div className="ai-fault__explain">
          {showFault && info ? (
            <>
              <span className={`health-pill ${info.severity === "critical" ? "critical" : "warning"}`}>{info.severity}</span>
              <h3>{info.title}</h3>
              <p>{info.plain}</p>
              <dl>
                <dt>Fingerprint the AI recognised</dt>
                <dd>{info.signature}</dd>
                <dt>Likely causes</dt>
                <dd><ul>{info.causes.map((c) => <li key={c}>{c}</li>)}</ul></dd>
                <dt>Recommended actions</dt>
                <dd><ol>{info.actions.map((c) => <li key={c}>{c}</li>)}</ol></dd>
                <dt>Engine parts involved</dt>
                <dd className="chips">{info.parts.map((p) => <span key={p} className="chip">{PART_LABELS[p]}</span>)}</dd>
              </dl>
            </>
          ) : (
            <>
              <h3>{insight.active ? "No fault recognised" : "Engine not running"}</h3>
              <p>
                {insight.active
                  ? "The classifier's most likely class is a healthy engine. It recognises 9 fault types: overheating, low oil, vibration, charging, fuel system, rough running, cooling, injector and sensor faults."
                  : "The classifier runs while the engine is running."}
              </p>
            </>
          )}
          {attribution.length > 0 && (
            <>
              <h3 className="ai-sub">Why the model decided this</h3>
              <p className="ai-help">How much the decision drops when each reading is replaced by what a healthy engine would show right now.</p>
              <div className="ai-bars">
                {attribution.map((a) => (
                  <div className="ai-bars__row" key={a.key}>
                    <span>{featureLabel(a.key)}</span>
                    <PercentBar value={a.contribution} tone="accent" />
                    <b>{(a.contribution * 100).toFixed(0)} %</b>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/* ============================================================
 * RUL + DEGRADATION
 * ========================================================== */

function RulCard({ insight }: { insight: AIInsight }) {
  const rul = insight.rul;
  const data = timeAxis(insight);
  const subsystems = [...insight.degradation.subsystems].sort((a, b) => a.estimatedHoursRemaining - b.estimatedHoursRemaining);
  const maxBar = Math.max(1, rul?.mlHours ?? 0, rul?.physicsHours ?? 0, rul?.blendedHours ?? 0);
  return (
    <section className="panel ai-rul">
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">Model 3 · Remaining useful life</span>
          <h2>How long until maintenance is due?</h2>
        </div>
        <span className="ai-source">{insight.sources.rul ?? "—"}</span>
      </div>
      <div className="ai-rul__grid">
        <div>
          <div className="ai-rul__big">
            <strong>{fmtHours(rul?.blendedHours)}</strong>
            <span>hours remaining</span>
          </div>
          <p className="ai-help">
            Blend of an ML regressor (learns wear from sensor patterns) and the physics wear model (integrates stress on each subsystem over time).
          </p>
          <div className="ai-bars">
            <div className="ai-bars__row"><span>ML regressor</span><PercentBar value={rul?.mlHours ?? 0} max={maxBar} tone="accent" /><b>{fmtHours(rul?.mlHours)} h</b></div>
            <div className="ai-bars__row"><span>Physics wear model</span><PercentBar value={rul?.physicsHours ?? 0} max={maxBar} tone="ok" /><b>{fmtHours(rul?.physicsHours)} h</b></div>
            <div className="ai-bars__row top"><span>Blended estimate</span><PercentBar value={rul?.blendedHours ?? 0} max={maxBar} tone="warn" /><b>{fmtHours(rul?.blendedHours)} h</b></div>
          </div>
          <div className="ai-chart">
            <ResponsiveContainer width="100%" height={130}>
              <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: -10 }}>
                <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                <XAxis dataKey="s" tick={{ fontSize: 11, fill: "var(--ink-3)" }} unit="s" />
                <YAxis scale="log" domain={[0.5, 5000]} allowDataOverflow tick={{ fontSize: 11, fill: "var(--ink-3)" }} />
                <Tooltip formatter={(v) => [`${Number(v).toFixed(1)} h`, "RUL"]} labelFormatter={(l) => `${l} s`} />
                <Line type="monotone" dataKey="rul" stroke="var(--green)" strokeWidth={2} dot={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
        <div>
          <h3 className="ai-sub">Wear by subsystem</h3>
          <table className="ai-table">
            <thead>
              <tr>
                <th>Subsystem</th>
                <th className="num">Wear</th>
                <th className="num">Rate</th>
                <th className="num">Hours left</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {subsystems.map((s) => (
                <tr key={s.key}>
                  <td>{s.label}</td>
                  <td className="num">{s.degradation.toFixed(1)} %</td>
                  <td className="num">{s.wearRatePerHour.toFixed(2)} %/h</td>
                  <td className="num"><b>{fmtHours(s.estimatedHoursRemaining)}</b></td>
                  <td><span className={`mini-status ${s.status.toLowerCase()}`}>{s.status}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {insight.degradation.predictedFailures.length > 0 && (
            <div className="ai-predicted">
              <h3 className="ai-sub">Predicted failure modes</h3>
              {insight.degradation.predictedFailures.slice(0, 3).map((p) => (
                <div key={p.subsystem} className={`ai-predicted__item ${p.severity.toLowerCase()}`}>
                  <b>{p.label}</b> · {p.description}
                  <span>{p.recommendation}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

/* ============================================================
 * HEALTH + TRENDS
 * ========================================================== */

function HealthTrends({ insight }: { insight: AIInsight }) {
  const moving = insight.trends.filter((t) => t.direction !== "STABLE").slice(0, 8);
  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">Rule layer · Trends</span>
          <h2>Subsystem health and trends</h2>
        </div>
      </div>
      <div className="ai-two">
        <div>
          <h3 className="ai-sub">Health score per subsystem</h3>
          {insight.health.subsystems.length === 0 && <p className="ai-help">Scores appear while the engine runs.</p>}
          <div className="ai-bars">
            {insight.health.subsystems.map((s) => (
              <div className="ai-bars__row" key={s.key} title={s.detail}>
                <span>{s.label}</span>
                <PercentBar value={s.score} max={100} tone={s.score >= 85 ? "ok" : s.score >= 55 ? "warn" : "crit"} />
                <b>{s.score.toFixed(0)}</b>
              </div>
            ))}
          </div>
        </div>
        <div>
          <h3 className="ai-sub">Parameters changing right now</h3>
          {moving.length === 0 ? (
            <p className="ai-help">All monitored parameters are stable.</p>
          ) : (
            <ul className="ai-trends-list">
              {moving.map((t) => (
                <li key={t.key}>
                  <span>{t.label}</span>
                  <b className={t.direction === "RISING" ? "up" : "down"}>
                    {t.direction === "RISING" ? "▲" : "▼"} {Math.abs(t.slopePerMinute).toFixed(1)}/min
                  </b>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

/* ============================================================
 * MODEL CARDS
 * ========================================================== */

type ClassifierResults = {
  n_train: number;
  n_test: number;
  metrics: {
    accuracy: number;
    macro_f1: number;
    inference_latency_ms?: number;
    per_class_report: Record<string, { "f1-score": number }>;
    confusion_matrix: number[][];
  };
};
type RulResults = { n_train: number; metrics: { test_mae_hours: number; test_r2: number; test_r2_log?: number; test_mae_hours_under_500h?: number } };

function ModelCards() {
  const [clf, setClf] = useState<ClassifierResults | null>(null);
  const [rul, setRul] = useState<RulResults | null>(null);
  const [threshold, setThreshold] = useState<number | null>(null);

  useEffect(() => {
    fetch(`${MODEL_BASE}/classifier_xgb/results.json`).then((r) => r.json()).then(setClf).catch(() => {});
    fetch(`${MODEL_BASE}/rul_xgb/results.json`).then((r) => r.json()).then(setRul).catch(() => {});
    fetch(`${MODEL_BASE}/anomaly/meta.json`).then((r) => r.json()).then((m) => setThreshold(m.threshold)).catch(() => {});
  }, []);

  const labels = ["NONE", "HIGH_TEMP", "LOW_OIL", "HIGH_VIBRATION", "ELECTRICAL", "FUEL_SYSTEM", "ABNORMAL_RPM", "COOLING_FAULT", "INJECTOR_FAULT", "SENSOR_FAULT"];
  const short = ["None", "Hot", "Oil", "Vib", "Elec", "Fuel", "RPM", "Cool", "Inj", "Sens"];
  const cm = clf?.metrics.confusion_matrix;

  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">Model cards</span>
          <h2>How good are the models?</h2>
        </div>
      </div>
      <p className="ai-help">
        The archived classifier used {clf ? clf.n_train.toLocaleString() : "…"} simulator samples for training.
        Its test split used randomly selected simulator samples. Independent engine validation is pending.
      </p>
      <div className="model-cards">
        <div className="model-card">
          <span className="ai-kicker">Fault classifier</span>
          <h3>XGBoost, 10 classes</h3>
          <div className="model-card__stats">
            <div><strong>{clf ? (clf.metrics.accuracy * 100).toFixed(1) : "—"}%</strong><span>simulator sample accuracy</span></div>
            <div><strong>{clf ? clf.metrics.macro_f1.toFixed(3) : "—"}</strong><span>macro F1</span></div>
            <div><strong>{clf?.metrics.inference_latency_ms ? clf.metrics.inference_latency_ms.toFixed(2) : "—"}</strong><span>ms / prediction</span></div>
          </div>
          <p>Input: 10 sensor values + 6 physics residuals. Fallback: a small TF.js neural network.</p>
        </div>
        <div className="model-card">
          <span className="ai-kicker">Anomaly detector</span>
          <h3>Autoencoder 16 → 6 → 16</h3>
          <div className="model-card__stats">
            <div><strong>{threshold ? threshold.toExponential(1) : "—"}</strong><span>alarm limit (MSE)</span></div>
            <div><strong>99.5</strong><span>percentile of healthy</span></div>
          </div>
          <p>Trained only on healthy flights, so it can flag faults it has never seen before.</p>
        </div>
        <div className="model-card">
          <span className="ai-kicker">Remaining useful life</span>
          <h3>XGBoost regressor</h3>
          <div className="model-card__stats">
            <div><strong>{rul ? (rul.metrics.test_r2_log ?? rul.metrics.test_r2).toFixed(3) : "—"}</strong><span>R² (log hours)</span></div>
            <div><strong>{rul?.metrics.test_mae_hours_under_500h !== undefined && rul?.metrics.test_mae_hours_under_500h !== null ? rul.metrics.test_mae_hours_under_500h.toFixed(1) : "—"}</strong><span>MAE h (when &lt; 500 h)</span></div>
          </div>
          <p>Input: 16 features + overall wear. Blended 50/50 with the physics wear model.</p>
        </div>
      </div>

      {cm && (
        <div className="confusion">
          <h3 className="ai-sub">Classifier confusion matrix (random simulator sample split)</h3>
          <p className="ai-help">Rows are the true fault, columns what the model predicted. A strong diagonal means few mix-ups.</p>
          <div className="confusion__scroll">
            <table className="confusion__grid">
              <thead>
                <tr>
                  <th />
                  {short.map((s) => <th key={s}>{s}</th>)}
                  <th>F1</th>
                </tr>
              </thead>
              <tbody>
                {cm.map((row, i) => {
                  const total = row.reduce((a, b) => a + b, 0) || 1;
                  return (
                    <tr key={i}>
                      <th>{short[i]}</th>
                      {row.map((v, j) => {
                        const share = v / total;
                        return (
                          <td
                            key={j}
                            style={{ background: i === j ? `rgba(31,143,78,${0.12 + share * 0.75})` : share > 0.005 ? `rgba(229,50,45,${0.15 + share * 2})` : "transparent" }}
                            title={`${faultTitle(labels[i])} → ${faultTitle(labels[j])}: ${v}`}
                          >
                            {share >= 0.005 ? `${(share * 100).toFixed(0)}` : ""}
                          </td>
                        );
                      })}
                      <td className="f1">{clf?.metrics.per_class_report[labels[i]]?.["f1-score"]?.toFixed(2) ?? "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}

/* ============================================================
 * PAGE
 * ========================================================== */

export default function AIAnalysis({ insight, telemetry, airframe }: Props) {
  return (
    <div className="ai-page">
      <Verdict insight={insight} airframe={airframe} />
      <Pipeline insight={insight} telemetry={telemetry} />
      <div className="ai-row">
        <TwinComparison insight={insight} telemetry={telemetry} />
        <AnomalyCard insight={insight} />
      </div>
      <FaultCard insight={insight} />
      <RulCard insight={insight} />
      <div className="ai-row">
        <HealthTrends insight={insight} />
        <IssuesList insight={insight} />
      </div>
      <ModelCards />
    </div>
  );
}

function IssuesList({ insight }: { insight: AIInsight }) {
  return (
    <section className="panel">
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">Where on the engine</span>
          <h2>Active issues</h2>
        </div>
        <span className="ai-source">{insight.issues.length} active</span>
      </div>
      {insight.issues.length === 0 ? (
        <p className="ai-help">{insight.active ? "No issues — every part is within its healthy envelope." : "No live data while the engine is stopped."}</p>
      ) : (
        <ul className="issue-list">
          {insight.issues.map((i) => (
            <li key={i.id} className={i.severity}>
              <div>
                <b>{i.title}</b>
                <span className="issue-source">{i.source}</span>
              </div>
              <span>{i.reading}</span>
              <span className="issue-parts">{i.parts.map((p) => PART_LABELS[p]).join(" · ")}</span>
              <em>{i.action}</em>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
