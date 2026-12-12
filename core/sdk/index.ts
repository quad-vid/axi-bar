/** Public SDK surface: contract types plus the dependency-free validators. */
export * from './types';
export { validateManifest, validateModulesIndex, validateSettingsSchema } from './validate';
export type { IndexResult, ManifestResult, SettingsResult } from './validate';
