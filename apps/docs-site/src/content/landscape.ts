import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { ORIGINS, REALTIME, upstreamOf } from '@r10c/edge/routes';
import { FLEET, type Plane, SLICES } from '@r10c/slices';

import { workspaceRoot } from './catalog';

/**
 * The fleet as one landscape (#847): the origins a browser names, the edge,
 * the Next apps behind it, every service with the slice it runs, each store
 * beside its writer, and the engine each store lives on. Every box is read
 * from a register or the source tree at build time, so the drawing cannot
 * disagree with the fleet it shows.
 */

/** What a store is kept in. A store never spans two (ADR 0020). */
export type Engine = 'mongodb' | 'postgres' | 'redis' | 'object';

/** The engines in the order the last column draws them, and the bus. */
export const ENGINES: readonly Engine[] = [
  'mongodb',
  'postgres',
  'redis',
  'object',
];

/**
 * A store adapter's folder name under `packages/implementation/<store>/`, and
 * the engine it writes to. `fs` and `gcs` are one store's two adapters, the
 * lab's directory and the cloud's bucket (ADR 0081 §8), so both are `object`.
 */
const CELL_ENGINE: Readonly<Record<string, Engine>> = {
  mongo: 'mongodb',
  sql: 'postgres',
  redis: 'redis',
  fs: 'object',
  gcs: 'object',
};

/**
 * The stores with no engine cell of their own, and why. An idempotency store
 * is the claim collection its slice's Mongo cell keeps beside the domain;
 * `catalog-reference` and `sales-buyer-link` are written by their domain's
 * Mongo cell; `workflow` is the durable flow engine's own Postgres journal
 * (ADR 0066). A store that gains a cell must leave this table, and the
 * landscape spec fails until it does.
 */
export const ENGINE_WITHOUT_CELL: Readonly<Record<string, Engine>> = {
  'catalog-idempotency': 'mongodb',
  'catalog-reference': 'mongodb',
  'fulfilment-idempotency': 'mongodb',
  'sales-buyer-link': 'mongodb',
  'sales-idempotency': 'mongodb',
  'stock-idempotency': 'mongodb',
  workflow: 'postgres',
};

/** The engines a store's own cells write to, read from the source tree. */
export const cellEngines = (store: string): readonly Engine[] => [
  ...new Set(
    Object.entries(CELL_ENGINE)
      .filter(([folder]) =>
        existsSync(
          join(workspaceRoot, 'packages', 'implementation', store, folder),
        ),
      )
      .map(([, engine]) => engine),
  ),
];

/** Every engine a store resolves to: its cells', else the table's. */
export const enginesOf = (store: string): readonly Engine[] => {
  const cells = cellEngines(store);
  if (cells.length > 0) return cells;
  const listed = ENGINE_WITHOUT_CELL[store];
  return listed === undefined ? [] : [listed];
};

/** A port as the diagram writes it, `:3100`. */
export const address = (port: number): string => `:${port}`;

/** Words and values on one line of a box. */
export const spaced = (...parts: readonly (string | number)[]): string =>
  parts.join(' ');

export const COLUMN = {
  origin: 0,
  edge: 1,
  app: 2,
  service: 3,
  store: 4,
  engine: 5,
} as const;

export const BOX = { height: 44, gapX: 48, gapY: 10 } as const;

/** Each column as wide as its longest line: a service is `name :port`. */
export const WIDTHS: Readonly<Record<keyof typeof COLUMN, number>> = {
  origin: 140,
  edge: 200,
  app: 160,
  service: 270,
  store: 190,
  engine: 260,
};
const ORDER = Object.keys(COLUMN) as (keyof typeof COLUMN)[];
/** A service's box is taller: its name and port, then its slice. */
export const SERVICE_HEIGHT = 52;
export const HEADER = 40;
export const MARGIN = 16;

const columnWidth = (column: number) => WIDTHS[ORDER[column]];
const columnX = (column: number) =>
  MARGIN +
  ORDER.slice(0, column).reduce(
    (sum, name) => sum + WIDTHS[name] + BOX.gapX,
    0,
  );

