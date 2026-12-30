import { DefaultZIndexes, usePlotArea, useXAxisScale, useYAxisScale, ZIndexLayer } from 'recharts';
import { num } from './format.ts';

export interface Segment { value: number; color: string; ink: string; label: boolean }
export interface Stack { name: string; segments: Segment[] }

const SIZE = 11;
const textWidth = (text: string) => text.length * 6.2;

/**
 * Värden i och ovanför staplade staplar. Ligger som barn till ett BarChart.
 * Ett värde som inte får plats i sin del skrivs till höger om stapeln.
 */
export function StackLabels({ stacks, unit, maxBarSize }: { stacks: Stack[]; unit: string; maxBarSize: number }) {
  const x = useXAxisScale();
  const y = useYAxisScale();
  const plot = usePlotArea();
  if (!x || !y || !plot) return null;
  const barWidth = Math.min(maxBarSize, (plot.width / stacks.length) * 0.8);

  return (
    <ZIndexLayer zIndex={DefaultZIndexes.label}>
      <g fontSize={SIZE} pointerEvents="none" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {stacks.map((stack) => {
          const center = x(stack.name, { position: 'middle' });
          const total = stack.segments.reduce((acc, s) => acc + s.value, 0);
          if (center === undefined || total <= 0) return null;
          let base = 0;
          let outsideY = Infinity;
          const labels = stack.segments.map((s, i) => {
            const bottom = y(base)!;
            base += s.value;
            const top = y(base)!;
            if (!s.label || Math.round(s.value) <= 0) return null;
            const text = num(s.value);
            const middle = (bottom + top) / 2;
            if (bottom - top >= SIZE + 3 && barWidth >= textWidth(text) + 2) {
              return <text key={i} x={center} y={middle} fill={s.ink} textAnchor="middle" dominantBaseline="central">{text}</text>;
            }
            outsideY = Math.min(middle, outsideY - SIZE - 1);
            const left = center + barWidth / 2 + 3;
            return (
              <g key={i}>
                <rect x={left} y={outsideY - 3} width={3} height={6} fill={s.color} />
                <text x={left + 5} y={outsideY} fill="#17201c" dominantBaseline="central">{text}</text>
              </g>
            );
          });
          const sum = `${num(total)} ${unit}`;
          const width = textWidth(sum) + 10;
          const boxY = y(total)! - 24;
          return (
            <g key={stack.name}>
              {labels}
              <rect x={center - width / 2} y={boxY} width={width} height={19} rx={4} fill="#fff" stroke="#c3c8c4" />
              <text x={center} y={boxY + 10} fill="#17201c" fontWeight={700} textAnchor="middle" dominantBaseline="central">{sum}</text>
            </g>
          );
        })}
      </g>
    </ZIndexLayer>
  );
}

interface TopProps { x?: number | string; y?: number | string; width?: number | string; value?: unknown }

/** "1 500 kWh" ovanför en enskild stapel. Stående text när två staplar delar på platsen. */
export const barTopLabel = (unit: string, upright: boolean) => ({ x, y, width, value }: TopProps) => {
  if (!Number(value)) return null;
  const center = Number(x) + Number(width) / 2;
  const bottom = Number(y) - 5;
  return (
    <text fontSize={SIZE} fill="#17201c" pointerEvents="none" dominantBaseline="central"
      textAnchor={upright ? 'start' : 'middle'}
      transform={upright ? `translate(${center} ${bottom}) rotate(-90)` : `translate(${center} ${bottom - 4})`}>
      {num(Number(value))} {unit}
    </text>
  );
};
