// Coupons: order one from the wallet, collect it at the DoSM desk by scanning
// the QR on the desk's screen, then spend it at a stall with a one-time QR.
import { Suspense, lazy, useCallback, useId, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api.js';
import Dialog from '../components/Dialog.jsx';
import { TextField } from '../components/Field.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import LiveQr, { withDeadline } from '../components/LiveQr.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { Empty, ErrorState, Loading } from '../components/States.jsx';
import { formatDay, formatRupees, formatTime } from '../format.js';

const rupees = (paise) => formatRupees(paise, { zero: '₹0' });
const when = (iso) => `${formatDay(iso)}, ${formatTime(iso)}`;

// The desk QR's format; anything else is some other QR in view of the camera.
const DESK_QR = /^KLC1\./;
// The typed code under the desk QR, for when the camera won't work.
const DESK_CODE_LENGTH = 6;

// The QR reader is large, so it loads when Collect is first pressed, not with the page.
const CameraScanner = lazy(() => import('../components/CameraScanner.jsx'));

export default function Coupons() {
  useDocumentTitle('Coupons');
  const mine = useQuery({ queryKey: ['coupons'], queryFn: () => api('/coupons') });
  const [collecting, setCollecting] = useState(null);
  const closeCollect = useCallback(() => setCollecting(null), []);

  // A coupon QR, made when Show QR is pressed.
  const makeQr = useMutation({
    mutationFn: (coupon) =>
      api('/qr', { method: 'POST', body: { kind: 'coupon', couponId: coupon.id } }).then(withDeadline),
  });

  const coupons = mine.data?.coupons ?? [];
  const active = coupons.filter((c) => c.status === 'active');
  const past = coupons.filter((c) => c.status !== 'active');
  const waiting = mine.data?.orders ?? [];

  return (
    <>
      <PageHeader
        title="Coupons"
        subtitle="Prepaid vouchers. Show the QR at the stall and the whole value is spent."
        stats={
          mine.data && (
            <>
              <StatCard icon="tag" label="Active" value={active.length} />
              <StatCard icon="receipt" label="Used" value={past.filter((c) => c.status === 'redeemed').length} />
              <StatCard icon="wallet" label="Worth" value={rupees(active.reduce((sum, c) => sum + c.valuePaise, 0))} />
            </>
          )
        }
      />
      {mine.isError && <ErrorState error={mine.error} onRetry={() => mine.refetch()} />}
      {/* At the desk, collecting is the one thing to do, so it comes first. */}
      {waiting.length > 0 && <WaitingCard orders={waiting} onCollect={setCollecting} />}
      <div className="wallet-top">
        <ActiveCard loading={mine.isPending} coupons={active} makeQr={makeQr} />
        <CouponQrCard makeQr={makeQr} />
      </div>
      <OrderCard />
      {past.length > 0 && <PastCard coupons={past} />}
      {collecting && <CollectDialog order={collecting} onClose={closeCollect} />}
    </>
  );
}

function WaitingCard({ orders, onCollect }) {
  return (
    <Card
      title="Waiting at the DoSM desk"
      subtitle="Paid for. At the DoSM desk, press Collect and scan the QR on the desk's screen."
      className="waiting-card"
    >
      <ul className="order-list">
        {orders.map((order) => (
          <li key={order.id}>
            <span>
              <strong>{order.label}</strong> {rupees(order.valuePaise)}
              <span className="cell-sub muted small">Ordered {when(order.orderedAt)}</span>
            </span>
            <button
              type="button"
              className="primary"
              aria-label={`Collect ${order.label}, ${rupees(order.valuePaise)}`}
              onClick={() => onCollect(order)}
            >
              Collect
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function CollectDialog({ order, onClose }) {
  const titleId = useId();
  const closeRef = useRef(null);
  const queryClient = useQueryClient();
  const [notDesk, setNotDesk] = useState(false);
  const [typed, setTyped] = useState('');
  const [typedError, setTypedError] = useState(null);

  // The body is { payload } from the camera or { code } typed off the desk screen.
  const collect = useMutation({
    mutationFn: (body) => api(`/coupons/orders/${order.id}/collect`, { method: 'POST', body }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['coupons'] }),
  });

  function onToken(token) {
    if (!DESK_QR.test(token)) {
      setNotDesk(true);
      return;
    }
    setNotDesk(false);
    collect.mutate({ payload: token });
  }

  // For a camera that won't start or won't focus. The server reads the code
  // loosely (any case, O for 0), so only its length is checked here.
  function onTyped(event) {
    event.preventDefault();
    const code = typed.replace(/[\s-]/g, '');
    if (code.length !== DESK_CODE_LENGTH) {
      setTypedError({
        message: `The desk code is ${DESK_CODE_LENGTH} letters and numbers, under the QR on the screen`,
      });
      return;
    }
    setTypedError(null);
    setNotDesk(false);
    collect.mutate({ code });
  }

  // The camera stops reading while a scan is sent, answered or refused.
  const paused = collect.isPending || collect.isSuccess || collect.isError;

  return (
    <Dialog titleId={titleId} onClose={onClose} initialFocus={closeRef} className="collect-dialog">
      <h2 id={titleId} className="card-title">
        Collect {order.label}
      </h2>
      {collect.isSuccess ? (
        <p className="success" role="status">
          Collected. Your {rupees(order.valuePaise)} {order.label} is ready to use.
        </p>
      ) : (
        <>
          <p className="muted">Point your camera at the QR on the DoSM desk screen, or type the code under it.</p>
          <Suspense fallback={<Loading label="Starting the camera" />}>
            <CameraScanner
              paused={paused}
              onToken={onToken}
              target="the QR on the DoSM desk screen"
              otherwise="type the code under the desk QR below"
              label="Camera view for scanning the DoSM desk QR"
            />
          </Suspense>
          {notDesk && !paused && (
            <p className="warning small" role="status">
              That is not the DoSM desk QR. Point the camera at the code on the desk&apos;s screen.
            </p>
          )}
          {collect.isPending && <Loading label="Collecting" />}
          {collect.isError && (
            <>
              <ErrorState error={collect.error} />
              <button type="button" onClick={() => collect.reset()}>
                Try again
              </button>
            </>
          )}
          <form className="code-form" aria-label="Collect with the desk code" onSubmit={onTyped} noValidate>
            <TextField
              label="Camera not working? Type the code under the desk QR"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              placeholder="K7M 2QX"
              maxLength={12}
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              error={typedError}
            />
            <button className="primary" type="submit" disabled={collect.isPending}>
              Collect
            </button>
          </form>
        </>
      )}
      <button ref={closeRef} type="button" className={collect.isSuccess ? 'primary' : undefined} onClick={onClose}>
        {collect.isSuccess ? 'Done' : 'Close'}
      </button>
    </Dialog>
  );
}

function ActiveCard({ loading, coupons, makeQr }) {
  const shown = makeQr.variables?.id;
  return (
    <Card title="Active coupons">
      {loading ? (
        <Loading label="Loading your coupons" />
      ) : coupons.length === 0 ? (
        <Empty title="No coupons yet">
          <p>Order one below, then collect it at the DoSM desk.</p>
        </Empty>
      ) : (
        <ul className="coupon-grid">
          {coupons.map((coupon) => (
            <li key={coupon.id} className="coupon-tile">
              <span className="coupon-value">{rupees(coupon.valuePaise)}</span>
              <span className="coupon-label">{coupon.label}</span>
              {coupon.expiresAt && <span className="muted small">Until {when(coupon.expiresAt)}</span>}
              <span className="muted small">
                Code <code>{coupon.code}</code>
              </span>
              <button
                type="button"
                aria-label={`Show QR for ${coupon.label}, ${rupees(coupon.valuePaise)}`}
                aria-pressed={shown === coupon.id}
                disabled={makeQr.isPending}
                onClick={() => makeQr.mutate(coupon)}
              >
                Show QR
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function CouponQrCard({ makeQr }) {
  const coupon = makeQr.variables;
  return (
    <Card title="Coupon QR" subtitle={coupon ? coupon.label : undefined} className="coupon-qr-card">
      {makeQr.isIdle && <p className="muted">Press Show QR on a coupon, then let the stall scan it.</p>}
      {makeQr.isPending && <Loading label="Making the QR" />}
      {makeQr.isError && <ErrorState error={makeQr.error} />}
      {makeQr.isSuccess && (
        <LiveQr
          key={makeQr.data.id}
          qr={makeQr.data}
          alt={`Coupon QR for ${coupon.label}, ${rupees(coupon.valuePaise)}`}
          expiredText="This QR ran out before a stall scanned it. The coupon is still yours: press Show QR again."
          refresh={[['coupons'], ['wallet']]}
        />
      )}
    </Card>
  );
}

// A fresh key per order attempt; a retry after a failure resends the same one.
const newKey = () =>
  globalThis.crypto?.randomUUID?.() ?? `coupon-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;

function OrderCard() {
  const queryClient = useQueryClient();
  const offers = useQuery({ queryKey: ['coupons', 'offers'], queryFn: () => api('/coupons/offers') });
  const wallet = useQuery({ queryKey: ['wallet'], queryFn: () => api('/wallet') });
  const [picked, setPicked] = useState(null);
  const key = useRef(newKey());

  const order = useMutation({
    mutationFn: (offer) =>
      api('/coupons/orders', {
        method: 'POST',
        body: { offerId: offer.id },
        headers: { 'Idempotency-Key': key.current },
      }),
    onSuccess: () => {
      key.current = newKey();
      setPicked(null);
      queryClient.invalidateQueries({ queryKey: ['coupons'] });
      queryClient.invalidateQueries({ queryKey: ['wallet'] });
    },
  });

  function pick(offer) {
    if (picked?.id !== offer.id) key.current = newKey();
    setPicked(offer);
    order.reset();
  }

  return (
    <Card
      title="Order a coupon"
      subtitle={
        wallet.data
          ? `Paid from your wallet (balance ${rupees(wallet.data.balancePaise)}), then collected at the DoSM desk.`
          : 'Paid from your wallet, then collected at the DoSM desk.'
      }
    >
      {offers.isPending ? (
        <Loading label="Loading what is on offer" />
      ) : offers.isError ? (
        <ErrorState error={offers.error} onRetry={() => offers.refetch()} />
      ) : offers.data.offers.length === 0 ? (
        <Empty title="Nothing on offer right now">
          <p>DoSM sets out new coupons during the fest.</p>
        </Empty>
      ) : (
        <ul className="coupon-grid">
          {offers.data.offers.map((offer) => (
            <li key={offer.id} className="coupon-tile">
              <span className="coupon-value">{rupees(offer.valuePaise)}</span>
              <span className="coupon-label">{offer.label}</span>
              <span className="muted small">Order by {when(offer.validUntil)}</span>
              {picked?.id === offer.id ? (
                <div className="order-confirm">
                  <button
                    type="button"
                    className="primary"
                    disabled={order.isPending}
                    onClick={() => order.mutate(offer)}
                  >
                    {order.isPending ? 'Paying…' : `Pay ${rupees(offer.valuePaise)}`}
                  </button>
                  <button type="button" disabled={order.isPending} onClick={() => setPicked(null)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  aria-label={`Order ${offer.label}, ${rupees(offer.valuePaise)}`}
                  onClick={() => pick(offer)}
                >
                  Order
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {order.isSuccess && (
        <p className="success" role="status">
          Ordered {order.data.order.label}. Collect it at the DoSM desk.
        </p>
      )}
      {order.isError && (
        <div className="stack">
          <ErrorState error={order.error} />
          {order.error.code === 'insufficient_funds' && <Link to="/wallet">Top up your wallet</Link>}
        </div>
      )}
    </Card>
  );
}

const PAST_LABELS = { redeemed: 'Used', expired: 'Expired', void: 'Cancelled' };

function PastCard({ coupons }) {
  return (
    <Card title="Used and expired">
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th scope="col">Coupon</th>
              <th scope="col" className="num">
                Value
              </th>
              <th scope="col">What happened</th>
            </tr>
          </thead>
          <tbody>
            {coupons.map((coupon) => (
              <tr key={coupon.id}>
                <td>{coupon.label}</td>
                <td className="num">{rupees(coupon.valuePaise)}</td>
                <td>
                  <span className="tag">{PAST_LABELS[coupon.status] ?? coupon.status}</span>{' '}
                  {coupon.status === 'redeemed' ? (
                    <span className="muted small">
                      {coupon.redeemedBy ? `at ${coupon.redeemedBy.name}, ` : ''}
                      {when(coupon.redeemedAt)}
                    </span>
                  ) : (
                    coupon.expiresAt && <span className="muted small">{when(coupon.expiresAt)}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