export interface Box {
  readonly key: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PlacedOrigin extends Box {
  readonly origin: number;
  readonly app: string;
  readonly upstream: number;
}

export interface PlacedService extends Box {
  readonly project: string;
  readonly port: number;
  readonly slice: string;
  /** Publishes or subscribes to anything on the bus. */
  readonly onBus: boolean;
}

export interface PlacedStore extends Box {
  readonly name: string;
  readonly plane: Plane;
  readonly writer: string;
  readonly engines: readonly Engine[];
}

export interface PlacedEngine extends Box {
  readonly engine: Engine | 'bus';
}

export interface Link {
  readonly from: Box;
  readonly to: Box;
  readonly kind: 'route' | 'writes' | 'kept-in' | 'bus';
}

/**
 * Where everything sits. Services run down their column, each as tall as the
 * stores its slice writes, so a service and its stores share a band; the two
 * origins, the edge and the apps are centred against the whole band, and the
 * engines spread down the last column.
 */
export const landscape = () => {
  const active = SLICES.filter(slice => slice.status === 'active');
  const sliceOf = (project: string) =>
    active.find(slice => slice.deployments.includes(project));

  const services: PlacedService[] = [];
  const stores: PlacedStore[] = [];
  let y = MARGIN + HEADER;
  for (const { project, port } of FLEET) {
    const slice = sliceOf(project);
    if (slice === undefined) continue;
    const own = [...slice.stores].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const band = Math.max(
      SERVICE_HEIGHT,
      own.length * (BOX.height + BOX.gapY) - BOX.gapY,
    );
    services.push({
      key: project,
      project,
      port,
      slice: slice.name,
      onBus: slice.publishedEvents.length + slice.subscriptions.length > 0,
      x: columnX(COLUMN.service),
      width: columnWidth(COLUMN.service),
      y: y + (band - SERVICE_HEIGHT) / 2,
      height: SERVICE_HEIGHT,
    });
    own.forEach((store, row) => {
      stores.push({
        key: `store:${store.name}`,
        name: store.name,
        plane: store.plane,
        writer: slice.name,
        engines: enginesOf(store.name),
        x: columnX(COLUMN.store),
        width: columnWidth(COLUMN.store),
        y: y + row * (BOX.height + BOX.gapY),
        height: BOX.height,
      });
    });
    y += band + BOX.gapY * 2;
  }
  const bottom = y - BOX.gapY * 2;
  const middle = (MARGIN + HEADER + bottom) / 2;

  const stacked = <T>(
    items: readonly T[],
    column: number,
    place: (item: T, y: number) => Box & T,
  ) => {
    const total = items.length * (BOX.height + BOX.gapY * 4) - BOX.gapY * 4;
    return items.map((item, index) =>
      place(item, middle - total / 2 + index * (BOX.height + BOX.gapY * 4)),
    );
  };

  const origins: PlacedOrigin[] = stacked(
    ORIGINS.map(origin => ({
      origin: origin.origin,
      app: origin.app,
      upstream: upstreamOf(origin),
    })),
    COLUMN.origin,
    (origin, top) => ({
      ...origin,
      key: `origin:${origin.origin}`,
      x: columnX(COLUMN.origin),
      width: columnWidth(COLUMN.origin),
      y: top,
      height: BOX.height,
    }),
  );
  const apps: PlacedOrigin[] = origins.map(origin => ({
    ...origin,
    key: origin.app,
    x: columnX(COLUMN.app),
    width: columnWidth(COLUMN.app),
  }));
  const edgeHeight =
    origins.length * (BOX.height + BOX.gapY * 4) - BOX.gapY * 4;
  const edge: Box = {
    key: 'edge',
    x: columnX(COLUMN.edge),
    width: columnWidth(COLUMN.edge),
    y: middle - edgeHeight / 2,
    height: edgeHeight,
  };
  const engines: PlacedEngine[] = stacked(
    [...ENGINES, 'bus' as const].map(engine => ({ engine })),
    COLUMN.engine,
    (entry, top) => ({
      ...entry,
      key: `engine:${entry.engine}`,
      x: columnX(COLUMN.engine),
      width: columnWidth(COLUMN.engine),
      y: top,
      height: BOX.height,
    }),
  );
  const engineBox = (engine: Engine | 'bus') =>
    engines.find(entry => entry.engine === engine);

  const realtime = services.find(service => service.project === REALTIME.app);
  const links: Link[] = [
    ...origins.map(origin => ({ from: origin, to: edge, kind: 'route' as const })),
    ...apps.map(app => ({ from: edge, to: app, kind: 'route' as const })),
    ...(realtime === undefined
      ? []
      : [{ from: edge, to: realtime, kind: 'route' as const }]),
    ...stores.map(store => ({
      from: services.find(service => service.slice === store.writer) ?? store,
      to: store as Box,
      kind: 'writes' as const,
    })),
    ...stores.flatMap(store =>
      store.engines.flatMap(engine => {
        const to = engineBox(engine);
        return to === undefined
          ? []
          : [{ from: store as Box, to: to as Box, kind: 'kept-in' as const }];
      }),
    ),
  ];
  const bus = engineBox('bus');

  return {
    origins,
    edge,
    apps,
    services,
    stores,
    engines,
    links,
    bus,
    realtimePrefix: REALTIME.prefix,
    width: columnX(COLUMN.engine) + columnWidth(COLUMN.engine) + MARGIN,
    height: bottom + MARGIN,
    columnX,
  };
};
