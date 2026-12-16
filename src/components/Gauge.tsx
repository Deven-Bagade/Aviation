type Props = {
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  /** High-side limits */
  warning?: number;
  critical?: number;
  /** Low-side limits (e.g. oil pressure) */
  lowWarning?: number;
  lowCritical?: number;
  digits?: number;
  active?: boolean;
};

export default function Gauge({ label, value, unit, min, max, warning, critical, lowWarning, lowCritical, digits = 1, active = true }: Props) {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  let status: "normal" | "warning" | "critical" = "normal";
  if (active) {
    if ((critical !== undefined && value >= critical) || (lowCritical !== undefined && value <= lowCritical)) status = "critical";
    else if ((warning !== undefined && value >= warning) || (lowWarning !== undefined && value <= lowWarning)) status = "warning";
  }

  const mark = (v: number | undefined) =>
    v === undefined ? null : <span className="gauge-mark" style={{ left: `${Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100))}%` }} />;

  return (
    <div className={`gauge ${status}`}>
      <div className="gauge-head">
        <span>{label}</span>
        <span className={`dot ${status}`} />
      </div>
      <div className="gauge-value">
        {Number.isFinite(value) ? value.toFixed(digits) : "--"} <small>{unit}</small>
      </div>
      <div className="bar">
        <div className={`fill ${status}`} style={{ width: `${pct}%` }} />
        {mark(warning)}
        {mark(critical)}
        {mark(lowWarning)}
        {mark(lowCritical)}
      </div>
      <div className="gauge-range">
        <span>{min}</span>
        <span>{max}</span>
      </div>
    </div>
  );
}
