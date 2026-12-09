import { ORIGINS, REALTIME } from '@r10c/edge/routes';
import { FLEET, SLICES } from '@r10c/slices';

import {
  cellEngines,
  ENGINE_WITHOUT_CELL,
  enginesOf,
  landscape,
} from './landscape';

const activeStores = SLICES.filter(slice => slice.status === 'active').flatMap(
  slice => slice.stores.map(store => store.name),
);

describe('the system landscape (#847)', () => {
  const map = landscape();

  it('draws every service, every app and every active store exactly once', () => {
    expect(map.services.map(service => service.project).sort()).toEqual(
      FLEET.map(entry => entry.project).sort(),
    );
    expect(map.apps.map(app => app.app).sort()).toEqual(
      ORIGINS.map(origin => origin.app).sort(),
    );
    expect(map.stores.map(store => store.name).sort()).toEqual(
      [...activeStores].sort(),
    );
  });

  it('puts every store on exactly one engine', () => {
    for (const name of activeStores) {
      expect(enginesOf(name), name).toHaveLength(1);
    }
  });

  it('lists a store in the table only while it has no engine cell of its own', () => {
    for (const name of Object.keys(ENGINE_WITHOUT_CELL)) {
      expect(activeStores, `${name} is a store`).toContain(name);
      expect(cellEngines(name), `${name} has a cell now`).toEqual([]);
    }
  });

  it('reads a store with two adapters as one engine', () => {
    expect(cellEngines('payment-evidence')).toEqual(['object']);
  });

  it('routes each origin to its app, and the live stream to the realtime service', () => {
    const routed = map.links
      .filter(link => link.kind === 'route')
      .map(link => `${link.from.key}->${link.to.key}`);
    for (const { origin, app } of ORIGINS) {
      expect(routed).toContain(`origin:${origin}->edge`);
      expect(routed).toContain(`edge->${app}`);
    }
    expect(routed).toContain(`edge->${REALTIME.app}`);
  });

  it('joins every store to its writer and to its engine', () => {
    for (const store of map.stores) {
      const writer = map.services.find(
        service => service.slice === store.writer,
      );
      expect(
        map.links.some(
          link => link.kind === 'writes' && link.from === writer && link.to === store,
        ),
        store.name,
      ).toBe(true);
      expect(
        map.links.filter(
          link => link.kind === 'kept-in' && link.from === store,
        ),
        store.name,
      ).toHaveLength(1);
    }
  });
});
