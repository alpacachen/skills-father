import { defineConfig, mergeConfig } from 'electron-vite';
import path from 'node:path';
import config from '../../electron.vite.config.mts';

// This config is used only by the two-build experiment. A regular build has
// no probe, synthetic profile, or alternate update source.
export default defineConfig((env) => {
  const base = config(env);
  return {
    ...base,
    main: mergeConfig(base.main, {
      resolve: { alias: { './services/app-updates.cjs': path.resolve('scripts/sparkle/trial-updates.cjs') } },
    }),
  };
});
