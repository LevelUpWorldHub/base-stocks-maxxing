"use client";

export interface Line {
  label: string;
  color: string;
  values: (number | null)[];
  dashed?: boolean;
}

/** Dependency-free SVG line chart. */
export default function Chart({ labels, lines, height = 220 }: { labels: string[]; lines: Line[]; height?: number }) {
  const w = 720;
  const h = height;
  const pad = { l: 52, r: 10, t: 10, b: 24 };
  const all = lines.flatMap((l) => l.values.filter((v): v is number => v !== null && Number.isFinite(v)));
  if (!all.length || labels.length < 2) return <p className="muted small">Not enough data to chart.</p>;
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = max - min || 1;
  const x = (i: number) => pad.l + (i / (labels.length - 1)) * (w - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - min) / span) * (h - pad.t - pad.b);
  const ticks = [min, min + span / 2, max];
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label="chart">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} stroke="#232a3a" />
          <text x={4} y={y(t) + 4} fill="#8b93a7" fontSize="10">
            {t >= 100 ? t.toFixed(0) : t.toFixed(2)}
          </text>
        </g>
      ))}
      <text x={pad.l} y={h - 6} fill="#8b93a7" fontSize="10">
        {labels[0]}
      </text>
      <text x={w - pad.r} y={h - 6} fill="#8b93a7" fontSize="10" textAnchor="end">
        {labels.at(-1)}
      </text>
      {lines.map((l) => {
        let d = "";
        l.values.forEach((v, i) => {
          if (v === null || !Number.isFinite(v)) return;
          d += `${d && l.values[i - 1] !== null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
        });
        return <path key={l.label} d={d} fill="none" stroke={l.color} strokeWidth={l.dashed ? 1.2 : 1.8} strokeDasharray={l.dashed ? "4 3" : undefined} />;
      })}
      {lines.map((l, i) => (
        <g key={`lg-${l.label}`} transform={`translate(${pad.l + 8 + i * 120}, ${pad.t + 6})`}>
          <rect width="10" height="3" y="3" fill={l.color} />
          <text x="14" y="9" fill="#c9cfdc" fontSize="10">
            {l.label}
          </text>
        </g>
      ))}
    </svg>
  );
}
