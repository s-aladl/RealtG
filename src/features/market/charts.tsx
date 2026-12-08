/** Small SVG charts for published area statistics. Only published values are drawn (unpublished dates are skipped). */
import { useId, useState, type PointerEvent } from 'react';
import type { ObservedPoint } from '@/domain/statistics/series';

/** "2026-10" → 2026.75; "2021" → 2021. */
const dateNumber = (date: string) => Number(date.slice(0, 4)) + (date.length >= 7 ? (Number(date.slice(5, 7)) - 1) / 12 : 0);

export function Sparkline({ points, label, className = 'h-8 w-28' }: { points: ObservedPoint[]; label: string; className?: string }) {
  if (points.length < 2) return <span className="text-[11.5px] text-ink-3">{points.length ? 'One value' : '—'}</span>;
  const xs = points.map((p) => dateNumber(p.date));
  const ys = points.map((p) => p.value);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${(((xs[i] - x0) / (x1 - x0 || 1)) * 100).toFixed(2)},${(28 - ((p.value - y0) / (y1 - y0 || 1)) * 24).toFixed(2)}`).join('');
  return (
    <svg viewBox="0 0 100 30" preserveAspectRatio="none" className={className} role="img" aria-label={label}>
      <path d={path} fill="none" stroke="var(--series-asking)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * The line through the published values; a gap much longer than the series' usual spacing (months the
 * source did not publish) breaks the line instead of drawing across it.
 */
function linePath(points: ObservedPoint[], x: (value: number) => number, y: (value: number) => number): string {
  const xs = points.map((p) => dateNumber(p.date));
  const steps = xs.slice(1).map((value, i) => value - xs[i]).sort((a, b) => a - b);
  const usual = steps[Math.floor(steps.length / 2)] ?? 0;
  return points.map((p, i) => `${i && !(xs[i] - xs[i - 1] > usual * 2.5) ? 'L' : 'M'}${x(xs[i]).toFixed(1)},${y(p.value).toFixed(1)}`).join('');
}

interface ChartLine {
  label: string;
  color: string;
  points: ObservedPoint[];
}

const WIDTH = 720;
const HEIGHT = 260;
const PAD = { left: 52, right: 16, top: 12, bottom: 28 };

/** Lines on shared axes, with a readout of the values nearest the pointer. */
export function LineChart({ lines, format, formatDate, title }: { lines: ChartLine[]; format: (value: number) => string; formatDate: (date: string) => string; title: string }) {
  const id = useId();
  const [hover, setHover] = useState<number | null>(null);
  const all = lines.flatMap((line) => line.points);
  if (all.length < 2) return null;
  const xs = all.map((p) => dateNumber(p.date));
  const ys = all.map((p) => p.value);
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  // Round tick steps (1, 2 or 5 × 10ⁿ) and an axis that starts and ends on a tick.
  const rough = (Math.max(...ys) - Math.min(...ys) || Math.abs(ys[0]) || 1) / 4;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const tickStep = [1, 2, 5, 10].map((m) => m * magnitude).find((candidate) => candidate >= rough)!;
  const y0 = Math.floor(Math.min(...ys) / tickStep) * tickStep;
  const y1 = Math.max(Math.ceil(Math.max(...ys) / tickStep) * tickStep, y0 + tickStep);
  const x = (value: number) => PAD.left + ((value - x0) / (x1 - x0 || 1)) * (WIDTH - PAD.left - PAD.right);
  const y = (value: number) => PAD.top + (1 - (value - y0) / (y1 - y0)) * (HEIGHT - PAD.top - PAD.bottom);
  const yTicks = Array.from({ length: Math.round((y1 - y0) / tickStep) + 1 }, (_, i) => y0 + i * tickStep);
  const firstYear = Math.ceil(x0);
  const step = Math.max(1, Math.ceil((Math.floor(x1) - firstYear + 1) / 8));
  const xTicks = Array.from({ length: Math.floor((Math.floor(x1) - firstYear) / step) + 1 }, (_, i) => firstYear + i * step);
  const dates = [...new Set(all.map((p) => p.date))].sort();

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = x0 + ((((event.clientX - box.left) / box.width) * WIDTH - PAD.left) / (WIDTH - PAD.left - PAD.right)) * (x1 - x0);
    let nearest = 0;
    dates.forEach((date, i) => { if (Math.abs(dateNumber(date) - at) < Math.abs(dateNumber(dates[nearest]) - at)) nearest = i; });
    setHover(nearest);
  };
  const hoverDate = hover == null ? null : dates[hover];

  return (
    <figure className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-2" aria-hidden>
        {lines.map((line) => (
          <span key={line.label} className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded" style={{ background: line.color }} /> {line.label}
            {hoverDate && <span className="tabular font-medium text-ink">{(() => { const p = line.points.find((point) => point.date === hoverDate); return p ? format(p.value) : '—'; })()}</span>}
          </span>
        ))}
        {hoverDate && <span className="tabular text-ink-3">{formatDate(hoverDate)}</span>}
      </div>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-auto w-full touch-none" role="img" aria-labelledby={`${id}-title`} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        <title id={`${id}-title`}>{title}</title>
        {yTicks.map((tick) => (
          <g key={tick}>
            <line x1={PAD.left} x2={WIDTH - PAD.right} y1={y(tick)} y2={y(tick)} stroke="var(--chart-grid)" />
            <text x={PAD.left - 6} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-ink-3 text-[11px]">{format(tick)}</text>
          </g>
        ))}
        {xTicks.map((year) => (
          <text key={year} x={x(year)} y={HEIGHT - 8} textAnchor="middle" className="fill-ink-3 text-[11px]">{year}</text>
        ))}
        {lines.map((line) => (
          <path key={line.label} fill="none" stroke={line.color} strokeWidth="2" strokeLinejoin="round" d={linePath(line.points, x, y)} />
        ))}
        {hoverDate && <line x1={x(dateNumber(hoverDate))} x2={x(dateNumber(hoverDate))} y1={PAD.top} y2={HEIGHT - PAD.bottom} stroke="var(--border-strong)" />}
      </svg>
    </figure>
  );
}
