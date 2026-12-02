// Charts, drawn with Recharts and coloured from the theme.
// Every chart is labelled as an image; the same numbers are always shown as text or a table
// next to it, so nothing is available only as a picture.
import type { ReactNode } from 'react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { inr, inrCompact } from '../lib/format.ts';

const COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)', 'var(--chart-6)', 'var(--chart-7)', 'var(--chart-8)'];
export const chartColor = (index: number): string => COLORS[index % COLORS.length] ?? 'var(--chart-1)';

function Frame({ height, label, children }: { height: number; label: string; children: ReactNode }) {
  return (
    // minWidth: 0 lets the chart shrink with its column instead of forcing the page wider.
    <div role="img" aria-label={label} style={{ height, width: '100%', minWidth: 0 }}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}

type TipItem = { name?: string | number; value?: unknown; color?: string };

function MoneyTip({ active, payload, label, total = false }: { active?: boolean; payload?: readonly TipItem[]; label?: string | number; total?: boolean }) {
  if (!active || !payload?.length) return null;
  const sum = payload.reduce((running, item) => running + (typeof item.value === 'number' ? item.value : 0), 0);
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-pop">
      {label !== undefined && label !== '' ? <p className="mb-1 font-semibold text-ink">{label}</p> : null}
      {payload.map((item, index) => (
        <p key={index} className="tnum flex items-center gap-2 text-muted">
          <span className="size-2 shrink-0 rounded-sm" style={{ background: item.color }} aria-hidden />
          <span className="flex-1">{item.name}</span>
          <span className="font-semibold text-ink">{typeof item.value === 'number' ? inr(item.value) : '—'}</span>
        </p>
      ))}
      {total && payload.length > 1 ? (
        <p className="tnum mt-1 flex justify-between gap-4 border-t border-line pt-1 font-semibold text-ink">
          <span>Total</span>
          <span>{inr(sum)}</span>
        </p>
      ) : null}
    </div>
  );
}

export type Series = { key: string; name: string; color: string };

/** Months along the bottom, money stacked upwards. Each row needs a `label` and one number per series. */
export function StackedMoneyBars({ data, series, label, height = 280 }: { data: Record<string, string | number>[]; series: readonly Series[]; label: string; height?: number }) {
  return (
    <Frame height={height} label={label}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} accessibilityLayer={false}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} />
        <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 12 }} />
        <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 12 }} width={62} tickFormatter={(value: number) => inrCompact(value)} />
        <Tooltip content={<MoneyTip total />} cursor={{ fill: 'var(--hover)' }} />
        {series.map((item, index) => (
          <Bar key={item.key} dataKey={item.key} name={item.name} stackId="stack" fill={item.color} maxBarSize={52} radius={index === series.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />
        ))}
      </BarChart>
    </Frame>
  );
}

export type Slice = { name: string; value: number; color: string };

export function Donut({ data, label, height = 220 }: { data: readonly Slice[]; label: string; height?: number }) {
  return (
    <Frame height={height} label={label}>
      <PieChart accessibilityLayer={false}>
        <Pie data={[...data]} dataKey="value" nameKey="name" innerRadius="58%" outerRadius="92%" paddingAngle={data.length > 1 ? 1.5 : 0} stroke="none" isAnimationActive={false}>
          {data.map((slice) => (
            <Cell key={slice.name} fill={slice.color} />
          ))}
        </Pie>
        <Tooltip content={<MoneyTip />} />
      </PieChart>
    </Frame>
  );
}

/** The colour key of a chart, with the amounts as text. */
export function Legend({ items, total }: { items: readonly Slice[]; total?: number }) {
  const sum = total ?? items.reduce((running, item) => running + item.value, 0);
  return (
    <ul className="space-y-1.5 text-[13px]">
      {items.map((item) => (
        <li key={item.name} className="flex items-center gap-2">
          <span className="size-2.5 shrink-0 rounded-sm" style={{ background: item.color }} aria-hidden />
          <span className="min-w-0 flex-1 truncate text-muted" title={item.name}>
            {item.name}
          </span>
          <span className="tnum font-medium whitespace-nowrap">{inr(item.value)}</span>
          <span className="tnum w-12 text-right text-subtle">{sum > 0 ? `${((item.value / sum) * 100).toFixed(1)}%` : '—'}</span>
        </li>
      ))}
    </ul>
  );
}

/** A one-line colour key for stacked bars. */
export function SeriesKey({ series }: { series: readonly Series[] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
      {series.map((item) => (
        <li key={item.key} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: item.color }} aria-hidden />
          {item.name}
        </li>
      ))}
    </ul>
  );
}