import { Text } from '@entifix/react-controls/primitives';

/**
 * How buyers rated an offering, as a card and a product page show it (ADR
 * 0094): a short line painted, and the whole phrase spoken, so a screen
 * reader never reads a star glyph. Plain labels in, so it renders the same
 * in a server page and a spec.
 */
export function RatingLine({
  short,
  spoken,
  testId,
}: {
  readonly short: string;
  readonly spoken: string;
  readonly testId: string;
}) {
  return (
    <Text muted data-testid={testId}>
      <span aria-hidden="true">{short}</span>
      <span className="sr-only">{spoken}</span>
    </Text>
  );
}
