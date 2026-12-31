// The bell in the top bar: how many notifications are unread, and a small
// panel with the latest few. The count is asked for once a minute; there is
// no push. Only accounts that get notifications see the bell.
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api.js';
import { notificationIcon, notificationText, notificationWhen } from '../notifications.js';
import Icon from './Icon.jsx';
import { ErrorState, Loading } from './States.jsx';

const PANEL_SIZE = 8;

/** How many are unread, and how many came this week. Shared by the bell and the page. */
export function useNotificationCounts() {
  return useQuery({
    queryKey: ['notifications', 'count'],
    queryFn: () => api('/notifications/count'),
    refetchInterval: 60_000,
  });
}

/** Marks some read ({ ids }) or all ({ all: true }); every list and count then refreshes. */
export function useMarkRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => api('/notifications/read', { method: 'POST', body }),
    onSuccess: (counts) => {
      queryClient.setQueryData(['notifications', 'count'], counts);
      queryClient.invalidateQueries({ queryKey: ['notifications'], predicate: (q) => q.queryKey[1] !== 'count' });
    },
  });
}

/** One notification as a link to what it is about; following it marks it read. */
export function NotificationLink({ notification, onOpen }) {
  const markRead = useMarkRead();
  const unread = !notification.readAt;
  return (
    <Link
      to={notification.link ?? '/notifications'}
      className={unread ? 'notice-link unread' : 'notice-link'}
      onClick={() => {
        if (unread) markRead.mutate({ ids: [notification.id] });
        onOpen?.();
      }}
    >
      {unread && <span className="visually-hidden">Unread: </span>}
      {notificationText(notification)}
    </Link>
  );
}

/** A row of a notification list: icon, what happened, when. */
export function NoticeRow({ notification, onOpen }) {
  return (
    <li className={notification.readAt ? 'notice' : 'notice is-unread'}>
      <span className="notice-icon">
        <Icon name={notificationIcon(notification)} size={18} />
      </span>
      <NotificationLink notification={notification} onOpen={onOpen} />
      <time className="notice-when" dateTime={notification.createdAt}>
        {notificationWhen(notification.createdAt)}
      </time>
    </li>
  );
}

export default function NotificationBell() {
  const [open, setOpen] = useState(false);
  const counts = useNotificationCounts();
  const unread = counts.data?.unread ?? 0;
  const panelId = useId();
  const wrap = useRef(null);
  const button = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onPointer = (e) => {
      if (!wrap.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  return (
    <div className="bell" ref={wrap}>
      <button
        ref={button}
        type="button"
        className="icon-button"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((was) => !was)}
      >
        <Icon name="bell" />
        {unread > 0 && (
          <span className="bell-badge" aria-hidden="true">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && <BellPanel id={panelId} unread={unread} onClose={() => setOpen(false)} />}
    </div>
  );
}

function BellPanel({ id, unread, onClose }) {
  const latest = useQuery({
    queryKey: ['notifications', 'latest'],
    queryFn: () => api(`/notifications?limit=${PANEL_SIZE}`),
  });
  const markRead = useMarkRead();
  const headingId = useId();

  return (
    <section id={id} className="bell-panel" aria-labelledby={headingId}>
      <div className="bell-panel-head">
        <h2 id={headingId}>Notifications</h2>
        <button
          type="button"
          className="link-button"
          disabled={unread === 0 || markRead.isPending}
          onClick={() => markRead.mutate({ all: true })}
        >
          Mark all as read
        </button>
      </div>
      {latest.isPending ? (
        <Loading label="Loading notifications" />
      ) : latest.isError ? (
        <ErrorState error={latest.error} onRetry={() => latest.refetch()} />
      ) : latest.data.notifications.length === 0 ? (
        <p className="bell-empty">Nothing new. When something of yours changes, it shows here.</p>
      ) : (
        <ul className="notice-list">
          {latest.data.notifications.map((notification) => (
            <NoticeRow key={notification.id} notification={notification} onOpen={onClose} />
          ))}
        </ul>
      )}
      <Link to="/notifications" className="bell-see-all" onClick={onClose}>
        See all
      </Link>
    </section>
  );
}
