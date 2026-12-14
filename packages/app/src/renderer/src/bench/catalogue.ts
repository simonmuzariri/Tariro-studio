/**
 * The part catalogue in the app (the parts themselves are in @tariro-studio/core): the models and
 * pictures that ship with the app, found by file name.
 */
import { CATALOGUE_PREFIX, type CatalogueEntry, type CustomPart, type PartAsset } from '@tariro-studio/core';

export { CATALOGUE, CATALOGUE_GROUPS, catalogueDef, searchCatalogue, type CatalogueEntry } from '@tariro-studio/core';

const MODELS = import.meta.glob<string>('@workbench-parts/catalogue/*.glb', { eager: true, query: '?url', import: 'default' });
const THUMBS = import.meta.glob<string>('@workbench-parts/catalogue/thumbs/*.png', { eager: true, query: '?url', import: 'default' });
const byFile = (all: Record<string, string>): Map<string, string> => new Map(Object.entries(all).map(([path, url]) => [path.replace(/^.*\//, ''), url]));
const modelUrls = byFile(MODELS);
const thumbUrls = byFile(THUMBS);

/** The picture of a catalogue part (for the parts list). */
export const catalogueThumb = (e: CatalogueEntry): string | undefined => thumbUrls.get(e.file.replace(/\.glb$/, '.png'));
/** The picture of a built-in part ('led.png' in thumbs/builtin-…), if one was made. */
export const builtinThumb = (kind: string): string | undefined => thumbUrls.get(`builtin-${kind}.png`);

/** The app's own file for a catalogue part's model asset, or undefined for an asset the learner imported. */
export function catalogueModelUrl(a: PartAsset): string | undefined {
  if (a.data !== '' || !a.name.startsWith(CATALOGUE_PREFIX)) return undefined;
  return modelUrls.get(a.name.slice(CATALOGUE_PREFIX.length));
}

/** Whether a part of the learner's kind came from the catalogue. */
export const isCatalogueDef = (def: CustomPart): boolean => (def.assets ?? []).some((a) => catalogueModelUrl(a) !== undefined);
