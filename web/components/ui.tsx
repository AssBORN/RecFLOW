/** Мелкие переиспользуемые UI-элементы. */
import { useId, type ReactNode } from 'react';

export function Sparkline({
  data,
  color = 'var(--accent)',
  height = 56,
  area = true,
}: {
  data: number[];
  color?: string;
  height?: number;
  area?: boolean;
}) {
  const rawId = useId();
  const id = `spark-${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;
  const width = 240;
  const values = data.length > 1 ? data : [0, 0];
  const max = Math.max(...values, 0.001);
  const min = Math.min(...values);
  const span = max - min || 1;
  const step = width / (values.length - 1);

  const points = values.map((value, index) => {
    const x = index * step;
    const y = height - 4 - ((value - min) / span) * (height - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const line = `M${points.join(' L')}`;
  const areaPath = `${line} L${width},${height} L0,${height} Z`;

  return (
    <svg className="spark" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.32" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      {area && <path d={areaPath} fill={`url(#${id})`} />}
      <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function StatCard({
  label,
  value,
  unit,
  hint,
  data,
  color,
}: {
  label: string;
  value: string | number;
  unit?: string;
  hint?: string;
  data?: number[];
  color?: string;
}) {
  return (
    <div className="stat-card">
      <div className="stat-head">
        <span>{label}</span>
        {hint && <span className="stat-hint">{hint}</span>}
      </div>
      <div className="stat-value">
        {value}
        {unit && <span className="stat-unit">{unit}</span>}
      </div>
      {data && data.length > 1 && <Sparkline data={data} height={44} color={color} />}
    </div>
  );
}

export function Panel({
  title,
  aside,
  children,
  className = '',
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      <header className="panel-head">
        <h2>{title}</h2>
        {aside && <div className="panel-aside">{aside}</div>}
      </header>
      <div className="panel-body">{children}</div>
    </section>
  );
}

export function WeightBar({
  label,
  value,
  max,
  hint,
}: {
  label: string;
  value: number;
  max: number;
  hint?: string;
}) {
  const pct = Math.max(2, Math.min(100, (value / max) * 100));
  return (
    <div className="weight-row">
      <span className="weight-label">{label}</span>
      <div className="weight-track">
        <div className="weight-fill" style={{ width: `${pct}%` }} />
      </div>
      <span className="weight-value">{value.toFixed(value < 1 ? 3 : 2)}</span>
      {hint && <span className="weight-hint">{hint}</span>}
    </div>
  );
}

export function LiveDot({ active, label }: { active: boolean; label: string }) {
  return (
    <span className={`live ${active ? 'is-live' : ''}`}>
      <i />
      {label}
    </span>
  );
}

export function ScoreBar({ value, label }: { value: number; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <span className="score-bar" title={`${label}: ${pct}%`}>
      <i style={{ width: `${pct}%` }} />
    </span>
  );
}
