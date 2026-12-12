import type { Readable } from '../sdk/types';
import type { ModuleHost } from '../slots/host';
import type { ItemView } from '../slots/output';

/** What the bar needs to draw one entry: an item view (script/stream) or a module host (ui). */
export type BarRuntime = { view: Readable<ItemView>; onaction?: () => void } | { host: ModuleHost };
