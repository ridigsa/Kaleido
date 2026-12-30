// The DoSM coupon desk: a QR on screen that buyers scan with their phones to
// collect the coupons they ordered, what was handed over lately, and the
// coupons on offer.
import { useEffect, useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api.js';
import { useDocumentTitle } from '../components/Layout.jsx';
import { clock, useSecondsLeft, withDeadline } from '../components/LiveQr.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { PassQr } from '../components/PassDialog.jsx';
import { Empty, ErrorState, Loading } from '../components/States.jsx';
import { festDateTime, festDayKey, formatDay, formatRupees, formatTime } from '../format.js';

// The server's desk QR lives 30 seconds; a new one is fetched every 20, so the
// code on screen always has at least 10 seconds left for whoever scans it.
const REFRESH_MS = 20_000;
const COLLECTIONS_POLL_MS = 5_000;
const MIN_RUPEES = 10;
const MAX_RUPEES = 2_000;

const rupees = (paise) => formatRupees(paise, { zero: '₹0' });
const when = (iso) => `${formatDay(iso)}, ${formatTime(iso)}`;

export default function Desk() {
  useDocumentTitle('Coupon desk');
  const collections = useQuery({
    queryKey: ['desk', 'collections'],
    queryFn: () => api('/coupons/desk/collections'),
    refetchInterval: COLLECTIONS_POLL_MS,
  });
  const offers = useQuery({ queryKey: ['desk', 'offers'], queryFn: () => api('/coupons/desk/offers') });
  const handed = collections.data?.collections ?? [];

  return (
    <>
      <PageHeader
        title="Coupon desk"
        subtitle="Buyers scan this QR with their phone to collect the coupons they ordered."
        stats={
          <>
            {collections.data && <StatCard icon="tag" label="Handed over" value={handed.length} hint="Last 12 hours" />}
            {collections.data && (
              <StatCard icon="wallet" label="Worth" value={rupees(handed.reduce((sum, c) => sum + c.valuePaise, 0))} />
            )}
            {offers.data && (
              <StatCard icon="list" label="On offer" value={offers.data.offers.filter((o) => o.orderable).length} />
            )}
          </>
        }
      />
      <div className="wallet-top">
        <DeskQrCard />
        <CollectionsCard query={collections} />
      </div>
      <OffersCard query={offers} />
    </>
  );
}

function DeskQrCard() {
  const qr = useQuery({
    queryKey: ['desk', 'qr'],
    queryFn: () => api('/coupons/desk/qr').then(withDeadline),
    refetchInterval: REFRESH_MS,
    gcTime: 0,
  });
  const secondsLeft = useSecondsLeft(qr.data?.deadline ?? 0);
  const nextIn = useSecondsLeft(qr.dataUpdatedAt + REFRESH_MS);

  // After the screen slept or the tab was hidden, the code may have run out.
  const { refetch, isFetching } = qr;
  const expired = Boolean(qr.data) && secondsLeft === 0;
  useEffect(() => {
    if (expired && !isFetching) refetch();
  }, [expired, isFetching, refetch]);

  return (
    <Card title="Desk QR" subtitle="Keep this screen facing the queue." className="desk-qr-card">
      {qr.isPending ? (
        <Loading label="Making the desk QR" />
      ) : qr.isError ? (
        <ErrorState error={qr.error} onRetry={() => qr.refetch()} />
      ) : expired ? (
        <Loading label="Getting a new code" />
      ) : (
        <div className="desk-qr">
          <PassQr token={qr.data.payload} className="qr qr-desk" alt="DoSM desk QR for collecting coupons" />
          <p className="muted small" role="timer" aria-live="off">
            New QR in {clock(Math.min(nextIn, secondsLeft))}
          </p>
          {/* For a buyer whose camera won't work: read off the screen and typed in. */}
          <p className="desk-code">
            <span className="muted small">Camera not working? Type</span>
            <strong className="desk-code-value">
              {qr.data.code.slice(0, 3)} {qr.data.code.slice(3)}
            </strong>
          </p>
          <p className="muted small">
            The QR changes every 30 seconds and the typed code every minute, so a photo of either soon stops working.
          </p>
        </div>
      )}
    </Card>
  );
}

function CollectionsCard({ query }) {
  return (
    <Card title="Handed over lately" subtitle="Check the buyer's name and coupon here.">
      {query.isPending ? (
        <Loading label="Loading collections" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : query.data.collections.length === 0 ? (
        <Empty title="Nothing handed over yet">
          <p>Each coupon shows here the moment its buyer scans the desk QR.</p>
        </Empty>
      ) : (
        <ol className="collection-list">
          {query.data.collections.map((c) => (
            <li key={c.orderId}>
              <span>
                <strong>{c.holder.firstName}</strong> · {c.label}
              </span>
              <span className="muted small nowrap">
                {rupees(c.valuePaise)} · {formatTime(c.collectedAt)}
              </span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function OffersCard({ query }) {
  const queryClient = useQueryClient();
  const toggle = useMutation({
    mutationFn: ({ id, isOpen }) => api(`/coupons/desk/offers/${id}`, { method: 'PATCH', body: { isOpen } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['desk', 'offers'] }),
  });

  const offers = query.data?.offers ?? [];
  const current = offers.filter((o) => o.orderable);
  const past = offers.filter((o) => !o.orderable);

  return (
    <Card
      title="Coupons on offer"
      subtitle="What students and guests can order. Closing an offer keeps orders already paid."
    >
      {query.isPending ? (
        <Loading label="Loading offers" />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => query.refetch()} />
      ) : query.data.offers.length === 0 ? (
        <Empty title="No offers yet">
          <p>Add the first one below.</p>
        </Empty>
      ) : (
        <>
          {current.length > 0 ? (
            <OffersTable offers={current} toggle={toggle} caption="Open offers" />
          ) : (
            <p className="muted">Nothing is open for orders. Reopen an offer or add one below.</p>
          )}
          {/* Closed and ended offers pile up over a fest; they stay out of the way. */}
          {past.length > 0 && (
            <details className="disclosure">
              <summary>Closed and ended ({past.length})</summary>
              <OffersTable offers={past} toggle={toggle} caption="Closed and ended offers" />
            </details>
          )}
        </>
      )}
      {toggle.isError && <ErrorState error={toggle.error} />}
      <NewOfferForm />
    </Card>
  );
}

function OffersTable({ offers, toggle, caption }) {
  return (
    <div className="table-scroll">
      <table aria-label={caption}>
        <thead>
          <tr>
            <th scope="col">Coupon</th>
            <th scope="col" className="num">
              Value
            </th>
            <th scope="col">Order by</th>
            <th scope="col" className="num">
              Waiting
            </th>
            <th scope="col" className="num">
              Collected
            </th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {offers.map((offer) => {
            const ended = !offer.orderable && offer.isOpen;
            return (
              <tr key={offer.id}>
                <td>{offer.label}</td>
                <td className="num">{rupees(offer.valuePaise)}</td>
                <td className="nowrap">{when(offer.validUntil)}</td>
                <td className="num">{offer.waiting}</td>
                <td className="num">{offer.collected}</td>
                <td>
                  <div className="pass-cell">
                    <span className={offer.orderable ? 'tag tag-ok' : 'tag'}>
                      {offer.orderable ? 'Open' : ended ? 'Ended' : 'Closed'}
                    </span>
                    {!ended && (
                      <button
                        type="button"
                        className="link-button"
                        aria-label={`${offer.isOpen ? 'Close' : 'Reopen'} ${offer.label}`}
                        disabled={toggle.isPending}
                        onClick={() => toggle.mutate({ id: offer.id, isOpen: !offer.isOpen })}
                      >
                        {offer.isOpen ? 'Close' : 'Reopen'}
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const inThreeDays = () => festDayKey(new Date(Date.now() + 3 * 86_400_000));

function NewOfferForm() {
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('');
  const [day, setDay] = useState(inThreeDays);
  const [time, setTime] = useState('23:59');
  const [checked, setChecked] = useState(false);
  const ids = { label: useId(), amount: useId(), day: useId(), time: useId() };

  const create = useMutation({
    mutationFn: (body) => api('/coupons/desk/offers', { method: 'POST', body }),
    onSuccess: () => {
      setLabel('');
      setAmount('');
      setChecked(false);
      queryClient.invalidateQueries({ queryKey: ['desk', 'offers'] });
    },
  });

  const value = Number(amount);
  const until = day && time ? festDateTime(day, time) : null;
  const problems = {
    label: label.trim() ? null : 'Give the coupon a name',
    amount: !/^\d+$/.test(amount.trim())
      ? 'Enter a whole number of rupees'
      : value < MIN_RUPEES || value > MAX_RUPEES
        ? `A coupon is worth ₹${MIN_RUPEES} to ₹${MAX_RUPEES.toLocaleString('en-IN')}`
        : null,
    until: !until ? 'Pick a date and time' : Date.parse(until) <= Date.now() ? 'Pick a time in the future' : null,
  };
  const show = (field) => (checked ? problems[field] : null);

  function submit(e) {
    e.preventDefault();
    setChecked(true);
    if (Object.values(problems).some(Boolean)) return;
    create.mutate({ label: label.trim(), valuePaise: value * 100, validUntil: until });
  }

  return (
    <form className="offer-form" onSubmit={submit} noValidate aria-label="Add a coupon offer">
      <h3 className="card-title small-title">Add an offer</h3>
      <div className="offer-fields">
        <div className="field">
          <label htmlFor={ids.label}>Name</label>
          <input
            id={ids.label}
            value={label}
            maxLength={80}
            placeholder="Food court coupon"
            onChange={(e) => setLabel(e.target.value)}
            aria-invalid={show('label') ? 'true' : undefined}
          />
          {show('label') && <p className="field-error">{show('label')}</p>}
        </div>
        <div className="field">
          <label htmlFor={ids.amount}>Value in rupees</label>
          <span className="rupee-box">
            <span aria-hidden="true">₹</span>
            <input
              id={ids.amount}
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-invalid={show('amount') ? 'true' : undefined}
            />
          </span>
          {show('amount') && <p className="field-error">{show('amount')}</p>}
        </div>
        <div className="field">
          <label htmlFor={ids.day}>Order by (date)</label>
          <input id={ids.day} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor={ids.time}>Time</label>
          <input id={ids.time} type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
      </div>
      {show('until') && <p className="field-error">{show('until')}</p>}
      <p className="hint">Coupons expire at the same moment orders close. Times are campus time.</p>
      <div className="actions">
        <button type="submit" className="primary" disabled={create.isPending}>
          {create.isPending ? 'Adding…' : 'Add offer'}
        </button>
      </div>
      {create.isSuccess && (
        <p className="success" role="status">
          Added {create.data.label}.
        </p>
      )}
      {create.isError && <ErrorState error={create.error} />}
    </form>
  );
}
