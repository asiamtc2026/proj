// Hand-rolled flat SVG charts (ARCHITECTURE §10). Server-renderable: no
// client hooks. Colours come from the theme via currentColor/CSS vars where
// possible; series colours are flat hex matching the palette.

const TEAL = "#0f766e";
const TEAL_DARK = "#134e4a";
const AMBER = "#b45309";
const GREEN = "#15803d";
const RED = "#b91c1c";
const BLUE = "#1d4ed8";
const PALETTE = [TEAL, AMBER, BLUE, GREEN, RED, TEAL_DARK, "#7c3aed", "#0e7490", "#a16207", "#be185d"];

function fmtShort(n: number): string {
  const a = Math.abs(n);
  if (a >= 10000000) return `${(n / 10000000).toFixed(1)}Cr`;
  if (a >= 100000) return `${(n / 100000).toFixed(1)}L`;
  if (a >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function BarChart({
  data,
  series = [{ key: "value", label: "Value", color: TEAL }],
  height = 220,
  horizontal = false,
}: {
  data: { label: string; [k: string]: string | number }[];
  series?: { key: string; label: string; color: string }[];
  height?: number;
  horizontal?: boolean;
}) {
  if (!data.length) return <div className="empty">No data for this period.</div>;
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => Number(d[s.key] ?? 0))));
  if (horizontal) {
    const rowH = 26;
    const h = data.length * rowH + 10;
    return (
      <svg viewBox={`0 0 640 ${h}`} width="100%" height={h} role="img" aria-label="Bar chart" style={{ maxWidth: "100%" }}>
        {data.map((d, i) => {
          const v = Number(d[series[0].key] ?? 0);
          const w = Math.max(2, (v / max) * 360);
          const y = i * rowH + 4;
          return (
            <g key={i}>
              <text x={0} y={y + 14} fontSize={12} fill="currentColor">{String(d.label).slice(0, 26)}</text>
              <rect x={190} y={y} width={w} height={16} fill={PALETTE[i % PALETTE.length]} rx={2} />
              <text x={196 + w} y={y + 13} fontSize={12} fill="currentColor">{fmtShort(v)}</text>
            </g>
          );
        })}
      </svg>
    );
  }
  const W = 640;
  const H = height;
  const padB = 34;
  const padT = 18;
  const plotH = H - padB - padT;
  const groupW = W / data.length;
  const barW = Math.min(34, (groupW * 0.7) / series.length);
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="Bar chart" style={{ maxWidth: "100%" }}>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={0} x2={W} y1={padT + plotH * (1 - f)} y2={padT + plotH * (1 - f)} stroke="#d7e3dd" strokeDasharray="3 3" />
            <text x={2} y={padT + plotH * (1 - f) - 3} fontSize={10} fill="currentColor">{fmtShort(max * f)}</text>
          </g>
        ))}
        {data.map((d, i) => {
          const gx = i * groupW + groupW / 2;
          return (
            <g key={i}>
              {series.map((s, si) => {
                const v = Number(d[s.key] ?? 0);
                const bh = Math.max(1, (v / max) * plotH);
                const x = gx - (series.length * barW) / 2 + si * barW;
                return <rect key={s.key} x={x} y={padT + plotH - bh} width={barW - 2} height={bh} fill={s.color} rx={2} />;
              })}
              <text x={gx} y={H - 18} fontSize={10} textAnchor="middle" fill="currentColor">{String(d.label).slice(0, 10)}</text>
            </g>
          );
        })}
      </svg>
      {series.length > 1 && (
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12 }}>
          {series.map((s) => (
            <span key={s.key}><span style={{ display: "inline-block", width: 10, height: 10, background: s.color, marginRight: 5 }} />{s.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}

export function LineChart({
  data,
  series = [{ key: "value", label: "Value", color: TEAL }],
  height = 220,
}: {
  data: { label: string; [k: string]: string | number }[];
  series?: { key: string; label: string; color: string }[];
  height?: number;
}) {
  if (!data.length) return <div className="empty">No data for this period.</div>;
  const W = 640;
  const H = height;
  const padB = 30;
  const padT = 16;
  const plotH = H - padB - padT;
  const max = Math.max(1, ...data.flatMap((d) => series.map((s) => Number(d[s.key] ?? 0))));
  const x = (i: number) => (data.length === 1 ? W / 2 : (i / (data.length - 1)) * (W - 20) + 10);
  const y = (v: number) => padT + plotH - (v / max) * plotH;
  const step = Math.max(1, Math.ceil(data.length / 8));
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label="Line chart" style={{ maxWidth: "100%" }}>
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={0} x2={W} y1={padT + plotH * (1 - f)} y2={padT + plotH * (1 - f)} stroke="#d7e3dd" strokeDasharray="3 3" />
            <text x={2} y={padT + plotH * (1 - f) - 3} fontSize={10} fill="currentColor">{fmtShort(max * f)}</text>
          </g>
        ))}
        {series.map((s) => {
          const pts = data.map((d, i) => `${x(i)},${y(Number(d[s.key] ?? 0))}`).join(" ");
          return (
            <g key={s.key}>
              <polyline points={pts} fill="none" stroke={s.color} strokeWidth={2.5} />
              {data.map((d, i) => (
                <circle key={i} cx={x(i)} cy={y(Number(d[s.key] ?? 0))} r={3} fill={s.color} />
              ))}
            </g>
          );
        })}
        {data.map((d, i) =>
          i % step === 0 ? (
            <text key={i} x={x(i)} y={H - 12} fontSize={10} textAnchor="middle" fill="currentColor">{String(d.label).slice(0, 10)}</text>
          ) : null,
        )}
      </svg>
      {series.length > 1 && (
        <div style={{ display: "flex", gap: 14, flexWrap: "wrap", fontSize: 12 }}>
          {series.map((s) => (
            <span key={s.key}><span style={{ display: "inline-block", width: 10, height: 10, background: s.color, marginRight: 5 }} />{s.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}

export const CHART_COLORS = { TEAL, TEAL_DARK, AMBER, GREEN, RED, BLUE };
