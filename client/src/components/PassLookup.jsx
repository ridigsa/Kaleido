import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '../api.js';
import { formatTime, formatTimeRange } from '../format.js';
import { ROLE_LABELS } from '../roles.js';
import { TextField } from './Field.jsx';
import { Card } from './Page.jsx';
import { ErrorState } from './States.jsx';

export const passCodeSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[0-9a-fA-F]{5}-?[0-9a-fA-F]{5}$/, 'A pass code is 10 letters and digits, like 3F9A2-7C41B'),
});

/**
 * The fest admins see a holder's full name; an event's organisers see only
 * their first name and student ID (guests have none).
 */
export function HolderLine({ holder }) {
  if (holder.name) {
    return (
      <>
        <strong>{holder.name}</strong> · {ROLE_LABELS[holder.role] ?? holder.role}
      </>
    );
  }
  return (
    <>
      <strong>{holder.firstName}</strong> · {holder.studentId ?? 'Guest'}
    </>
  );
}

/** Find a pass by its code to see whose it is, or give the holder a fresh QR. There is no cancelling. */
export default function PassLookup() {
  const [found, setFound] = useState(null);
  const [notice, setNotice] = useState(null);
  const codeForm = useForm({ resolver: zodResolver(passCodeSchema), defaultValues: { code: '' } });
  const lookup = useMutation({
    mutationFn: (code) => api(`/passes/lookup?${new URLSearchParams({ code })}`),
    onSuccess: (data) => {
      setFound(data);
      setNotice(null);
    },
  });

  return (
    <Card title="Look up a pass" subtitle="To see whose a pass is, or give someone a fresh QR if theirs is lost.">
      <div className="form-stack">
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
            key={found.pass.id}
            found={found}
            onReissued={(pass) => {
              setFound(null);
              codeForm.reset();
              setNotice(
                `New pass issued (version ${pass.version}). The holder's My passes shows the new QR and code now; the old ones no longer work.`,
              );
            }}
          />
        )}
      </div>
    </Card>
  );
}

function PassDetails({ found: { pass, checkedInToday }, onReissued }) {
  const [confirming, setConfirming] = useState(false);
  const reissue = useMutation({
    mutationFn: () => api(`/passes/${pass.id}/reissue`, { method: 'POST' }),
    onSuccess: (data) => onReissued(data.pass),
  });
  const active = pass.status === 'active';
  const who = pass.holder.name ?? pass.holder.firstName;

  return (
    <div className="pass-details">
      <p>
        <HolderLine holder={pass.holder} />
      </p>
      <p className="small">
        {pass.event.title} · {formatTimeRange(pass.slot.startsAt, pass.slot.endsAt)}
      </p>
      <p className="small">
        Pass <code>{pass.code}</code> · {active ? `version ${pass.version}` : 'withdrawn'}
      </p>
      <p className="small">
        {checkedInToday ? `Checked in today at ${formatTime(checkedInToday.at)}` : 'Not checked in today'}
      </p>

      {active && !confirming && (
        <div className="actions">
          <button type="button" onClick={() => setConfirming(true)}>
            Issue a new QR
          </button>
        </div>
      )}

      {confirming && (
        <div className="confirm">
          <p>Give {who} a new QR and code? The ones they have now stop working at once.</p>
          <div className="actions">
            <button className="primary" type="button" disabled={reissue.isPending} onClick={() => reissue.mutate()}>
              Yes, issue a new one
            </button>
            <button type="button" onClick={() => setConfirming(false)}>
              Not now
            </button>
          </div>
          {reissue.isError && <ErrorState error={reissue.error} />}
        </div>
      )}
    </div>
  );
}
