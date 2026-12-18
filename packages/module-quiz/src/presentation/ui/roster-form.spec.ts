import { describe, expect, it } from 'vitest';
import { extraTimeDisplay, rosterErrorKey, studentBody } from './roster-form.js';

/**
 * The roster editor's logic, out of the JSX to be provable: the repository has no jsdom, and its
 * convention is to keep the JSX as wiring (cf. `nouvelle-seance.ts`).
 */
describe('studentBody', () => {
  const form = { firstName: 'Lucas', lastName: 'M.', extraTimeKind: 'none', extraTimePercent: '' } as const;

  it('envoie un nom vide comme une absence de nom', () => {
    expect(studentBody({ ...form, lastName: '   ' })).toEqual({
      ok: true,
      body: { firstName: 'Lucas', lastName: null, extraTimeKind: 'none', extraTimePercent: null },
    });
  });

  it('n envoie aucun pourcentage pour le tiers-temps, même saisi', () => {
    expect(studentBody({ ...form, extraTimeKind: 'one_third', extraTimePercent: '40' })).toEqual({
      ok: true,
      body: { firstName: 'Lucas', lastName: 'M.', extraTimeKind: 'one_third', extraTimePercent: null },
    });
  });

  it('envoie le pourcentage d un temps en plus personnalisé', () => {
    const read = studentBody({ ...form, extraTimeKind: 'custom', extraTimePercent: ' 50 ' });
    expect(read.ok && read.body.extraTimePercent).toBe(50);
  });

  it('refuse un pourcentage personnalisé vide, décimal ou qui n est pas un nombre', () => {
    for (const extraTimePercent of ['', '12.5', '1e2', 'abc']) {
      expect(studentBody({ ...form, extraTimeKind: 'custom', extraTimePercent })).toEqual({ ok: false, key: 'error.invalidExtraTime' });
    }
  });
});

describe('rosterErrorKey', () => {
  it('traduit chaque code d erreur de l API, jamais tel quel', () => {
    expect(rosterErrorKey({ error: 'student_name_taken_error' })).toBe('error.nameTaken');
    expect(rosterErrorKey({ error: 'invalid_student_name_error' })).toBe('error.invalidName');
    expect(rosterErrorKey({ error: 'invalid_extra_time_error' })).toBe('error.invalidExtraTime');
    expect(rosterErrorKey({ error: 'roster_full_error' })).toBe('error.full');
    expect(rosterErrorKey({ error: 'roster_in_use_error' })).toBe('error.inUse');
  });

  it('se replie sur un message générique pour tout le reste', () => {
    expect(rosterErrorKey({ error: 'roster_not_found_error' })).toBe('error.generic');
    expect(rosterErrorKey('502 Bad Gateway')).toBe('error.generic');
    expect(rosterErrorKey(null)).toBe('error.generic');
  });
});

describe('extraTimeDisplay', () => {
  it('dit l aménagement de chaque élève', () => {
    expect(extraTimeDisplay({ kind: 'none' })).toEqual({ key: 'extraTimeShowNone', values: {} });
    expect(extraTimeDisplay({ kind: 'one_third' })).toEqual({ key: 'extraTimeShowOneThird', values: {} });
    expect(extraTimeDisplay({ kind: 'custom', percent: 50 })).toEqual({ key: 'extraTimeShowCustom', values: { percent: 50 } });
  });
});
