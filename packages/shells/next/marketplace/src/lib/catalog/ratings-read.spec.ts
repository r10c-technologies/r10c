import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatAverage, readOfferingRatings } from './ratings-read.js';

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

describe('readOfferingRatings (ADR 0094)', () => {
  it('reads the ratings marketplace-service shows, from its API root', async () => {
    process.env['MARKETPLACE_SERVICE_URL'] = 'http://marketplace:3100';
    const fetch = answering(() =>
      Promise.resolve(
        Response.json({
          items: [
            { offeringId: 'a', average: 4.5, count: 3 },
            { offeringId: 'b' },
            null,
          ],
        }),
      ),
    );

    expect(await readOfferingRatings(['a', 'b'])).toEqual(
      new Map([['a', { offeringId: 'a', average: 4.5, count: 3 }]]),
    );
    expect(fetch).toHaveBeenCalledWith(
      'http://marketplace:3100/api/offering-rating?ids=a%2Cb',
    );
  });

  it('asks nothing for no offering, and reads nothing from an answer with no list', async () => {
    const fetch = answering(() => Promise.resolve(Response.json({})));
    expect(await readOfferingRatings([])).toEqual(new Map());
    expect(fetch).not.toHaveBeenCalled();
    expect(await readOfferingRatings(['a'])).toEqual(new Map());
  });

  it('reads nothing rated, and logs, when the service fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answering(() => Promise.resolve(new Response(null, { status: 503 })));

    expect(await readOfferingRatings(['a'])).toEqual(new Map());
    expect(log).toHaveBeenCalledOnce();
  });

  it('writes an average to one decimal in the shopper’s locale', () => {
    expect(formatAverage(4.5, 'es')).toBe('4,5');
    expect(formatAverage(4, 'en')).toBe('4.0');
  });
});
