import { EntityRepositoryTag } from '@entifix/business';
import { makeInMemoryEntityRepository } from '@entifix/testing-unit';
import { settledWriter } from '@r10c/testing-cells/writer';
import { render, screen } from '@testing-library/react';
import { Context } from 'effect';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createClientAdapters } from './adapters/create-client-adapters.js';
import type { SalesAdapters } from './client-types.js';
import { SalesProvider, useSalesAdapters } from './sales-context.js';

/** The transports the shell really composes, so metadata reads behave as in production. */
const real = createClientAdapters();

const stubAdapters = (): SalesAdapters => ({
  salesChannelRest: Context.make(
    EntityRepositoryTag,
    makeInMemoryEntityRepository([]),
  ),
  salesChannelWriter: settledWriter(
    Context.make(EntityRepositoryTag, makeInMemoryEntityRepository([])),
  ),
  publishedOfferingRest: Context.make(
    EntityRepositoryTag,
    makeInMemoryEntityRepository([]),
  ),
  companionsOf: () => Promise.resolve([]),
  metadata: real.metadata,
  customerRest: Context.make(
    EntityRepositoryTag,
    makeInMemoryEntityRepository([]),
  ),
  customerWriter: settledWriter(
    Context.make(EntityRepositoryTag, makeInMemoryEntityRepository([])),
  ),
  customerUseCases: real.customerUseCases,
  statementOf: () => Promise.resolve(undefined),
  customerImportRest: Context.make(
    EntityRepositoryTag,
    makeInMemoryEntityRepository([]),
  ),
  customerImport: real.customerImport,
});

function Reader() {
  const adapters = useSalesAdapters();
  return <span>{Object.keys(adapters).join(',')}</span>;
}

describe('SalesProvider', () => {
  it('hands the pages below it the adapters it was given', () => {
    render(
      <SalesProvider adapters={stubAdapters()}>
        <Reader />
      </SalesProvider>,
    );

    expect(
      screen.getByText(
        'salesChannelRest,salesChannelWriter,publishedOfferingRest,companionsOf,metadata,customerRest,customerWriter,customerUseCases,statementOf,customerImportRest,customerImport',
      ),
    ).toBeInTheDocument();
  });

  it('builds the real adapters when a host passes none', () => {
    render(
      <SalesProvider>
        <Reader />
      </SalesProvider>,
    );

    expect(screen.getByText(/salesChannelRest/)).toBeInTheDocument();
  });

  it('refuses to be read outside a provider', () => {
    // A hook that returned `undefined` here would fail later, inside a page,
    // as a property access on nothing.
    expect(() => render(<Reader />)).toThrow(/SalesProvider/);
  });
});

describe('the learned companions the till reads', () => {
  afterEach(() => vi.unstubAllGlobals());

  const answering = (respond: () => Promise<Response>) => {
    const fetch = vi.fn(respond);
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };

  it('reads the ids through the host’s marketplace proxy', async () => {
    const fetch = answering(() =>
      Promise.resolve(Response.json({ items: ['film', 3] })),
    );

    expect(await real.companionsOf('case/1')).toEqual(['film']);
    expect(fetch).toHaveBeenCalledWith(
      '/api/marketplace/purchase-affinity/case%2F1',
    );
  });

  it.each([
    ['an answer with no list', () => Promise.resolve(Response.json({}))],
    ['a refusal', () => Promise.resolve(new Response('', { status: 502 }))],
    ['no answer', () => Promise.reject(new Error('offline'))],
  ])('reads %s as nothing learned', async (_, respond) => {
    answering(respond);

    expect(await real.companionsOf('case')).toEqual([]);
  });
});

describe('a customer’s statement, as the screens read it', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads it through the host’s sales proxy, and nothing when it cannot', async () => {
    const fetch = vi.fn(() => Promise.resolve(Response.json({ balance: 1 })));
    vi.stubGlobal('fetch', fetch);

    expect(await real.statementOf('k/1')).toEqual({ balance: 1 });
    expect(fetch).toHaveBeenCalledWith('/api/sales/customer/k%2F1/statement');

    vi.stubGlobal('fetch', () =>
      Promise.resolve(new Response('', { status: 404 })),
    );
    expect(await real.statementOf('k')).toBeUndefined();
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    expect(await real.statementOf('k')).toBeUndefined();
  });
});
