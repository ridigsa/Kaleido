import { useEffect, useId, useRef, useState } from 'react';

// One line per event over the days, with one event picked out (emphasis):
// it is drawn in the series colour with its latest count at the end and its
// first slot marked; the others are thin context lines. A crosshair and a
// tooltip follow the pointer or the arrow keys, and the same figures are in
// the table below the chart.

const PLOT_HEIGHT = 180;
const MARGIN = { top: 22, right: 36, bottom: 26, left: 34 };
const number = new Intl.NumberFormat('en-IN');
const shortDay = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const longDay = new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dayLabel = (day, format = shortDay) => format.format(new Date(`${day}T00:00:00Z`));

/** 1, 2 or 5 times a power of ten, at least `value` (and at least 2). */
export function niceMax(value) {
  const target = Math.max(value, 2);
  const power = 10 ** Math.floor(Math.log10(target));
  return [1, 2, 5, 10].map((step) => step * power).find((candidate) => candidate >= target);
}

function useWidth() {
  const ref = useRef(null);
  const [width, setWidth] = useState(560);
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(260, Math.round(entry.contentRect.width))));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/**
 * days: YYYY-MM-DD strings. series: [{ id, title, counts, firstSlotDay }].
 * highlightId: the series picked out. othersLabel names the other lines together.
 */
export default function DayLines({ days, series, highlightId, othersLabel = 'Your other events' }) {
  const [boxRef, width] = useWidth();
  const [active, setActive] = useState(null);
  const tableId = useId();
  const picked = series.find((s) => s.id === highlightId) ?? series[0];
  const others = series.filter((s) => s !== picked);
  const totals = days.map((_, i) => series.reduce((sum, s) => sum + s.counts[i], 0));

  const plotWidth = width - MARGIN.left - MARGIN.right;
  const top = niceMax(Math.max(...series.flatMap((s) => s.counts)));
  const x = (i) => MARGIN.left + (days.length === 1 ? plotWidth / 2 : (i / (days.length - 1)) * plotWidth);
  const y = (value) => MARGIN.top + PLOT_HEIGHT - (value / top) * PLOT_HEIGHT;
  const path = (counts) =>
    counts.map((value, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(value).toFixed(1)}`).join('');
  // Counts are whole, so the middle tick is drawn only when it is whole too.
  const ticks = Number.isInteger(top / 2) ? [0, top / 2, top] : [0, top];
  // About one date label per 90px, always the first and last.
  const every = Math.max(1, Math.ceil(days.length / Math.max(2, Math.floor(plotWidth / 90))));
  const labelled = days.map((_, i) => i).filter((i) => i % every === 0 || i === days.length - 1);
  const firstSlot = days.indexOf(picked.firstSlotDay);
  const last = days.length - 1;

  function nearest(clientX, svg) {
    const box = svg.getBoundingClientRect();
    const px = ((clientX - box.left) / box.width) * width;
    if (days.length === 1) return 0;
    return Math.min(last, Math.max(0, Math.round(((px - MARGIN.left) / plotWidth) * last)));
  }

  function onKeyDown(event) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (event.key === 'Home') setActive(0);
    else if (event.key === 'End') setActive(last);
    else if (step) setActive((current) => Math.min(last, Math.max(0, (current ?? last) + step)));
    else return;
    event.preventDefault();
  }

  const height = MARGIN.top + PLOT_HEIGHT + MARGIN.bottom;
  return (
    <div className="day-lines" ref={boxRef}>
      <p className="legend chart-legend">
        <span className="legend-item">
          <span className="line-key line-key-picked" aria-hidden="true" /> {picked.title}
        </span>
        {others.length > 0 && (
          <span className="legend-item">
            <span className="line-key line-key-context" aria-hidden="true" />{' '}
            {others.length === 1 ? others[0].title : othersLabel}
          </span>
        )}
        {firstSlot >= 0 && (
          <span className="legend-item">
            <span className="dot-key" aria-hidden="true" /> First slot
          </span>
        )}
      </p>
      <div className="day-lines-plot">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`New registrations per day for ${picked.title}: ${number.format(picked.counts.reduce((a, b) => a + b, 0))} over ${days.length} ${days.length === 1 ? 'day' : 'days'}. The table below has every day.`}
          aria-describedby={tableId}
          tabIndex={0}
          onKeyDown={onKeyDown}
          onFocus={() => setActive((current) => current ?? last)}
          onBlur={() => setActive(null)}
          onPointerMove={(event) => setActive(nearest(event.clientX, event.currentTarget))}
          onPointerLeave={() => setActive(null)}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line className="chart-grid" x1={MARGIN.left} x2={width - MARGIN.right} y1={y(tick)} y2={y(tick)} />
              <text className="chart-tick" x={MARGIN.left - 6} y={y(tick)} textAnchor="end" dominantBaseline="middle">
                {number.format(tick)}
              </text>
            </g>
          ))}
          {labelled.map((i) => (
            <text
              key={days[i]}
              className="chart-tick"
              x={x(i)}
              y={MARGIN.top + PLOT_HEIGHT + 18}
              textAnchor={days.length === 1 ? 'middle' : i === 0 ? 'start' : i === last ? 'end' : 'middle'}
            >
              {dayLabel(days[i])}
            </text>
          ))}
          {others.map((s) => (
            <path key={s.id} className="chart-line chart-line-context" d={path(s.counts)} />
          ))}
          {active !== null && (
            <line
              className="chart-crosshair"
              x1={x(active)}
              x2={x(active)}
              y1={MARGIN.top}
              y2={MARGIN.top + PLOT_HEIGHT}
            />
          )}
          <path className="chart-line chart-line-picked" d={path(picked.counts)} />
          {days.length === 1 && <circle className="chart-point" cx={x(0)} cy={y(picked.counts[0])} r={4} />}
          {firstSlot >= 0 && (
            <g>
              <circle className="chart-marker" cx={x(firstSlot)} cy={y(picked.counts[firstSlot])} r={5} />
              <text className="chart-note" x={x(firstSlot)} y={y(picked.counts[firstSlot]) - 11} textAnchor="middle">
                First slot
              </text>
            </g>
          )}
          <text className="chart-end" x={x(last) + 8} y={y(picked.counts[last])} dominantBaseline="middle">
            {number.format(picked.counts[last])}
          </text>
          {active !== null && <circle className="chart-point" cx={x(active)} cy={y(picked.counts[active])} r={4} />}
        </svg>
        {active !== null && (
          <div
            className="chart-tooltip"
            role="status"
            style={{ left: `${Math.min(Math.max(x(active), 90), width - 90)}px`, top: '0px' }}
          >
            <strong>{dayLabel(days[active], longDay)}</strong>
            <span>
              {picked.title}: {number.format(picked.counts[active])}
            </span>
            {series.length > 1 && <span>All events: {number.format(totals[active])}</span>}
          </div>
        )}
      </div>
      <details className="chart-table">
        <summary>Show as a table</summary>
        <div className="table-scroll">
          <table id={tableId}>
            <thead>
              <tr>
                <th scope="col">Day</th>
                <th scope="col" className="num">
                  {picked.title}
                </th>
                {series.length > 1 && (
                  <th scope="col" className="num">
                    All events
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {days.map((day, i) => (
                <tr key={day}>
                  <th scope="row">
                    {dayLabel(day, longDay)}
                    {i === firstSlot && <span className="muted small cell-sub">First slot</span>}
                  </th>
                  <td className="num">{number.format(picked.counts[i])}</td>
                  {series.length > 1 && <td className="num">{number.format(totals[i])}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
