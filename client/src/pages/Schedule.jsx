import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import PassDialog from '../components/PassDialog.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { formatDay, formatTime, formatTimeRange, hostName } from '../format.js';
import { DAY_HOURS, DAY_START_HOUR, assignLanes, dayStart, festNightKey, passState, placeOnDay } from '../schedule.js';

export default function Schedule() {
  // "My passes" is a page of its own; this one is still open to guests.
  const title = 'My schedule';
  useDocumentTitle(title);
  const schedule = useQuery({ queryKey: ['schedule'], queryFn: () => api('/events/schedule') });
  const [open, setOpen] = useState(null);
  const close = useCallback(() => setOpen(null), []);

  const registrations = schedule.data?.registrations ?? [];
  const today = festNightKey(new Date().toISOString());

  return (
    <>
      <PageHeader
        title={title}
        subtitle="Your registered events, day by day, with their passes."
        stats={
          schedule.data && (
            <>
              <StatCard icon="ticket" label="Registered" value={registrations.length} />
              <StatCard
                icon="calendar"
                label="Today"
                value={registrations.filter((r) => festNightKey(r.slot.startsAt) === today).length}
              />
            </>
          )
        }
      />
      <QueryView
        query={schedule}
        loadingLabel="Loading your schedule"
        isEmpty={(data) => data.registrations.length === 0}
        empty={
          <Card>
            <Empty title="Nothing here yet">
              <p>Register for an event and it shows up here, with your pass if the event needs one.</p>
              <Link to="/events">Find events</Link>
            </Empty>
          </Card>
        }
      >
        {(data) => (
          <>
            <div className="schedule-top">
              <Timeline registrations={data.registrations} today={today} />
              <UpNext registrations={data.registrations} onOpenPass={setOpen} />
            </div>
            <AllRegistrations registrations={data.registrations} onOpenPass={setOpen} />
          </>
        )}
      </QueryView>
      {open && <PassDialog registration={open} onClose={close} />}
    </>
  );
}

function Timeline({ registrations, today }) {
  const days = [...new Set(registrations.map((r) => festNightKey(r.slot.startsAt)))].sort();
  // Today if there is something on, otherwise the first day still to come.
  const firstAhead = registrations.find((r) => !r.slot.hasEnded);
  const initial = days.includes(today) ? today : firstAhead ? festNightKey(firstAhead.slot.startsAt) : days[0];
  const [chosen, setChosen] = useState(initial);
  const day = days.includes(chosen) ? chosen : initial;

  const items = registrations
    .filter((r) => festNightKey(r.slot.startsAt) === day)
    .map((r) => ({ registration: r, ...placeOnDay(day, r.slot.startsAt, r.slot.endsAt) }))
    .sort((a, b) => a.from - b.from);
  const { placed, lanes } = assignLanes(items);
  const nowHours = (Date.now() - dayStart(day)) / 3_600_000;

  return (
    <Card
      title="Timeline"
      subtitle="09:00 to 02:00 on the campus clock"
      className="timeline-card"
      actions={
        days.length > 1 && (
          <div className="chip-row" role="group" aria-label="Day">
            {days.map((key) => (
              <button
                key={key}
                type="button"
                className="chip"
                aria-pressed={key === day}
                onClick={() => setChosen(key)}
              >
                {formatDay(dayStart(key))}
              </button>
            ))}
          </div>
        )
      }
    >
      <div className="timeline" style={{ '--hours': DAY_HOURS }}>
        <ol className="timeline-hours" aria-hidden="true">
          {Array.from({ length: DAY_HOURS + 1 }, (_, i) => (
            <li key={i}>{String((DAY_START_HOUR + i) % 24).padStart(2, '0')}:00</li>
          ))}
        </ol>
        <ol className="timeline-blocks" aria-label={`Events on ${formatDay(dayStart(day))}`}>
          {placed.map(({ registration: r, from, to, lane }) => (
            <li
              key={r.id}
              className={`timeline-block${r.slot.hasEnded ? ' is-past' : ''}`}
              style={{
                '--from': from,
                '--length': Math.max(to - from, 0.75),
                '--lane': lane,
                '--lanes': lanes,
              }}
            >
              <Link to={`/events/${r.event.id}`}>{r.event.title}</Link>
              <span className="small">
                {formatTime(r.slot.startsAt)}–{formatTime(r.slot.endsAt)} · {r.slot.venue.name}
              </span>
            </li>
          ))}
        </ol>
        {day === today && nowHours > 0 && nowHours < DAY_HOURS && (
          <div className="timeline-now" style={{ '--from': nowHours }} aria-hidden="true" />
        )}
      </div>
    </Card>
  );
}

