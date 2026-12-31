import { useId, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { TextField } from '../components/Field.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import Poster, { POSTER_TYPES, posterProblem } from '../components/Poster.jsx';
import { Empty, ErrorState, QueryView } from '../components/States.jsx';
import { festDayStart, formatDay, formatRupees } from '../format.js';

export const STALL_KINDS = [
  ['food', 'Food'],
  ['drinks', 'Drinks'],
  ['merch', 'Merch'],
  ['games', 'Games'],
  ['other', 'Other'],
];
const MAX_RUPEES = 5000;

/** "Food court, stall 14", or null when neither is set. */
export function stallPlace({ area, stallNumber }) {
  if (area && stallNumber) return `${area}, stall ${stallNumber}`;
  if (stallNumber) return `Stall ${stallNumber}`;
  return area ?? null;
}

/** "10:00–22:00", "Closed" or "Not set". */
export function hoursText(hours) {
  if (!hours) return 'Not set';
  if (hours.closed) return 'Closed';
  return `${hours.opensAt}–${hours.closesAt}`;
}

export default function StallProfile() {
  useDocumentTitle('Stall profile');
  const stall = useQuery({ queryKey: ['stall'], queryFn: () => api('/stall') });
  const data = stall.data;
  const available = data?.items.filter((item) => item.available).length ?? 0;

  return (
    <>
      <PageHeader
        title="Stall profile"
        subtitle="What your stall sells, where it is and when it is open."
        stats={
          data && (
            <>
              <StatCard
                label="Items listed"
                value={data.items.length}
                icon="list"
                hint={data.items.length > 0 ? `${available} available` : undefined}
              />
              <StatCard label="Open today" value={hoursText(data.today.hours)} icon="clock" />
              <StatCard label="Location" value={stallPlace(data.stall) ?? 'Not set'} icon="pin" />
            </>
          )
        }
      />
      <QueryView query={stall} loadingLabel="Loading your stall">
        {(page) => (
          <>
            <div className="split-row">
              <DetailsCard stall={page.stall} />
              <HoursCard days={page.days} today={page.today.day} />
            </div>
            <div className="split-row">
              <PriceList items={page.items} />
              <AccountCard />
            </div>
          </>
        )}
      </QueryView>
    </>
  );
}

const detailsSchema = z.object({
  name: z.string().trim().min(1, 'Give the stall a name').max(60, 'Keep the name to 60 characters'),
  kind: z.enum(STALL_KINDS.map(([kind]) => kind)),
  area: z.string().trim().max(60, 'Keep the area to 60 characters'),
  stallNumber: z.string().trim().max(10, 'Keep the stall number to 10 characters'),
  description: z.string().trim().max(300, 'Keep the description to 300 characters'),
});

function DetailsCard({ stall }) {
  const queryClient = useQueryClient();
  const { updateUser } = useAuth();
  const {
    register,
    handleSubmit,
    formState: { errors, isDirty },
    reset,
  } = useForm({
    resolver: zodResolver(detailsSchema),
    defaultValues: {
      name: stall.name ?? '',
      kind: stall.kind,
      area: stall.area ?? '',
      stallNumber: stall.stallNumber ?? '',
      description: stall.description ?? '',
    },
  });
  const save = useMutation({
    mutationFn: (body) => api('/stall', { method: 'PUT', body }),
    onSuccess: (page) => {
      queryClient.setQueryData(['stall'], page);
      updateUser({ orgName: page.stall.name });
      reset({
        name: page.stall.name,
        kind: page.stall.kind,
        area: page.stall.area ?? '',
        stallNumber: page.stall.stallNumber ?? '',
        description: page.stall.description ?? '',
      });
    },
  });

  return (
    <Card title="Stall details" subtitle="What buyers see in the list of stalls.">
      <form className="stall-form" onSubmit={handleSubmit((values) => save.mutate(values))} noValidate>
        <div className="stall-fields">
          <TextField label="Stall name" maxLength={60} error={errors.name} {...register('name')} />
          <TextField label="Kind" as="select" error={errors.kind} {...register('kind')}>
            {STALL_KINDS.map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </TextField>
          <TextField label="Area" placeholder="Food court" maxLength={60} error={errors.area} {...register('area')} />
          <TextField
            label="Stall number"
            placeholder="14"
            maxLength={10}
            error={errors.stallNumber}
            {...register('stallNumber')}
          />
        </div>
        <TextField
          label="Description"
          as="textarea"
          rows={3}
          maxLength={300}
          hint="A line or two on what you sell. Up to 300 characters."
          error={errors.description}
          {...register('description')}
        />
        <div className="actions">
          <button type="submit" className="primary" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save details'}
          </button>
          {save.isSuccess && !isDirty && (
            <p className="muted small" role="status">
              Saved.
            </p>
          )}
        </div>
        {save.isError && <ErrorState error={save.error} />}
      </form>
      <LogoUpload stall={stall} />
    </Card>
  );
}

function LogoUpload({ stall }) {
  const id = useId();
  const queryClient = useQueryClient();
  const [problem, setProblem] = useState(null);
  const upload = useMutation({
    mutationFn: (file) => api('/stall/logo', { method: 'PUT', file }),
    onSuccess: (page) => queryClient.setQueryData(['stall'], page),
  });

  function choose(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const issue = posterProblem(file);
    setProblem(issue);
    if (!issue) upload.mutate(file);
  }

  return (
    <div className="stall-logo">
      <Poster
        url={stall.logoUrl}
        title={stall.name ?? 'Stall'}
        size="square"
        alt={`Picture of ${stall.name ?? 'your stall'}`}
      />
      <div className="field">
        <label htmlFor={id}>{stall.logoUrl ? 'Replace the photo or logo' : 'Add a photo or logo (optional)'}</label>
        <p id={`${id}-hint`} className="hint">
          JPEG, PNG or WebP, up to 1 MB. A square picture fits best.
        </p>
        <input
          id={id}
          type="file"
          accept={POSTER_TYPES.join(',')}
          aria-describedby={`${id}-hint`}
          disabled={upload.isPending}
          onChange={choose}
        />
        {upload.isPending && (
          <p className="muted small" role="status">
            Uploading…
          </p>
        )}
        {problem && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
        {upload.isError && <ErrorState error={upload.error} />}
      </div>
    </div>
  );
}

const draftFrom = (hours) =>
  hours?.closed
    ? { closed: true, opensAt: '', closesAt: '' }
    : { closed: false, opensAt: hours?.opensAt ?? '', closesAt: hours?.closesAt ?? '' };

/** Why a day's hours can't be saved, or null. A day with nothing filled in is left unset. */
function dayProblem({ closed, opensAt, closesAt }) {
  if (closed || (!opensAt && !closesAt)) return null;
  if (!opensAt || !closesAt) return 'Give both times, or mark the day closed.';
  if (opensAt === closesAt) return 'Opening and closing times are the same.';
  return null;
}

function HoursCard({ days, today }) {
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState(() => Object.fromEntries(days.map(({ day, hours }) => [day, draftFrom(hours)])));
  const [checked, setChecked] = useState(false);
  const [nothing, setNothing] = useState(false);
  const save = useMutation({
    mutationFn: (hours) => api('/stall/hours', { method: 'PUT', body: { hours } }),
    onSuccess: (page) => {
      queryClient.setQueryData(['stall'], page);
      setChecked(false);
    },
  });

  if (days.length === 0) {
    return (
      <Card title="Opening hours">
        <Empty title="No fest days yet">
          <p>Fest days show here once events are scheduled. Then set your hours for each one.</p>
        </Empty>
      </Card>
    );
  }

  const change = (day, patch) => {
    save.reset();
    setNothing(false);
    setDrafts((current) => ({ ...current, [day]: { ...current[day], ...patch } }));
  };

  function submit(e) {
    e.preventDefault();
    setChecked(true);
    if (days.some(({ day }) => dayProblem(drafts[day]))) return;
    const hours = days
      .map(({ day }) => ({ day, ...drafts[day] }))
      .filter((draft) => draft.closed || (draft.opensAt && draft.closesAt))
      .map(({ day, closed, opensAt, closesAt }) =>
        closed ? { day, closed, opensAt: null, closesAt: null } : { day, closed, opensAt, closesAt },
      );
    if (hours.length === 0) {
      setNothing(true);
      return;
    }
    save.mutate(hours);
  }

  return (
    <Card title="Opening hours" subtitle="For each fest day, campus time. Leave a day blank if you don't know yet.">
      <form onSubmit={submit} noValidate aria-label="Opening hours">
        <ul className="hours-list">
          {days.map(({ day }) => (
            <DayRow
              key={day}
              day={day}
              isToday={day === today}
              draft={drafts[day]}
              problem={checked ? dayProblem(drafts[day]) : null}
              onChange={(patch) => change(day, patch)}
            />
          ))}
        </ul>
        <div className="actions">
          <button type="submit" className="primary" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save hours'}
          </button>
          {save.isSuccess && (
            <p className="muted small" role="status">
              Hours saved.
            </p>
          )}
        </div>
        {nothing && (
          <p className="field-error" role="alert">
            Set the hours for at least one day, or mark it closed.
          </p>
        )}
        {save.isError && <ErrorState error={save.error} />}
      </form>
    </Card>
  );
}

function DayRow({ day, isToday, draft, problem, onChange }) {
  const id = useId();
  const label = formatDay(festDayStart(day));
  const pastMidnight = !draft.closed && draft.opensAt && draft.closesAt && draft.closesAt < draft.opensAt;
  return (
    <li className="hours-day">
      <fieldset aria-describedby={problem ? `${id}-error` : undefined}>
        <legend>
          {label}
          {isToday && <span className="tag tag-quiet">Today</span>}
        </legend>
        <div className="hours-fields">
          <div className="field">
            <label htmlFor={`${id}-opens`}>Opens</label>
            <input
              id={`${id}-opens`}
              type="time"
              value={draft.opensAt}
              disabled={draft.closed}
              aria-invalid={problem ? true : undefined}
              onChange={(e) => onChange({ opensAt: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`${id}-closes`}>Closes</label>
            <input
              id={`${id}-closes`}
              type="time"
              value={draft.closesAt}
              disabled={draft.closed}
              aria-invalid={problem ? true : undefined}
              onChange={(e) => onChange({ closesAt: e.target.value })}
            />
          </div>
          <div className="check-field">
            <input
              id={`${id}-closed`}
              type="checkbox"
              checked={draft.closed}
              onChange={(e) => onChange({ closed: e.target.checked })}
            />
            <label htmlFor={`${id}-closed`}>Closed</label>
          </div>
        </div>
        {pastMidnight && <p className="hint">Closes after midnight, early on the next day.</p>}
        {problem && (
          <p id={`${id}-error`} className="field-error">
            {problem}
          </p>
        )}
      </fieldset>
    </li>
  );
}

/** A whole number of rupees from ₹1 to ₹5,000, as paise; or the reason it isn't one. */
function readPrice(text) {
  const value = text.trim();
  if (!/^\d+$/.test(value)) return { problem: 'Enter a whole number of rupees' };
  const rupees = Number(value);
  if (rupees < 1 || rupees > MAX_RUPEES) return { problem: `A price is ₹1 to ₹${MAX_RUPEES.toLocaleString('en-IN')}` };
  return { paise: rupees * 100 };
}

function useStallChange(request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['stall'] }),
  });
}

function PriceList({ items }) {
  const [open, setOpen] = useState(null); // { id, mode: 'edit' | 'remove' }
  const toggle = useStallChange(({ id, available }) =>
    api(`/stall/items/${id}`, { method: 'PATCH', body: { available } }),
  );

  return (
    <Card title="Price list" subtitle="What you sell and for how much. Buyers see the items marked available.">
      {items.length === 0 ? (
        <Empty title="No items yet">
          <p>Add what you sell so buyers know the prices.</p>
        </Empty>
      ) : (
        <div className="table-scroll">
          <table className="price-table">
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col" className="num">
                  Price
                </th>
                <th scope="col">Available</th>
                <th scope="col">
                  <span className="visually-hidden">Changes</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) =>
                open?.id === item.id && open.mode === 'edit' ? (
                  <EditRow key={item.id} item={item} onDone={() => setOpen(null)} />
                ) : (
                  <ItemRow
                    key={item.id}
                    item={item}
                    removing={open?.id === item.id && open.mode === 'remove'}
                    busy={toggle.isPending && toggle.variables?.id === item.id}
                    onToggle={(available) => toggle.mutate({ id: item.id, available })}
                    onEdit={() => setOpen({ id: item.id, mode: 'edit' })}
                    onRemove={() => setOpen({ id: item.id, mode: 'remove' })}
                    onCancel={() => setOpen(null)}
                  />
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      {toggle.isError && <ErrorState error={toggle.error} />}
      <AddItemForm />
    </Card>
  );
}

function ItemRow({ item, removing, busy, onToggle, onEdit, onRemove, onCancel }) {
  const remove = useStallChange(() => api(`/stall/items/${item.id}`, { method: 'DELETE' }));
  return (
    <>
      <tr className={item.available ? undefined : 'is-unavailable'}>
        <td>{item.name}</td>
        <td className="num">{formatRupees(item.pricePaise)}</td>
        <td>
          <input
            type="checkbox"
            className="item-switch"
            checked={item.available}
            disabled={busy}
            aria-label={`${item.name} available`}
            onChange={(e) => onToggle(e.target.checked)}
          />
        </td>
        <td className="row-actions">
          <button type="button" aria-label={`Edit ${item.name}`} onClick={onEdit}>
            Edit
          </button>
          <button type="button" className="danger" aria-label={`Remove ${item.name}`} onClick={onRemove}>
            Remove
          </button>
        </td>
      </tr>
      {removing && (
        <tr className="is-open">
          <td colSpan={4}>
            <div className="confirm" role="group" aria-label={`Remove ${item.name}`}>
              <p>Remove {item.name} from your price list?</p>
              <div className="actions">
                <button type="button" className="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
                  {remove.isPending ? 'Removing…' : 'Yes, remove it'}
                </button>
                <button type="button" onClick={onCancel}>
                  Not now
                </button>
              </div>
              {remove.isError && <ErrorState error={remove.error} />}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

function EditRow({ item, onDone }) {
  const id = useId();
  const [name, setName] = useState(item.name);
  const [rupees, setRupees] = useState(String(item.pricePaise / 100));
  const [checked, setChecked] = useState(false);
  const save = useStallChange((change) => api(`/stall/items/${item.id}`, { method: 'PATCH', body: change }));
  const price = readPrice(rupees);
  const problem = !name.trim() ? 'Give the item a name' : price.problem;

  function submit() {
    setChecked(true);
    if (problem) return;
    save.mutate({ name: name.trim(), pricePaise: price.paise }, { onSuccess: onDone });
  }

  return (
    <tr className="is-open">
      <td colSpan={4}>
        <div className="item-edit" role="group" aria-label={`Change ${item.name}`}>
          <div className="field">
            <label htmlFor={`${id}-name`}>Item</label>
            <input id={`${id}-name`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-price`}>Price in rupees</label>
            <span className="rupee-box">
              <span aria-hidden="true">₹</span>
              <input
                id={`${id}-price`}
                inputMode="numeric"
                value={rupees}
                onChange={(e) => setRupees(e.target.value)}
              />
            </span>
          </div>
          <div className="actions">
            <button type="button" className="primary" disabled={save.isPending} onClick={submit}>
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
            <button type="button" onClick={onDone}>
              Cancel
            </button>
          </div>
        </div>
        {checked && problem && <p className="field-error">{problem}</p>}
        {save.isError && <ErrorState error={save.error} />}
      </td>
    </tr>
  );
}

function AddItemForm() {
  const ids = { name: useId(), price: useId() };
  const [name, setName] = useState('');
  const [rupees, setRupees] = useState('');
  const [checked, setChecked] = useState(false);
  const add = useStallChange((item) => api('/stall/items', { method: 'POST', body: item }));
  const price = readPrice(rupees);
  const problems = { name: name.trim() ? null : 'Give the item a name', price: price.problem ?? null };
  const show = (field) => (checked ? problems[field] : null);

  function submit(e) {
    e.preventDefault();
    setChecked(true);
    if (problems.name || problems.price) return;
    add.mutate(
      { name: name.trim(), pricePaise: price.paise },
      {
        onSuccess: () => {
          setName('');
          setRupees('');
          setChecked(false);
        },
      },
    );
  }

  return (
    <form className="item-form" onSubmit={submit} noValidate aria-label="Add an item">
      <h3 className="card-title small-title">Add an item</h3>
      <div className="item-fields">
        <div className="field">
          <label htmlFor={ids.name}>Item</label>
          <input
            id={ids.name}
            value={name}
            maxLength={60}
            placeholder="Masala chai"
            aria-invalid={show('name') ? true : undefined}
            onChange={(e) => setName(e.target.value)}
          />
          {show('name') && <p className="field-error">{show('name')}</p>}
        </div>
        <div className="field">
          <label htmlFor={ids.price}>Price in rupees</label>
          <span className="rupee-box">
            <span aria-hidden="true">₹</span>
            <input
              id={ids.price}
              inputMode="numeric"
              value={rupees}
              aria-invalid={show('price') ? true : undefined}
              onChange={(e) => setRupees(e.target.value)}
            />
          </span>
          {show('price') && <p className="field-error">{show('price')}</p>}
        </div>
        <button type="submit" className="primary" disabled={add.isPending}>
          {add.isPending ? 'Adding…' : 'Add item'}
        </button>
      </div>
      {add.isSuccess && (
        <p className="success" role="status">
          Added {add.data.name}.
        </p>
      )}
      {add.isError && <ErrorState error={add.error} />}
    </form>
  );
}

function AccountCard() {
  const { user, logout } = useAuth();
  return (
    <Card title="Account">
      <dl className="detail-list single">
        <div>
          <dt>Owner</dt>
          <dd>{user.fullName}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>{user.email}</dd>
        </div>
      </dl>
      <div className="actions account-actions">
        <Link to="/account/password">Change password</Link>
        <button type="button" onClick={logout}>
          Log out
        </button>
      </div>
    </Card>
  );
}
