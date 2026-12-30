// My QR: a one-time QR to pay a stall from the wallet, and the event passes.
// Guests reach the same page as "My passes".
import { useCallback, useId, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import LiveQr, { withDeadline } from '../components/LiveQr.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import PassDialog, { PassQr } from '../components/PassDialog.jsx';
import { Empty, ErrorState, Loading } from '../components/States.jsx';
import { formatDay, formatRupees, formatTime, formatTimeRange, hostName } from '../format.js';
import { passState } from '../schedule.js';
import { AllRegistrations } from './Schedule.jsx';

// Rs 20, 50, 100 and 200: what a snack or a badge costs. The server allows Rs 1 to Rs 5,000.
const AMOUNT_CHIPS = [2_000, 5_000, 10_000, 20_000];
const MIN_RUPEES = 1;
const MAX_RUPEES = 5_000;

const rupees = (paise) => formatRupees(paise, { zero: '₹0' });

export default function MyQr() {
  const { user, can } = useAuth();
  const title = user.role === 'visitor' ? 'My passes' : 'My QR';
  useDocumentTitle(title);
  const canPay = can('qr:create') && can('wallet:use');
  const schedule = useQuery({
    queryKey: ['schedule'],
    queryFn: () => api('/events/schedule'),
  });
  const wallet = useQuery({
    queryKey: ['wallet'],
    queryFn: () => api('/wallet'),
    enabled: canPay,
  });
  const [open, setOpen] = useState(null);
  const close = useCallback(() => setOpen(null), []);

  const withPass = (schedule.data?.registrations ?? []).filter((r) => r.pass);
  const next = withPass.find((r) => passState(r) === 'ready');

  return (
    <>
      <PageHeader
        title={title}
        subtitle={canPay ? 'Your payment QR and event passes in one place.' : 'Your event passes in one place.'}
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
            {wallet.data && <StatCard icon="wallet" label="Balance" value={rupees(wallet.data.balancePaise)} />}
          </>
        }
      />
      <div className={canPay ? 'wallet-top' : undefined}>
        {canPay && <PayCard />}
        <NextPassCard schedule={schedule} next={next} onOpenPass={setOpen} />
      </div>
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

function PayCard() {
  const [amount, setAmount] = useState('50');
  const [checked, setChecked] = useState(false);
  const [qr, setQr] = useState(null);
  const inputId = useId();
  const hintId = useId();

  const make = useMutation({
    mutationFn: (amountPaise) =>
      api('/qr', {
        method: 'POST',
        body: { kind: 'wallet_payment', amountPaise },
      }),
    onSuccess: (data) => setQr(withDeadline(data)),
  });

  const value = Number(amount);
  const problem = !/^\d+$/.test(amount.trim())
    ? 'Enter a whole number of rupees'
    : value < MIN_RUPEES
      ? `The smallest payment is ₹${MIN_RUPEES}`
      : value > MAX_RUPEES
        ? `The largest payment is ₹${MAX_RUPEES.toLocaleString('en-IN')}`
        : null;
  const showProblem = checked && problem;

  function change(next) {
    setAmount(next);
    setChecked(false);
    make.reset();
  }

  function submit(e) {
    e.preventDefault();
    setChecked(true);
    if (problem) return;
    make.mutate(value * 100);
  }

  return (
    <Card
      title="Pay a stall"
      subtitle="Make a QR for the amount, then let the stall scan it. It works once, for two minutes."
    >
      <form className="topup-form" onSubmit={submit} noValidate aria-label="Pay a stall">
        <div className="chip-row" role="group" aria-label="Amount">
          {AMOUNT_CHIPS.map((paise) => (
            <button
              key={paise}
              type="button"
              className="chip"
              aria-pressed={amount === String(paise / 100)}
              onClick={() => change(String(paise / 100))}
            >
              {rupees(paise)}
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor={inputId}>Amount in rupees</label>
          <span className="rupee-box">
            <span aria-hidden="true">₹</span>
            <input
              id={inputId}
              inputMode="numeric"
              value={amount}
              onChange={(e) => change(e.target.value)}
              aria-invalid={showProblem ? 'true' : undefined}
              aria-describedby={hintId}
            />
          </span>
          <p id={hintId} className={showProblem ? 'field-error' : 'hint'}>
            {showProblem
              ? problem
              : `₹${MIN_RUPEES} to ₹${MAX_RUPEES.toLocaleString('en-IN')}, paid from your wallet when the stall scans it.`}
          </p>
        </div>
        <div className="actions">
          <button type="submit" className="primary" disabled={make.isPending}>
            {make.isPending ? 'Making…' : qr ? 'Make a new QR' : 'Make QR'}
          </button>
        </div>
        {make.isError && (
          <div className="stack">
            <ErrorState error={make.error} />
            {make.error.code === 'insufficient_funds' && <Link to="/wallet">Top up your wallet</Link>}
          </div>
        )}
      </form>
      {qr && (
        <LiveQr
          key={qr.id}
          qr={qr}
          alt={`Payment QR for ${rupees(qr.amountPaise)}`}
          expiredText="This QR ran out before a stall scanned it. Nothing was paid."
        />
      )}
    </Card>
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
