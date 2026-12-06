import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { type DocsSource, guidesSource } from '@entifix/docs-engine';
import {
  CAPABILITIES,
  type Capability,
  type Vertical,
  VERTICALS,
} from '@r10c/capabilities';

import { workspaceRoot } from './catalog';
import { docsCopy } from './copy';
import { rolesGranting } from './use-cases';

export const GUIDES_FOLDER = 'guides';

/** The guides are written in Spanish, the language of the merchants they are for (Q26). */
export const GUIDES_LOCALE = 'es';

const DIRECTORY = join(workspaceRoot, 'apps/docs-site/content/guides');

/** A `:use-case[id]` citation, as the engine's directive reads it. */
const CITATION = /:use-case\[([^\]]+)\]/g;

export interface GuideFile {
  /** The file's name without `.md`: the vertical the guide is for. */
  readonly name: string;
  readonly markdown: string;
}

const readGuides = (): readonly GuideFile[] =>
  readdirSync(DIRECTORY)
    .filter(file => file.endsWith('.md'))
    .map(file => ({
      name: file.slice(0, -'.md'.length),
      markdown: readFileSync(join(DIRECTORY, file), 'utf8'),
    }));

const isVertical = (name: string): name is Vertical =>
  (VERTICALS as readonly string[]).includes(name);

const citesFor = (capability: Capability, vertical: Vertical) =>
  capability.verticals === 'all' || capability.verticals.includes(vertical);

/**
 * What a guide may cite (ADR 0080 §6). Each guide is named for its vertical,
 * and a use case that declares other verticals is not something that vertical
 * does — the device filter in a hardware guide, say. An unknown id is the
 * engine's to refuse; this refuses the id that exists but does not apply.
 */
export const guideProblems = (
  guides: readonly GuideFile[],
  capabilities: readonly Capability[] = CAPABILITIES,
): readonly string[] =>
  guides.flatMap(({ name, markdown }) => {
    if (!isVertical(name)) {
      return [
        `guides/${name}.md is named for no vertical (${VERTICALS.join(', ')})`,
      ];
    }
    return [...markdown.matchAll(CITATION)].flatMap(([, id = '']) => {
      const capability = capabilities.find(entry => entry.id === id);
      return capability !== undefined && !citesFor(capability, name)
        ? [
            `guides/${name}.md cites '${id}', which is for ${(capability.verticals as readonly string[]).join(', ')}, not ${name}`,
          ]
        : [];
    });
  });

/**
 * Why a use case a merchant's screens show is in no vertical guide. A guide is
 * for the store's own people, so two kinds stay out, and each is checked
 * rather than taken on trust: `operator` — some permission it needs is held by
 * no store role (`admin` or `user`), so only the platform's staff reach it;
 * `own-session` — it acts on the signed-in person's own session, from their
 * account page, whatever store they work in.
 */
export type OutsideGuides = 'operator' | 'own-session';

export const OUTSIDE_GUIDES: Readonly<Record<string, OutsideGuides>> = {
  'authn:user-identity:sign-out-others': 'own-session',
  'authn:user-device:sign-out-session': 'own-session',
  'catalog-reference:product-brand:retire': 'operator',
  'catalog-reference:product-brand:restore': 'operator',
  'catalog-reference:product-category:retire': 'operator',
  'catalog-reference:product-category:restore': 'operator',
  'catalog-reference:device-model:retire': 'operator',
  'catalog-reference:device-model:restore': 'operator',
  'settlement-management:agreement:write': 'operator',
  'settlement-management:settlement-run:write': 'operator',
};

const STORE_ROLES = ['admin', 'user'];

/**
 * What a guide leaves out (ADR 0095 §4): every implemented use case with a
 * screen, for the guide's vertical, that the guide does not cite — unless
 * {@link OUTSIDE_GUIDES} says why, and the reason holds.
 */
export const uncitedProblems = (
  guides: readonly GuideFile[],
  capabilities: readonly Capability[] = CAPABILITIES,
): readonly string[] => [
  ...Object.entries(OUTSIDE_GUIDES).flatMap(([id, reason]) => {
    const capability = capabilities.find(entry => entry.id === id);
    if (capability === undefined)
      return [`OUTSIDE_GUIDES names '${id}', which the register lacks`];
    const holds =
      reason === 'operator'
        ? capability.permissions.some(
            permission =>
              !rolesGranting(permission).some(role =>
                STORE_ROLES.includes(role),
              ),
          )
        : capability.screens.length > 0 &&
          capability.screens.every(screen =>
            screen.startsWith('page:/account'),
          );
    return holds
      ? []
      : [
          `'${id}' is not ${reason === 'operator' ? 'operator-only' : 'on the own account page'}`,
        ];
  }),
  ...guides.flatMap(({ name, markdown }) => {
    if (!isVertical(name)) return [];
    const cited = new Set([...markdown.matchAll(CITATION)].map(([, id]) => id));
    return capabilities
      .filter(
        capability =>
          capability.status === 'implemented' &&
          capability.screens.length > 0 &&
          citesFor(capability, name) &&
          OUTSIDE_GUIDES[capability.id] === undefined &&
          !cited.has(capability.id),
      )
      .map(capability => `guides/${name}.md never cites '${capability.id}'`);
  }),
];

/** The vertical guides, refused at build when one cites what its vertical does not do. */
export const verticalGuidesSource = (): DocsSource => {
  const guides = readGuides();
  const problems = [...guideProblems(guides), ...uncitedProblems(guides)];
  if (problems.length > 0) {
    throw new Error(`docs-site: ${problems.join('; ')}`);
  }
  return guidesSource({
    directory: DIRECTORY,
    folder: GUIDES_FOLDER,
    title: docsCopy(GUIDES_LOCALE).guides.title,
  });
};
