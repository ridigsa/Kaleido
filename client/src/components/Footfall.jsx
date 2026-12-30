import { useQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import { formatDay, formatTime, formatTimeRange } from '../format.js';
import { QueryView } from './States.jsx';

const HOUR = 3_600_000;
const number = new Intl.NumberFormat('en-IN');

/**
 * Footfall = people checked in with a pass + registrations that needed no
 * pass (counted at their slot's start hour). Both parts are always shown,
 * so nobody mistakes one for the other.
 */
export default function Footfall({ eventId }) {
  const footfall = useQuery({
    queryKey: ['events', 'footfall', eventId],
    queryFn: () => api(`/events/${eventId}/footfall`),
    // The gates keep checking people in while this page is open.
    refetchInterval: 30_000,
  });

  return (
    <section className="card" aria-labelledby="footfall-heading">
      <h2 id="footfall-heading">Footfall</h2>
      <p className="muted small">
        People checked in at the gate with a pass, plus registrations that needed no pass. Updates every 30 seconds.
      </p>
      <QueryView query={footfall} loadingLabel="Loading footfall">
        {(data) => (
          <>
            <dl className="stat-row">
              <Stat label="Footfall" value={data.total.footfall} />
              <Stat label="Checked in with a pass" value={data.total.checkedIn} />
              <Stat label="Registered, no pass needed" value={data.total.registeredWithoutPass} />
            </dl>
            <BySlot slots={data.bySlot} />
            <ByHour hours={data.byHour} />
          </>
        )}
      </QueryView>
    </section>
  );
}

function Stat({ label, value }) {
  return (
    <div className="stat">
      <dt>{label}</dt>
      <dd>{number.format(value)}</dd>
    </div>
  );
}

function BySlot({ slots }) {
  return (
    <div className="table-scroll">
      <table>
        <caption className="h3">By slot</caption>
        <thead>
          <tr>
            <th scope="col">Slot</th>
            <th scope="col" className="num">Registered</th>
            <th scope="col" className="num">Checked in</th>
            <th scope="col" className="num">No pass needed</th>
            <th scope="col" className="num">Footfall</th>
          </tr>
        </thead>
        <tbody>
          {slots.map((slot) => (
            <tr key={slot.slotId}>
              <th scope="row">
                Slot {slot.number}
                <span className="muted small cell-sub">
                  {formatTimeRange(slot.startsAt, slot.endsAt)} · {slot.venue}
                </span>
              </th>
              <td className="num">
                {number.format(slot.registered)} / {number.format(slot.capacity)}
              </td>
              <td className="num">{number.format(slot.checkedIn)}</td>
              <td className="num">{number.format(slot.registeredWithoutPass)}</td>
              <td className="num">
                <strong>{number.format(slot.footfall)}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// Each hour's bar is drawn on one scale (the busiest hour fills the track),
// in two parts; the figures sit in the row beside it, so the bar never has
// to carry a number and nothing depends on colour alone.
function ByHour({ hours }) {
  if (hours.length === 0) {
    return <p className="muted small">Nobody has been counted yet. Hours appear here as people arrive.</p>;
  }
  const busiest = Math.max(...hours.map((hour) => hour.footfall));

  return (
    <div className="table-scroll">
      <table className="footfall-hours">
        <caption className="h3">By hour</caption>
        <thead>
          <tr>
            <th scope="col">Hour</th>
            <th scope="col" className="bar-col">
              <span className="legend">
                <span className="legend-item">
                  <span className="swatch swatch-pass" aria-hidden="true" /> Checked in
                </span>
                <span className="legend-item">
                  <span className="swatch swatch-nopass" aria-hidden="true" /> No pass needed
                </span>
              </span>
            </th>
            <th scope="col" className="num">Checked in</th>
            <th scope="col" className="num">No pass needed</th>
            <th scope="col" className="num">Footfall</th>
          </tr>
        </thead>
        <tbody>
          {hours.map((hour) => (
            <tr key={hour.hour}>
              <th scope="row">
                {formatDay(hour.hour)}
                <span className="muted small cell-sub">
                  {formatTime(hour.hour)}–{formatTime(new Date(new Date(hour.hour).getTime() + HOUR))}
                </span>
              </th>
              <td className="bar-col">
                <HourBar hour={hour} busiest={busiest} />
              </td>
              <td className="num">{number.format(hour.checkedIn)}</td>
              <td className="num">{number.format(hour.registeredWithoutPass)}</td>
              <td className="num">
                <strong>{number.format(hour.footfall)}</strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function HourBar({ hour, busiest }) {
  // Two parts share a 2px gap, so each gives up 1px of its width to it.
  const both = hour.checkedIn > 0 && hour.registeredWithoutPass > 0;
  const share = (value) => (both ? `calc(${(value / busiest) * 100}% - 1px)` : `${(value / busiest) * 100}%`);
  return (
    <div
      className="hour-bar"
      title={`${hour.checkedIn} checked in, ${hour.registeredWithoutPass} with no pass needed`}
      aria-hidden="true"
    >
      {hour.checkedIn > 0 && <span className="segment segment-pass" style={{ width: share(hour.checkedIn) }} />}
      {hour.registeredWithoutPass > 0 && (
        <span className="segment segment-nopass" style={{ width: share(hour.registeredWithoutPass) }} />
      )}
    </div>
  );
}
