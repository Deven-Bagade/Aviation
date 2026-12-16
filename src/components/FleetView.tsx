import { useMemo, useState } from "react";
import { useAuth } from "../auth/AuthContext";
import { fleetManager, UavSnapshot } from "../fleet/fleetManager";
import { useFleetSnapshots, useUavStream } from "../fleet/useFleet";
import { useAIInsight } from "../ai/useAIInsight";
import { faultTitle, fmtHours, PercentBar, STATUS_TEXT } from "./AI/aiShared";
import AIInsightPanel from "./AI/AIInsightPanel";
import AIAnalysis from "./AI/AIAnalysis";
import Engine3D from "./Engine3D";
import { FaultType } from "../types";

type Filter = "ALL" | "FLYING" | "ATTENTION" | "CRITICAL" | "GROUNDED";
type SortKey = "status" | "ehi" | "rul" | "id";

const STATUS_RANK: Record<UavSnapshot["status"], number> = { CRITICAL: 0, WARNING: 1, NORMAL: 2, STANDBY: 3 };

const FAULTS: Exclude<FaultType, null>[] = [
  "HIGH_TEMP",
  "LOW_OIL",
  "HIGH_VIBRATION",
  "ELECTRICAL",
  "FUEL_SYSTEM",
  "ABNORMAL_RPM",
  "COOLING_FAULT",
  "INJECTOR_FAULT",
  "SENSOR_FAULT"
];

function Sparkline({ values }: { values: number[] }) {
  const pts = values.map((v, i) => ({ v, i })).filter((p) => Number.isFinite(p.v));
  if (pts.length < 2) return <svg className="sparkline" viewBox="0 0 100 28" />;
  const n = Math.max(values.length - 1, 1);
  const path = pts.map((p, k) => `${k === 0 ? "M" : "L"}${(p.i / n) * 100},${26 - (p.v / 100) * 24}`).join(" ");
  const last = pts[pts.length - 1];
  return (
    <svg className="sparkline" viewBox="0 0 100 28" preserveAspectRatio="none">
      <line x1="0" x2="100" y1={26 - 0.85 * 24} y2={26 - 0.85 * 24} className="sparkline__ref" />
      <path d={path} className="sparkline__line" />
      <circle cx={(last.i / n) * 100} cy={26 - (last.v / 100) * 24} r="2.2" className="sparkline__dot" />
    </svg>
  );
}

function verdictOf(s: UavSnapshot): string {
  if (s.telemetry.engineState !== "RUNNING") return s.telemetry.engineState === "OFF" ? "On ground" : s.telemetry.engineState.toLowerCase();
  if (!s.ai.ready) return "Loading AI…";
  if (s.ai.faultLabel && s.ai.faultLabel !== "NONE" && s.ai.faultConfidence >= 0.55) return faultTitle(s.ai.faultLabel);
  if (s.ai.anomalyAlert) return "Unusual pattern";
  return "Healthy";
}

function UavCard({ s, onOpen }: { s: UavSnapshot; onOpen: () => void }) {
  const t = s.telemetry;
  const running = t.engineState === "RUNNING";
  return (
    <button className={`uav-card status-${s.status.toLowerCase()}`} onClick={onOpen}>
      <div className="uav-card__top">
        <div>
          <strong>{s.profile.callsign}</strong>
          <span>{s.profile.id} · {s.profile.role}</span>
        </div>
        <span className={`status-chip ${s.status.toLowerCase()}`}>{STATUS_TEXT[s.status]}</span>
      </div>

      <div className="uav-card__health">
        <div>
          <span className="metric-label">Health</span>
          <b>{running ? s.health.ehi.toFixed(0) : "—"}</b>
        </div>
        <Sparkline values={s.ehiHistory} />
      </div>

      <div className="uav-card__ai">
        <span className="metric-label">AI verdict</span>
        <b>{verdictOf(s)}</b>
        {running && s.ai.faultLabel && s.ai.faultLabel !== "NONE" && (
          <small>{(s.ai.faultConfidence * 100).toFixed(0)} % confidence</small>
        )}
      </div>

      <div className="uav-card__metrics">
        <div><span>RUL</span><b>{running ? `${fmtHours(s.ai.rulHours)} h` : "—"}</b></div>
        <div><span>RPM</span><b>{running ? t.rpm.toFixed(0) : "0"}</b></div>
        <div><span>Alt</span><b>{t.altitude.toFixed(0)} m</b></div>
        <div><span>Wear</span><b>{s.degradation.overallDegradation.toFixed(0)} %</b></div>
      </div>

      <div className="uav-card__anomaly">
        <span>Anomaly</span>
        <PercentBar value={Math.min(2, s.ai.anomaly ?? 0)} max={2} tone={s.ai.anomalyAlert ? "crit" : "ok"} />
      </div>

      <div className="uav-card__issue">
        {s.issues[0] ? (
          <span className={s.issues[0].severity}>⚠ {s.issues[0].title}</span>
        ) : (
          <span className="ok">{running ? "No active issues" : `Base: ${s.profile.base}`}</span>
        )}
      </div>
    </button>
  );
}

