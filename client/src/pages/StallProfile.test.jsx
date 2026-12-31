import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';

const startingPage = () => ({
  stall: {
    id: 'u-vendor',
    name: 'Chai Corner Stall',
    kind: 'drinks',
    area: 'Food court',
    stallNumber: '4',
    description: 'Tea all day.',
    logoUrl: null,
  },
  today: { day: '2030-01-14', hours: { closed: false, opensAt: '10:00', closesAt: '22:00' } },
  days: [
    { day: '2030-01-14', hours: { closed: false, opensAt: '10:00', closesAt: '22:00' } },
    { day: '2030-01-15', hours: null },
    { day: '2030-01-16', hours: null },
  ],
  items: [
    { id: 'i1', name: 'Masala chai', pricePaise: 2_000, available: true },
    { id: 'i2', name: 'Bun maska', pricePaise: 3_500, available: true },
    { id: 'i3', name: 'Samosa (2)', pricePaise: 3_000, available: false },
  ],
});

// A small stand-in for the server: writes change the page the next GET returns.
function stallRoutes(page = startingPage()) {
  return {
    ...signedInAs(users.vendor),
    'GET /api/stall': () => page,
    'PUT /api/stall': ({ body }) => {
      page.stall = {
        ...page.stall,
        ...body,
        area: body.area || null,
        stallNumber: body.stallNumber || null,
        description: body.description || null,
      };
      return page;
    },
    'PUT /api/stall/hours': ({ body }) => {
      for (const set of body.hours) {
        const day = page.days.find((entry) => entry.day === set.day);
        day.hours = { closed: set.closed, opensAt: set.opensAt, closesAt: set.closesAt };
      }
      return page;
    },
    'PUT /api/stall/logo': () => {
      page.stall = { ...page.stall, logoUrl: '/api/stalls/u-vendor/logo?v=1' };
      return page;
    },
    'GET /api/stalls/:id/logo': () => new Response(new Blob(['png'], { type: 'image/png' })),
    'POST /api/stall/items': ({ body }) => {
      const item = { id: `i${page.items.length + 1}`, available: true, ...body };
      page.items = [...page.items, item];
      return item;
    },
    'PATCH /api/stall/items/:id': ({ body, params }) => {
      page.items = page.items.map((item) => (item.id === params.id ? { ...item, ...body } : item));
      return page.items.find((item) => item.id === params.id);
    },
    'DELETE /api/stall/items/:id': ({ params }) => {
      page.items = page.items.filter((item) => item.id !== params.id);
      return new Response(null, { status: 204 });
    },
  };
}

async function openPage(page, options) {
  const calls = fakeApi(stallRoutes(page));
  const user = userEvent.setup(options);
  renderApp('/stall');
  await screen.findByRole('heading', { name: 'Stall details' });
  return { calls, user };
}

const statCard = (label) => screen.getByText(label, { selector: '.stat-card-label' }).closest('.stat-card');
const card = (name) => screen.getByRole('heading', { name }).closest('section');
const writes = (calls) =>
  calls.filter((call) => call.method !== 'GET').map((call) => [`${call.method} ${call.path}`, call.body]);

