// A pass full screen: the QR as large as the phone allows, with its typed
// code for when the scan fails. Escape or Close returns to where it opened.
import { useEffect, useId, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { formatTimeRange } from '../format.js';
import Dialog from './Dialog.jsx';

export function PassQr({ token, code, className = 'qr', alt = `QR code for pass ${code}` }) {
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

  if (!svg) return <div className={className} aria-hidden="true" />;
  return (
    <img
      className={className}
      src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`}
      alt={alt}
    />
  );
}

export default function PassDialog({ registration: { event, slot, pass }, onClose }) {
  const titleId = useId();
  const closeRef = useRef(null);

  return (
    <Dialog titleId={titleId} onClose={onClose} initialFocus={closeRef} className="pass-dialog">
      <h2 id={titleId} className="card-title">
        {event.title}
      </h2>
      <p className="muted">
        {formatTimeRange(slot.startsAt, slot.endsAt)} · {slot.venue.name}
      </p>
      <PassQr token={pass.token} code={pass.code} className="qr qr-large" />
      <p className="pass-code">
        <span className="muted small">Pass code</span> <code>{pass.code}</code>
      </p>
      <p className="muted small">Show this at the gate. If the scan fails, staff can type the code.</p>
      <button ref={closeRef} type="button" className="primary" onClick={onClose}>
        Close
      </button>
    </Dialog>
  );
}
