import { Injectable } from '@nestjs/common';
import { RosterFullError, RosterInUseError, RosterNotFoundError, StudentNotFoundError } from '../domain/errors.js';
import { extraTimeOf } from '../domain/extra-time.js';
import type { Roster, RosterRepository, RosterSummary, Student, StudentDraft } from '../domain/ports/roster.repository.js';
import { ROSTER_MAX_STUDENTS } from '../domain/roster.js';
import { studentName } from '../domain/student-name.js';

export interface StudentInput {
  rosterId: string;
  firstName: string;
  lastName: string | null;
  extraTimeKind: string;
  extraTimePercent: number | null;
}

function draftOf(input: StudentInput): StudentDraft {
  const name = studentName(input.firstName, input.lastName);
  return {
    firstName: name.firstName,
    lastName: name.lastName,
    nameKey: name.key,
    extraTime: extraTimeOf(input.extraTimeKind, input.extraTimePercent),
  };
}

@Injectable()
export class ManageRosterUseCase {
  constructor(private readonly rosters: RosterRepository) {}

  async list(): Promise<readonly RosterSummary[]> {
    return this.rosters.list();
  }

  async get(input: { rosterId: string }): Promise<Roster> {
    return this.require(input.rosterId);
  }

  async create(input: { name: string; createdBy: string }): Promise<RosterSummary> {
    return this.rosters.create({ name: input.name.trim(), createdBy: input.createdBy });
  }

  async rename(input: { rosterId: string; name: string }): Promise<void> {
    await this.require(input.rosterId);
    await this.rosters.rename(input.rosterId, input.name.trim());
  }

  /**
   * Not while a session not finished yet uses it: its devices without a place would wait on a screen
   * with no way out, and a draft would silently lose its roster.
   */
  async delete(input: { rosterId: string }): Promise<void> {
    const roster = await this.require(input.rosterId);
    if (await this.rosters.inUnfinishedSession(roster.id)) throw new RosterInUseError(`la classe ${roster.name}`);
    await this.rosters.delete(input.rosterId);
  }

  /** The repository holds name uniqueness: only the database settles two additions racing each other. */
  async addStudent(input: StudentInput): Promise<Student> {
    const draft = draftOf(input);
    const roster = await this.require(input.rosterId);
    if (roster.students.length >= ROSTER_MAX_STUDENTS) throw new RosterFullError(ROSTER_MAX_STUDENTS);
    return this.rosters.addStudent(roster.id, draft);
  }

  async updateStudent(input: StudentInput & { studentId: string }): Promise<void> {
    const draft = draftOf(input);
    await this.requireStudent(input.rosterId, input.studentId);
    await this.rosters.updateStudent(input.studentId, draft);
  }

  /**
   * ⛔ Membership is checked here: tenant scoping bounds a write to the tenant, not to the roster,
   * and a delete that touches nothing says nothing.
   */
  async removeStudent(input: { rosterId: string; studentId: string }): Promise<void> {
    await this.requireStudent(input.rosterId, input.studentId);
    if (await this.rosters.seatedInUnfinishedSession(input.studentId)) throw new RosterInUseError(`l'élève ${input.studentId}`);
    await this.rosters.deleteStudent(input.studentId);
  }

  private async require(rosterId: string): Promise<Roster> {
    const roster = await this.rosters.findById(rosterId);
    if (roster === null) throw new RosterNotFoundError(rosterId);
    return roster;
  }

  private async requireStudent(rosterId: string, studentId: string): Promise<void> {
    const roster = await this.require(rosterId);
    if (!roster.students.some((student) => student.id === studentId)) throw new StudentNotFoundError(studentId);
  }
}
