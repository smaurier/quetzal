import { describe, expect, it } from 'vitest';
import { InvalidExtraTimeError } from './errors.js';
import { CUSTOM_EXTRA_TIME_MAX, CUSTOM_EXTRA_TIME_MIN, extraTimeOf } from './extra-time.js';

describe('extraTimeOf', () => {
  it('rend l absence d aménagement', () => {
    expect(extraTimeOf('none', null)).toEqual({ kind: 'none' });
  });

  it('rend le tiers-temps, sans pourcentage', () => {
    expect(extraTimeOf('one_third', null)).toEqual({ kind: 'one_third' });
  });

  it('rend un temps en plus réglé en pourcentage', () => {
    expect(extraTimeOf('custom', 50)).toEqual({ kind: 'custom', percent: 50 });
  });

  it('accepte les deux bornes du pourcentage', () => {
    expect(extraTimeOf('custom', CUSTOM_EXTRA_TIME_MIN)).toEqual({ kind: 'custom', percent: 1 });
    expect(extraTimeOf('custom', CUSTOM_EXTRA_TIME_MAX)).toEqual({ kind: 'custom', percent: 900 });
  });

  it('refuse un pourcentage hors des bornes', () => {
    expect(() => extraTimeOf('custom', 0)).toThrow(InvalidExtraTimeError);
    expect(() => extraTimeOf('custom', 901)).toThrow(InvalidExtraTimeError);
  });

  it('refuse un pourcentage qui n est pas entier', () => {
    expect(() => extraTimeOf('custom', 12.5)).toThrow(InvalidExtraTimeError);
  });

  it('refuse un temps en plus réglé sans pourcentage', () => {
    expect(() => extraTimeOf('custom', null)).toThrow(InvalidExtraTimeError);
  });

  it('refuse un pourcentage posé sur une autre forme', () => {
    expect(() => extraTimeOf('none', 20)).toThrow(InvalidExtraTimeError);
    expect(() => extraTimeOf('one_third', 33)).toThrow(InvalidExtraTimeError);
  });

  it('refuse une forme inconnue', () => {
    expect(() => extraTimeOf('double', null)).toThrow(InvalidExtraTimeError);
  });
});
