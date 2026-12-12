import { describe, expect, it } from 'vitest';
import { validateManifest } from '../../../core/sdk';
import manifest from '../manifest.json';
import { COLLECTIONS } from '../content/collections';
import { readSettings, readState, readTrack, sameMonitor } from './shared';

describe('shared', () => {
  it('the manifest is valid and declares the stage, panel and providers', () => {
    const result = validateManifest(manifest);
    expect(result.ok).toBe(true);
    expect(manifest.stage).toBe('stage.js');
    expect(manifest.permissions.providers.toSorted()).toEqual(['glazewm', 'media', 'spectrum']);
    // The collection setting offers exactly the registered collections.
    expect(manifest.settings.properties.collection.enum).toEqual(COLLECTIONS.map((c) => c.id));
  });

  it('maps settings, with defaults for anything missing or unknown', () => {
    expect(readSettings(undefined)).toEqual({
      scale: 0.5,
      fps: 60,
      windows: true,
      flashes: 1,
      speed: 1,
      autostart: false,
      collection: 'default',
    });
    expect(
      readSettings({
        quality: 'high',
        fps: '30',
        windows: false,
        flashes: 'soft',
        speed: 'wild',
        autostart: true,
        collection: 'backrooms',
      }),
    ).toEqual({
      scale: 0.75,
      fps: 30,
      windows: false,
      flashes: 0.5,
      speed: 1.4,
      autostart: true,
      collection: 'backrooms',
    });
    expect(
      readSettings({ quality: 'ultra', flashes: 'off', speed: 'x', collection: 'vaporwave' }),
    ).toMatchObject({
      scale: 0.5,
      flashes: 0,
      speed: 1,
      collection: 'default',
    });
  });

  it('reads the current media track without bidi controls', () => {
    expect(readTrack({ currentSession: { title: ' A‮b ', artist: 'C' } })).toEqual({
      title: 'Ab',
      artist: 'C',
    });
    expect(readTrack({ currentSession: { title: 1 } })).toBeNull();
    expect(readTrack(null)).toBeNull();
  });

  it('reads stage state messages', () => {
    expect(readState({ running: false })).toBeNull();
    expect(readState('x')).toBeNull();
    expect(readState({ running: true, meter: [0.5, 'x'], bpm: 'fast' })).toEqual({
      running: true,
      scene: 'black',
      section: 'silence',
      bpm: 0,
      confidence: 0,
      meter: [0.5, 0],
      track: '',
      hidden: false,
      monitor: null,
      collection: 'default',
    });
    expect(readState({ running: true, collection: 'backrooms' })?.collection).toBe('backrooms');
    expect(readState({ running: true, collection: 's3rl' })?.collection).toBe('s3rl');
    expect(readSettings({ collection: 's3rl' }).collection).toBe('s3rl');
    expect(readState({ running: true, collection: 'nope' })?.collection).toBe('default');
  });

  it("matches stage messages to this window's monitor", () => {
    expect(sameMonitor({ monitor: 'A' }, 'A')).toBe(true);
    expect(sameMonitor({ monitor: 'B' }, 'A')).toBe(false);
    expect(sameMonitor({ monitor: 'B' }, null)).toBe(true);
    expect(sameMonitor({ monitor: null }, 'A')).toBe(true);
    expect(sameMonitor('x', 'A')).toBe(true);
    expect(readState({ running: true, monitor: 'A' })?.monitor).toBe('A');
  });
});
