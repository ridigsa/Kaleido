// A one-time QR on screen: it counts down, asks the server whether a stall
// has scanned it, and turns to Used or Expired on its own. Used for paying
// from the wallet (My QR) and for spending a coupon (Coupons).
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api.js';
import { formatRupees, formatTime } from '../format.js';
import { PassQr } from './PassDialog.jsx';

/**
 * The QR as POST /qr returned it, with the moment it runs out by this phone's
 * clock. Counting from when it arrived means a phone set to the wrong time
 * still shows the right two minutes.
 */
export const withDeadline = (qr) => ({ ...qr, deadline: Date.now() + qr.ttlSeconds * 1000 });

/** Whole seconds until `deadline` (ms), ticking once a second. */
export function useSecondsLeft(deadline) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    // A new deadline counts from this moment, not from the last tick.
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

/** 75 seconds as "1:15". */
export const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

const rupees = (paise) => formatRupees(paise, { zero: '₹0' });

export default function LiveQr({ qr, alt, expiredText, refresh = [['wallet']] }) {
  const queryClient = useQueryClient();
  const secondsLeft = useSecondsLeft(qr.deadline);
  const timedOut = secondsLeft === 0;
  // Asks every few seconds whether the stall has scanned it yet.
  const status = useQuery({
    queryKey: ['qr', qr.id],
    queryFn: () => api(`/qr/${qr.id}`),
    refetchInterval: (query) => ((query.state.data?.status ?? 'active') === 'active' ? 3000 : false),
  });
  const server = status.data?.status;
  const state = server === 'used' ? 'used' : server === 'expired' || timedOut ? 'expired' : 'active';

  // A last look when the time runs out, in case it was scanned in the final seconds.
  const { refetch } = status;
  useEffect(() => {
    if (timedOut) refetch();
  }, [timedOut, refetch]);

  // Once it is used, the balance (and coupons) are read again rather than worked out here.
  const refreshKey = JSON.stringify(refresh);
  useEffect(() => {
    if (state !== 'used') return;
    for (const queryKey of JSON.parse(refreshKey)) queryClient.invalidateQueries({ queryKey });
  }, [state, refreshKey, queryClient]);

  return (
    <div className={`pay-qr pay-qr-${state}`}>
      <p className="pay-qr-head">
        <span className="pay-qr-amount">{rupees(qr.amountPaise)}</span>
        <span role="status" className={state === 'active' ? 'tag tag-ok' : 'tag'}>
          {state === 'active' ? 'Active' : state === 'used' ? 'Used' : 'Expired'}
        </span>
      </p>
      {state === 'active' && (
        <>
          <PassQr token={qr.payload} className="qr qr-large" alt={alt} />
          <p className="muted" role="timer" aria-live="off">
            Expires in {clock(secondsLeft)}
          </p>
        </>
      )}
      {state === 'used' && (
        <p>
          Paid {rupees(qr.amountPaise)}
          {status.data.usedBy && ` to ${status.data.usedBy.name}`} at {formatTime(status.data.usedAt)}.
        </p>
      )}
      {state === 'expired' && <p className="muted">{expiredText}</p>}
    </div>
  );
}
