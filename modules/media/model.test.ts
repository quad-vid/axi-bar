import { describe, expect, it, vi } from 'vitest';
import { callControl, readMedia, sanitizeText, trackLabel } from './model';

const session = (extra: Record<string, unknown> = {}) => ({
  sessionId: 's1',
  title: 'Aruarian Dance',
  artist: 'Nujabes',
  isPlaying: true,
  isCurrentSession: true,
  ...extra,
});

describe('sanitizeText', () => {
  it('strips bidi embeddings, overrides and isolates, then trims', () => {
    expect(sanitizeText('\u202Eevil\u202C \u2066x\u2069 ')).toBe('evil x');
  });
});

describe('trackLabel', () => {
  it('joins artist and title, and degrades gracefully', () => {
    expect(trackLabel({ sessionId: 'a', title: 'T', artist: 'A', isPlaying: false })).toBe('A — T');
    expect(trackLabel({ sessionId: 'a', title: 'T', isPlaying: false })).toBe('T');
    expect(trackLabel({ sessionId: 'a', artist: 'A', isPlaying: false })).toBe('A');
    expect(trackLabel({ sessionId: 'a', isPlaying: false })).toBe('Unknown track');
    expect(trackLabel({ sessionId: 'a', title: 'T', artist: 'A', isPlaying: false }, false)).toBe(
      'T',
    );
  });
});

describe('readMedia', () => {
  it('returns no sessions for null, junk, or a missing list', () => {
    for (const value of [null, undefined, 3, 'x', [], {}]) {
      expect(readMedia(value)).toEqual({ sessions: [] });
    }
  });

  it('puts the current session first and keeps the others in order', () => {
    const value = {
      currentSession: session({ sessionId: 'b' }),
      allSessions: [session({ sessionId: 'a' }), session({ sessionId: 'b' })],
    };
    const media = readMedia(value);
    expect(media.sessions.map((s) => s.sessionId)).toEqual(['b', 'a']);
    expect(media.current?.sessionId).toBe('b');
  });

  it('has no current session when currentSession is null or allSessions is empty', () => {
    expect(readMedia({ currentSession: null, allSessions: [session()] }).current).toBeUndefined();
    expect(readMedia({ currentSession: session(), allSessions: [] }).current).toBeUndefined();
  });

  it('drops sessions without a string id and treats bad fields as unknown', () => {
    const media = readMedia({
      currentSession: session({ title: 42, artist: '\u202E', isPlaying: 'yes' }),
      allSessions: [
        session({ title: 42, artist: '\u202E', isPlaying: 'yes' }),
        { title: 'x' },
        null,
      ],
    });
    expect(media.sessions).toEqual([{ sessionId: 's1', isPlaying: false }]);
  });

  it('sanitizes titles and artists', () => {
    const media = readMedia({
      currentSession: session({ title: '\u202ETitle', artist: 'Art\u2067ist' }),
      allSessions: [session()],
    });
    expect(media.current).toMatchObject({ title: 'Title', artist: 'Artist' });
  });
});

describe('callControl', () => {
  it('calls the control as a method with the session id', () => {
    const output = {
      seen: undefined as unknown,
      next(this: { seen: unknown }, o: unknown) {
        this.seen = o;
      },
    };
    const warn = vi.fn();
    callControl(output, 'next', 's1', { warn });
    expect(output.seen).toEqual({ sessionId: 's1' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('warns when the control is missing, not a function, throws, or rejects', async () => {
    const warn = vi.fn();
    callControl({}, 'next', 's1', { warn });
    callControl({ next: 1 }, 'next', 's1', { warn });
    callControl(
      {
        next: () => {
          throw new Error('boom');
        },
      },
      'next',
      's1',
      { warn },
    );
    callControl({ next: () => Promise.reject(new Error('async')) }, 'next', 's1', { warn });
    await Promise.resolve();
    await Promise.resolve();
    expect(warn).toHaveBeenCalledTimes(4);
  });
});