/* ============================================================
 * DETAIL VIEW (one airframe)
 * ========================================================== */

function UavDetail({ id, onBack, onShowOnDashboard }: { id: string; onBack: () => void; onShowOnDashboard: (id: string) => void }) {
  const { can } = useAuth();
  const snapshots = useFleetSnapshots();
  const snap = snapshots.find((s) => s.profile.id === id);
  const { telemetry, history } = useUavStream(id);
  const insight = useAIInsight(telemetry, history, { degradation: snap?.degradation });
  const [full, setFull] = useState(false);
  const [fault, setFault] = useState<Exclude<FaultType, null>>("HIGH_TEMP");

  if (!snap) return null;
  const cmd = fleetManager.command.bind(fleetManager, id);

  return (
    <div className="uav-detail">
      <div className="uav-detail__bar">
        <button className="secondary-button" onClick={onBack}>← All UAVs</button>
        <div className="uav-detail__title">
          <h2>{snap.profile.callsign} <span>{snap.profile.id}</span></h2>
          <small>{snap.profile.role} · {snap.profile.base} · {snap.degradation.runningHours.toFixed(0)} engine hours</small>
        </div>
        <span className={`status-chip ${insight.status.toLowerCase()}`}>{STATUS_TEXT[insight.status]}</span>
        <button className="secondary-button" onClick={() => onShowOnDashboard(id)}>Open on dashboard</button>
      </div>

      <div className="uav-detail__grid">
        <section className="panel engine-workspace">
          <div className="panel-heading">
            <div>
              <span className="panel-kicker">Digital twin</span>
              <h2>Engine — live 3D</h2>
            </div>
            <span className={`engine3d-state ${telemetry.engineState.toLowerCase()}`}>{telemetry.engineState}</span>
          </div>
          <Engine3D telemetry={telemetry} issues={insight.issues} />
        </section>

        <div className="uav-detail__side">
          <section className="panel">
            <div className="panel-heading">
              <div>
                <span className="panel-kicker">Remote control</span>
                <h2>Engine commands</h2>
              </div>
            </div>
            <div className="control-buttons">
              <button className="primary-button" disabled={telemetry.engineState !== "OFF"} onClick={() => cmd({ type: "START" })}>Start</button>
              <button className="secondary-button" disabled={telemetry.engineState === "OFF"} onClick={() => cmd({ type: "STOP" })}>Stop</button>
            </div>
            <div className="throttle-block">
              <div className="throttle-header">
                <span>Throttle</span>
                <strong>{(telemetry.throttle * 100).toFixed(0)}%</strong>
              </div>
              <input
                id={`thr-${id}`}
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={telemetry.throttle}
                onChange={(e) => cmd({ type: "SET_THROTTLE", value: Number(e.target.value) })}
              />
            </div>
            {can("ADMIN") && (
              <div className="fault-inject">
                <span className="metric-label">Simulate a fault (testing)</span>
                <div className="fault-inject__row">
                  <select id={`fault-${id}`} value={fault} onChange={(e) => setFault(e.target.value as Exclude<FaultType, null>)}>
                    {FAULTS.map((f) => <option key={f} value={f}>{faultTitle(f)}</option>)}
                  </select>
                  <button className="warning-button" onClick={() => cmd({ type: "INJECT_FAULT", fault })}>Inject</button>
                  <button className="secondary-button" disabled={!telemetry.fault} onClick={() => cmd({ type: "CLEAR_FAULT" })}>Clear</button>
                </div>
              </div>
            )}
            <div className="uav-detail__readings">
              <div><span>RPM</span><b>{telemetry.rpm.toFixed(0)}</b></div>
              <div><span>CHT</span><b>{telemetry.cht.toFixed(0)} °C</b></div>
              <div><span>EGT</span><b>{telemetry.egt.toFixed(0)} °C</b></div>
              <div><span>Oil</span><b>{telemetry.oilPressure.toFixed(2)} bar</b></div>
              <div><span>Vibration</span><b>{telemetry.vibration.toFixed(2)} g</b></div>
              <div><span>Battery</span><b>{telemetry.batteryVoltage.toFixed(1)} V</b></div>
            </div>
          </section>
        </div>
      </div>

      {full ? (
        <>
          <div className="uav-detail__toggle">
            <button className="secondary-button" onClick={() => setFull(false)}>Show summary</button>
          </div>
          <AIAnalysis insight={insight} telemetry={telemetry} airframe={`${snap.profile.callsign} (${id})`} />
        </>
      ) : (
        <AIInsightPanel insight={insight} telemetry={telemetry} onOpenDetails={() => setFull(true)} />
      )}
    </div>
  );
}

