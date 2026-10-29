import { Config } from '@remotion/cli/config';

// @eli5/core uses nodenext-style `./x.js` specifiers for TS sources; map them for webpack
// (same override as apps/pipeline/src/stages/render.ts) so `pnpm studio` can bundle.
Config.overrideWebpackConfig((config) => ({
  ...config,
  resolve: {
    ...config.resolve,
    extensionAlias: { ...config.resolve?.extensionAlias, '.js': ['.ts', '.tsx', '.js'] },
  },
}));
