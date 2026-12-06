'use client';

import {
  Alert,
  Card,
  HeadingOne,
  Lead,
  Overline,
  Stack,
  StatusTag,
  Text,
  useT,
} from '@entifix/react-controls/primitives';

import type { ModuleRow, ModuleStatus } from '../server/modules-page';

const TONE: Record<ModuleStatus, 'success' | 'danger' | 'neutral'> = {
  ready: 'success',
  unreachable: 'danger',
  'not-provisioned': 'neutral',
};

/**
 * The organization's modules as a list: each one's name, and a tag saying
 * whether it is working, not answering, or not part of the plan. `undefined`
 * is a read that failed, and says so rather than listing nothing.
 */
export function ModulesView({
  rows,
}: {
  readonly rows: readonly ModuleRow[] | undefined;
}) {
  const t = useT('r10c');
  return (
    <Stack gap="l">
      <header>
        <Stack gap="2xs">
          <Overline>{t('auth.modules.overline')}</Overline>
          <HeadingOne>{t('auth.modules.title')}</HeadingOne>
          <Lead>{t('auth.modules.subtitle')}</Lead>
        </Stack>
      </header>
      {rows === undefined ? (
        <Alert tone="warning" data-testid="modules-failed">
          {t('auth.modules.failed')}
        </Alert>
      ) : (
        <Card>
          <ul className="m-0 flex list-none flex-col gap-s p-0">
            {rows.map(row => (
              <li
                key={row.domain}
                className="flex flex-wrap items-center justify-between gap-s"
                data-testid={`module-${row.domain}`}
              >
                <Text weight="semibold">
                  {t(`auth.modules.names.${row.domain}`)}
                </Text>
                <StatusTag tone={TONE[row.status]}>
                  {t(`auth.modules.status.${row.status}`)}
                </StatusTag>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Stack>
  );
}
