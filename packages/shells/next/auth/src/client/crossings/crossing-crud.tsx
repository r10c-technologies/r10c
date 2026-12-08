'use client';

import { makeEntityCrud } from '@entifix/next-shell';
import { Crossing } from '@r10c/business-ts-authn';

import { useCrossingAdapters } from './crossing-adapters';

/** Where the record of every crossing is read. */
export const CROSSINGS_PATH = '/crossings';

/** The list shows who went in, where, why, and how it ended. */
const CROSSING_LIST_VIEW = {
  hiddenColumns: ['id', 'operatorUserId', 'endsAt'],
} as const;

/**
 * Accesos de la plataforma (ADR 0012): every operator crossing, read-only.
 * Narrowed by auth-service rather than here — the operator reads every one,
 * a shop's admin the crossings into their own shop, which is that shop's
 * access log — so one screen serves both.
 */
export const crossingCrud = makeEntityCrud(Crossing, {
  useAdapters: useCrossingAdapters,
  basePath: CROSSINGS_PATH,
  catalogKey: 'crossing',
  repository: 'crossingRest',
  metadata: 'metadata',
  useCases: 'crossingUseCases',
  hiddenFields: ['id', 'operatorUserId'],
  useListView: () => CROSSING_LIST_VIEW,
});

export const CrossingListPage = crossingCrud.ListPage;
export const CrossingSingleViewPage = crossingCrud.SingleViewPage;