/* ============================================================
 * FLEET OVERVIEW
 * ========================================================== */

export default function FleetView({ onShowOnDashboard }: { onShowOnDashboard: (id: string) => void }) {
  const { can } = useAuth();
  const snapshots = useFleetSnapshots();
  const [filter, setFilter] = useState<Filter>("ALL");
  const [sort, setSort] = useState<SortKey>("status");
  const [openId, setOpenId] = useState<string | null>(null);
  const [form, setForm] = useState({ id: "", callsign: "", role: "Surveillance" });
  const [formError, setFormError] = useState<string | null>(null);

  const counts = useMemo(() => {
    const flying = snapshots.filter((s) => s.telemetry.engineState === "RUNNING");
    const ehis = flying.map((s) => s.health.ehi);
    const ruls = flying.map((s) => s.ai.rulHours).filter((v): v is number => v !== null);
    return {
      total: snapshots.length,
      flying: flying.length,
      attention: snapshots.filter((s) => s.status === "WARNING").length,
      critical: snapshots.filter((s) => s.status === "CRITICAL").length,
      avgEhi: ehis.length ? ehis.reduce((a, b) => a + b, 0) / ehis.length : null,
      minRul: ruls.length ? Math.min(...ruls) : null
    };
  }, [snapshots]);

  const visible = useMemo(() => {
    const list = snapshots.filter((s) => {
      if (filter === "FLYING") return s.telemetry.engineState === "RUNNING";
      if (filter === "ATTENTION") return s.status === "WARNING";
      if (filter === "CRITICAL") return s.status === "CRITICAL";
      if (filter === "GROUNDED") return s.telemetry.engineState === "OFF";
      return true;
    });
    return [...list].sort((a, b) => {
      if (sort === "status") return STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.profile.id.localeCompare(b.profile.id);
      if (sort === "ehi") return (a.telemetry.engineState === "RUNNING" ? a.health.ehi : 101) - (b.telemetry.engineState === "RUNNING" ? b.health.ehi : 101);
      if (sort === "rul") return (a.ai.rulHours ?? 1e9) - (b.ai.rulHours ?? 1e9);
      return a.profile.id.localeCompare(b.profile.id);
    });
  }, [snapshots, filter, sort]);

  if (openId && snapshots.some((s) => s.profile.id === openId)) {
    return <UavDetail id={openId} onBack={() => setOpenId(null)} onShowOnDashboard={onShowOnDashboard} />;
  }

  const addUav = (e: React.FormEvent) => {
    e.preventDefault();
    const id = form.id.trim().toUpperCase();
    if (!/^[A-Z0-9-]{3,12}$/.test(id)) {
      setFormError("Use 3–12 letters, digits or dashes, e.g. UAV-07.");
      return;
    }
    const ok = fleetManager.addUav({ id, callsign: form.callsign.trim() || id, role: form.role, base: "Base A" });
    if (!ok) {
      setFormError(`${id} is already in the fleet.`);
      return;
    }
    setFormError(null);
    setForm({ id: "", callsign: "", role: form.role });
  };

  const subsystemKeys = snapshots[0]?.degradation.subsystems.map((s) => ({ key: s.key, label: s.label })) ?? [];

  return (
    <div className="fleet-view">
      <div className="fleet-head">
        <div>
          <span className="panel-kicker">Fleet health monitoring</span>
          <h2>{counts.total} UAVs · {counts.flying} flying</h2>
          <p>Every UAV runs its own engine simulation, physics twin and AI models. Click a card to analyse that airframe.</p>
        </div>
        <div className="fleet-kpis">
          <div className="kpi"><span>Critical</span><strong className="status-text critical">{counts.critical}</strong></div>
          <div className="kpi"><span>Attention</span><strong className="status-text warning">{counts.attention}</strong></div>
          <div className="kpi"><span>Avg health</span><strong>{counts.avgEhi !== null ? counts.avgEhi.toFixed(0) : "—"}</strong></div>
          <div className="kpi"><span>Lowest RUL</span><strong>{counts.minRul !== null ? `${fmtHours(counts.minRul)} h` : "—"}</strong></div>
        </div>
      </div>

      <div className="fleet-toolbar">
        <div className="chip-group" role="tablist">
          {(["ALL", "FLYING", "ATTENTION", "CRITICAL", "GROUNDED"] as Filter[]).map((f) => (
            <button key={f} className={filter === f ? "active" : ""} onClick={() => setFilter(f)}>
              {f.charAt(0) + f.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
        <label className="fleet-sort">
          Sort by
          <select id="fleet-sort" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            <option value="status">Status (worst first)</option>
            <option value="ehi">Health index (lowest first)</option>
            <option value="rul">Remaining life (shortest first)</option>
            <option value="id">Tail number</option>
          </select>
        </label>
      </div>

      <div className="uav-grid">
        {visible.map((s) => (
          <UavCard key={s.profile.id} s={s} onOpen={() => setOpenId(s.profile.id)} />
        ))}
        {visible.length === 0 && <p className="fleet-empty">No UAVs match this filter.</p>}
      </div>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <span className="panel-kicker">Fleet comparison</span>
            <h2>Wear per subsystem</h2>
          </div>
        </div>
        <div className="wear-table__scroll">
          <table className="wear-table">
            <thead>
              <tr>
                <th>UAV</th>
                {subsystemKeys.map((k) => <th key={k.key}>{k.label}</th>)}
                <th>Engine hours</th>
              </tr>
            </thead>
            <tbody>
              {snapshots.map((s) => (
                <tr key={s.profile.id} onClick={() => setOpenId(s.profile.id)}>
                  <th>{s.profile.callsign} <small>{s.profile.id}</small></th>
                  {s.degradation.subsystems.map((sub) => (
                    <td key={sub.key} className={`wear-${sub.degradation >= 60 ? "critical" : sub.degradation >= 35 ? "warning" : sub.degradation >= 15 ? "watch" : "normal"}`} title={`${sub.label}: ${sub.degradation.toFixed(1)} % worn`}>
                      {sub.degradation.toFixed(0)}%
                    </td>
                  ))}
                  <td>{s.degradation.runningHours.toFixed(0)} h</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {can("MAINTENANCE") && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <span className="panel-kicker">Fleet management</span>
              <h2>Add a UAV</h2>
            </div>
            {can("ADMIN") && (
              <button className="secondary-button" onClick={() => fleetManager.resetFleet()}>Reset demo fleet</button>
            )}
          </div>
          <form className="fleet-form" onSubmit={addUav}>
            <label>Tail number<input id="new-tail" value={form.id} placeholder="UAV-07" onChange={(e) => setForm({ ...form, id: e.target.value })} /></label>
            <label>Call sign<input id="new-callsign" value={form.callsign} placeholder="Golf" onChange={(e) => setForm({ ...form, callsign: e.target.value })} /></label>
            <label>Role
              <select id="new-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option>Surveillance</option>
                <option>Mapping</option>
                <option>Border patrol</option>
                <option>Relay</option>
                <option>Training</option>
              </select>
            </label>
            <button className="primary-button" type="submit">Add UAV</button>
            {formError && <span className="form-error">{formError}</span>}
          </form>
          {can("ADMIN") && (
            <div className="fleet-remove">
              {snapshots.filter((s) => !s.primary).map((s) => (
                <button key={s.profile.id} className="link-button" onClick={() => fleetManager.removeUav(s.profile.id)}>
                  Remove {s.profile.id}
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
