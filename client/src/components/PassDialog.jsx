// A pass full screen: the QR as large as the phone allows, with its typed
// code for when the scan fails. Escape or Close returns to where it opened.
import { useEffect, useId, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { formatTimeRange } from '../format.js';

export function PassQr({ token, code, className = 'qr' }) {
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
      alt={`QR code for pass ${code}`}
    />
  );
}

export default function PassDialog({ registration: { event, slot, pass }, onClose }) {
  const titleId = useId();
  const closeRef = useRef(null);

  useEffect(() => {
    const opener = document.activeElement;
    closeRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [onClose]);

  return (
    <div className="dialog-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog card pass-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId}>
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
      </div>
    </div>
  );
}
