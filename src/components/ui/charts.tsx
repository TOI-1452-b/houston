/* ProgressRing, SmoothLineChart, MiniBars, Heatmap — pure SVG, server-renderable. */

export function ProgressRing({
  value,
  size = 120,
  stroke = 10,
  label,
  sublabel,
  color = "var(--color-text-soft)",
}: {
  value: number;
  size?: number;
  stroke?: number;
  label?: string;
  sublabel?: string;
  color?: string;
}) {
  const r = (size - stroke) / 2 - 1;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, value));
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${Math.round(v)} percent`}>
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" style={{ stroke: "var(--color-line)" }} strokeWidth={stroke} />
      {/* No arc at 0 %: a round cap alone draws a stray knob at 12 o'clock; tiny values get butt caps for the same reason. */}
      {v > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          style={{ stroke: color }}
          strokeWidth={stroke}
          strokeLinecap={v < 8 ? "butt" : "round"}
          strokeDasharray={`${(c * v) / 100} ${c}`}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
      <text
        x={size / 2}
        y={sublabel ? size / 2 - 2 : size / 2 + 6}
        textAnchor="middle"
        style={{ fill: "var(--color-text)", fontFamily: "var(--font-mono)" }}
        fontSize={size / 5.5}
        fontWeight={400}
        letterSpacing="-0.04em"
      >
        {label ?? `${Math.round(v)}%`}
      </text>
      {sublabel && (
        <text
          x={size / 2}
          y={size / 2 + size / 7}
          textAnchor="middle"
          style={{ fill: "var(--color-muted)", fontFamily: "var(--font-sans)" }}
          fontSize={10}
          fontWeight={500}
        >
          {sublabel}
        </text>
      )}
    </svg>
  );
}

/** Catmull-Rom -> cubic bezier smooth path through points. */
function smoothPath(pts: [number, number][]) {
  if (pts.length < 2) return "";
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0]},${c1[1]} ${c2[0]},${c2[1]} ${p2[0]},${p2[1]}`;
  }
  return d;
}

export function SmoothLineChart({
  series,
  height = 150,
  label,
}: {
  series: { values: number[]; color: string; fill: string }[];
  height?: number;
  label?: string;
}) {
  const W = 600;
  const H = height;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" role="img" aria-label={label}>
      {series.map((s, i) => {
        const n = s.values.length;
        const pts = s.values.map((v, j) => [(j / Math.max(1, n - 1)) * W, H - 8 - (v / max) * (H - 24)] as [number, number]);
        const line = smoothPath(pts);
        const area = `${line} L${W},${H} L0,${H} Z`;
        return (
          <g key={i}>
            <path d={area} fill={s.fill} />
            <path d={line} fill="none" stroke={s.color} strokeWidth={2} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </g>
        );
      })}
    </svg>
  );
}

export function MiniBars({
  bars,
  height = 112,
}: {
  bars: { label: string; value: number; color?: string }[];
  height?: number;
}) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  return (
    <div className="flex items-end gap-2" style={{ height }} aria-label="Bar chart">
      {bars.map((b) => (
        <div key={b.label} className="flex flex-col items-center gap-1.5">
          <span
            className="w-6 rounded-t-xs"
            style={{ height: Math.max(4, (b.value / max) * (height - 22)), background: b.color ?? "var(--color-border-strong)" }}
            title={`${b.label}: ${b.value}`}
          />
          <span className="text-muted text-[11px]">{b.label}</span>
        </div>
      ))}
    </div>
  );
}

/** 28-day heatmap, 7 columns. values = pages per day (oldest first). */
export function Heatmap({ values, label = "Last 28 days" }: { values: number[]; label?: string }) {
  const lv = ["var(--color-inner)", "var(--color-border)", "var(--color-muted)", "var(--color-text)"];
  const max = Math.max(1, ...values);
  return (
    <div className="grid grid-cols-7 gap-1" aria-label={label}>
      {values.map((v, i) => {
        const level = v <= 0 ? 0 : Math.min(3, Math.ceil((v / max) * 3));
        return <span key={i} className="rounded-chip h-4" style={{ background: lv[level] }} title={`${v}`} />;
      })}
    </div>
  );
}
