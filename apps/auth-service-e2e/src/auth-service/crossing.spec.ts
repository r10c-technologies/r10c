import { defineServiceE2e } from '@entifix/testing-e2e/service';

import { startMockService } from '../support/mock-service';
import { signIn } from '../support/sign-in';

/**
 * An operator's crossing into one shop (ADR 0012): opened for a reason and a
 * time, read-only unless it was opened to act, recorded where the shop can
 * read it, and ended by the operator or by the shop's suspension.
 */
const service = defineServiceE2e({
  liveUrlEnvVar: 'AUTH_SERVICE_URL',
  startMock: startMockService,
});

const ORG = 'e2e-organization';

const bearer = (accessToken: string) => ({
  headers: { Authorization: `Bearer ${accessToken}` },
});

const signedIn = async (email: string) => {
  const res = await signIn(service, email);
  if (res.status !== 200) throw new Error(`could not sign in as ${email}`);
  return res.data as { accessToken: string; sessionId: string };
};

const OPENING = { organizationId: ORG, reason: 'e2e support', minutes: 15 };

/** Open a crossing as the operator, answering its session. */
const cross = async (verb: 'open' | 'act') => {
  const ada = await signedIn('ada@example.com');
  const res = await service.client.post(
    `/api/crossing/${verb}`,
    OPENING,
    bearer(ada.accessToken),
  );
  expect(res.status).toBe(200);
  return res.data as {
    accessToken: string;
    sessionId: string;
    crossingId: string;
    principal: { organizationId?: string };
  };
};

const setWhatsapp = (accessToken: string) =>
  service.client.post(
    `/api/organization/${ORG}/set-whatsapp-number`,
    { number: '' },
    bearer(accessToken),
  );

describe('an operator’s crossing', () => {
  it('is refused to a shop’s own admin', async () => {
    const alan = await signedIn('alan@example.com');

    const res = await service.client.post(
      '/api/crossing/open',
      OPENING,
      bearer(alan.accessToken),
    );

    expect(res.status).toBe(403);
  });

  it('refuses a crossing longer than the platform allows', async () => {
    const ada = await signedIn('ada@example.com');

    const res = await service.client.post(
      '/api/crossing/open',
      { ...OPENING, minutes: 600 },
      bearer(ada.accessToken),
    );

    expect(res.status).toBe(400);
    expect(res.data).toMatchObject({ code: 'crossingTooLong' });
  });

  it('reads as the shop, writes nothing, and ends back in the operator’s scope', async () => {
    const crossing = await cross('open');
    expect(crossing.principal.organizationId).toBe(ORG);

    const refused = await setWhatsapp(crossing.accessToken);
    expect(refused.status).toBe(403);

    const log = await service.client.get(
      '/api/crossing',
      bearer(crossing.accessToken),
    );
    expect(log.status).toBe(200);

    const back = await service.client.post(
      '/api/crossing/end',
      {},
      bearer(crossing.accessToken),
    );
    expect(back.status).toBe(200);
    expect(back.data.principal.organizationId).toBeUndefined();

    const gone = await service.client.post('/api/auth/refresh', {
      sessionId: crossing.sessionId,
    });
    expect(gone.status).toBe(401);
  });

  it('opens one crossing from one session, however many opens race', async () => {
    const ada = await signedIn('ada@example.com');

    const answers = await Promise.all(
      Array.from({ length: 4 }, () =>
        service.client.post(
          '/api/crossing/open',
          OPENING,
          bearer(ada.accessToken),
        ),
      ),
    );

    // Exactly one wins. A loser finds the session the winner replaced
    // already gone, or — racing closer — the record's claim taken
    // (`crossingAlreadyOpen`); either way it opens nothing.
    const won = answers.filter(answer => answer.status === 200);
    expect(won).toHaveLength(1);
    expect(
      answers.every(
        answer => answer.status === 200 || [404, 409].includes(answer.status),
      ),
    ).toBe(true);
  });

  it('writes as the shop when opened to act', async () => {
    const crossing = await cross('act');

    expect((await setWhatsapp(crossing.accessToken)).status).toBe(200);
  });

  it('is in the shop’s own access log, and in no other shop’s', async () => {
    const crossing = await cross('open');
    const alan = await signedIn('alan@example.com');

    const theirs = await service.client.get(
      '/api/crossing',
      bearer(alan.accessToken),
    );
    expect(theirs.status).toBe(200);
    const ids = (
      theirs.data.data.items as { id: string; organizationId: string }[]
    ).map(row => [row.id, row.organizationId]);
    expect(ids).toContainEqual([crossing.crossingId, ORG]);
    expect(ids.every(([, organizationId]) => organizationId === ORG)).toBe(
      true,
    );
  });

  it('ends when the shop is suspended', async () => {
    const crossing = await cross('open');
    const operator = await signedIn('ada@example.com');

    const suspended = await service.client.post(
      `/api/organization/${ORG}/suspend`,
      { reason: 'e2e crossing' },
      bearer(operator.accessToken),
    );
    expect(suspended.status).toBe(200);

    const dead = await service.client.post('/api/auth/refresh', {
      sessionId: crossing.sessionId,
    });
    expect(dead.status).toBe(401);

    const record = await service.client.get(
      `/api/crossing/${crossing.crossingId}`,
      bearer(operator.accessToken),
    );
    expect(record.data.data).toMatchObject({
      status: 'ended',
      endedBy: 'suspension',
    });

    expect(
      (
        await service.client.post(
          `/api/organization/${ORG}/reinstate`,
          {},
          bearer(operator.accessToken),
        )
      ).status,
    ).toBe(200);
  });
});
