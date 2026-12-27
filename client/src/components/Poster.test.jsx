import { fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi } from '../test/fake-api.jsx';
import Poster from './Poster.jsx';

function renderPoster(props) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <Poster title="Street Play Night" {...props} />
    </QueryClientProvider>,
  );
}

describe('poster', () => {
  // jsdom has no blob URLs.
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:poster-1');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });

  it('loads the image with the signed-in request and falls back to a tile if it will not decode', async () => {
    localStorage.setItem('kaleido.token', 'token');
    const calls = fakeApi({
      'GET /api/events/:id/poster': () => new Response(new Blob(['not really a png'], { type: 'image/png' })),
    });
    const { container } = renderPoster({ url: '/api/events/e1/poster?v=abc' });

    const image = await screen.findByRole('img', { name: 'Poster for Street Play Night' });
    expect(image).toHaveAttribute('src', 'blob:poster-1');
    expect(calls[0].headers.Authorization).toBe('Bearer token');

    fireEvent.error(image);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(container).toHaveTextContent('S');
  });

  it('shows the tile without asking the server when there is no poster', () => {
    const calls = fakeApi({});
    const { container } = renderPoster({ url: null });

    expect(container).toHaveTextContent('S');
    expect(calls).toHaveLength(0);
  });
});
