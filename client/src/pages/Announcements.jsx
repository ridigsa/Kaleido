import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api.js';
import { AUDIENCES, BODY_MAX, STATUS_LABELS, TITLE_MAX, audienceLabel } from '../announcements.js';
import { AnnouncementStrip } from '../components/Announcements.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { Empty, ErrorState, QueryView } from '../components/States.jsx';
import { festDateTime, festDayKey, formatDay, formatTime } from '../format.js';

const DAY_MS = 86_400_000;
const when = (at) => `${formatDay(at)}, ${formatTime(at)}`;

/** The form's date and time fields for a moment, on the campus clock. */
const fieldsAt = (date) => ({ day: festDayKey(date), time: formatTime(date) });

/**
 * Admins: short notices for everyone or one group. A live one shows as a
 * strip at the top of the page each person lands on. Post one, change one
 * that hasn't started, or end one that is showing.
 */
export default function Announcements() {
  useDocumentTitle('Announcements');
  const list = useQuery({
    queryKey: ['announcements', 'all'],
    queryFn: () => api('/announcements/all'),
    refetchInterval: 60_000,
  });
  const [editing, setEditing] = useState(null);
  const all = list.data?.announcements ?? [];
  const count = (status) => all.filter((a) => a.status === status).length;

  return (
    <>
      <PageHeader
        title="Announcements"
        subtitle="Short notices for everyone, or for one group."
        stats={
          list.data && (
            <>
              <StatCard label="Showing now" value={count('showing')} icon="megaphone" />
              <StatCard label="Scheduled" value={count('scheduled')} icon="clock" />
              <StatCard label="Ended" value={count('ended')} icon="list" />
            </>
          )
        }
      />
      <div className="split-row">
        <Card
          title={editing ? 'Edit announcement' : 'New announcement'}
          subtitle={
            editing
              ? 'It hasn’t started yet, so all of it can be edited.'
              : 'It shows at the top of the landing page for the people you pick.'
          }
        >
          <AnnouncementForm key={editing?.id ?? 'new'} editing={editing} onDone={() => setEditing(null)} />
        </Card>
        <ShowingNow list={list} />
      </div>
      <Card title="All announcements" subtitle="The latest to start first. Only a scheduled one can be edited.">
        <QueryView
          query={list}
          loadingLabel="Loading announcements"
          isEmpty={(data) => data.announcements.length === 0}
          empty={
            <Empty title="No announcements yet.">
              <p>Post one and it shows at the top of the landing page for the people you pick.</p>
            </Empty>
          }
        >
          {(data) => (
            <AnnouncementTable announcements={data.announcements} onEdit={setEditing} editingId={editing?.id} />
          )}
        </QueryView>
      </Card>
    </>
  );
}

