import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import Poster from '../components/Poster.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { festDayStart, formatDay, formatRupees } from '../format.js';
import { STALL_KINDS, hoursText, kindLabel, stallPlace } from '../stalls.js';

/** "Open today 08:00–23:00", "Closed today" or "No hours for today yet". */
function todayLine(hours) {
  if (!hours) return 'No hours for today yet';
  if (hours.closed) return 'Closed today';
  return `Open today ${hours.opensAt}–${hours.closesAt}`;
}

export default function Stalls() {
  useDocumentTitle('Stalls');
  const query = useQuery({ queryKey: ['stalls'], queryFn: () => api('/stalls') });
  const [kind, setKind] = useState('all');
  const stalls = query.data?.stalls ?? [];
  const kinds = STALL_KINDS.filter(([value]) => stalls.some((stall) => stall.kind === value));
  const shown = kind === 'all' ? stalls : stalls.filter((stall) => stall.kind === kind);
  const openToday = stalls.filter((stall) => stall.todayHours && !stall.todayHours.closed).length;

  return (
    <>
      <PageHeader
        title="Stalls"
        subtitle="What each stall sells, where it is and when it is open. Pay at the stall with a paper coupon or UPI."
        stats={
          stalls.length > 0 && (
            <>
              <StatCard label="Stalls" value={stalls.length} icon="store" />
              <StatCard label="Open today" value={openToday} icon="clock" />
            </>
          )
        }
      />
      <QueryView
        query={query}
        loadingLabel="Loading the stalls"
        isEmpty={(data) => data.stalls.length === 0}
        empty={
          <Card>
            <Empty title="No stalls yet">
              <p>Stalls show here once they list what they sell.</p>
            </Empty>
          </Card>
        }
      >
        {(data) => (
          <>
            {kinds.length > 1 && (
              <div className="chip-row" role="group" aria-label="Kind of stall">
                {[['all', 'All'], ...kinds].map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className="chip"
                    aria-pressed={kind === value}
                    onClick={() => setKind(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <ul className="stall-grid" aria-label="Stalls">
              {shown.map((stall) => (
                <StallCard key={stall.id} stall={stall} today={data.today} />
              ))}
            </ul>
          </>
        )}
      </QueryView>
    </>
  );
}

function StallCard({ stall, today }) {
  const headingId = useId();
  const place = stallPlace(stall);
  const otherDays = stall.hours.filter((row) => row.day !== today);
  return (
    <li className="card stall-card" aria-labelledby={headingId}>
      <div className="stall-card-head">
        <Poster url={stall.logoUrl} title={stall.name} size="square" alt={`Picture of ${stall.name}`} />
        <div>
          <h2 id={headingId} className="card-title">
            {stall.name}
          </h2>
          <p className="stall-card-meta">
            <span className="tag tag-quiet">{kindLabel(stall.kind)}</span>
            {place && <span>{place}</span>}
          </p>
        </div>
      </div>
      <p className={stall.todayHours && !stall.todayHours.closed ? 'stall-today' : 'stall-today muted'}>
        {todayLine(stall.todayHours)}
      </p>
      {stall.description && <p className="muted small">{stall.description}</p>}
      {stall.items.length === 0 ? (
        <p className="muted small">No prices listed yet.</p>
      ) : (
        <ul className="menu-list" aria-label={`${stall.name} prices`}>
          {stall.items.map((item) => (
            <li key={item.id}>
              <span>{item.name}</span>
              <span className="menu-price">{formatRupees(item.pricePaise)}</span>
            </li>
          ))}
        </ul>
      )}
      {otherDays.length > 0 && (
        <details className="stall-days">
          <summary>Hours on other days</summary>
          <dl>
            {otherDays.map((row) => (
              <div key={row.day}>
                <dt>{formatDay(festDayStart(row.day))}</dt>
                <dd>{hoursText(row)}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </li>
  );
}
