import { QueryClient } from '@tanstack/react-query';

// Retry only what a retry can fix: a dropped connection or a server error.
// A 4xx (not allowed, not found, slot full) will say the same thing again.
function shouldRetry(failureCount, error) {
  const transient = error?.status === 0 || error?.status >= 500;
  return transient && failureCount < 2;
}

export function createQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: shouldRetry, staleTime: 30_000 },
      mutations: { retry: false },
    },
  });
}
