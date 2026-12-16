import { LineChart, Line, ResponsiveContainer, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from "recharts";
import { Telemetry } from "../types";

export default function TrendChart({ data }: { data: Telemetry[] }) {
  const t0 = data[0]?.timestamp ?? 0;
  // Downsample to at most ~150 points to keep rendering light.
  const stride = Math.max(1, Math.ceil(data.length / 150));
  const sampled = data.filter((_, i) => i % stride === 0 || i === data.length - 1);
  const points = sampled.map((x) => ({
    s: Math.round((x.timestamp - t0) / 1000),
    rpm: Math.round(x.rpm),
    cht: Math.round(x.cht),
    egt: Math.round(x.egt),
    expectedCht: x.expected ? Math.round(x.expected.cht) : null
  }));

  return (
    <div className="trend">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="s" unit="s" tick={{ fontSize: 11, fill: "var(--ink-3)" }} minTickGap={30} />
          <YAxis yAxisId="left" domain={["auto", "auto"]} tick={{ fontSize: 11, fill: "var(--ink-3)" }} />
          <YAxis yAxisId="right" orientation="right" domain={["auto", "auto"]} tick={{ fontSize: 11, fill: "var(--ink-3)" }} />
          <Tooltip labelFormatter={(l) => `${l} s`} />
          <Legend wrapperStyle={{ fontSize: 12 }} />
          <Line yAxisId="left" name="RPM" type="monotone" dataKey="rpm" dot={false} strokeWidth={2} stroke="var(--chart-1)" isAnimationActive={false} />
          <Line yAxisId="right" name="CHT °C" type="monotone" dataKey="cht" dot={false} strokeWidth={2} stroke="var(--chart-2)" isAnimationActive={false} />
          <Line yAxisId="right" name="CHT expected" type="monotone" dataKey="expectedCht" dot={false} strokeWidth={1.5} strokeDasharray="5 4" stroke="var(--chart-2)" isAnimationActive={false} />
          <Line yAxisId="right" name="EGT °C" type="monotone" dataKey="egt" dot={false} strokeWidth={2} stroke="var(--chart-3)" isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