describe('stall profile', () => {
  // jsdom has no blob URLs; the picture needs them once one is uploaded.
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:logo');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });

  it('leads with the items listed, today’s hours and where the stall is', async () => {
    await openPage();
    expect(screen.getByRole('heading', { level: 1, name: 'Stall profile' })).toBeInTheDocument();
    expect(statCard('Items listed')).toHaveTextContent('3');
    expect(statCard('Items listed')).toHaveTextContent('2 available');
    expect(statCard('Open today')).toHaveTextContent('10:00–22:00');
    expect(statCard('Location')).toHaveTextContent('Food court, stall 4');
    const account = card('Account');
    expect(account).toHaveTextContent('Chai Corner Owner');
    expect(account).toHaveTextContent('vendor@kaleido.test');
    expect(within(account).getByRole('link', { name: 'Change password' })).toHaveAttribute('href', '/account/password');
    expect(within(account).getByRole('button', { name: 'Log out' })).toBeInTheDocument();
    expect(screen.queryByText(/who sees what/i)).not.toBeInTheDocument();
  });

  it('saves the details, and Profile shows the new stall name', async () => {
    const { calls, user } = await openPage();
    const details = card('Stall details');
    const name = within(details).getByLabelText('Stall name');

    await user.clear(name);
    await user.click(within(details).getByRole('button', { name: 'Save details' }));
    expect(await within(details).findByText('Give the stall a name')).toBeInTheDocument();
    expect(writes(calls)).toEqual([]);

    await user.type(name, 'Chai Point');
    await user.selectOptions(within(details).getByLabelText('Kind'), 'Food');
    await user.clear(within(details).getByLabelText('Description'));
    await user.click(within(details).getByRole('button', { name: 'Save details' }));

    expect(await within(details).findByRole('status')).toHaveTextContent('Saved.');
    expect(writes(calls)).toEqual([
      ['PUT /api/stall', { name: 'Chai Point', kind: 'food', area: 'Food court', stallNumber: '4', description: '' }],
    ]);

    await user.click(screen.getByRole('link', { name: 'Profile' }));
    expect(await screen.findByText('Chai Point')).toBeInTheDocument();
  });

  it('sets each fest day open or closed, leaves blank days unset, and catches half-filled ones', async () => {
    const { calls, user } = await openPage();
    const hours = card('Opening hours');
    const day = (name) => within(hours).getByRole('group', { name: new RegExp(name) });

    expect(day('14 Jan')).toHaveTextContent('Today');
    expect(within(day('14 Jan')).getByLabelText('Opens')).toHaveValue('10:00');

    fireEvent.change(within(day('15 Jan')).getByLabelText('Opens'), { target: { value: '18:00' } });
    await user.click(within(hours).getByRole('button', { name: 'Save hours' }));
    expect(day('15 Jan')).toHaveTextContent('Give both times, or mark the day closed.');
    expect(writes(calls)).toEqual([]);

    fireEvent.change(within(day('15 Jan')).getByLabelText('Closes'), { target: { value: '01:00' } });
    expect(day('15 Jan')).toHaveTextContent('Closes after midnight');
    await user.click(within(day('16 Jan')).getByLabelText('Closed'));
    expect(within(day('16 Jan')).getByLabelText('Opens')).toBeDisabled();
    await user.click(within(hours).getByRole('button', { name: 'Save hours' }));

    expect(await within(hours).findByRole('status')).toHaveTextContent('Hours saved.');
    expect(writes(calls)).toEqual([
      [
        'PUT /api/stall/hours',
        {
          hours: [
            { day: '2030-01-14', closed: false, opensAt: '10:00', closesAt: '22:00' },
            { day: '2030-01-15', closed: false, opensAt: '18:00', closesAt: '01:00' },
            { day: '2030-01-16', closed: true, opensAt: null, closesAt: null },
          ],
        },
      ],
    ]);
  });

  it('asks for at least one day before saving nothing', async () => {
    const page = startingPage();
    page.days = page.days.map(({ day }) => ({ day, hours: null }));
    const { calls, user } = await openPage(page);
    await user.click(screen.getByRole('button', { name: 'Save hours' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Set the hours for at least one day, or mark it closed.');
    expect(writes(calls)).toEqual([]);
  });

  it('says when there are no fest days to set hours for', async () => {
    await openPage({ ...startingPage(), days: [], today: { day: '2030-01-14', hours: null } });
    expect(card('Opening hours')).toHaveTextContent('Fest days show here once events are scheduled.');
    expect(statCard('Open today')).toHaveTextContent('Not set');
  });

  it('adds an item, checking the price first', async () => {
    const { calls, user } = await openPage();
    const form = screen.getByRole('form', { name: 'Add an item' });
    await user.type(within(form).getByLabelText('Item'), 'Filter coffee');
    await user.type(within(form).getByLabelText('Price in rupees'), '12.5');
    await user.click(within(form).getByRole('button', { name: 'Add item' }));
    expect(form).toHaveTextContent('Enter a whole number of rupees');
    await user.clear(within(form).getByLabelText('Price in rupees'));
    await user.type(within(form).getByLabelText('Price in rupees'), '6000');
    await user.click(within(form).getByRole('button', { name: 'Add item' }));
    expect(form).toHaveTextContent('A price is ₹1 to ₹5,000');
    expect(writes(calls)).toEqual([]);

    await user.clear(within(form).getByLabelText('Price in rupees'));
    await user.type(within(form).getByLabelText('Price in rupees'), '30');
    await user.click(within(form).getByRole('button', { name: 'Add item' }));

    expect(await within(form).findByRole('status')).toHaveTextContent('Added Filter coffee.');
    expect(writes(calls)).toEqual([['POST /api/stall/items', { name: 'Filter coffee', pricePaise: 3_000 }]]);
    const table = within(card('Price list')).getByRole('table');
    expect(await within(table).findByRole('cell', { name: 'Filter coffee' })).toBeInTheDocument();
    expect(within(table).getByRole('row', { name: /Filter coffee/ })).toHaveTextContent('₹30');
    expect(within(form).getByLabelText('Item')).toHaveValue('');
  });

  it('switches an item off, changes a price and removes an item after asking', async () => {
    const { calls, user } = await openPage();
    const list = card('Price list');

    await user.click(within(list).getByRole('checkbox', { name: 'Bun maska available' }));
    expect(await within(list).findByRole('checkbox', { name: 'Bun maska available' })).not.toBeChecked();
    expect(within(list).getByRole('checkbox', { name: 'Samosa (2) available' })).not.toBeChecked();

    await user.click(within(list).getByRole('button', { name: 'Edit Masala chai' }));
    const edit = within(list).getByRole('group', { name: 'Change Masala chai' });
    await user.clear(within(edit).getByLabelText('Price in rupees'));
    await user.type(within(edit).getByLabelText('Price in rupees'), '25');
    await user.click(within(edit).getByRole('button', { name: 'Save' }));
    expect(await within(list).findByRole('row', { name: /Masala chai ₹25/ })).toBeInTheDocument();

    await user.click(within(list).getByRole('button', { name: 'Remove Samosa (2)' }));
    const confirm = within(list).getByRole('group', { name: 'Remove Samosa (2)' });
    await user.click(within(confirm).getByRole('button', { name: 'Not now' }));
    expect(within(list).queryByRole('group', { name: 'Remove Samosa (2)' })).not.toBeInTheDocument();
    await user.click(within(list).getByRole('button', { name: 'Remove Samosa (2)' }));
    await user.click(within(list).getByRole('button', { name: 'Yes, remove it' }));
    await screen.findByText((_, el) => el?.matches?.('.stat-card-value') && el.textContent === '2');
    expect(within(list).queryByRole('cell', { name: 'Samosa (2)' })).not.toBeInTheDocument();

    expect(writes(calls)).toEqual([
      ['PATCH /api/stall/items/i2', { available: false }],
      ['PATCH /api/stall/items/i1', { name: 'Masala chai', pricePaise: 2_500 }],
      ['DELETE /api/stall/items/i3', undefined],
    ]);
  });

  it('shows how to start an empty price list', async () => {
    await openPage({ ...startingPage(), items: [] });
    const list = card('Price list');
    expect(list).toHaveTextContent('No items yet');
    expect(list).toHaveTextContent('Add what you sell so buyers know the prices.');
    expect(within(list).queryByRole('table')).not.toBeInTheDocument();
    expect(statCard('Items listed')).toHaveTextContent('0');
  });

  it('refuses a picture that isn’t an image before sending it, and shows one that is', async () => {
    const { calls, user } = await openPage(undefined, { applyAccept: false });
    const input = screen.getByLabelText('Add a photo or logo (optional)');
    await user.upload(input, new File(['%PDF'], 'menu.pdf', { type: 'application/pdf' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Choose a JPEG, PNG or WebP image.');
    expect(writes(calls)).toEqual([]);

    const logo = new File(['png'], 'logo.png', { type: 'image/png' });
    await user.upload(input, logo);
    expect(await screen.findByRole('img', { name: 'Picture of Chai Corner Stall' })).toBeInTheDocument();
    const sent = calls.filter((call) => call.method !== 'GET');
    expect(sent.map((call) => `${call.method} ${call.path}`)).toEqual(['PUT /api/stall/logo']);
    expect(sent[0].body).toBe(logo);
    expect(screen.getByLabelText('Replace the photo or logo')).toBeInTheDocument();
  });
});
