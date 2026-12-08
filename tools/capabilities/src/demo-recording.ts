/**
 * The demo's backup recordings (#708): the same live walks the demo script is
 * checked by, filmed. `DEMO_RECORD=1` turns every walked step into a 1280×720
 * video under `dist/demo-recordings/<app>/`, one folder per step, so a
 * presenter whose network fails plays the step instead of clicking it.
 *
 * ⚠️ It extends the config rather than passing `use` through the preset's
 * `overrides`: those merge shallowly, and a `use` there drops the preset's
 * `baseURL`. Typed structurally so this register carries no Playwright.
 */
export interface RecordableConfig {
  readonly use?: object;
  readonly outputDir?: string;
}

export const DEMO_RECORDING_SIZE = { width: 1280, height: 720 } as const;

export const withDemoRecording = <C extends RecordableConfig>(
  config: C,
  options: {
    readonly app: string;
    readonly workspaceRoot: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
  },
): C => {
  const env = options.env ?? process.env;
  if (env['DEMO_RECORD'] !== '1') return config;
  return {
    ...config,
    use: {
      ...config.use,
      video: { mode: 'on', size: DEMO_RECORDING_SIZE },
    },
    outputDir: `${options.workspaceRoot}/dist/demo-recordings/${options.app}`,
  };
};
