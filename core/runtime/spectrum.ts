/**
 * The `spectrum` provider: what the default playback device is playing, as band levels, from the native
 * helper `bin\axi-audio.exe` (WASAPI loopback, bin/AxiAudio.cs). It looks like any Zebar provider to
 * `createProviders` (same handle, same ref counting and retry ladder), but it is a child process of this
 * window: one helper per window that subscribes, killed when the last subscriber leaves.
 *
 * The helper runs in `watch` mode: it exits when stdin stays quiet for 8 s, so the handle writes a
 * heartbeat line every 2 s. Zebar keeps a widget's children when its page reloads; the heartbeat makes
 * sure such an orphan dies on its own.
 */
import { realTimers, type Timers } from './timers';
import type { ProviderHandle, SpawnedProcess, ZebarPort } from './zebar';

export const AUDIO_HELPER_EXE = 'axi-audio.exe';
/** Must equal `$script:AudioArgsRegex` in bin/AxiBar.psm1. */
export const AUDIO_HELPER_ARGS = ['capture', '60', 'watch'] as const;
export const SPECTRUM_BANDS = 48;
export const HEARTBEAT_MS = 2000;
const STDERR_LIMIT = 200;

export function audioHelperPath(packDir: string): string {
  return `${packDir}\\bin\\${AUDIO_HELPER_EXE}`;
}

/** One analysis frame. Levels are 0..1 (the helper sends 0..255). */
export interface SpectrumFrame {
  /** Helper clock, ms since it started. */
  t: number;
  sampleRate: number;
  rms: number;
  peak: number;
  /** True while nothing has played for 2 s (the helper then sends 4 frames per second). */
  silent: boolean;
  /** 48 log-spaced bands, 30 Hz to 16 kHz. */
  bands: number[];
}

const level = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(Math.max(value, 0), 255) / 255
    : undefined;

/** Parses one helper line; anything malformed is `null`. */
export function parseSpectrumLine(line: string): SpectrumFrame | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.t !== 'number' || !Number.isFinite(o.t)) return null;
  if (!Array.isArray(o.b) || o.b.length !== SPECTRUM_BANDS) return null;
  const bands: number[] = [];
  for (const value of o.b as unknown[]) {
    const v = level(value);
    if (v === undefined) return null;
    bands.push(v);
  }
  const rms = level(o.r);
  const peak = level(o.p);
  if (rms === undefined || peak === undefined) return null;
  return {
    t: o.t,
    sampleRate: typeof o.sr === 'number' && o.sr > 0 ? o.sr : 48000,
    rms,
    peak,
    silent: o.s === 1,
    bands,
  };
}

export interface SpectrumHandleOptions {
  port: Pick<ZebarPort, 'shellSpawn' | 'kill' | 'write' | 'packDir'>;
  timers?: Timers;
}

const message = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** A provider handle backed by the helper process. Errors (spawn failure, exit) go to `onError`. */
export function createSpectrumHandle(options: SpectrumHandleOptions): ProviderHandle {
  const { port } = options;
  const timers = options.timers ?? realTimers;
  const outputs: ((output: unknown) => void)[] = [];
  const errors: ((error: string) => void)[] = [];
  let output: unknown = null;
  let error: string | null = null;
  let child: SpawnedProcess | null = null;
  let heartbeat: unknown = null;
  let generation = 0;
  let stopped = false;
  let stderrTail = '';

  const fail = (text: string): void => {
    output = null;
    error = text;
    for (const cb of errors) cb(text);
  };

  const stopHeartbeat = (): void => {
    if (heartbeat !== null) timers.clearTimeout(heartbeat);
    heartbeat = null;
  };

  const beat = (pid: number, gen: number): void => {
    heartbeat = timers.setTimeout(() => {
      heartbeat = null;
      if (gen !== generation || stopped) return;
      port.write(pid, '\n').catch(() => undefined);
      beat(pid, gen);
    }, HEARTBEAT_MS);
  };

  const killCurrent = async (): Promise<void> => {
    stopHeartbeat();
    const current = child;
    child = null;
    if (current) await port.kill(current.pid).catch(() => undefined);
  };

  const start = async (): Promise<void> => {
    const gen = ++generation;
    stderrTail = '';
    let proc: SpawnedProcess;
    try {
      proc = await port.shellSpawn(audioHelperPath(port.packDir()), AUDIO_HELPER_ARGS);
    } catch (spawnError) {
      if (gen === generation && !stopped) fail(`axi-audio could not start: ${message(spawnError)}`);
      return;
    }
    if (gen !== generation || stopped) {
      await port.kill(proc.pid).catch(() => undefined);
      return;
    }
    child = proc;
    proc.onStdout((line) => {
      if (gen !== generation) return;
      const frame = parseSpectrumLine(line);
      if (!frame) return;
      output = frame;
      error = null;
      for (const cb of outputs) cb(frame);
    });
    proc.onStderr((line) => {
      if (gen === generation) stderrTail = line.slice(0, STDERR_LIMIT);
    });
    proc.onExit((status) => {
      if (gen !== generation || stopped) return;
      child = null;
      stopHeartbeat();
      const tail = stderrTail ? `: ${stderrTail}` : '';
      fail(`axi-audio exited (code ${String(status.code)})${tail}`);
    });
    beat(proc.pid, gen);
  };

  void start();

  return {
    get output() {
      return output;
    },
    get error() {
      return error;
    },
    onOutput(cb) {
      outputs.push(cb);
    },
    onError(cb) {
      errors.push(cb);
    },
    async restart() {
      if (stopped) return;
      await killCurrent();
      await start();
    },
    async stop() {
      stopped = true;
      generation += 1;
      await killCurrent();
    },
  };
}