function UpNext({ registrations, onOpenPass }) {
  const next = registrations.find((r) => !r.slot.hasEnded);
  return (
    <Card title="Up next" className="up-next">
      {next ? (
        <div className="stack">
          <h3 className="up-next-title">
            <Link to={`/events/${next.event.id}`}>{next.event.title}</Link>
          </h3>
          <p className="muted small">{hostName(next.event.host)}</p>
          <p>{formatTimeRange(next.slot.startsAt, next.slot.endsAt)}</p>
          <p>
            {next.slot.venue.name}
            {next.slot.venue.building && `, ${next.slot.venue.building}`}
          </p>
          <NextPassAction registration={next} onOpenPass={onOpenPass} />
        </div>
      ) : (
        <Empty title="Nothing coming up">
          <Link to="/events">Find events</Link>
        </Empty>
      )}
    </Card>
  );
}

function NextPassAction({ registration, onOpenPass }) {
  const state = passState(registration);
  if (state === 'ready') {
    return (
      <button type="button" className="primary" onClick={() => onOpenPass(registration)}>
        Open pass
      </button>
    );
  }
  if (state === 'withdrawn') {
    return <p className="warning small">This pass was withdrawn. Ask the fest admins at the gate if you think this is a mistake.</p>;
  }
  if (state === 'used') return <p className="muted small">Checked in at {formatTime(registration.pass.lastCheckedInAt)}.</p>;
  return <p className="muted small">No pass needed: just turn up.</p>;
}

const STATE_LABELS = {
  ready: { text: 'Ready', className: 'tag tag-ok' },
  used: { text: 'Used', className: 'tag' },
  ended: { text: 'Ended', className: 'tag' },
  withdrawn: { text: 'Withdrawn', className: 'tag tag-full' },
};

/** Every registration (or every pass, on My passes) with its pass state and a way to open it. */
export function AllRegistrations({
  registrations,
  onOpenPass,
  title = 'All registrations',
  subtitle = "Registrations can't be cancelled.",
}) {
  return (
    <Card title={title} subtitle={subtitle}>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Event</th>
              <th scope="col">Day</th>
              <th scope="col">Time</th>
              <th scope="col">Venue</th>
              <th scope="col">Pass</th>
            </tr>
          </thead>
          <tbody>
            {registrations.map((r) => {
              const state = passState(r);
              const label = STATE_LABELS[state];
              return (
                <tr key={r.id} className={r.slot.hasEnded ? 'is-past' : undefined}>
                  <td>
                    <Link to={`/events/${r.event.id}`}>{r.event.title}</Link>
                    <span className="cell-sub muted small">{hostName(r.event.host)}</span>
                  </td>
                  <td>{formatDay(r.slot.startsAt)}</td>
                  <td className="nowrap">
                    {formatTime(r.slot.startsAt)}–{formatTime(r.slot.endsAt)}
                  </td>
                  <td>{r.slot.venue.name}</td>
                  <td>
                    {label ? (
                      <div className="pass-cell">
                        <span className={label.className}>{label.text}</span>
                        {state === 'used' && (
                          <span className="muted small">at {formatTime(r.pass.lastCheckedInAt)}</span>
                        )}
                        {state === 'ready' && (
                          <button
                            type="button"
                            className="link-button"
                            aria-label={`Show pass for ${r.event.title}, ${formatDay(r.slot.startsAt)}`}
                            onClick={() => onOpenPass(r)}
                          >
                            Show pass
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="muted small">No pass needed</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
