import { afterEach, describe, expect, it, vi } from 'vitest';

import { readLearnedCompanions, takeInTurns } from './companions-read.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete process.env['MARKETPLACE_SERVICE_URL'];
});

const answering = (respond: () => Promise<Response>) => {
  const fetch = vi.fn(respond);
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

describe('readLearnedCompanions', () => {
  it('reads the ids marketplace-service learned, from its API root', async () => {
    process.env['MARKETPLACE_SERVICE_URL'] = 'http://marketplace:3100';
    const fetch = answering(() =>
      Promise.resolve(Response.json({ items: ['film', 7, 'charger'] })),
    );

    expect(await readLearnedCompanions('case/1')).toEqual(['film', 'charger']);
    expect(fetch).toHaveBeenCalledWith(
      'http://marketplace:3100/api/purchase-affinity/case%2F1',
    );
  });

  it('reads nothing from an answer with no list', async () => {
    answering(() => Promise.resolve(Response.json({})));

    expect(await readLearnedCompanions('case')).toEqual([]);
  });

  it.each([
    ['a refusal', () => Promise.resolve(new Response('', { status: 503 }))],
    ['no answer', () => Promise.reject(new Error('ECONNREFUSED'))],
  ])('logs %s and reads it as nothing learned', async (_, respond) => {
    answering(respond);
    const logged = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    expect(await readLearnedCompanions('case')).toEqual([]);
    expect(logged).toHaveBeenCalledOnce();
  });
});

describe('takeInTurns', () => {
  const of = (...ids: string[]) => ids.map(offeringId => ({ offeringId }));

  it('takes one from each list in turn, each once, up to the size', () => {
    expect(
      takeInTurns([of('a', 'b', 'c'), of('a', 'x'), of('y')], 4).map(
        one => one.offeringId,
      ),
    ).toEqual(['a', 'y', 'b', 'x']);
  });

  it('answers nothing for no list', () => {
    expect(takeInTurns([], 4)).toEqual([]);
  });
});
