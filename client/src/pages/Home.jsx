import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api.js';
import { LiveAnnouncements } from '../components/Announcements.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { formatRupees, formatTime } from '../format.js';

const number = new Intl.NumberFormat('en-IN');
const hourLabel = (hour) => `${String(hour).padStart(2, '0')}:00`;
const hourRange = (hour) => `${hourLabel(hour)}–${hourLabel((hour + 1) % 24)}`;
const plural = (count, one, many) => `${number.format(count)} ${count === 1 ? one : many}`;

/** "under an hour", "5 hours", "2 days": how long the oldest request has waited. */
export function waitedFor(since, now = Date.now()) {
  const hours = Math.floor((now - Date.parse(since)) / 3_600_000);
  if (hours < 1) return 'under an hour';
  if (hours < 24) return plural(hours, 'hour', 'hours');
  return plural(Math.floor(hours / 24), 'day', 'days');
}

/**
 * Where admins land: today's slots, what is under way, check-ins by hour,
 * the requests waiting for a decision and the money that moved today.
 */
export default function Home() {
  useDocumentTitle('Home');
  // Gates keep scanning and people keep topping up while this page is open.
  const home = useQuery({ queryKey: ['admin', 'home'], queryFn: () => api('/admin/home'), refetchInterval: 60_000 });
  const data = home.data;

  return (
    <>
      <LiveAnnouncements page="/home" />
      <PageHeader
        title="Home"
        subtitle="Today at the fest, and what's waiting for you."
        stats={
          data && (
            <>
              <StatCard label="Live now" value={number.format(data.liveNow)} icon="activity" hint="Slots under way" />
              <StatCard label="Checked in today" value={number.format(data.checkedInToday)} icon="users" />
              <StatCard
                label="Waiting for you"
                value={number.format(data.waiting.eventRequests.count + data.waiting.bookings.count)}
                icon="clipboard"
              />
            </>
          )
        }
      />

      <QueryView query={home} loadingLabel="Loading today">
        {(body) => (
          <>
            <div className="split-row">
              <TodaysEvents slots={body.slots} />
              <WaitingForYou waiting={body.waiting} />
            </div>
            <div className="split-row">
              <CheckInsByHour hours={body.checkInsByHour} />
              <MoneyToday money={body.moneyToday} />
            </div>
          </>
        )}
      </QueryView>
    </>
  );
}

function TodaysEvents({ slots }) {
  const now = Date.now();
  return (
    <Card title="Today's events" subtitle="Every slot starting today, in time order.">
      {slots.length === 0 ? (
        <Empty title="No events today">
          <p>This page fills up on fest days.</p>
        </Empty>
      ) : (
        // A long day scrolls inside the card, so the cards below stay in reach.
        <div className="table-scroll todays-scroll" tabIndex={0} role="region" aria-label="Today's slots">
          <table className="todays-events">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Event</th>
                <th scope="col">Venue</th>
                <th scope="col" className="num">
                  Registered
                </th>
                <th scope="col" className="num">
                  Checked in
                </th>
              </tr>
            </thead>
            <tbody>
              {slots.map((slot) => (
                <tr key={slot.slotId} className={Date.parse(slot.endsAt) <= now ? 'is-past' : undefined}>
                  <td className="nowrap">
                    {formatTime(slot.startsAt)}–{formatTime(slot.endsAt)}
                    {slot.live && (
                      <span className="cell-sub">
                        <span className="tag status-live">Live</span>
                      </span>
                    )}
                  </td>
                  <th scope="row">
                    <Link to={`/manage/${slot.eventId}`}>{slot.eventTitle}</Link>
                    <span className="cell-sub muted small">{slot.hostName}</span>
                  </th>
                  <td>
                    {slot.room.name}
                    {slot.room.building && <span className="cell-sub muted small">{slot.room.building}</span>}
                  </td>
                  <td className="num nowrap">
                    {number.format(slot.registered)} <span className="muted small">of {number.format(slot.seats)}</span>
                  </td>
                  <td className="num">
                    {slot.withPass === 0 ? (
                      <span className="muted small">No passes</span>
                    ) : (
                      number.format(slot.checkedIn)
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function WaitingForYou({ waiting }) {
  const queues = [
    {
      key: 'requests',
      what: ['event request', 'event requests'],
      ...waiting.eventRequests,
      to: '/manage',
      page: 'Manage events',
    },
    {
      key: 'bookings',
      what: ['room booking', 'room bookings'],
      ...waiting.bookings,
      to: '/bookings',
      page: 'Bookings',
    },
  ];
  return (
    <Card title="Waiting for you" subtitle="Requests still to approve or reject.">
      <ul className="waiting-list">
        {queues.map((queue) => (
          <li key={queue.key}>
            <p className="waiting-count">
              <strong>{number.format(queue.count)}</strong> {queue.count === 1 ? queue.what[0] : queue.what[1]}
            </p>
            {queue.count > 0 ? (
              <>
                <p className="muted small">Oldest waiting {waitedFor(queue.oldestAt)}</p>
                <Link to={queue.to}>Review on {queue.page}</Link>
              </>
            ) : (
              <p className="muted small">Nothing waiting.</p>
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

function CheckInsByHour({ hours }) {
  const busiest = Math.max(1, ...hours.map((hour) => hour.checkedIn));
  return (
    <Card title="Check-ins by hour" subtitle="Passes checked in at every gate today, up to now.">
      {hours.length === 0 ? (
        <p className="muted small">Nobody has checked in yet today.</p>
      ) : (
        <table className="busiest-hours">
          <thead>
            <tr>
              <th scope="col">Hour</th>
              <th scope="col" className="bar-col">
                <span className="visually-hidden">Bar</span>
              </th>
              <th scope="col" className="num">
                Checked in
              </th>
            </tr>
          </thead>
          <tbody>
            {hours.map((hour) => (
              <tr key={hour.hour}>
                <th scope="row">{hourRange(hour.hour)}</th>
                <td className="bar-col">
                  <div className="hour-bar" aria-hidden="true">
                    {hour.checkedIn > 0 && (
                      <span
                        className="segment segment-pass"
                        style={{ width: `${(hour.checkedIn / busiest) * 100}%` }}
                      />
                    )}
                  </div>
                </td>
                <td className="num">{number.format(hour.checkedIn)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}

function MoneyToday({ money }) {
  const figures = [
    ['Topped up', money.topUpsPaise],
    ['Event fees', money.eventFeesPaise],
    ['Coupons sold', money.couponsPaise],
  ];
  return (
    <Card title="Money today" subtitle="What moved in the app since midnight.">
      <dl className="money-today">
        {figures.map(([label, paise]) => (
          <div key={label} className="stat">
            <dt>{label}</dt>
            <dd>{formatRupees(paise, { zero: '₹0' })}</dd>
          </div>
        ))}
      </dl>
      <p className="more">
        <Link to="/money">See where it sits on Money</Link>
      </p>
    </Card>
  );
}
