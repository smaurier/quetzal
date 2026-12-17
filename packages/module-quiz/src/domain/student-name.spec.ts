import { describe, expect, it } from 'vitest';
import { InvalidStudentNameError } from './errors.js';
import { STUDENT_NAME_MAX_LENGTH, studentName } from './student-name.js';

describe('studentName', () => {
  it('affiche le prénom seul quand il n y a pas de nom', () => {
    expect(studentName('Lucas', null).display).toBe('Lucas');
  });

  it('affiche le prénom suivi du nom', () => {
    expect(studentName('Lucas', 'M.').display).toBe('Lucas M.');
  });

  it('rogne et resserre les espaces de chaque partie', () => {
    const name = studentName('  Marie   Claire ', '  Mo.  ');
    expect(name.firstName).toBe('Marie Claire');
    expect(name.lastName).toBe('Mo.');
    expect(name.display).toBe('Marie Claire Mo.');
  });

  it('tient un nom fait d espaces pour une absence de nom', () => {
    const name = studentName('Lucas', '   ');
    expect(name.lastName).toBeNull();
    expect(name.display).toBe('Lucas');
  });

  it('refuse un prénom vide ou fait d espaces', () => {
    expect(() => studentName('', 'M.')).toThrow(InvalidStudentNameError);
    expect(() => studentName('   ', 'M.')).toThrow(InvalidStudentNameError);
  });

  it('accepte un nom affiché de 32 caractères exactement', () => {
    const firstName = 'A'.repeat(STUDENT_NAME_MAX_LENGTH - 3);
    expect(studentName(firstName, 'Bc').display).toHaveLength(STUDENT_NAME_MAX_LENGTH);
  });

  it('refuse un nom affiché de plus de 32 caractères', () => {
    const firstName = 'A'.repeat(STUDENT_NAME_MAX_LENGTH - 2);
    expect(() => studentName(firstName, 'Bc')).toThrow(InvalidStudentNameError);
  });

  it('donne la même clé à deux noms que l écran de l élève ne distingue pas', () => {
    expect(studentName('Léa', 'M.').key).toBe('lea m.');
    expect(studentName('Léa', 'M.').key).toBe(studentName('lea', 'm.').key);
    expect(studentName('Léa', 'M.').key).toBe(studentName(' LÉA ', '  M. ').key);
  });

  it('garde à ñ une clé distincte de n', () => {
    expect(studentName('Begoña', null).key).not.toBe(studentName('Begona', null).key);
  });

  it('distingue deux homonymes par leur nom', () => {
    expect(studentName('Lucas', 'M.').key).not.toBe(studentName('Lucas', 'Mo.').key);
  });
});
