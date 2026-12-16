import { Component, useEffect, useState } from "react";
import type { ErrorInfo, ReactNode } from "react";

import { EngineCommand, EngineMode, FaultType, ManualField } from "./types";
import { missionEngine } from "./simulation/missionEngine";
import { recorder } from "./db/recorder";

import MissionPlanner from "./components/MissionPlanner";
import MissionReplay from "./components/MissionReplay";
import HistoryPanel from "./components/HistoryPanel";
import PerformanceMapsPanel from "./components/PerformanceMapsPanel";
import Engine3D from "./components/Engine3D";
import Gauge from "./components/Gauge";
import TrendChart from "./components/TrendChart";
import AIInsightPanel from "./components/AI/AIInsightPanel";
import AIAnalysis from "./components/AI/AIAnalysis";
import SimulationControlPanel from "./components/Simulation/SimulationControlPanel";
import FleetView from "./components/FleetView";
import { STATUS_TEXT, faultTitle, fmtHours, verdictHeadline } from "./components/AI/aiShared";

import { useAIInsight } from "./ai/useAIInsight";
import { ENGINE_LIMITS } from "./health";
import { fleetManager } from "./fleet/fleetManager";
import { useFleetSnapshots, useUavStream } from "./fleet/useFleet";
import { useAuth } from "./auth/AuthContext";

/* ============================================================
 * TYPES
 * ========================================================== */

type AppTab = "dashboard" | "ai" | "fleet" | "replay" | "history" | "maps";
type DashboardView = "overview" | "telemetry" | "simulation";

const TABS: { id: AppTab; label: string }[] = [
  { id: "dashboard", label: "Dashboard" },
  { id: "ai", label: "AI Analysis" },
  { id: "fleet", label: "Fleet" },
  { id: "replay", label: "Mission Replay" },
  { id: "history", label: "History" },
  { id: "maps", label: "Performance Maps" }
];

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function formatNumber(value: number | undefined, decimals = 1): string {
  if (value === undefined || !Number.isFinite(value)) return "--";
  return value.toFixed(decimals);
}

/* ============================================================
 * 3D ERROR BOUNDARY
 * ========================================================== */

class Engine3DBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Engine3D render error:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="engine3d-fallback">
          The 3D view could not start on this device (WebGL unavailable).
          <button className="secondary-button" onClick={() => this.setState({ hasError: false })}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}

