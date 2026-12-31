import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { api } from '../api.js';
import CameraScanner from '../components/CameraScanner.jsx';
import { TextField } from '../components/Field.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import PassLookup, { passCodeSchema } from '../components/PassLookup.jsx';
import { Empty, QueryView, TraceLine } from '../components/States.jsx';
import { formatTime, formatTimeRange } from '../format.js';
import { ROLE_LABELS } from '../roles.js';

// The same QR held in front of the camera after "Next person" is the same
// person, not a second scan.
const SAME_PASS_GRACE_MS = 4000;
const GATE_TODAY = ['gate', 'today'];
const number = new Intl.NumberFormat('en-IN');

// A short headline for each refusal; the server's message gives the detail
// ("Already checked in at 18:02").
export const REFUSAL_TITLES = {
  already_checked_in: 'Already checked in',
  pass_revoked: 'Pass withdrawn',
  pass_superseded: 'Replaced by a newer pass',
  pass_expired: 'Slot has ended',
  check_in_not_open: 'Too early',
  pass_invalid: 'Not a Kaleido pass',
  pass_not_found: 'No such pass',
  too_many_requests: 'Slow down',
};

/** The fest admins' gate: scan or type a pass, see the slots open now, look a pass up. */
export default function Gate() {
  useDocumentTitle('Gate check-in');
  const queryClient = useQueryClient();
  const [cameraOn, setCameraOn] = useState(false);
  const [result, setResult] = useState(null);
  const lastScan = useRef({ token: null, at: 0 });
  const codeInput = useRef(null);
  const scanHeading = useRef(null);

  const today = useQuery({ queryKey: GATE_TODAY, queryFn: () => api('/check-ins/today'), refetchInterval: 30_000 });

  const checkIn = useMutation({
    mutationFn: ({ token, code }) =>
      token
        ? api('/check-ins', { method: 'POST', body: { token } })
        : api('/check-ins/by-code', { method: 'POST', body: { code } }),
    onSuccess: (admission, { code }) => {
      setResult({ admitted: true, admission, typed: Boolean(code) });
      queryClient.invalidateQueries({ queryKey: GATE_TODAY });
    },
    onError: (error, { code }) => setResult({ admitted: false, error, typed: Boolean(code) }),
  });

  function onToken(token) {
    const now = Date.now();
    const repeat = token === lastScan.current.token && now - lastScan.current.at < SAME_PASS_GRACE_MS;
    lastScan.current = { token, at: now };
    if (repeat || result || checkIn.isPending) return;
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

  const figure = (value) => (value === undefined ? '–' : number.format(value));

  return (
    <>
      <PageHeader
        title="Gate check-in"
        stats={
          <>
            <StatCard label="Checked in today" value={figure(today.data?.checkedInToday)} icon="users" />
            <StatCard label="Slots open" value={figure(today.data?.openSlotCount)} icon="clock" />
            <StatCard
              label="Still to come"
              value={figure(today.data?.stillToCome)}
              icon="ticket"
              hint="Pass holders not in yet"
            />
          </>
        }
      />

      {result && <ResultCard result={result} onNext={nextPerson} />}

      <div className="split-row">
        <section className="card" aria-labelledby="scan-heading">
          <div className="card-head">
            <div>
              <h2 id="scan-heading" className="card-title" ref={scanHeading} tabIndex={-1}>
                Scan a pass
              </h2>
              <p className="card-sub">Point the camera at the QR on their phone, or type the code under it.</p>
            </div>
          </div>
          <div className="form-stack">
            {cameraOn ? (
              <>
                <CameraScanner paused={Boolean(result) || checkIn.isPending} onToken={onToken} />
                <div className="actions">
                  <button type="button" onClick={() => setCameraOn(false)}>
                    Stop camera
                  </button>
                </div>
              </>
            ) : (
              <div className="actions">
                <button className="primary" type="button" onClick={() => setCameraOn(true)}>
                  Start camera
                </button>
              </div>
            )}
            <CodeForm
              inputRef={codeInput}
              busy={checkIn.isPending}
              onCode={(code) => {
                setResult(null);
                checkIn.mutate({ code });
              }}
            />
          </div>
        </section>

        <OpenNow query={today} />
      </div>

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
          {formatTimeRange(slot.startsAt, slot.endsAt)} · checked in at {formatTime(checkIn.at)}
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
  } = useForm({ resolver: zodResolver(passCodeSchema), defaultValues: { code: '' } });
  const { ref: registerRef, ...codeField } = register('code');

  return (
    <form
      className="code-form"
      aria-label="Check in by code"
      onSubmit={handleSubmit(({ code }) => {
        onCode(code);
        reset();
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

/** The slots taking check-ins now, each with how many of its pass holders are in. */
function OpenNow({ query }) {
  return (
    <Card title="Open now" subtitle="Check-in opens 3 hours before a slot starts and closes when it ends.">
      <QueryView
        query={query}
        loadingLabel="Loading open slots"
        isEmpty={(data) => data.openSlots.length === 0}
        empty={<Empty title="No slots open right now" />}
      >
        {(data) => (
          <>
            <ul className="slot-meters" aria-label="Slots open now">
              {data.openSlots.map((slot) => (
                <OpenSlot key={slot.id} slot={slot} />
              ))}
            </ul>
            {data.openSlotCount > data.openSlots.length && (
              <p className="muted small">
                The first {number.format(data.openSlots.length)} of {number.format(data.openSlotCount)} open slots.
              </p>
            )}
          </>
        )}
      </QueryView>
    </Card>
  );
}

function OpenSlot({ slot }) {
  const share = slot.withPass > 0 ? `${Math.min(slot.checkedIn / slot.withPass, 1) * 100}%` : '0%';
  const noPass = slot.registered - slot.withPass;
  return (
    <li className="slot-meter">
      <p className="slot-meter-head">
        <strong>{slot.event.title}</strong>
        <span className="small">
          {number.format(slot.checkedIn)} of {number.format(slot.withPass)} checked in
        </span>
      </p>
      <p className="muted small">
        {formatTime(slot.startsAt)}–{formatTime(slot.endsAt)} · {slot.venue.name}
      </p>
      <div className="hour-bar meter-track" aria-hidden="true">
        {slot.checkedIn > 0 && <span className="segment segment-pass" style={{ width: share }} />}
      </div>
      {noPass > 0 && <p className="muted small">{number.format(noPass)} registered with no pass needed</p>}
    </li>
  );
}
