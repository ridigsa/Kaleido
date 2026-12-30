import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import QRCode from 'qrcode';
import { api } from '../api.js';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { festDayKey, formatLongDay, formatTime, hostName } from '../format.js';

export default function Schedule() {
  useDocumentTitle('My schedule');
  const schedule = useQuery({ queryKey: ['schedule'], queryFn: () => api('/events/schedule') });

  return (
    <>
      <h1>My schedule</h1>
      <QueryView
        query={schedule}
        loadingLabel="Loading your schedule"
        isEmpty={(data) => data.registrations.length === 0}
        empty={
          <Empty title="Nothing here yet">
            <p>Register for an event and it shows up here, with your pass if the event needs one.</p>
            <Link to="/events">Find events</Link>
          </Empty>
        }
      >
        {(data) =>
          groupByFestDay(data.registrations).map(([day, registrations]) => (
            <section key={day} className="schedule-day" aria-labelledby={`day-${day}`}>
              <h2 id={`day-${day}`}>{formatLongDay(registrations[0].slot.startsAt)}</h2>
              <ul className="schedule-list">
                {registrations.map((registration) => (
                  <ScheduleItem key={registration.id} registration={registration} />
                ))}
              </ul>
            </section>
          ))
        }
      </QueryView>
    </>
  );
}

// The API sends registrations soonest first; a Map keeps that order.
function groupByFestDay(registrations) {
  const days = new Map();
  for (const registration of registrations) {
    const day = festDayKey(registration.slot.startsAt);
    if (!days.has(day)) days.set(day, []);
    days.get(day).push(registration);
  }
  return [...days];
}

function ScheduleItem({ registration: { event, slot, pass } }) {
  return (
    <li className={`card schedule-item${slot.hasEnded ? ' is-past' : ''}`}>
      <div className="schedule-when">
        <p className="schedule-time">
          {formatTime(slot.startsAt)}–{formatTime(slot.endsAt)}
        </p>
        {slot.hasEnded && <span className="tag">Ended</span>}
      </div>
      <div className="schedule-what">
        <h3 className="schedule-title">
          <Link to={`/events/${event.id}`}>{event.title}</Link>
        </h3>
        <p className="muted small">{hostName(event.host)}</p>
        <p className="small">
          {slot.venue.name}
          {slot.venue.building && `, ${slot.venue.building}`}
        </p>
      </div>
      <PassPanel pass={pass} slot={slot} />
    </li>
  );
}

function PassPanel({ pass, slot }) {
  if (!pass) return <p className="pass-note muted small">No pass needed for this event.</p>;
  if (pass.status === 'revoked') {
    return (
      <p className="pass-note warning small">
        Pass {pass.code} was cancelled by the organiser. Contact them if you think this is a mistake.
      </p>
    );
  }
  if (slot.hasEnded) return <p className="pass-note muted small">Pass {pass.code} was for this slot, which has ended.</p>;
  return (
    <div className="pass">
      <PassQr token={pass.token} code={pass.code} />
      <p className="pass-code">
        <span className="muted small">Pass code</span> <code>{pass.code}</code>
      </p>
      <p className="muted small">Show this at the gate. If the scan fails, staff can type the code.</p>
    </div>
  );
}

function PassQr({ token, code }) {
  const [svg, setSvg] = useState(null);
  useEffect(() => {
    let current = true;
    QRCode.toString(token, { type: 'svg', margin: 2, errorCorrectionLevel: 'M' }).then((markup) => {
      if (current) setSvg(markup);
    });
    return () => {
      current = false;
    };
  }, [token]);

  if (!svg) return <div className="qr" aria-hidden="true" />;
  return <img className="qr" src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`} alt={`QR code for pass ${code}`} />;
}
