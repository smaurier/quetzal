import { describe, expect, it } from 'vitest';
import { sortStudents } from './roster-order.js';

const named = (...displays: string[]) => displays.map((display) => ({ display }));
const displays = (students: readonly { display: string }[]) => students.map((s) => s.display);

describe('sortStudents', () => {
  it('range une initiale accentuée avec sa lettre, pas après Z', () => {
    expect(displays(sortStudents(named('Zoé', 'Élodie', 'Fabien'), 'fr'))).toEqual(['Élodie', 'Fabien', 'Zoé']);
  });

  it('range ñ entre n et o', () => {
    expect(displays(sortStudents(named('Oscar', 'Ñuño', 'Nadia'), 'es'))).toEqual(['Nadia', 'Ñuño', 'Oscar']);
  });

  it('ne fait pas passer les minuscules après les majuscules', () => {
    expect(displays(sortStudents(named('bea', 'Carla', 'Ana'), 'fr'))).toEqual(['Ana', 'bea', 'Carla']);
  });

  it('ne modifie pas la liste reçue', () => {
    const students = named('Zoé', 'Ana');
    sortStudents(students, 'fr');
    expect(displays(students)).toEqual(['Zoé', 'Ana']);
  });
});
