import { useState } from 'react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { NoticeRow, useMarkRead, useNotificationCounts } from '../components/NotificationBell.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { kindsFor } from '../notifications.js';

const SHOWS = [
  [false, 'All'],
  [true, 'Unread'],
];

/**
 * Students, guests, clubs and departments: what changed for them, newest
 * first, 30 at a time. Following one marks it read.
 */
export default function Notifications() {
  useDocumentTitle('Notifications');
  const { user } = useAuth();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const counts = useNotificationCounts();
  const markRead = useMarkRead();
  const list = useInfiniteQuery({
    queryKey: ['notifications', 'list', { unreadOnly }],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams();
      if (unreadOnly) query.set('unread', 'true');
      if (pageParam) query.set('before', String(pageParam));
      return api(`/notifications?${query}`);
    },
    initialPageParam: null,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    placeholderData: keepPreviousData,
  });
  const unread = counts.data?.unread ?? 0;

  return (
    <>
      <PageHeader
        title="Notifications"
        subtitle="What changed for you, newest first."
        stats={
          counts.data && (
            <>
              <StatCard label="Unread" value={counts.data.unread} icon="bell" />
              <StatCard label="This week" value={counts.data.thisWeek} icon="calendar" />
            </>
          )
        }
      />

      <div className="split-row">
        <Card
          title="Notifications"
          actions={
            <button
              type="button"
              className="link-button"
              disabled={unread === 0 || markRead.isPending}
              onClick={() => markRead.mutate({ all: true })}
            >
              Mark all as read
            </button>
          }
        >
          <div className="chip-row notice-filter" role="group" aria-label="Show">
            {SHOWS.map(([value, label]) => (
              <button
                key={label}
                type="button"
                className="chip"
                aria-pressed={unreadOnly === value}
                onClick={() => setUnreadOnly(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <QueryView
            query={list}
            loadingLabel="Loading notifications"
            isEmpty={(data) => data.pages[0].notifications.length === 0}
            empty={
              unreadOnly ? (
                <Empty title="Nothing unread." />
              ) : (
                <Empty title="Nothing new. When something of yours changes, it shows here." />
              )
            }
          >
            {(data) => (
              <>
                <ul className="notice-list">
                  {data.pages
                    .flatMap((page) => page.notifications)
                    .map((notification) => (
                      <NoticeRow key={notification.id} notification={notification} />
                    ))}
                </ul>
                {list.hasNextPage && (
                  <div className="more">
                    <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>
                      {list.isFetchingNextPage ? 'Loading…' : 'Show more'}
                    </button>
                  </div>
                )}
              </>
            )}
          </QueryView>
        </Card>

        <Card title="What you get" subtitle="Announcements stay on your first page after signing in.">
          <ul className="notice-kinds">
            {kindsFor(user.role).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
