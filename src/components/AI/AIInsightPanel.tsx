import { AIInsight } from "../../ai/types";
import { Telemetry } from "../../types";
import { PART_LABELS } from "../../ai/diagnosis";
import {
  STATUS_TEXT,
  faultTitle,
  verdictHeadline,
  residualRows,
  residualState,
  ResidualBar,
  PercentBar,
  fmtHours
} from "./aiShared";

type Props = {
  insight: AIInsight;
  telemetry: Telemetry;
  onOpenDetails?: () => void;
};

/** Dashboard-size AI analysis: verdict, model outputs, residuals, issues. */
export default function AIInsightPanel({ insight, telemetry, onOpenDetails }: Props) {
  const { headline, sentence } = verdictHeadline(insight);
  const fault = insight.faultPrediction;
  const rows = residualRows(telemetry, insight);

  return (
    <section className={`panel ai-summary status-${insight.status.toLowerCase()}`}>
      <div className="panel-heading">
        <div>
          <span className="panel-kicker">AI / ML engine analysis</span>
          <h2>{headline}</h2>
        </div>
        <div className="ai-summary__head-right">
          <span className={`status-chip ${insight.status.toLowerCase()}`}>{STATUS_TEXT[insight.status]}</span>
          {onOpenDetails && (
            <button className="primary-button small" onClick={onOpenDetails}>
              Full AI analysis →
            </button>
          )}
        </div>
      </div>

      <p className="ai-summary__sentence">{sentence}</p>

      {insight.aiDegraded && (
        <div className="ai-degraded-warning">
          AI model output was invalid for this reading. This is not a confirmation of healthy operation — rely on the physics checks until it clears.
        </div>
      )}

      <div className="ai-summary__kpis">
        <div className="kpi">
          <span>Health index</span>
          <strong>{insight.active ? insight.health.ehi.toFixed(0) : "—"}<em>/100</em></strong>
          <PercentBar value={insight.active ? insight.health.ehi : 0} max={100} tone={insight.health.ehi >= 85 ? "ok" : insight.health.ehi >= 60 ? "warn" : "crit"} />
        </div>
        <div className="kpi">
          <span>Anomaly score</span>
          <strong>{insight.smoothedAnomaly !== null ? insight.smoothedAnomaly.toFixed(2) : "—"}<em>× limit</em></strong>
          <PercentBar value={Math.min(2, insight.smoothedAnomaly ?? 0)} max={2} tone={insight.anomalyAlert ? "crit" : "ok"} />
        </div>
        <div className="kpi">
          <span>Fault classifier</span>
          <strong className="kpi-text">{fault ? (fault.label === "NONE" ? "No fault" : faultTitle(fault.label)) : "—"}</strong>
          <PercentBar value={fault?.confidence ?? 0} tone={fault && fault.label !== "NONE" ? "crit" : "ok"} />
        </div>
        <div className="kpi">
          <span>Remaining life</span>
          <strong>{fmtHours(insight.rul?.blendedHours)}<em> h</em></strong>
          <PercentBar value={Math.log1p(insight.rul?.blendedHours ?? 0)} max={Math.log1p(5000)} tone="ok" />
        </div>
      </div>

      <div className="ai-summary__grid">
        <div>
          <h3 className="ai-sub">Fault probabilities</h3>
          <div className="ai-bars">
            {(fault?.distribution ?? []).slice(0, 5).map((d) => (
              <div className={`ai-bars__row ${d.label === fault?.label ? "top" : ""}`} key={d.label}>
                <span>{d.label === "NONE" ? "Healthy" : faultTitle(d.label)}</span>
                <PercentBar value={d.probability} tone={d.label === "NONE" ? "ok" : d.probability > 0.55 ? "crit" : "warn"} />
                <b>{(d.probability * 100).toFixed(0)}%</b>
              </div>
            ))}
            {!fault && <p className="ai-help">{insight.active ? "Loading models…" : "Start the engine to run the models."}</p>}
          </div>
        </div>
        <div>
          <h3 className="ai-sub">Physics twin residuals</h3>
          <div className="ai-bars">
            {rows.map((r) => (
              <div className={`ai-bars__row residual ${insight.active ? residualState(r) : ""}`} key={r.key}>
                <span>{r.label}</span>
                <ResidualBar row={r} />
                <b>{insight.active ? `${r.residual >= 0 ? "+" : ""}${r.residual.toFixed(r.digits)}` : "—"}</b>
              </div>
            ))}
          </div>
        </div>
      </div>

      {insight.issues.length > 0 && (
        <ul className="issue-list compact">
          {insight.issues.slice(0, 3).map((i) => (
            <li key={i.id} className={i.severity}>
              <div>
                <b>{i.title}</b>
                <span className="issue-source">{i.source}</span>
              </div>
              <span>{i.reading}</span>
              <span className="issue-parts">{i.parts.map((p) => PART_LABELS[p]).join(" · ")}</span>
            </li>
          ))}
        </ul>
      )}

      {insight.recommendation && (
        <div className="recommendation">
          <b>Recommendation</b>
          <p>{insight.recommendation}</p>
        </div>
      )}
    </section>
  );
}
