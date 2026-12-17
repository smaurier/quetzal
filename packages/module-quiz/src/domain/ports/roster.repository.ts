import type { ExtraTime } from '../extra-time.js';

export interface Student {
  readonly id: string;
  readonly rosterId: string;
  readonly firstName: string;
  readonly lastName: string | null;
  readonly display: string;
  readonly extraTime: ExtraTime;
}

/** Spec L10 : the deletion prompt says how many participations go with the student. */
export interface StudentEntry extends Student {
  readonly participationCount: number;
}

export interface RosterSummary {
  readonly id: string;
  readonly name: string;
  readonly studentCount: number;
}

export interface Roster {
  readonly id: string;
  readonly name: string;
  readonly students: readonly StudentEntry[];
}

export interface StudentDraft {
  readonly firstName: string;
  readonly lastName: string | null;
  readonly nameKey: string;
  readonly extraTime: ExtraTime;
}

export interface RosterRepository {
  list(): Promise<readonly RosterSummary[]>;
  findById(rosterId: string): Promise<Roster | null>;
  create(input: { name: string; createdBy: string }): Promise<RosterSummary>;
  rename(rosterId: string, name: string): Promise<void>;
  /** Deletes its students, and with them their participations (spec L10). */
  delete(rosterId: string): Promise<void>;

  /** Throws `StudentNameTakenError` when the roster already has this `nameKey`. */
  addStudent(rosterId: string, draft: StudentDraft): Promise<Student>;
  /** Throws `StudentNameTakenError` when another student of the roster has this `nameKey`. */
  updateStudent(studentId: string, draft: StudentDraft): Promise<void>;
  deleteStudent(studentId: string): Promise<void>;

  /** A session not finished yet (draft included) uses this roster. */
  inUnfinishedSession(rosterId: string): Promise<boolean>;
  /** The student holds a place in a session not finished yet. */
  seatedInUnfinishedSession(studentId: string): Promise<boolean>;
}
