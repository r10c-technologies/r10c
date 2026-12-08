import { describe, expect, it } from 'vitest';

import { DEMO_RECORDING_SIZE, withDemoRecording } from './demo-recording.js';

const base = { use: { baseURL: 'http://localhost:3001' }, outputDir: 'x' };
const options = { app: 'back-office-app', workspaceRoot: '/repo' };

describe('withDemoRecording', () => {
  it('leaves the config alone unless DEMO_RECORD is 1', () => {
    expect(withDemoRecording(base, { ...options, env: {} })).toBe(base);
    expect(
      withDemoRecording(base, { ...options, env: { DEMO_RECORD: 'yes' } }),
    ).toBe(base);
  });

  it('films every test and keeps the preset’s use', () => {
    const recorded = withDemoRecording(base, {
      ...options,
      env: { DEMO_RECORD: '1' },
    });
    expect(recorded.use).toEqual({
      baseURL: 'http://localhost:3001',
      video: { mode: 'on', size: DEMO_RECORDING_SIZE },
    });
    expect(recorded.outputDir).toBe(
      '/repo/dist/demo-recordings/back-office-app',
    );
  });

  it('reads the process environment by default', () => {
    expect(withDemoRecording(base, options)).toBe(base);
  });
});
