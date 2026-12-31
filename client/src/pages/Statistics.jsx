import { useId, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import DayLines from '../components/DayLines.jsx';
import { HourBar } from '../components/Footfall.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { Empty, QueryView } from '../components/States.jsx';

const number = new Intl.NumberFormat('en-IN');
const hourLabel = (hour) => `${String(hour).padStart(2, '0')}:00`;
const hourRange = (hour) => `${hourLabel(hour)}–${hourLabel((hour + 1) % 24)}`;
const FEST_LINE = 'whole-fest';

/**
 * Clubs and departments: how their events filled and who turned up, across
 * all of them. Admins see every club's events, or pick one club or
 * department; with every club, registrations by day is one line for the
 * whole fest. No money appears here: event fees go to the fest account.
 */
export default function Statistics() {
  useDocumentTitle('Event statistics');
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const [host, setHost] = useState('');
  const stats = useQuery({
    queryKey: ['events', 'stats', host],
    queryFn: () => api(`/events/stats${host ? `?host=${encodeURIComponent(host)}` : ''}`),
    placeholderData: keepPreviousData,
  });
  const [picked, setPicked] = useState(null);
  const ids = { host: useId(), picker: useId() };

  const data = stats.data;
  // With every club, one line for the whole fest; otherwise one per event.
  const festWide = isAdmin && !host;
  const titles = new Map((data?.byEvent ?? []).map((event) => [event.id, event]));
  const series = festWide
    ? data
      ? [{ id: FEST_LINE, title: 'Whole fest', counts: data.byDay.total, firstSlotDay: null }]
      : []
    : (data?.byDay.events ?? [])
        .filter((line) => titles.has(line.id))
        .map((line) => ({ ...line, title: titles.get(line.id).title, firstSlotDay: titles.get(line.id).firstSlotDay }))
        .sort((a, b) => titles.get(b.id).registered - titles.get(a.id).registered || a.title.localeCompare(b.title));
  // The event with the most registrations, until another is picked.
  const highlightId = series.some((line) => line.id === picked) ? picked : (series[0]?.id ?? null);
  const hasData = Boolean(data && data.totals.registrations > 0);
  const showClubs = Boolean(isAdmin && data?.hosts);
  const showHighlight = !festWide && series.length > 1;

  return (
    <>
      <PageHeader
        title="Event statistics"
        subtitle={
          isAdmin ? 'How every club’s events filled, and who turned up.' : 'How your events filled, and who turned up.'
        }
        actions={
          (showClubs || showHighlight) && (
            <div className="stats-pickers">
              {showClubs && (
                <div className="field event-picker">
                  <label htmlFor={ids.host}>Club</label>
                  <select
                    id={ids.host}
                    value={host}
                    onChange={(e) => {
                      setHost(e.target.value);
                      setPicked(null);
                    }}
                  >
                    <option value="">All clubs</option>
                    {data.hosts.map((h) => (
                      <option key={h.id} value={h.id}>
                        {h.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              {showHighlight && (
                <div className="field event-picker">
                  <label htmlFor={ids.picker}>Highlight</label>
                  <select id={ids.picker} value={highlightId} onChange={(e) => setPicked(e.target.value)}>
                    {series.map((line) => (
                      <option key={line.id} value={line.id}>
                        {line.title}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          )
        }
        stats={
          hasData && (
            <>
              <StatCard label="Registrations" value={number.format(data.totals.registrations)} icon="users" />
              <StatCard
                label="Show-up rate"
                value={data.totals.showUpPercent === null ? '–' : `${data.totals.showUpPercent}%`}
                icon="trending"
                hint="Pass holders who came"
              />
              <StatCard
                label="Busiest hour"
                value={data.totals.busiestHour === null ? '–' : hourLabel(data.totals.busiestHour)}
                icon="clock"
              />
            </>
          )
        }
      />

      <QueryView
        query={stats}
        loadingLabel="Loading statistics"
        isEmpty={() => !hasData}
        empty={
          <Card>
            <Empty title="No statistics yet">
              <p>
                {isAdmin
                  ? 'Statistics show once events have registrations.'
                  : 'Statistics show once your events have registrations.'}
              </p>
            </Empty>
          </Card>
        }
      >
        {(body) => (
          <>
            <div className="split-row">
              <Card
                title="Registrations by day"
                subtitle={
                  festWide
                    ? 'New registrations each day, every event together.'
                    : 'New registrations each day, one line per event.'
                }
              >
                <DayLines
                  days={body.byDay.days}
                  series={series}
                  highlightId={highlightId}
                  othersLabel={isAdmin ? 'Their other events' : undefined}
                />
              </Card>
              <WhoCame who={body.who} />
            </div>
            <div className="split-row">
              <ByEvent events={body.byEvent} highlightId={highlightId} withClub={festWide} />
              <BusiestHours hours={body.byHour} />
            </div>
          </>
        )}
      </QueryView>
    </>
  );
}

/** Two splits of everyone registered, each a thin bar with its figures and a legend. */
function WhoCame({ who }) {
  const total = who.students + who.guests;
  return (
    <Card title="Who came" subtitle="Everyone registered, two ways.">
      <div className="split-figures">
        <Split
          label="Students and guests"
          parts={[
            { name: 'Students', value: who.students },
            { name: 'Guests', value: who.guests },
          ]}
          total={total}
        />
        <Split
          label="Passes"
          parts={[
            { name: 'With a pass', value: who.withPass },
            { name: 'No pass needed', value: who.withoutPass },
          ]}
          total={who.withPass + who.withoutPass}
        />
      </div>
    </Card>
  );
}

const PART_CLASSES = ['segment-pass', 'swatch-pass', 'segment-nopass', 'swatch-nopass'];

function Split({ label, parts, total }) {
  const both = parts.every((part) => part.value > 0);
  const share = (value) =>
    total === 0 ? '0%' : both ? `calc(${(value / total) * 100}% - 1px)` : `${(value / total) * 100}%`;
  return (
    <figure className="split-figure">
      <figcaption className="small">{label}</figcaption>
      <div className="hour-bar meter-track" aria-hidden="true">
        {parts.map(
          (part, i) =>
            part.value > 0 && (
              <span key={part.name} className={`segment ${PART_CLASSES[i * 2]}`} style={{ width: share(part.value) }} />
            ),
        )}
      </div>
      <ul className="legend split-legend">
        {parts.map((part, i) => (
          <li key={part.name} className="legend-item">
            <span className={`swatch ${PART_CLASSES[i * 2 + 1]}`} aria-hidden="true" /> {part.name}{' '}
            <strong>{number.format(part.value)}</strong>
            {total > 0 && <span className="muted"> ({Math.round((part.value / total) * 100)}%)</span>}
          </li>
        ))}
      </ul>
    </figure>
  );
}

function ByEvent({ events, highlightId, withClub }) {
  return (
    <Card
      title="By event"
      subtitle="Sorted by seats filled. Show-up counts passes in slots that have started; a registration without a pass is counted as footfall at its slot's start."
    >
      <div className="table-scroll tall-scroll" tabIndex={0} role="region" aria-label="Events by seats filled">
        <table className="by-event">
          <thead>
            <tr>
              <th scope="col">Event</th>
              {withClub && <th scope="col">Club</th>}
              <th scope="col" className="num">
                Slots
              </th>
              <th scope="col" className="num">
                Seats
              </th>
              <th scope="col" className="num">
                Registered
              </th>
              <th scope="col" className="num">
                Filled
              </th>
              <th scope="col" className="num">
                Checked in
              </th>
              <th scope="col" className="num">
                Show-up
              </th>
            </tr>
          </thead>
          <tbody>
            {events.map((event) => (
              <tr key={event.id} className={event.id === highlightId ? 'is-highlighted' : undefined}>
                <th scope="row">{event.title}</th>
                {withClub && <td>{event.host.name}</td>}
                <td className="num">{number.format(event.slots)}</td>
                <td className="num">{number.format(event.seats)}</td>
                <td className="num">{number.format(event.registered)}</td>
                <td className="num">{event.filledPercent}%</td>
                <td className="num">{number.format(event.checkedIn)}</td>
                <td className="num">{event.showUp ? `${event.showUp.percent}%` : <span className="muted">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function BusiestHours({ hours }) {
  const withTotals = hours.map((hour) => ({ ...hour, footfall: hour.checkedIn + hour.registeredWithoutPass }));
  const busiest = Math.max(1, ...withTotals.map((hour) => hour.footfall));
  return (
    <Card title="Busiest hours" subtitle="Footfall by hour of the day, every event and day together.">
      {withTotals.length === 0 ? (
        <p className="muted small">Nobody has been counted yet. Hours appear here as people arrive.</p>
      ) : (
        <>
          <p className="legend">
            <span className="legend-item">
              <span className="swatch swatch-pass" aria-hidden="true" /> Checked in
            </span>
            <span className="legend-item">
              <span className="swatch swatch-nopass" aria-hidden="true" /> No pass needed
            </span>
          </p>
          <table className="busiest-hours">
            <thead>
              <tr>
                <th scope="col">Hour</th>
                <th scope="col" className="bar-col">
                  <span className="visually-hidden">Bar</span>
                </th>
                <th scope="col" className="num">
                  Footfall
                </th>
              </tr>
            </thead>
            <tbody>
              {withTotals.map((hour) => (
                <tr key={hour.hour}>
                  <th scope="row">{hourRange(hour.hour)}</th>
                  <td className="bar-col">
                    <HourBar hour={hour} busiest={busiest} />
                  </td>
                  <td className="num">
                    <strong>{number.format(hour.footfall)}</strong>
                    <span className="cell-sub muted small">
                      {number.format(hour.checkedIn)} in · {number.format(hour.registeredWithoutPass)} no pass
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Card>
  );
}
