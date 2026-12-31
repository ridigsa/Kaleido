import { useId, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import Icon from '../components/Icon.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { formatDay, formatRupees, formatTime } from '../format.js';

const rupees = (paise) => formatRupees(paise, { zero: '₹0' });

// The page's chips, as the server's filters.
const FILTERS = [
  ['', 'All'],
  ['topups', 'Top-ups'],
  ['events', 'Event fees'],
  ['coupons', 'Coupons'],
];
const KIND_LABELS = { topup: 'Top-up', event_fee: 'Event fee', coupon_purchase: 'Coupon order' };

// What came in each day, in the order the bars are drawn.
const DAY_FIGURES = [
  ['topUpsPaise', 'Topped up'],
  ['eventFeesPaise', 'Event fees'],
  ['couponsPaise', 'Coupons sold'],
];

function toQuery({ kind, day }, before) {
  const query = new URLSearchParams();
  if (kind) query.set('kind', kind);
  if (day) query.set('day', day);
  if (before) query.set('before', before);
  return query.toString();
}

/**
 * Admins: where the fest's money came from and where it sits now. Top-ups,
 * event fees and coupons sold, by day; what is still in wallets, in the fest
 * account and in coupons sold, checked against everything topped up; and
 * every transaction, 50 at a time. Stalls are paid outside the app, and
 * there are no refunds, so neither shows here.
 */
export default function Money() {
  useDocumentTitle('Money');
  const summary = useQuery({ queryKey: ['money'], queryFn: () => api('/admin/money'), refetchInterval: 60_000 });
  const totals = summary.data?.totals;

  return (
    <>
      <PageHeader
        title="Money"
        subtitle="Where the fest's money came from, and where it sits now."
        stats={
          totals && (
            <>
              <StatCard label="Topped up" value={rupees(totals.topUpsPaise)} icon="wallet" hint="All time" />
              <StatCard label="Event fees" value={rupees(totals.eventFeesPaise)} icon="ticket" hint="All time" />
              <StatCard label="Coupons sold" value={rupees(totals.couponsPaise)} icon="tag" hint="All time" />
            </>
          )
        }
      />
      <QueryView
        query={summary}
        loadingLabel="Loading the money"
        // Money only enters through a top-up, so none means nothing has moved.
        isEmpty={(data) => data.byDay.length === 0}
        empty={
          <Empty title="No money has moved yet.">
            <p>Top-ups show here as soon as someone adds money.</p>
          </Empty>
        }
      >
        {(data) => (
          <>
            <div className="split-row">
              <ByDay days={data.byDay} />
              <WhereItSits sits={data.sits} />
            </div>
            <Transactions />
          </>
        )}
      </QueryView>
    </>
  );
}

/** Three bars a day, all on one scale, each named in its own row. */
function ByDay({ days }) {
  const biggest = Math.max(1, ...days.flatMap((day) => DAY_FIGURES.map(([key]) => day[key])));
  return (
    <Card title="By fest day" subtitle="What was topped up, and paid in event fees and coupons, each day.">
      <div className="table-scroll tall-scroll" tabIndex={0} role="region" aria-label="Money by day">
        <table className="busiest-hours money-by-day">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Kind</th>
              <th scope="col" className="bar-col">
                <span className="visually-hidden">Bar</span>
              </th>
              <th scope="col" className="num">
                Amount
              </th>
            </tr>
          </thead>
          {days.map((day) => (
            <tbody key={day.day}>
              {DAY_FIGURES.map(([key, label], index) => (
                <tr key={key}>
                  {index === 0 && (
                    <th scope="rowgroup" rowSpan={DAY_FIGURES.length} className="nowrap">
                      {formatDay(`${day.day}T12:00:00+05:30`)}
                    </th>
                  )}
                  <th scope="row">{label}</th>
                  <td className="bar-col">
                    <div className="hour-bar" aria-hidden="true">
                      {day[key] > 0 && (
                        <span className="segment segment-pass" style={{ width: `${(day[key] / biggest) * 100}%` }} />
                      )}
                    </div>
                  </td>
                  <td className="num">{rupees(day[key])}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </Card>
  );
}

/** What is still in wallets, in the fest account and in coupons sold, and whether that is everything topped up. */
function WhereItSits({ sits }) {
  const figures = [
    ['Left in wallets', sits.walletsPaise, 'Not spent yet'],
    ['Event fees', sits.festFeesPaise, 'In the fest account, for the students’ union'],
    ['Coupons sold', sits.couponFloatPaise, 'Paid for, waiting to be used'],
  ];
  return (
    <Card title="Where it sits" subtitle="Everything topped up is in one of these three places.">
      <dl className="money-sits">
        {figures.map(([label, paise, hint]) => (
          <div key={label} className="stat">
            <dt>{label}</dt>
            <dd>{rupees(paise)}</dd>
            <dd className="cell-sub">{hint}</dd>
          </div>
        ))}
      </dl>
      {sits.addsUp ? (
        <p className="adds-up">
          <Icon name="check" size={18} />
          <span>
            <strong>Adds up.</strong> Together they make the {rupees(sits.toppedUpPaise)} ever topped up.
          </span>
        </p>
      ) : (
        <p className="adds-up is-off" role="alert">
          <Icon name="alert" size={18} />
          <span>
            <strong>Doesn’t add up.</strong> Together they make{' '}
            {rupees(sits.walletsPaise + sits.festFeesPaise + sits.couponFloatPaise)}, but {rupees(sits.toppedUpPaise)}{' '}
            was topped up. Check the audit log for money that moved another way.
          </span>
        </p>
      )}
    </Card>
  );
}

/** Every top-up, event fee and coupon order, newest first, by kind and day. */
function Transactions() {
  const [kind, setKind] = useState('');
  const [day, setDay] = useState('');
  const dayId = useId();
  const filters = { kind, day };
  const list = useInfiniteQuery({
    queryKey: ['money', 'transactions', filters],
    queryFn: ({ pageParam }) => api(`/admin/money/transactions?${toQuery(filters, pageParam)}`),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
  });

  return (
    <Card title="Transactions" subtitle="Newest first. Payers by first name only.">
      <div className="filter-bar money-filters">
        <div className="chip-row" role="group" aria-label="Kind of transaction">
          {FILTERS.map(([value, label]) => (
            <button
              key={label}
              type="button"
              className="chip"
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor={dayId}>Day</label>
          <input id={dayId} type="date" value={day} onChange={(e) => setDay(e.target.value)} />
        </div>
      </div>
      <QueryView
        query={list}
        loadingLabel="Loading transactions"
        isEmpty={(data) => data.pages[0].transactions.length === 0}
        empty={
          <Empty title="Nothing matches">
            <button
              type="button"
              onClick={() => {
                setKind('');
                setDay('');
              }}
            >
              Show everything
            </button>
          </Empty>
        }
      >
        {(data) => (
          <>
            <TransactionTable transactions={data.pages.flatMap((page) => page.transactions)} />
            {list.hasNextPage && (
              <p className="more">
                <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>
                  {list.isFetchingNextPage ? 'Loading…' : 'Show 50 more'}
                </button>
              </p>
            )}
          </>
        )}
      </QueryView>
    </Card>
  );
}

function TransactionTable({ transactions }) {
  return (
    <div className="table-scroll">
      <table className="money-table">
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Kind</th>
            <th scope="col">Payer</th>
            <th scope="col">What for</th>
            <th scope="col" className="num">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {transactions.map((row) => (
            <tr key={row.id}>
              <td className="nowrap">
                {formatTime(row.at)}
                <div className="cell-sub">{formatDay(row.at)}</div>
              </td>
              <td className="nowrap">{KIND_LABELS[row.kind] ?? row.kind}</td>
              <td>{row.payer ?? 'Someone'}</td>
              <td>{row.for ?? <span className="cell-sub">Into their wallet</span>}</td>
              <td className="num">{rupees(row.amountPaise)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
