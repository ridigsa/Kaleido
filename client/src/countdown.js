// A countdown for a short-lived QR, such as the one on the DoSM desk's screen.
import { useEffect, useState } from 'react';

/**
 * The QR as the server returned it, with the moment it runs out by this
 * device's clock. Counting from when it arrived means a device set to the
 * wrong time still shows the right number of seconds.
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
