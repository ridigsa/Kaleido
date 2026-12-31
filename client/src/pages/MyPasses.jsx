// My passes: the next pass, large enough to scan, and every other pass.
// Stalls are paid outside the app, so there is no payment QR here.
import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import PassDialog, { PassQr } from '../components/PassDialog.jsx';
import { Empty, ErrorState, Loading } from '../components/States.jsx';
import { formatDay, formatTime, formatTimeRange, hostName } from '../format.js';
import { passState } from '../schedule.js';
import { AllRegistrations } from './Schedule.jsx';

export default function MyPasses() {
  useDocumentTitle('My passes');
  const schedule = useQuery({
    queryKey: ['schedule'],
    queryFn: () => api('/events/schedule'),
  });
  const [open, setOpen] = useState(null);
  const close = useCallback(() => setOpen(null), []);

  const withPass = (schedule.data?.registrations ?? []).filter((r) => r.pass);
  const next = withPass.find((r) => passState(r) === 'ready');

  return (
    <>
      <PageHeader
        title="My passes"
        subtitle="Your event passes in one place."
        stats={
          <>
            {schedule.data && <StatCard icon="ticket" label="Passes" value={withPass.length} />}
            {schedule.data && (
              <StatCard
                icon="clock"
                label="Next event"
                value={next ? formatTime(next.slot.startsAt) : 'None'}
                hint={next ? formatDay(next.slot.startsAt) : undefined}
              />
            )}
          </>
        }
      />
      <NextPassCard schedule={schedule} next={next} onOpenPass={setOpen} />
      {/* Loading and errors show once, in the Next pass card. */}
      {withPass.length > 0 && (
        <AllRegistrations
          registrations={withPass}
          onOpenPass={setOpen}
          title="All passes"
          subtitle="Show a pass at the gate. If the scan fails, staff can type its code."
        />
      )}
      {open && <PassDialog registration={open} onClose={close} />}
    </>
  );
}

function NextPassCard({ schedule, next, onOpenPass }) {
  return (
    <Card title="Next pass" className="next-pass">
      {schedule.isPending ? (
        <Loading label="Loading your passes" />
      ) : schedule.isError ? (
        <ErrorState error={schedule.error} onRetry={() => schedule.refetch()} />
      ) : next ? (
        <div className="stack next-pass-body">
          <h3 className="up-next-title">
            <Link to={`/events/${next.event.id}`}>{next.event.title}</Link>
          </h3>
          <p className="muted small">{hostName(next.event.host)}</p>
          <button
            type="button"
            className="qr-button"
            aria-label={`Open the pass for ${next.event.title} full screen`}
            onClick={() => onOpenPass(next)}
          >
            <PassQr token={next.pass.token} code={next.pass.code} className="qr qr-large" />
          </button>
          <p>{formatTimeRange(next.slot.startsAt, next.slot.endsAt)}</p>
          <p>
            {next.slot.venue.name}
            {next.slot.venue.building && `, ${next.slot.venue.building}`}
          </p>
          <p className="pass-code">
            <span className="muted small">Backup code</span> <code>{next.pass.code}</code>
          </p>
        </div>
      ) : (
        <Empty title="No passes coming up">
          <p>Events that need a pass give you one when you register.</p>
          <Link to="/events">Find events</Link>
        </Empty>
      )}
    </Card>
  );
}
