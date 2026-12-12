// Parsing shared by the chip (index.ts) and the panel. The Zebar `media` output is untrusted:
// every reader degrades to "unknown" instead of throwing.

export interface MediaSession {
  sessionId: string;
  title?: string;
  artist?: string;
  isPlaying: boolean;
}

export interface MediaInfo {
  /** Current session first, then the others in provider order, without duplicates. */
  sessions: MediaSession[];
  /** Only set when the provider reports a valid current session and at least one session. */
  current?: MediaSession;
}

export type MediaControl = 'play' | 'pause' | 'togglePlayPause' | 'next' | 'previous';

export interface Warn {
  warn(...args: unknown[]): void;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

// Bidi embeddings/overrides (U+202A-202E) and isolates (U+2066-2069) could reorder the
// surrounding UI text, so a title never carries them.
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/g;

export function sanitizeText(text: string): string {
  return text.replace(BIDI_CONTROLS, '').trim();
}

function readText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  return sanitizeText(value) || undefined;
}

function readSession(value: unknown): MediaSession | undefined {
  const raw = record(value);
  if (typeof raw?.sessionId !== 'string' || raw.sessionId === '') return undefined;
  const title = readText(raw.title);
  const artist = readText(raw.artist);
  return {
    sessionId: raw.sessionId,
    ...(title === undefined ? {} : { title }),
    ...(artist === undefined ? {} : { artist }),
    isPlaying: raw.isPlaying === true,
  };
}

export function readMedia(value: unknown): MediaInfo {
  const output = record(value);
  const all = Array.isArray(output?.allSessions)
    ? (output.allSessions as unknown[]).map(readSession).filter((session) => session !== undefined)
    : [];
  const current = readSession(output?.currentSession);
  if (all.length === 0 || current === undefined) {
    return { sessions: all };
  }
  return {
    sessions: [current, ...all.filter((session) => session.sessionId !== current.sessionId)],
    current,
  };
}

export function trackLabel(session: MediaSession, showArtist = true): string {
  const artist = showArtist ? session.artist : undefined;
  if (artist && session.title) return `${artist} — ${session.title}`;
  return session.title ?? artist ?? 'Unknown track';
}

/** Calls `output[name]({sessionId})` as a method; a missing or failing control only warns. */
export function callControl(
  output: unknown,
  name: MediaControl,
  sessionId: string,
  log: Warn,
): void {
  const fn = record(output)?.[name];
  if (typeof fn !== 'function') {
    log.warn(`media: control "${name}" is not available`);
    return;
  }
  const fail = (error: unknown): void => {
    log.warn(`media: ${name} failed: ${error instanceof Error ? error.message : String(error)}`);
  };
  try {
    const result: unknown = (fn as (this: unknown, o: { sessionId: string }) => unknown).call(
      output,
      { sessionId },
    );
    if (typeof (result as { then?: unknown } | null)?.then === 'function') {
      (result as Promise<unknown>).then(undefined, fail);
    }
  } catch (error) {
    fail(error);
  }
}
