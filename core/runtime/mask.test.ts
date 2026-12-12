import { describe, expect, it } from 'vitest';
import { maskSecrets } from './mask';

describe('maskSecrets', () => {
  it('masks Authorization headers and bearer tokens', () => {
    expect(maskSecrets('Authorization: Bearer abc123')).toBe('Authorization: [masked]');
    expect(maskSecrets('{"Authorization":"Bearer abc123"}')).not.toContain('abc123');
    expect(maskSecrets('failed with bearer abc.def-1 here')).toBe(
      'failed with Bearer [masked] here',
    );
  });
  it('leaves other text alone', () => {
    expect(maskSecrets('network down')).toBe('network down');
  });
});
