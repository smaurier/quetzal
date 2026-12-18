import { StudentNameTakenError } from '../../domain/errors.js';
import type {
  Roster,
  RosterRepository,
  RosterSummary,
  Student,
  StudentDraft,
} from '../../domain/ports/roster.repository.js';

let counter = 0;
const nextId = (prefix: string): string => `${prefix}-gen-${String(++counter)}`;

interface StoredRoster {
  readonly id: string;
  name: string;
  readonly createdBy: string;
}

interface StoredStudent extends StudentDraft {
  readonly id: string;
  readonly rosterId: string;
}

const displayOf = (draft: StudentDraft): string =>
  draft.lastName === null ? draft.firstName : `${draft.firstName} ${draft.lastName}`;

const toStudent = (stored: StoredStudent): Student => ({
  id: stored.id,
  rosterId: stored.rosterId,
  firstName: stored.firstName,
  lastName: stored.lastName,
  display: displayOf(stored),
  extraTime: stored.extraTime,
});

/** Holds the roster's unique `nameKey` like the database does, so a use-case that forgets to check still fails here. */
export class FakeRosterRepository implements RosterRepository {
  readonly rosters = new Map<string, StoredRoster>();
  readonly students = new Map<string, StoredStudent>();
  readonly participationCounts = new Map<string, number>();
  /** Test setup: rosters a session not finished yet uses, students seated in one. */
  readonly rostersInUse = new Set<string>();
  readonly studentsInUse = new Set<string>();

  async list(): Promise<readonly RosterSummary[]> {
    return [...this.rosters.values()].map((roster) => this.summaryOf(roster));
  }

  async findById(rosterId: string): Promise<Roster | null> {
    const roster = this.rosters.get(rosterId);
    if (roster === undefined) return null;
    return {
      id: roster.id,
      name: roster.name,
      students: this.studentsOf(rosterId).map((stored) => ({
        ...toStudent(stored),
        participationCount: this.participationCounts.get(stored.id) ?? 0,
      })),
    };
  }

  async create(input: { name: string; createdBy: string }): Promise<RosterSummary> {
    const roster: StoredRoster = { id: nextId('roster'), name: input.name, createdBy: input.createdBy };
    this.rosters.set(roster.id, roster);
    return this.summaryOf(roster);
  }

  async rename(rosterId: string, name: string): Promise<void> {
    const roster = this.rosters.get(rosterId);
    if (roster !== undefined) roster.name = name;
  }

  async delete(rosterId: string): Promise<void> {
    this.rosters.delete(rosterId);
    for (const stored of this.studentsOf(rosterId)) this.students.delete(stored.id);
  }

  async addStudent(rosterId: string, draft: StudentDraft): Promise<Student> {
    this.assertKeyFree(rosterId, draft, null);
    const stored: StoredStudent = { ...draft, id: nextId('student'), rosterId };
    this.students.set(stored.id, stored);
    return toStudent(stored);
  }

  async updateStudent(studentId: string, draft: StudentDraft): Promise<void> {
    const current = this.students.get(studentId);
    if (current === undefined) return;
    this.assertKeyFree(current.rosterId, draft, studentId);
    this.students.set(studentId, { ...current, ...draft });
  }

  async inUnfinishedSession(rosterId: string): Promise<boolean> {
    return this.rostersInUse.has(rosterId);
  }

  async seatedInUnfinishedSession(studentId: string): Promise<boolean> {
    return this.studentsInUse.has(studentId);
  }

  async deleteStudent(studentId: string): Promise<void> {
    this.students.delete(studentId);
  }

  private studentsOf(rosterId: string): StoredStudent[] {
    return [...this.students.values()].filter((stored) => stored.rosterId === rosterId);
  }

  private summaryOf(roster: StoredRoster): RosterSummary {
    return { id: roster.id, name: roster.name, studentCount: this.studentsOf(roster.id).length };
  }

  private assertKeyFree(rosterId: string, draft: StudentDraft, exceptId: string | null): void {
    const clash = this.studentsOf(rosterId).some((s) => s.nameKey === draft.nameKey && s.id !== exceptId);
    if (clash) throw new StudentNameTakenError(displayOf(draft));
  }
}