/* ============================================================
 * APP
 * ========================================================== */

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>("dashboard");
  const [dashboardView, setDashboardView] = useState<DashboardView>("overview");
  const [airframeId, setAirframeId] = useState("UAV-01");
  const [missionState, setMissionState] = useState(missionEngine.getState());
  const [missionTarget, setMissionTarget] = useState(missionEngine.getTargetId());
  const [connected, setConnected] = useState(true);
  const [recording, setRecording] = useState(false);

  const { user, logout, can } = useAuth();
  const fleet = useFleetSnapshots();
  const snapshot = fleet.find((s) => s.profile.id === airframeId);

  const { telemetry, history } = useUavStream(airframeId);
  const insight = useAIInsight(telemetry, history, { degradation: snapshot?.degradation });

  /* ---------------- mission ---------------- */
  useEffect(() => missionEngine.subscribe(() => setMissionState(missionEngine.getState())), []);

  // The mission planner flies the airframe shown on the dashboard.
  useEffect(() => {
    const engine = fleetManager.getEngine(airframeId);
    if (engine && missionEngine.setTarget(airframeId, engine)) setMissionTarget(airframeId);
  }, [airframeId, missionState.running]);

  /* ---------------- recorder ---------------- */
  useEffect(() => {
    recorder.start();
    return () => {
      recorder.stop();
    };
  }, []);

  useEffect(() => {
    if (!recording) return;
    try {
      recorder.recordTelemetry(telemetry);
    } catch (error) {
      console.error("Telemetry recording error:", error);
    }
  }, [recording, telemetry]);

  useEffect(() => {
    if (missionState.missionId) recorder.setMission(missionState.missionId);
  }, [missionState.missionId]);

  /* ---------------- connection ---------------- */
  useEffect(() => {
    const update = () => setConnected(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  /* ---------------- commands ---------------- */
  const sendCommand = (command: EngineCommand) => fleetManager.command(airframeId, command);
  const startEngine = () => sendCommand({ type: "START" });
  const stopEngine = () => sendCommand({ type: "STOP" });
  const emergencyStop = () => {
    sendCommand({ type: "SET_THROTTLE", value: 0 });
    sendCommand({ type: "STOP" });
  };
  const injectFault = (fault: Exclude<FaultType, null> = "HIGH_TEMP") => sendCommand({ type: "INJECT_FAULT", fault });
  const clearFault = () => sendCommand({ type: "CLEAR_FAULT" });
  const handleModeChange = (value: EngineMode) => sendCommand({ type: "SET_MODE", value });
  const handleSetOverride = (field: ManualField, enabled: boolean, value: number) =>
    sendCommand({ type: "SET_MANUAL_OVERRIDE", field, enabled, value });
  const handleClearAllOverrides = () => sendCommand({ type: "CLEAR_ALL_OVERRIDES" });

  const toggleRecording = async () => {
    if (recording) {
      await recorder.flush();
      setRecording(false);
      return;
    }
    if (missionState.missionId) recorder.setMission(missionState.missionId);
    setRecording(true);
  };

  const showOnDashboard = (id: string) => {
    setAirframeId(id);
    setActiveTab("dashboard");
    setDashboardView("overview");
  };

  /* ---------------- derived ---------------- */
  const running = telemetry.engineState === "RUNNING";
  const loadPercentage = clamp((telemetry.loadFraction ?? 0) * 100, 0, 100);
  const verdict = verdictHeadline(insight);
  const callsign = snapshot ? `${snapshot.profile.callsign} · ${airframeId}` : airframeId;
  const fleetAlerts = fleet.filter((s) => s.status === "CRITICAL" || s.status === "WARNING").length;

  return (
    <div className="app-shell">
      {/* ================= HEADER ================= */}
      <header className="app-header">
        <div className="app-brand">
          <div className="app-brand-mark" aria-hidden="true">
            <span />
            <span />
            <span />
          </div>
          <div>
            <h1>UAV Engine Digital Twin</h1>
            <span>Simulated engine telemetry · <a href="./pitch.html">Evidence review</a></span>
          </div>
        </div>

        <div className="header-status">
          <label className="tail-selector">
            <span>Airframe</span>
            <select id="airframe-select" value={airframeId} onChange={(e) => setAirframeId(e.target.value)}>
              {fleet.map((s) => (
                <option key={s.profile.id} value={s.profile.id}>
                  {s.profile.id} · {s.profile.callsign} ({STATUS_TEXT[s.status]})
                </option>
              ))}
            </select>
          </label>

          <div className={`connection-status ${connected ? "online" : "offline"}`}>
            <span className="status-dot" />
            {connected ? "Network online" : "Network offline"}
          </div>

          <div className={`engine-state ${telemetry.engineState.toLowerCase()}`}>{telemetry.engineState}</div>

          {user && (
            <div className="user-chip">
              <span>{user.username}</span>
              <small>{user.role.toLowerCase()}</small>
              <button className="link-button" onClick={logout}>Sign out</button>
            </div>
          )}
        </div>
      </header>

      {/* ================= NAV ================= */}
      <nav className="main-navigation">
        {TABS.map((tab) => (
          <button key={tab.id} className={activeTab === tab.id ? "active" : ""} onClick={() => setActiveTab(tab.id)}>
            {tab.label}
            {tab.id === "ai" && insight.status !== "NORMAL" && insight.status !== "STANDBY" && (
              <span className={`nav-badge ${insight.status.toLowerCase()}`}>!</span>
            )}
            {tab.id === "fleet" && fleetAlerts > 0 && <span className="nav-badge warning">{fleetAlerts}</span>}
          </button>
        ))}
      </nav>

      <main className="app-content">
        {/* ================= DASHBOARD ================= */}
        {activeTab === "dashboard" && (
          <div className="dashboard-workspace">
            <div className="dashboard-subnav">
              <div className="dashboard-subnav-left">
                {(["overview", "telemetry", "simulation"] as DashboardView[]).map((v) => (
                  <button key={v} className={dashboardView === v ? "active" : ""} onClick={() => setDashboardView(v)}>
                    {v.charAt(0).toUpperCase() + v.slice(1)}
                  </button>
                ))}
              </div>
              <div className="dashboard-live">
                <span className="live-dot" />
                LIVE · {callsign}
                <span className="live-divider" />
                {formatNumber(telemetry.rpm, 0)} RPM
              </div>
            </div>

            {dashboardView === "overview" && (
              <div className="overview-layout">
                <section className="status-strip">
                  <StatusMetric label="Engine" value={telemetry.engineState} sub={`${telemetry.mode} · ${formatNumber(telemetry.throttle * 100, 0)}% throttle`} />
                  <StatusMetric
                    label="Health"
                    value={STATUS_TEXT[insight.status]}
                    sub={running ? `Index ${insight.health.ehi.toFixed(0)}/100` : "Assessed while running"}
                    className={insight.status.toLowerCase()}
                  />
                  <StatusMetric label="AI verdict" value={verdict.headline} sub={insight.sources.classifier ?? "Physics checks"} className="text" />
                  <StatusMetric label="Remaining life" value={running ? `${fmtHours(insight.rul?.blendedHours)} h` : "—"} sub="Worst subsystem" />
                  <StatusMetric
                    label="Mission"
                    value={missionState.missionId ? `Stage ${missionState.stageIndex + 1}` : "Idle"}
                    sub={missionState.running ? `Flying ${missionTarget}` : "No active mission"}
                  />
                </section>

                <div className="workspace-grid">
                  <section className="panel engine-workspace">
                    <div className="panel-heading">
                      <div>
                        <span className="panel-kicker">Digital twin · {callsign}</span>
                        <h2>Engine — live 3D</h2>
                      </div>
                      <span className={`engine3d-state ${telemetry.engineState.toLowerCase()}`}>{telemetry.engineState}</span>
                    </div>
                    <Engine3DBoundary>
                      <Engine3D telemetry={telemetry} issues={insight.issues} />
                    </Engine3DBoundary>
                    <div className="engine-data-strip">
                      <MiniMetric label="RPM" value={formatNumber(telemetry.rpm, 0)} />
                      <MiniMetric label="CHT" value={`${formatNumber(telemetry.cht, 0)} °C`} />
                      <MiniMetric label="EGT" value={`${formatNumber(telemetry.egt, 0)} °C`} />
                      <MiniMetric label="Oil" value={`${formatNumber(telemetry.oilPressure, 2)} bar`} />
                      <MiniMetric label="Vibration" value={`${formatNumber(telemetry.vibration, 2)} g`} />
                      <MiniMetric label="Load" value={`${formatNumber(loadPercentage, 0)}%`} />
                    </div>
                  </section>

                  <aside className="overview-side">
                    {missionTarget !== airframeId && missionState.running && (
                      <div className="locked-notice">A mission is running on {missionTarget}. Stop it to fly a mission on {airframeId}.</div>
                    )}
                    <MissionPlanner compact />
                  </aside>
                </div>

                <AIInsightPanel insight={insight} telemetry={telemetry} onOpenDetails={() => setActiveTab("ai")} />

                <section className="control-strip panel">
                  <div className="control-main">
                    <span className="panel-kicker">Engine control · {airframeId}</span>
                    <div className="control-buttons">
                      <button className="primary-button" onClick={startEngine} disabled={telemetry.engineState !== "OFF"}>Start</button>
                      <button className="secondary-button" onClick={stopEngine} disabled={telemetry.engineState === "OFF"}>Stop</button>
                      <button className="danger-button" onClick={emergencyStop} disabled={telemetry.engineState === "OFF"}>Emergency stop</button>
                    </div>
                  </div>

                  <div className="throttle-block">
                    <div className="throttle-header">
                      <span>Throttle</span>
                      <strong>{formatNumber(telemetry.throttle * 100, 0)}%</strong>
                    </div>
                    <input
                      id="main-throttle"
                      type="range"
                      min="0"
                      max="1"
                      step="0.01"
                      value={telemetry.throttle}
                      onChange={(e) => sendCommand({ type: "SET_THROTTLE", value: clamp(Number(e.target.value), 0, 1) })}
                    />
                  </div>

                  <div className="control-actions">
                    {can("ADMIN") && (
                      <FaultQuickInject onInject={injectFault} onClear={clearFault} hasFault={telemetry.fault !== null} />
                    )}
                    <button className={recording ? "recording-button active" : "recording-button"} onClick={toggleRecording}>
                      <span className="record-dot" />
                      {recording ? "Recording" : "Record"}
                    </button>
                  </div>
                </section>

                <div className="two-column-grid">
                  <section className="panel compact-section">
                    <div className="panel-heading">
                      <div>
                        <span className="panel-kicker">Instrumentation</span>
                        <h2>Key parameters</h2>
                      </div>
                    </div>
                    <div className="compact-gauge-grid">
                      <Gauge label="RPM" value={telemetry.rpm} unit="rpm" min={0} max={4000} digits={0} active={running} />
                      <Gauge label="Cylinder head" value={telemetry.cht} unit="°C" min={0} max={160} warning={ENGINE_LIMITS.chtMax - 15} critical={ENGINE_LIMITS.chtMax} digits={0} active={running} />
                      <Gauge label="Exhaust gas" value={telemetry.egt} unit="°C" min={0} max={750} warning={ENGINE_LIMITS.egtMax - 50} critical={ENGINE_LIMITS.egtMax} digits={0} active={running} />
                      <Gauge label="Vibration" value={telemetry.vibration} unit="g" min={0} max={5} warning={2} critical={ENGINE_LIMITS.vibrationMax} digits={2} active={running} />
                      <Gauge label="Oil pressure" value={telemetry.oilPressure} unit="bar" min={0} max={6} lowWarning={1.6} lowCritical={ENGINE_LIMITS.oilPressureMin} digits={2} active={running} />
                      <Gauge label="Oil temp" value={telemetry.oilTemperature} unit="°C" min={0} max={140} warning={110} critical={ENGINE_LIMITS.oilTemperatureMax} digits={0} active={running} />
                      <Gauge label="Battery" value={telemetry.batteryVoltage} unit="V" min={18} max={32} lowWarning={25.8} lowCritical={ENGINE_LIMITS.batteryMin} active={running} />
                      <Gauge label="Alternator" value={telemetry.alternatorCurrent} unit="A" min={0} max={40} lowWarning={4} lowCritical={ENGINE_LIMITS.alternatorMin} active={running} />
                    </div>
                  </section>

                  <section className="panel trend-panel">
                    <div className="panel-heading">
                      <div>
                        <span className="panel-kicker">Live data · last 60 s</span>
                        <h2>Performance trend</h2>
                      </div>
                    </div>
                    <TrendChart data={history} />
                  </section>
                </div>
              </div>
            )}

            {dashboardView === "telemetry" && (
              <div className="telemetry-workspace">
                <section className="panel">
                  <div className="panel-heading">
                    <div>
                      <span className="panel-kicker">Real-time data · {callsign}</span>
                      <h2>Engine telemetry</h2>
                    </div>
                    <span className="live-badge">LIVE</span>
                  </div>
                  <div className="telemetry-dense-grid">
                    <TelemetryCard label="RPM" value={formatNumber(telemetry.rpm, 0)} unit="rpm" />
                    <TelemetryCard label="Brake power" value={formatNumber(telemetry.brakePower, 2)} unit="kW" />
                    <TelemetryCard label="Torque" value={formatNumber(telemetry.brakeTorque, 1)} unit="Nm" />
                    <TelemetryCard label="Fuel flow" value={formatNumber(telemetry.fuelFlow, 2)} unit="L/h" expected={telemetry.expected?.fuelFlow} />
                    <TelemetryCard label="BSFC" value={formatNumber(telemetry.bsfc, 0)} unit="g/kWh" />
                    <TelemetryCard label="Air density" value={formatNumber(telemetry.airDensity, 3)} unit="kg/m³" />
                    <TelemetryCard label="Air mass flow" value={formatNumber(telemetry.airMassFlow, 4)} unit="kg/s" />
                    <TelemetryCard label="Load" value={formatNumber(loadPercentage, 0)} unit="%" />
                    <TelemetryCard label="Cylinder head temp" value={formatNumber(telemetry.cht, 1)} unit="°C" alert={insight.issues.some((i) => i.id === "cht")} expected={telemetry.expected?.cht} />
                    <TelemetryCard label="Exhaust gas temp" value={formatNumber(telemetry.egt, 1)} unit="°C" alert={insight.issues.some((i) => i.id === "egt")} expected={telemetry.expected?.egt} />
                    <TelemetryCard label="Oil temperature" value={formatNumber(telemetry.oilTemperature, 1)} unit="°C" expected={telemetry.expected?.oilTemperature} />
                    <TelemetryCard label="Oil pressure" value={formatNumber(telemetry.oilPressure, 2)} unit="bar" alert={insight.issues.some((i) => i.id === "oilp")} expected={telemetry.expected?.oilPressure} />
                    <TelemetryCard label="Vibration" value={formatNumber(telemetry.vibration, 2)} unit="g" alert={insight.issues.some((i) => i.id === "vib")} expected={telemetry.expected?.vibration} />
                    <TelemetryCard label="Battery" value={formatNumber(telemetry.batteryVoltage, 1)} unit="V" />
                    <TelemetryCard label="Alternator" value={formatNumber(telemetry.alternatorCurrent, 1)} unit="A" />
                    <TelemetryCard label="Injection timing" value={formatNumber(telemetry.injectionTiming, 1)} unit="°" />
                  </div>
                </section>

                <div className="two-column-grid">
                  <section className="panel">
                    <div className="panel-heading">
                      <div>
                        <span className="panel-kicker">Flight</span>
                        <h2>Environment</h2>
                      </div>
                    </div>
                    <div className="telemetry-dense-grid">
                      <TelemetryCard label="Altitude" value={formatNumber(telemetry.altitude, 0)} unit="m" />
                      <TelemetryCard label="Ambient temp" value={formatNumber(telemetry.ambientTemperature, 1)} unit="°C" />
                      <TelemetryCard label="Engine state" value={telemetry.engineState} unit="" />
                      <TelemetryCard label="Operating mode" value={telemetry.mode} unit="" />
                    </div>
                  </section>
                  <section className="panel trend-panel">
                    <div className="panel-heading">
                      <div>
                        <span className="panel-kicker">History window</span>
                        <h2>Live trend</h2>
                      </div>
                    </div>
                    <TrendChart data={history} />
                  </section>
                </div>
              </div>
            )}

            {dashboardView === "simulation" && !can("ADMIN") && (
              <div className="simulation-workspace">
                <div className="locked-notice">Manual overrides and simulation controls are restricted to Admin accounts.</div>
              </div>
            )}

            {dashboardView === "simulation" && can("ADMIN") && (
              <div className="simulation-workspace">
                <SimulationControlPanel
                  telemetry={telemetry}
                  connected={connected}
                  throttleCommand={telemetry.throttle}
                  onThrottleChange={(value) => sendCommand({ type: "SET_THROTTLE", value: clamp(value, 0, 1) })}
                  onModeChange={handleModeChange}
                  onStart={startEngine}
                  onStop={stopEngine}
                  onInjectFault={injectFault}
                  onClearFault={clearFault}
                  onSetOverride={handleSetOverride}
                  onClearAllOverrides={handleClearAllOverrides}
                />
              </div>
            )}
          </div>
        )}

        {activeTab === "ai" && (
          <div className="ai-tab">
            <div className="ai-tab__engine">
              <section className="panel engine-workspace">
                <div className="panel-heading">
                  <div>
                    <span className="panel-kicker">Where the AI sees the problem</span>
                    <h2>Engine — {callsign}</h2>
                  </div>
                  <span className={`engine3d-state ${telemetry.engineState.toLowerCase()}`}>{telemetry.engineState}</span>
                </div>
                <Engine3DBoundary>
                  <Engine3D telemetry={telemetry} issues={insight.issues} compact />
                </Engine3DBoundary>
              </section>
            </div>
            <AIAnalysis insight={insight} telemetry={telemetry} airframe={callsign} />
          </div>
        )}

        {activeTab === "fleet" && <FleetView onShowOnDashboard={showOnDashboard} />}
        {activeTab === "replay" && <MissionReplay />}
        {activeTab === "history" && <HistoryPanel />}
        {activeTab === "maps" && <PerformanceMapsPanel />}
      </main>

      <footer className="app-footer">
        <div>
          <span className="footer-dot online" />
          Physics twin <b>running</b>
        </div>
        <div>
          AI models <b>{insight.modelsLoaded ? "loaded (offline)" : "loading…"}</b>
        </div>
        <div>
          Storage <b>IndexedDB</b>
        </div>
        <div>
          Cloud sync <b>{connected ? "available" : "offline queue"}</b>
        </div>
        <div className="footer-right">{fleet.length} UAVs monitored · {faultTitle(insight.faultPrediction?.label ?? null)}</div>
      </footer>
    </div>
  );
}

/* ============================================================
 * SMALL COMPONENTS
 * ========================================================== */

const QUICK_FAULTS: Exclude<FaultType, null>[] = [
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

function FaultQuickInject({
  onInject,
  onClear,
  hasFault
}: {
  onInject: (f: Exclude<FaultType, null>) => void;
  onClear: () => void;
  hasFault: boolean;
}) {
  const [fault, setFault] = useState<Exclude<FaultType, null>>("HIGH_TEMP");
  return (
    <div className="fault-inject__row">
      <select id="quick-fault" value={fault} onChange={(e) => setFault(e.target.value as Exclude<FaultType, null>)} title="Simulated fault (testing)">
        {QUICK_FAULTS.map((f) => (
          <option key={f} value={f}>
            {faultTitle(f)}
          </option>
        ))}
      </select>
      <button className="warning-button" onClick={() => onInject(fault)}>Inject fault</button>
      <button className="secondary-button" onClick={onClear} disabled={!hasFault}>Clear</button>
    </div>
  );
}

function StatusMetric({ label, value, sub, className = "" }: { label: string; value: string; sub: string; className?: string }) {
  return (
    <div className="status-metric">
      <span className="metric-label">{label}</span>
      <strong className={className}>{value}</strong>
      <small>{sub}</small>
    </div>
  );
}

function MiniMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="mini-metric">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function TelemetryCard({
  label,
  value,
  unit,
  alert = false,
  expected
}: {
  label: string;
  value: string;
  unit: string;
  alert?: boolean;
  expected?: number;
}) {
  return (
    <div className={alert ? "telemetry-card alert" : "telemetry-card"}>
      <div className="telemetry-label">{label}</div>
      <div className="telemetry-value">
        {value}
        {unit && <span>{unit}</span>}
      </div>
      {expected !== undefined && <div className="telemetry-expected">expected {expected.toFixed(1)}</div>}
    </div>
  );
}
