// Every screen shows one of these while it has nothing else to show, so
// loading, empty and failed states look and read the same everywhere.

export function Loading({ label = 'Loading' }) {
  return (
    <p className="state muted" role="status" aria-live="polite">
      {label}…
    </p>
  );
}

export function Empty({ title, children }) {
  return (
    <div className="state empty">
      <p className="empty-title">{title}</p>
      {children}
    </div>
  );
}

/**
 * The error's message for people, plus its code and request id so a
 * failure can be traced in the server logs.
 */
export function ErrorState({ error, onRetry, title }) {
  return (
    <div className="state error-box" role="alert">
      {title && <p className="error-title">{title}</p>}
      <p>{error.message}</p>
      <TraceLine error={error} />
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

export function TraceLine({ error }) {
  if (!error.code && !error.requestId) return null;
  return (
    <p className="trace">
      {error.code && (
        <>
          Code <code>{error.code}</code>
        </>
      )}
      {error.requestId && (
        <>
          {' '}· Request <code>{error.requestId}</code>
        </>
      )}
    </p>
  );
}

/**
 * Renders a TanStack query: loading, error (with retry), empty, or the data.
 * `isEmpty(data)` decides when to show `empty` instead of `children(data)`.
 */
export function QueryView({ query, loadingLabel, isEmpty, empty, children }) {
  if (query.isPending) return <Loading label={loadingLabel} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  if (isEmpty?.(query.data)) return empty;
  return children(query.data);
}
