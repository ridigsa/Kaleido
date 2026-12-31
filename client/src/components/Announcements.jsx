// Announcements as people see them: a strip at the top of the page they land
// on after signing in. Its × hides that announcement on this device only.
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { landingFor } from '../roles.js';
import Icon from './Icon.jsx';

const HIDDEN_KEY = 'kaleido.hiddenAnnouncements';

function hiddenIds() {
  try {
    const ids = JSON.parse(localStorage.getItem(HIDDEN_KEY) ?? '[]');
    return Array.isArray(ids) ? ids : [];
  } catch {
    return []; // storage blocked or garbled: show everything
  }
}

function remember(ids) {
  try {
    // Only the latest few: ended announcements never come back.
    localStorage.setItem(HIDDEN_KEY, JSON.stringify(ids.slice(-50)));
  } catch {
    // not kept, but hidden for this visit
  }
}

/** One announcement. Without onHide (the admin's preview) it has no ×. */
export function AnnouncementStrip({ title, body, onHide }) {
  return (
    <div className="announcement" role={onHide ? 'note' : undefined} aria-label={onHide ? title : undefined}>
      <Icon name="megaphone" size={20} />
      <div className="announcement-text">
        <strong>{title}</strong>
        <span>{body}</span>
      </div>
      {onHide && (
        <button type="button" className="announcement-hide" onClick={onHide} aria-label={`Hide “${title}”`}>
          ×
        </button>
      )}
    </div>
  );
}

/**
 * What is showing now for the signed-in person, on `page` only if it is the
 * page they land on: Events for most people, Home for admins.
 */
export function LiveAnnouncements({ page }) {
  const { user } = useAuth();
  const onLanding = landingFor(user) === page;
  const [hidden, setHidden] = useState(hiddenIds);
  const live = useQuery({
    queryKey: ['announcements'],
    queryFn: () => api('/announcements'),
    enabled: onLanding,
    refetchInterval: 60_000,
  });
  const shown = (live.data?.announcements ?? []).filter((a) => !hidden.includes(a.id));
  if (!onLanding || shown.length === 0) return null;

  const hide = (id) => {
    const next = [...hidden, id];
    remember(next);
    setHidden(next);
  };
  return (
    <section className="announcements" aria-label="Announcements">
      {shown.map((a) => (
        <AnnouncementStrip key={a.id} title={a.title} body={a.body} onHide={() => hide(a.id)} />
      ))}
    </section>
  );
}