function AnnouncementForm({ editing, onDone }) {
  const queryClient = useQueryClient();
  const id = useId();
  const [form, setForm] = useState(() => {
    if (editing) {
      const starts = fieldsAt(new Date(editing.startsAt));
      const ends = fieldsAt(new Date(editing.endsAt));
      return {
        title: editing.title,
        body: editing.body,
        audience: editing.audience,
        startDay: starts.day,
        startTime: starts.time,
        endDay: ends.day,
        endTime: ends.time,
      };
    }
    // From now until the same time tomorrow.
    const now = new Date();
    const starts = fieldsAt(now);
    const ends = fieldsAt(new Date(now.getTime() + DAY_MS));
    return {
      title: '',
      body: '',
      audience: 'everyone',
      startDay: starts.day,
      startTime: starts.time,
      endDay: ends.day,
      endTime: ends.time,
    };
  });
  const [checked, setChecked] = useState(false);
  const set = (key) => (e) => setForm((current) => ({ ...current, [key]: e.target.value }));

  const save = useMutation({
    mutationFn: (body) =>
      editing
        ? api(`/announcements/${editing.id}`, { method: 'PATCH', body })
        : api('/announcements', { method: 'POST', body }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['announcements'] });
      if (editing) onDone();
      else {
        setForm((current) => ({ ...current, title: '', body: '' }));
        setChecked(false);
      }
    },
  });

  const startsAt = form.startDay && form.startTime ? festDateTime(form.startDay, form.startTime) : null;
  const endsAt = form.endDay && form.endTime ? festDateTime(form.endDay, form.endTime) : null;
  const problems = {
    title: form.title.trim() ? null : 'Give a title',
    body: form.body.trim() ? null : 'Give the text people will read',
    when:
      !startsAt || !endsAt
        ? 'Pick when it starts and ends'
        : Date.parse(endsAt) <= Date.parse(startsAt)
          ? 'End it after it starts'
          : Date.parse(endsAt) <= Date.now()
            ? 'Pick an end that is still to come'
            : null,
  };
  const show = (field) => (checked ? problems[field] : null);

  function submit(e) {
    e.preventDefault();
    setChecked(true);
    if (Object.values(problems).some(Boolean)) return;
    save.mutate({ title: form.title.trim(), body: form.body.trim(), audience: form.audience, startsAt, endsAt });
  }

  const ids = {
    title: `${id}-title`,
    body: `${id}-body`,
    startDay: `${id}-start-day`,
    startTime: `${id}-start-time`,
    endDay: `${id}-end-day`,
    endTime: `${id}-end-time`,
  };
  const saved = save.isSuccess && !editing ? save.data : null;

  return (
    <form
      className="announcement-form"
      onSubmit={submit}
      noValidate
      aria-label={editing ? 'Edit announcement' : 'New announcement'}
    >
      <div className="field">
        <label htmlFor={ids.title}>Title</label>
        <input
          id={ids.title}
          value={form.title}
          maxLength={TITLE_MAX}
          onChange={set('title')}
          aria-invalid={show('title') ? 'true' : undefined}
          aria-describedby={`${ids.title}-count`}
          autoFocus={Boolean(editing)}
        />
        <p className="hint counter" id={`${ids.title}-count`}>
          {form.title.length}/{TITLE_MAX}
        </p>
        {show('title') && <p className="field-error">{show('title')}</p>}
      </div>
      <div className="field">
        <label htmlFor={ids.body}>Text</label>
        <textarea
          id={ids.body}
          rows={3}
          value={form.body}
          maxLength={BODY_MAX}
          onChange={set('body')}
          aria-invalid={show('body') ? 'true' : undefined}
          aria-describedby={`${ids.body}-count`}
        />
        <p className="hint counter" id={`${ids.body}-count`}>
          {form.body.length}/{BODY_MAX}
        </p>
        {show('body') && <p className="field-error">{show('body')}</p>}
      </div>
      <fieldset className="account-fields">
        <legend>Who sees it</legend>
        <div className="chip-row">
          {AUDIENCES.map(([value, label]) => (
            <label key={value} className="radio-chip">
              <input
                type="radio"
                name={`${id}-audience`}
                value={value}
                checked={form.audience === value}
                onChange={set('audience')}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="announcement-times">
        <div className="field">
          <label htmlFor={ids.startDay}>Starts</label>
          <input id={ids.startDay} type="date" value={form.startDay} onChange={set('startDay')} />
        </div>
        <div className="field">
          <label htmlFor={ids.startTime}>
            <span className="visually-hidden">Start </span>Time
          </label>
          <input id={ids.startTime} type="time" value={form.startTime} onChange={set('startTime')} />
        </div>
        <div className="field">
          <label htmlFor={ids.endDay}>Ends</label>
          <input id={ids.endDay} type="date" value={form.endDay} onChange={set('endDay')} />
        </div>
        <div className="field">
          <label htmlFor={ids.endTime}>
            <span className="visually-hidden">End </span>Time
          </label>
          <input id={ids.endTime} type="time" value={form.endTime} onChange={set('endTime')} />
        </div>
      </div>
      {show('when') && <p className="field-error">{show('when')}</p>}
      <p className="hint">Times are campus time. A start that has passed shows it at once.</p>

      <figure className="announcement-preview">
        <figcaption className="small">
          Preview, as{' '}
          {audienceLabel[form.audience] === 'Everyone' ? 'everyone' : audienceLabel[form.audience].toLowerCase()} will
          see it
        </figcaption>
        <AnnouncementStrip
          title={form.title.trim() || 'Your title'}
          body={form.body.trim() || 'The text people will read.'}
        />
      </figure>

      <div className="actions">
        <button type="submit" className="primary" disabled={save.isPending}>
          {save.isPending ? 'Saving…' : editing ? 'Save changes' : 'Post'}
        </button>
        {editing && (
          <button type="button" onClick={onDone}>
            Keep it as it was
          </button>
        )}
      </div>
      {saved && (
        <p className="success" role="status">
          {saved.status === 'showing'
            ? `Posted “${saved.title}”. It is showing now until ${when(saved.endsAt)}.`
            : `Scheduled “${saved.title}” from ${when(saved.startsAt)}.`}
        </p>
      )}
      {save.isError && <ErrorState error={save.error} />}
    </form>
  );
}

function ShowingNow({ list }) {
  const queryClient = useQueryClient();
  const end = useMutation({
    mutationFn: (id) => api(`/announcements/${id}/end`, { method: 'POST' }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['announcements'] }),
  });
  return (
    <Card title="Showing now" subtitle="Live on people’s landing pages.">
      <QueryView query={list} loadingLabel="Loading announcements">
        {(data) => {
          const showing = data.announcements.filter((a) => a.status === 'showing');
          if (showing.length === 0) return <p className="muted small">Nothing is showing now.</p>;
          return (
            <ul className="showing-list">
              {showing.map((a) => (
                <li key={a.id}>
                  <div>
                    <strong>{a.title}</strong>
                    <div className="cell-sub">
                      {audienceLabel[a.audience]} · until {when(a.endsAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => end.mutate(a.id)}
                    disabled={end.isPending && end.variables === a.id}
                    aria-label={`End “${a.title}” now`}
                  >
                    End now
                  </button>
                </li>
              ))}
            </ul>
          );
        }}
      </QueryView>
      {end.isError && <ErrorState error={end.error} />}
    </Card>
  );
}

function AnnouncementTable({ announcements, onEdit, editingId }) {
  return (
    <div className="table-scroll">
      <table className="announcement-table">
        <thead>
          <tr>
            <th scope="col">Title</th>
            <th scope="col">Who sees it</th>
            <th scope="col">From</th>
            <th scope="col">Until</th>
            <th scope="col">Posted by</th>
            <th scope="col">Status</th>
            <th scope="col">
              <span className="visually-hidden">Edit</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {announcements.map((a) => (
            <tr key={a.id} className={a.status === 'ended' ? 'is-past' : undefined}>
              <th scope="row">
                {a.title}
                <div className="cell-sub">{a.body}</div>
              </th>
              <td>{audienceLabel[a.audience] ?? a.audience}</td>
              <td className="nowrap">{when(a.startsAt)}</td>
              <td className="nowrap">{when(a.endsAt)}</td>
              <td>{a.postedBy.name}</td>
              <td>
                <span className={a.status === 'showing' ? 'tag tag-strong' : 'tag'}>{STATUS_LABELS[a.status]}</span>
              </td>
              <td className="row-actions">
                {a.status === 'scheduled' && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => onEdit(a)}
                    aria-pressed={editingId === a.id}
                    aria-label={`Edit “${a.title}”`}
                  >
                    Edit
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
