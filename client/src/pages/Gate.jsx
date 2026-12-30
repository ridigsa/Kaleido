import { useEffect, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '../api.js';
import CameraScanner from '../components/CameraScanner.jsx';
import { TextField } from '../components/Field.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { ErrorState, TraceLine } from '../components/States.jsx';
import { formatTime, formatTimeRange } from '../format.js';
import { ROLE_LABELS } from '../roles.js';

const GATE_KEY = 'kaleido.gate';
// The same QR held in front of the camera after "Next person" is the same
// person, not a second scan.
const SAME_PASS_GRACE_MS = 4000;

// A short headline for each refusal; the server's message gives the detail
// ("Already checked in at 18:02 by OAT Gate").
export const REFUSAL_TITLES = {
  already_checked_in: 'Already checked in',
  pass_revoked: 'Pass cancelled',
  pass_superseded: 'Replaced by a newer pass',
  pass_expired: 'Slot has ended',
  check_in_not_open: 'Too early',
  pass_invalid: 'Not a Kaleido pass',
  not_your_event: 'Not your event',
  pass_not_found: 'No such pass',
  too_many_requests: 'Slow down',
};

const codeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{5}-?[0-9a-fA-F]{5}$/, 'A pass code is 10 letters and digits, like 3F9A2-7C41B'),
});

export default function Gate() {
  useDocumentTitle('Gate');
  const [gate, setGate] = useState(() => localStorage.getItem(GATE_KEY) ?? '');
  const [gateError, setGateError] = useState(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [result, setResult] = useState(null);
  const lastScan = useRef({ token: null, at: 0 });
  const codeInput = useRef(null);
  const scanHeading = useRef(null);

  const checkIn = useMutation({
    mutationFn: ({ token, code }) =>
      token
        ? api('/check-ins', { method: 'POST', body: { token, gate: gate.trim() } })
        : api('/check-ins/by-code', { method: 'POST', body: { code, gate: gate.trim() } }),
    onSuccess: (admission, { code }) => setResult({ admitted: true, admission, typed: Boolean(code) }),
    onError: (error, { code }) => setResult({ admitted: false, error, typed: Boolean(code) }),
  });

  function gateReady() {
    if (gate.trim()) return true;
    setGateError({ message: 'Name this gate first, like “OAT Gate”' });
    return false;
  }

  function changeGate(value) {
    setGate(value);
    setGateError(null);
    localStorage.setItem(GATE_KEY, value);
  }

  function onToken(token) {
    const now = Date.now();
    const repeat = token === lastScan.current.token && now - lastScan.current.at < SAME_PASS_GRACE_MS;
    lastScan.current = { token, at: now };
    if (repeat || result || checkIn.isPending || !gateReady()) return;
    checkIn.mutate({ token });
  }

  // Focus goes back to where the last pass came from. After a scan that is the
  // scanner, not the code box, which would open a phone's keyboard over the camera.
  function nextPerson() {
    lastScan.current.at = Date.now();
    (result?.typed ? codeInput : scanHeading).current?.focus();
    setResult(null);
    checkIn.reset();
  }

  return (
    <>
      <h1>Gate</h1>
      <section className="card form-stack" aria-label="Gate setup">
        <TextField
          label="Gate name"
          hint="Shown on each check-in, so a second scan says where the first one happened."
          value={gate}
          error={gateError}
          onChange={(e) => changeGate(e.target.value)}
          maxLength={80}
        />
      </section>

      {result && <ResultCard result={result} onNext={nextPerson} />}

      <section className="card form-stack" aria-labelledby="scan-heading">
        <h2 id="scan-heading" ref={scanHeading} tabIndex={-1}>
          Scan a pass
        </h2>
        {cameraOn ? (
          <>
            <CameraScanner paused={Boolean(result) || checkIn.isPending || !gate.trim()} onToken={onToken} />
            <div className="actions">
              <button type="button" onClick={() => setCameraOn(false)}>
                Stop camera
              </button>
            </div>
          </>
        ) : (
          <div className="actions">
            <button className="primary" type="button" onClick={() => gateReady() && setCameraOn(true)}>
              Start camera
            </button>
          </div>
        )}
        <CodeForm
          inputRef={codeInput}
          busy={checkIn.isPending}
          onCode={(code) => {
            if (!gateReady()) return false;
            setResult(null);
            checkIn.mutate({ code });
            return true;
          }}
        />
      </section>

      <PassLookup />
    </>
  );
}

function ResultCard({ result, onNext }) {
  const nextRef = useRef(null);
  useEffect(() => nextRef.current?.focus(), [result]);

  if (result.admitted) {
    const { holder, event, slot, checkIn } = result.admission;
    return (
      <section className="gate-result admitted" role="alert" aria-label="Admitted">
        <p className="gate-verdict">Admitted</p>
        <p className="gate-name">{holder.name}</p>
        <p>
          {ROLE_LABELS[holder.role] ?? holder.role} · {event.title}
        </p>
        <p className="small">
          {formatTimeRange(slot.startsAt, slot.endsAt)} · checked in at {formatTime(checkIn.at)} by {checkIn.gate}
        </p>
        <button ref={nextRef} type="button" className="gate-next" onClick={onNext}>
          Next person
        </button>
      </section>
    );
  }

  const { error } = result;
  const unreachable = error.status === 0 || error.status >= 500;
  const title = unreachable ? 'Could not check this pass' : (REFUSAL_TITLES[error.code] ?? 'Not admitted');
  return (
    <section className="gate-result refused" role="alert" aria-label={title}>
      <p className="gate-verdict">{title}</p>
      <p>{error.message}</p>
      {unreachable && <p className="small">Try again: a second try can never admit anyone twice.</p>}
      <TraceLine error={error} />
      <button ref={nextRef} type="button" className="gate-next" onClick={onNext}>
        Next person
      </button>
    </section>
  );
}

function CodeForm({ inputRef, busy, onCode }) {
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({ resolver: zodResolver(codeSchema), defaultValues: { code: '' } });
  const { ref: registerRef, ...codeField } = register('code');

  return (
    <form
      className="code-form"
      aria-label="Check in by code"
      onSubmit={handleSubmit(({ code }) => {
        if (onCode(code)) reset();
      })}
      noValidate
    >
      <TextField
        label="Or type the code under the QR"
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        placeholder="3F9A2-7C41B"
        error={errors.code}
        {...codeField}
        ref={(element) => {
          registerRef(element);
          inputRef.current = element;
        }}
      />
      <button className="primary" type="submit" disabled={busy}>
        Check in
      </button>
    </form>
  );
}

const revokeSchema = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) });

