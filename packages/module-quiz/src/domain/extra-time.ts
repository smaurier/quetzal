import { InvalidExtraTimeError } from './errors.js';
import {
  CUSTOM_EXTRA_TIME_MAX,
  CUSTOM_EXTRA_TIME_MIN,
  EXTRA_TIME_KINDS,
  type ExtraTime,
  type ExtraTimeKind,
} from './extra-time-kinds.js';

export { CUSTOM_EXTRA_TIME_MAX, CUSTOM_EXTRA_TIME_MIN, EXTRA_TIME_KINDS, type ExtraTime, type ExtraTimeKind };

function isExtraTimeKind(value: string): value is ExtraTimeKind {
  return (EXTRA_TIME_KINDS as readonly string[]).includes(value);
}

export function extraTimeOf(kind: string, percent: number | null): ExtraTime {
  if (!isExtraTimeKind(kind)) throw new InvalidExtraTimeError(`forme inconnue ${kind}`);
  if (kind !== 'custom') {
    if (percent !== null) throw new InvalidExtraTimeError(`pourcentage sur la forme ${kind}`);
    return { kind };
  }
  if (percent === null) throw new InvalidExtraTimeError('pourcentage manquant');
  if (!Number.isInteger(percent) || percent < CUSTOM_EXTRA_TIME_MIN || percent > CUSTOM_EXTRA_TIME_MAX) {
    throw new InvalidExtraTimeError(`pourcentage hors de ${String(CUSTOM_EXTRA_TIME_MIN)} à ${String(CUSTOM_EXTRA_TIME_MAX)}`);
  }
  return { kind, percent };
}
