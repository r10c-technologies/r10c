import { decodeProblem } from '@entifix/core';
import { RateLimited } from '@r10c/business-ts-common';
/**
 * The generator's own behaviour. What the rendered files must *say* — the port
 * convention, the stream timeout, the redaction — is asserted, with plants, by
 * `@r10c/docs-check`, against the same functions.
 */
import { describe, expect, it } from 'vitest';

import { envoyConfig, nextCluster, REALTIME_CLUSTER } from './envoy.js';
import { gatewayManifests } from './gateway.js';
import { ORIGINS, RATE_LIMITS, rateLimitedBody, upstreamOf } from './routes.js';
import { toYaml, toYamlStream } from './yaml.js';

describe('toYaml', () => {
  it('leaves a plain word bare and quotes anything YAML would reinterpret', () => {
    expect(
      toYaml({
        name: 'origin_3000',
        path: '/api/realtime',
        timeout: '0s',
        word: 'on',
        address: '0.0.0.0',
        '@type': 'x',
        format: '%START_TIME%\n',
        port: 3000,
        on: true,
      }),
    ).toBe(
      [
        'name: origin_3000',
        'path: /api/realtime',
        'timeout: "0s"',
        'word: "on"',
        'address: "0.0.0.0"',
        '"@type": x',
        'format: "%START_TIME%\\n"',
        'port: 3000',
        '"on": true',
        '',
      ].join('\n'),
    );
  });

  it('nests maps in sequences, and writes empty collections inline', () => {
    expect(toYaml({ list: [{ a: 1, b: [2] }, 'c'], empty: {}, none: [] })).toBe(
      [
        'list:',
        '  - a: 1',
        '    b:',
        '      - 2',
        '  - c',
        'empty: {}',
        'none: []',
        '',
      ].join('\n'),
    );
  });

  it('separates documents in a stream', () => {
    expect(toYamlStream([{ a: 1 }, { b: 2 }])).toBe('a: 1\n---\nb: 2\n');
  });
});

describe('the route table', () => {
  it('gives every origin a Next cluster at the origin + 200, and one realtime cluster', () => {
    const clusters = (
      envoyConfig() as { static_resources: { clusters: { name: string }[] } }
    ).static_resources.clusters.map(cluster => cluster.name);

    expect(clusters).toEqual([
      ...ORIGINS.map(origin => `next_${String(origin.origin + 200)}`),
      REALTIME_CLUSTER,
    ]);
    expect(ORIGINS.map(nextCluster)).toEqual(
      ORIGINS.map(origin => `next_${String(upstreamOf(origin))}`),
    );
  });

  it('renders one HTTPRoute per origin, named for its app, then identity and the redirect', () => {
    expect(
      gatewayManifests()['httproutes.yaml']?.map(
        route => (route as { metadata: { name: string } }).metadata.name,
      ),
    ).toEqual([
      ...ORIGINS.map(origin => origin.app),
      'zitadel',
      'https-redirect',
    ]);
  });

  it('serves every public hostname under the one certificate', () => {
    const [, certificate] = gatewayManifests()['tls.yaml'] as [
      unknown,
      { spec: { dnsNames: string[] } },
    ];
    expect(certificate.spec.dnsNames).toEqual([
      'shop.r10c.invalid',
      'office.r10c.invalid',
      'id.r10c.invalid',
    ]);
  });
});

describe('the rate limits', () => {
  type Route = { name: string; match: Record<string, unknown> };
  const routesOn = (index: number): Route[] =>
    (
      envoyConfig() as {
        static_resources: {
          listeners: {
            filter_chains: {
              filters: {
                typed_config: {
                  route_config: { virtual_hosts: { routes: Route[] }[] };
                };
              }[];
            }[];
          }[];
        };
      }
    ).static_resources.listeners[index]?.filter_chains[0]?.filters[0]
      ?.typed_config.route_config.virtual_hosts[0]?.routes ?? [];

  it('meters each origin’s own limits, ahead of the catch-all', () => {
    expect(routesOn(0).map(route => route.name)).toEqual([
      'realtime-stream',
      'realtime',
      'limit-order-find',
      'limit-order-status',
      'limit-cart-review',
      'limit-oidc-start',
      'next',
    ]);
    expect(routesOn(1).map(route => route.name)).toEqual([
      'realtime-stream',
      'realtime',
      'limit-oidc-start',
      'next',
    ]);
  });

  it('matches a storefront path with or without its locale, and nothing beside it', () => {
    const find = RATE_LIMITS.find(limit => limit.name === 'order-find');
    const pattern = new RegExp(find?.path ?? '$^');
    expect(pattern.test('/order/find')).toBe(true);
    expect(pattern.test('/en/order/access')).toBe(true);
    expect(pattern.test('/en/order/find/sent')).toBe(false);
  });

  it('answers the fleet’s problem body, decodable as rateLimited', () => {
    const body = JSON.parse(rateLimitedBody()) as unknown;
    expect(body).toMatchObject({
      status: 429,
      code: 'rateLimited',
      category: 'exhausted',
    });
    expect(decodeProblem(body)).toMatchObject({
      _tag: new RateLimited()._tag,
      code: 'rateLimited',
    });
  });
});
