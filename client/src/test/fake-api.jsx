// Test helpers: a fake API behind fetch, and the app rendered with every
// provider it needs. Routes are written like 'GET /api/events/:id'; a
// handler gets { body, params, query } and returns JSON for a 200 or a
// reply(status, body) for anything else.

import { render } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import App from '../App.jsx';
import { AuthProvider } from '../auth.jsx';
import { createQueryClient } from '../query-client.js';
// The server's own permission table, so the fake can't drift from it.
import { permissionsFor } from '../../../server/src/auth/permissions.js';

export { permissionsFor };

export function reply(status, body, headers = {}) {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

export const apiError = (status, code, message, extra = {}) => reply(status, { error: { code, message, ...extra } });

function compile(route) {
  const [method, pattern] = route.split(' ');
  const names = [];
  const regex = new RegExp(
    `^${pattern.replace(/:(\w+)/g, (_, name) => {
      names.push(name);
      return '([^/]+)';
    })}$`,
  );
  return { method, regex, names };
}

/** Replaces fetch with the given routes. Returns the list of calls made. */
export function fakeApi(routes) {
  const compiled = Object.entries(routes).map(([route, handler]) => ({ ...compile(route), handler }));
  const calls = [];

  vi.stubGlobal(
    'fetch',
    vi.fn(async (url, init = {}) => {
      const method = init.method ?? 'GET';
      const { pathname, searchParams } = new URL(url, 'http://kaleido.test');
      const isJson = typeof init.body === 'string';
      const body = isJson ? JSON.parse(init.body) : init.body;
      calls.push({ method, path: pathname, query: Object.fromEntries(searchParams), body, headers: init.headers });

      for (const route of compiled) {
        const match = route.method === method && route.regex.exec(pathname);
        if (!match) continue;
        const params = Object.fromEntries(route.names.map((name, i) => [name, decodeURIComponent(match[i + 1])]));
        const result = await route.handler({ body, params, query: Object.fromEntries(searchParams) });
        return result instanceof Response ? result : reply(200, result);
      }
      return apiError(404, 'not_found', `The fake API has no route for ${method} ${pathname}`);
    }),
  );
  return calls;
}

export const users = {
  student: { id: 'u-student', email: 'student@kaleido.test', fullName: 'Demo Student', role: 'student', orgName: null, orgType: null, studentId: 'DEMO26BTECH0001', facultyAdviser: null, mustChangePassword: false },
  visitor: { id: 'u-visitor', email: 'visitor@kaleido.test', fullName: 'Demo Visitor', role: 'visitor', orgName: null, orgType: null, mustChangePassword: false },
  club: { id: 'u-club', email: 'club@kaleido.test', fullName: 'Dramatics Club Lead', role: 'club', orgName: 'Dramatics Club', orgType: 'club', studentId: null, facultyAdviser: 'Demo Faculty Adviser', mustChangePassword: false },
  vendor: { id: 'u-vendor', email: 'vendor@kaleido.test', fullName: 'Chai Corner Owner', role: 'vendor', orgName: 'Chai Corner Stall', orgType: null, studentId: null, facultyAdviser: null, mustChangePassword: false },
  dosm: { id: 'u-dosm', email: 'dosm@kaleido.test', fullName: 'DoSM Coupon Desk', role: 'coupon_desk', orgName: 'Department of Sponsorship and Marketing', orgType: null, studentId: null, facultyAdviser: null, mustChangePassword: false },
  admin: { id: 'u-admin', email: 'admin@kaleido.test', fullName: 'Fest Admin', role: 'admin', orgName: null, orgType: null, mustChangePassword: false },
};


/** The /auth/me route for a signed-in user, to spread into fakeApi routes. */
export function signedInAs(user) {
  localStorage.setItem('kaleido.token', `token-for-${user.id}`);
  return { 'GET /api/auth/me': () => ({ user, permissions: permissionsFor(user.role) }) };
}

/** Renders the whole app at `route`, as the browser would after a reload. */
export function renderApp(route = '/') {
  // Retrying a failed request would only slow the error tests down.
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({ queries: { ...queryClient.getDefaultOptions().queries, retry: false } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[route]}>
        <AuthProvider>
          <App />
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
