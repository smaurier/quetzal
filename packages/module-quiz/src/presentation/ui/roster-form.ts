import type { ExtraTime, ExtraTimeKind } from '../../domain/extra-time-kinds.js';

export interface StudentForm {
  firstName: string;
  lastName: string;
  extraTimeKind: ExtraTimeKind;
  extraTimePercent: string;
}

export interface StudentBody {
  firstName: string;
  lastName: string | null;
  extraTimeKind: ExtraTimeKind;
  extraTimePercent: number | null;
}

export type RosterErrorKey =
  | 'error.nameTaken'
  | 'error.invalidName'
  | 'error.invalidExtraTime'
  | 'error.full'
  | 'error.inUse'
  | 'error.generic';

export type StudentBodyReading = { ok: true; body: StudentBody } | { ok: false; key: RosterErrorKey };

/** Digits only: `Number` would read « 12.5 » or « 1e2 », and 0 for a blank. */
function wholeNumber(text: string): number | null {
  const trimmed = text.trim();
  return /^\d+$/.test(trimmed) ? Number(trimmed) : null;
}

/** The name is judged by the domain on the server; only the percentage's shape is read here. */
export function studentBody(form: StudentForm): StudentBodyReading {
  const lastName = form.lastName.trim() === '' ? null : form.lastName;
  if (form.extraTimeKind !== 'custom') {
    return { ok: true, body: { firstName: form.firstName, lastName, extraTimeKind: form.extraTimeKind, extraTimePercent: null } };
  }
  const percent = wholeNumber(form.extraTimePercent);
  if (percent === null) return { ok: false, key: 'error.invalidExtraTime' };
  return { ok: true, body: { firstName: form.firstName, lastName, extraTimeKind: 'custom', extraTimePercent: percent } };
}

const KEY_OF_CODE: Readonly<Record<string, RosterErrorKey>> = {
  student_name_taken_error: 'error.nameTaken',
  invalid_student_name_error: 'error.invalidName',
  invalid_extra_time_error: 'error.invalidExtraTime',
  roster_full_error: 'error.full',
  roster_in_use_error: 'error.inUse',
};

/** Read without `as`: the body comes from the network, and an infrastructure refusal has no JSON at all. */
export function rosterErrorKey(body: unknown): RosterErrorKey {
  if (typeof body !== 'object' || body === null || !('error' in body) || typeof body.error !== 'string') {
    return 'error.generic';
  }
  return KEY_OF_CODE[body.error] ?? 'error.generic';
}

export function extraTimeDisplay(extraTime: ExtraTime): {
  key: 'extraTimeShowNone' | 'extraTimeShowOneThird' | 'extraTimeShowCustom';
  values: { percent?: number };
} {
  switch (extraTime.kind) {
    case 'none':
      return { key: 'extraTimeShowNone', values: {} };
    case 'one_third':
      return { key: 'extraTimeShowOneThird', values: {} };
    case 'custom':
      return { key: 'extraTimeShowCustom', values: { percent: extraTime.percent } };
  }
}
