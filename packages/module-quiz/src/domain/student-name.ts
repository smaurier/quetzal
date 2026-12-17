import { InvalidStudentNameError } from './errors.js';
import { normaliser } from './normalisation.js';

/** The limit a guest's display name already has (`Quiz_Member.displayName`). */
export const STUDENT_NAME_MAX_LENGTH = 32;

export interface StudentName {
  readonly firstName: string;
  readonly lastName: string | null;
  readonly display: string;
  /** Two names a student cannot tell apart on screen share this key (spec L3). */
  readonly key: string;
}

const tidy = (value: string): string => value.trim().replace(/\s+/g, ' ');

export function studentName(firstName: string, lastName: string | null): StudentName {
  const first = tidy(firstName);
  if (first === '') throw new InvalidStudentNameError('prénom manquant');

  const last = lastName === null || tidy(lastName) === '' ? null : tidy(lastName);
  const display = last === null ? first : `${first} ${last}`;
  if (display.length > STUDENT_NAME_MAX_LENGTH) {
    throw new InvalidStudentNameError(`plus de ${String(STUDENT_NAME_MAX_LENGTH)} caractères`);
  }

  return {
    firstName: first,
    lastName: last,
    display,
    key: normaliser(display, { accentsSensibles: false, casseSensible: false }),
  };
}