/** Find a pass by its code to see whose it is, cancel it, or give the holder a new one. */
function PassLookup() {
  const [found, setFound] = useState(null);
  const [notice, setNotice] = useState(null);
  const codeForm = useForm({ resolver: zodResolver(codeSchema), defaultValues: { code: '' } });
  const lookup = useMutation({
    mutationFn: (code) => api(`/passes/lookup?${new URLSearchParams({ code })}`),
    onSuccess: (data) => {
      setFound(data);
      setNotice(null);
    },
  });

  return (
    <section className="card form-stack" aria-labelledby="lookup-heading">
      <h2 id="lookup-heading">Look up a pass</h2>
      <p className="muted small">To see whose a pass is, cancel a lost one, or give someone a fresh QR.</p>
      <form
        className="code-form"
        aria-label="Look up a pass"
        onSubmit={codeForm.handleSubmit(({ code }) => lookup.mutate(code))}
        noValidate
      >
        <TextField
          label="Pass code"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          error={codeForm.formState.errors.code}
          {...codeForm.register('code')}
        />
        <button type="submit" disabled={lookup.isPending}>
          Look up
        </button>
      </form>
      {lookup.isError && <ErrorState error={lookup.error} />}
      {notice && (
        <p className="success" role="status">
          {notice}
        </p>
      )}
      {found && (
        <PassDetails
          key={`${found.pass.id}-${found.pass.status}`}
          found={found}
          onRevoked={(pass) => {
            setFound({ ...found, pass });
            setNotice('Pass cancelled. It will be refused at every gate.');
          }}
          onReissued={(pass) => {
            setFound(null);
            codeForm.reset();
            setNotice(
              `New pass issued (version ${pass.version}). The holder's My schedule shows the new QR and code now; the old ones no longer work.`,
            );
          }}
        />
      )}
    </section>
  );
}

function PassDetails({ found: { pass, checkedInToday }, onRevoked, onReissued }) {
  const [action, setAction] = useState(null);
  const revokeForm = useForm({ resolver: zodResolver(revokeSchema), defaultValues: { reason: '' } });
  const revoke = useMutation({
    mutationFn: ({ reason }) => api(`/passes/${pass.id}/revoke`, { method: 'POST', body: { reason } }),
    onSuccess: (data) => onRevoked(data.pass),
  });
  const reissue = useMutation({
    mutationFn: () => api(`/passes/${pass.id}/reissue`, { method: 'POST' }),
    onSuccess: (data) => onReissued(data.pass),
  });
  const active = pass.status === 'active';

  return (
    <div className="pass-details">
      <p>
        <strong>{pass.holder.name}</strong> · {ROLE_LABELS[pass.holder.role] ?? pass.holder.role}
      </p>
      <p className="small">
        {pass.event.title} · {formatTimeRange(pass.slot.startsAt, pass.slot.endsAt)}
      </p>
      <p className="small">
        Pass <code>{pass.code}</code> ·{' '}
        {active ? `active, version ${pass.version}` : `cancelled${pass.revokeReason ? `: ${pass.revokeReason}` : ''}`}
      </p>
      <p className="small">
        {checkedInToday
          ? `Checked in today at ${formatTime(checkedInToday.at)} by ${checkedInToday.gate}`
          : 'Not checked in today'}
      </p>

      {active && action === null && (
        <div className="actions">
          <button type="button" onClick={() => setAction('reissue')}>
            Issue a new QR
          </button>
          <button type="button" className="danger" onClick={() => setAction('revoke')}>
            Cancel this pass
          </button>
        </div>
      )}

      {action === 'reissue' && (
        <div className="confirm">
          <p>Give {pass.holder.name} a new QR and code? The ones they have now stop working at once.</p>
          <div className="actions">
            <button className="primary" type="button" disabled={reissue.isPending} onClick={() => reissue.mutate()}>
              Yes, issue a new one
            </button>
            <button type="button" onClick={() => setAction(null)}>
              Not now
            </button>
          </div>
          {reissue.isError && <ErrorState error={reissue.error} />}
        </div>
      )}

      {action === 'revoke' && (
        <form className="confirm form-stack" onSubmit={revokeForm.handleSubmit((form) => revoke.mutate(form))} noValidate>
          <p>Cancelling is final: this pass will be refused at every gate, and it can&apos;t be reissued.</p>
          <TextField label="Reason" error={revokeForm.formState.errors.reason} {...revokeForm.register('reason')} />
          <div className="actions">
            <button className="danger" type="submit" disabled={revoke.isPending}>
              Yes, cancel it
            </button>
            <button type="button" onClick={() => setAction(null)}>
              Keep it
            </button>
          </div>
          {revoke.isError && <ErrorState error={revoke.error} />}
        </form>
      )}
    </div>
  );
}
