export interface AudioBinding {
  readonly source: 'bass' | 'kick';
  readonly amount: number;
}

/** Applies signed audio contributions and bounds the value sent to an effect. */
export function modulate(
  base: number,
  bindings: readonly AudioBinding[],
  audio: Readonly<Record<AudioBinding['source'], number>>,
  min: number,
  max: number,
): number {
  const value = bindings.reduce(
    (sum, binding) => sum + audio[binding.source] * binding.amount,
    base,
  );
  return Math.max(min, Math.min(max, value));
}
