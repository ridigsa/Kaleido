import { Fragment, useId, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import Icon from '../components/Icon.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { formatDay, formatRupees, formatTime } from '../format.js';
import { roleLabel } from '../roles.js';

export const AUDIT_GROUPS = [
  ['signin', 'Sign-ins'],
  ['accounts', 'Accounts'],
  ['money', 'Money'],
  ['events', 'Events'],
  ['rooms', 'Rooms'],
  ['coupons', 'Coupons'],
  ['stalls', 'Stalls'],
];
const groupLabel = { ...Object.fromEntries(AUDIT_GROUPS), other: 'Other' };
const number = new Intl.NumberFormat('en-IN');
const chipGroups = Object.fromEntries(AUDIT_GROUPS);

const SIGN_IN_FAILURES = {
  unknown_email: 'no such account',
  bad_password: 'wrong password',
  inactive: 'account switched off',
};

/** What an audit row records, in plain words. Unknown actions show their code. */
export function describeAction({ action, details = {}, subject, room }) {
  const event = subject ?? 'an event';
  const place = room ?? 'a room';
  const roomName = subject ?? 'a room';
  const coupon = subject ?? 'a coupon';
  const item = subject ?? 'an item';
  const money = (paise) => formatRupees(paise ?? 0, { zero: '₹0' });
  switch (action) {
    case 'auth.login':
      return 'Signed in';
    case 'auth.login_failed':
      return `Failed to sign in: ${SIGN_IN_FAILURES[details.reason] ?? 'refused'}`;
    case 'auth.logout_all':
      return 'Signed out everywhere';
    case 'auth.password_change':
      return details.wasRequired ? 'Set their own password at first sign-in' : 'Changed their password';
    case 'auth.password_change_failed':
      return 'Gave the wrong current password when changing it';
    case 'wallet.topup':
      return `Topped up ${money(details.amountPaise)}`;
    case 'event.fee_paid':
      return `Paid ${money(details.feePaise)} to register for ${event}`;
    case 'event.create':
      return `Asked to hold ${event}`;
    case 'event.approve':
      return `Approved ${event}`;
    case 'event.reject':
      return `Turned down ${event}`;
    case 'event.update':
      return `Changed ${event}`;
    case 'event.poster':
      return `Changed the poster of ${event}`;
    case 'event.slot_add':
      return `Added a slot to ${event}`;
    case 'event.slot_update':
      return `Changed a slot of ${event}`;
    case 'event.slot_move':
      return `Moved a slot of ${event} to another booking`;
    case 'event.slot_remove':
      return `Removed a slot of ${event}`;
    case 'pass.reissue':
      return `Issued a new QR for a pass to ${event}`;
    case 'checkin.accept':
      return `Checked someone in to ${event}`;
    case 'checkin.reject':
      return 'Turned a pass away at the gate';
    case 'booking.request':
      return `Asked to book ${place} for ${event}`;
    case 'booking.approve':
      return `Approved the booking of ${place} for ${event}`;
    case 'booking.approve_conflict':
      return `Could not approve the booking of ${place}: it clashes with another`;
    case 'booking.reject':
      return `Turned down the booking of ${place} for ${event}`;
    case 'booking.cancel':
      return `Cancelled the booking of ${place} for ${event}`;
    case 'room.create':
      return subject ? `Added the room ${subject}` : 'Added a room';
    case 'room.update':
      if (details.isActive === false) return `Switched off ${roomName}`;
      if (details.isActive === true) return `Switched on ${roomName}`;
      return subject ? `Changed the room ${subject}` : 'Changed a room';
    case 'coupon.offer_create':
      return `Created the coupon offer ${coupon}`;
    case 'coupon.offer_open':
      return `Opened ${coupon} for orders`;
    case 'coupon.offer_close':
      return `Closed ${coupon} to orders`;
    case 'coupon.order':
      return `Ordered ${coupon} for ${money(details.valuePaise)}`;
    case 'coupon.collect':
      return `Collected ${coupon} at the DoSM desk`;
    case 'coupon.collect_rejected':
      return 'Could not collect a coupon at the DoSM desk';
    case 'stall.update':
      return 'Changed their stall details';
    case 'stall.hours':
      return "Changed their stall's hours";
    case 'stall.logo':
      return 'Changed their stall logo';
    case 'stall.item_add':
      return `Added ${item} to their menu`;
    case 'stall.item_change':
      return `Changed ${item} on their menu`;
    case 'stall.item_remove':
      return `Took ${item} off their menu`;
    default:
      return action;
  }
}

/** "amountPaise" → "Amount", "gatewayRef" → "Gateway ref". */
function detailLabel(key) {
  const words = key
    .replace(/Paise$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function detailValue(key, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (key.endsWith('Paise') && typeof value === 'number') return formatRupees(value, { zero: '₹0' });
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return `${formatDay(value)}, ${formatTime(value)}`;
  }
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function toQuery({ group, search, day }, before) {
  const query = new URLSearchParams();
  if (group) query.set('group', group);
  if (search) query.set('q', search);
  if (day) query.set('day', day);
  if (before) query.set('before', String(before));
  return query.toString();
}

/**
 * Admins: who did what, newest first, 50 at a time; narrowed by kind of
 * action, by person and by day. Below, today's actions by kind and the
 * latest failed sign-ins.
 */
export default function AuditLog() {
  useDocumentTitle('Audit log');
  const [group, setGroup] = useState('');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [day, setDay] = useState('');
  const ids = { search: useId(), day: useId() };
  const filters = { group, search, day };

  const today = useQuery({
    queryKey: ['audit', 'today'],
    queryFn: () => api('/admin/audit/today'),
    refetchInterval: 60_000,
  });
  const log = useInfiniteQuery({
    queryKey: ['audit', 'log', filters],
    queryFn: ({ pageParam }) => api(`/admin/audit?${toQuery(filters, pageParam)}`),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });
  const narrowed = Boolean(group || search || day);
  const showAll = () => {
    setGroup('');
    setText('');
    setSearch('');
    setDay('');
  };

  return (
    <>
      <PageHeader
        title="Audit log"
        subtitle="Every change anyone made, in order. Nothing here can be edited or deleted."
        stats={
          today.data && (
            <>
              <StatCard label="Actions today" value={number.format(today.data.actions)} icon="activity" />
              <StatCard label="People today" value={number.format(today.data.people)} icon="users" />
              <StatCard label="Failed sign-ins today" value={number.format(today.data.failedSignIns)} icon="flag" />
            </>
          )
        }
      />

      <div className="filter-bar audit-filters">
        <div className="chip-row" role="group" aria-label="Kind of action">
          {[['', 'All'], ...AUDIT_GROUPS].map(([value, label]) => (
            <button
              key={label}
              type="button"
              className="chip"
              aria-pressed={group === value}
              onClick={() => setGroup(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <form
          className="search-form small-search"
          role="search"
          aria-label="Search by person"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(text.trim());
          }}
        >
          <label htmlFor={ids.search} className="visually-hidden">
            Person
          </label>
          <span className="search-box">
            <Icon name="search" size={18} />
            <input
              id={ids.search}
              type="search"
              value={text}
              maxLength={100}
              placeholder="Name or email, then Enter"
              onChange={(e) => {
                setText(e.target.value);
                if (e.target.value === '') setSearch('');
              }}
            />
          </span>
        </form>
        <div className="field">
          <label htmlFor={ids.day}>Day</label>
          <input id={ids.day} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </div>
      </div>

      <Card title="Actions" subtitle="Newest first. Details shows everything recorded but where it came from.">
        <QueryView
          query={log}
          loadingLabel="Loading the audit log"
          isEmpty={(data) => data.pages[0].entries.length === 0}
          empty={
            day && !group && !search ? (
              <Empty title="Nothing recorded on this day." />
            ) : narrowed ? (
              <Empty title="Nothing matches">
                <button type="button" onClick={showAll}>
                  Show everything
                </button>
              </Empty>
            ) : (
              <Empty title="Nothing recorded yet" />
            )
          }
        >
          {(data) => (
            <>
              <AuditTable entries={data.pages.flatMap((page) => page.entries)} />
              {log.hasNextPage && (
                <div className="more">
                  <button type="button" onClick={() => log.fetchNextPage()} disabled={log.isFetchingNextPage}>
                    {log.isFetchingNextPage ? 'Loading…' : 'Show more'}
                  </button>
                </div>
              )}
            </>
          )}
        </QueryView>
      </Card>

      <div className="split-row even">
        <TodayByGroup today={today} picked={group} onPick={setGroup} />
        <FailedSignIns today={today} />
      </div>
    </>
  );
}

function AuditTable({ entries }) {
  const [open, setOpen] = useState(() => new Set());
  const toggle = (id) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="table-scroll">
      <table className="audit-table">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Who</th>
            <th scope="col">Action</th>
            <th scope="col">
              <span className="visually-hidden">Details</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => {
            const isOpen = open.has(entry.id);
            const detailsId = `audit-details-${entry.id}`;
            const facts = Object.entries(entry.details ?? {});
            return (
              <Fragment key={entry.id}>
                <tr className={isOpen ? 'is-open' : undefined}>
                  <td className="nowrap">
                    {formatTime(entry.at)}
                    <div className="cell-sub">{formatDay(entry.at)}</div>
                  </td>
                  <td>
                    <Who entry={entry} />
                  </td>
                  <td>
                    {describeAction(entry)}
                    <div className="cell-sub">{groupLabel[entry.group] ?? entry.group}</div>
                  </td>
                  <td className="row-actions">
                    {facts.length > 0 && (
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-controls={detailsId}
                        onClick={() => toggle(entry.id)}
                      >
                        Details
                      </button>
                    )}
                  </td>
                </tr>
                {isOpen && (
                  <tr id={detailsId} className="audit-details">
                    <td colSpan={4}>
                      <dl>
                        {facts.map(([key, value]) => (
                          <div key={key}>
                            <dt>{detailLabel(key)}</dt>
                            <dd>{detailValue(key, value)}</dd>
                          </div>
                        ))}
                      </dl>
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Who({ entry }) {
  if (!entry.actor) {
    return (
      <>
        {entry.details?.email ?? 'Someone'}
        <div className="cell-sub">Not signed in</div>
      </>
    );
  }
  return (
    <>
      {entry.actor.name}
      <div className="cell-sub">{roleLabel({ role: entry.actor.role, orgType: entry.actor.orgType })}</div>
    </>
  );
}

function TodayByGroup({ today, picked, onPick }) {
  return (
    <Card title="Today by kind" subtitle="Every action recorded today, by kind. Pick one to see only those.">
      <QueryView query={today} loadingLabel="Loading today's actions">
        {(data) => {
          const busiest = Math.max(1, ...data.byGroup.map((row) => row.count));
          return (
            <table className="busiest-hours">
              <thead>
                <tr>
                  <th scope="col">Kind</th>
                  <th scope="col" className="bar-col">
                    <span className="visually-hidden">Bar</span>
                  </th>
                  <th scope="col" className="num">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.byGroup.map((row) => (
                  <tr key={row.group}>
                    <th scope="row">
                      {/* A kind with a chip is a shortcut to that chip; "Other" has none. */}
                      {row.group in chipGroups ? (
                        <button
                          type="button"
                          className="link-button"
                          aria-pressed={picked === row.group}
                          onClick={() => onPick(row.group)}
                        >
                          {groupLabel[row.group]}
                        </button>
                      ) : (
                        (groupLabel[row.group] ?? row.group)
                      )}
                    </th>
                    <td className="bar-col">
                      <div className="hour-bar" aria-hidden="true">
                        {row.count > 0 && (
                          <span className="segment segment-pass" style={{ width: `${(row.count / busiest) * 100}%` }} />
                        )}
                      </div>
                    </td>
                    <td className="num">{number.format(row.count)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          );
        }}
      </QueryView>
    </Card>
  );
}

function FailedSignIns({ today }) {
  return (
    <Card title="Failed sign-ins" subtitle="Today's latest: the email tried and when.">
      <QueryView query={today} loadingLabel="Loading failed sign-ins">
        {(data) => {
          const latest = data.latestFailedSignIns;
          if (latest.length === 0) return <p className="muted small">No failed sign-ins today.</p>;
          const more = data.failedSignIns - latest.length;
          return (
            <>
              <ul className="failed-sign-ins">
                {latest.map((row) => (
                  <li key={row.id}>
                    <span className="failed-email">{row.email ?? 'No email given'}</span>
                    <span className="muted nowrap">{formatTime(row.at)}</span>
                  </li>
                ))}
              </ul>
              {more > 0 && (
                <p className="muted small">And {number.format(more)} more today, in the log under Sign-ins.</p>
              )}
            </>
          );
        }}
      </QueryView>
    </Card>
  );
}
