import type { Tone } from './Record';

export function statusTone(status: string | null | undefined, tones: Readonly<Record<string, Tone>>): Tone {
  if (!status) return 'neutral';
  return Object.hasOwn(tones, status) ? tones[status] : 'accent';
}
