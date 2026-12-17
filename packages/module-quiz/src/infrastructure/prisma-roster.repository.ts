import { Injectable } from '@nestjs/common';
import { getTenantScopedPrisma } from '@quetzal/core';
import { newId } from '@quetzal/db';
import { StudentNameTakenError } from '../domain/errors.js';
import { extraTimeOf, type ExtraTime } from '../domain/extra-time.js';
import type { SessionStatus } from '../domain/session-status.js';
import type {
  Roster,
  RosterRepository,
  RosterSummary,
  Student,
  StudentDraft,
  StudentEntry,
} from '../domain/ports/roster.repository.js';
import { studentName } from '../domain/student-name.js';
import { violeLUnicite } from './prisma-session.repository.js';

interface StudentRow {
  id: string;
  rosterId: string;
  firstName: string;
  lastName: string | null;
  extraTimeKind: string;
  extraTimePercent: number | null;
  _count: { participants: number };
}

interface RosterRow {
  id: string;
  name: string;
  students: StudentRow[];
}

interface RosterSummaryRow {
  id: string;
  name: string;
  _count: { students: number };
}

const BY_ARRIVAL = [{ createdAt: 'asc' as const }, { id: 'asc' as const }];

/** The statuses a student can still enter or answer in (`peutRejoindre`). */
const LIVE_STATUSES: readonly SessionStatus[] = ['ouverte', 'en-cours'];

function readStudent(row: StudentRow): StudentEntry {
  return {
    id: row.id,
    rosterId: row.rosterId,
    firstName: row.firstName,
    lastName: row.lastName,
    display: studentName(row.firstName, row.lastName).display,
    extraTime: extraTimeOf(row.extraTimeKind, row.extraTimePercent),
    participationCount: row._count.participants,
  };
}

function extraTimeColumns(extraTime: ExtraTime) {
  return {
    extraTimeKind: extraTime.kind,
    extraTimePercent: extraTime.kind === 'custom' ? extraTime.percent : null,
  };
}

function studentColumns(draft: StudentDraft) {
  return {
    firstName: draft.firstName,
    lastName: draft.lastName,
    nameKey: draft.nameKey,
    ...extraTimeColumns(draft.extraTime),
  };
}

function displayOf(draft: StudentDraft): string {
  return studentName(draft.firstName, draft.lastName).display;
}

/**
 * ⛔ `findFirst` and the `*Many` variants, never `findUnique`, `update` nor `delete`: the tables have a
 * composite key and the tenant-scoping extension only merges `tenantId` flat into those. Same reason
 * as the session repository.
 */
@Injectable()
export class PrismaRosterRepository implements RosterRepository {
  private get prisma() {
    return getTenantScopedPrisma() as unknown as {
      quiz_Roster: {
        findMany(args: unknown): Promise<RosterSummaryRow[]>;
        findFirst(args: unknown): Promise<RosterRow | null>;
        create(args: unknown): Promise<unknown>;
        updateMany(args: unknown): Promise<unknown>;
        deleteMany(args: unknown): Promise<unknown>;
      };
      quiz_Student: {
        create(args: unknown): Promise<unknown>;
        updateMany(args: unknown): Promise<unknown>;
        deleteMany(args: unknown): Promise<unknown>;
      };
      quiz_Session: { count(args: unknown): Promise<number> };
      quiz_Participant: { count(args: unknown): Promise<number> };
    };
  }

  async list(): Promise<readonly RosterSummary[]> {
    const rows = await this.prisma.quiz_Roster.findMany({
      orderBy: BY_ARRIVAL,
      select: { id: true, name: true, _count: { select: { students: true } } },
    });
    return rows.map((row) => ({ id: row.id, name: row.name, studentCount: row._count.students }));
  }

  async findById(rosterId: string): Promise<Roster | null> {
    const row = await this.prisma.quiz_Roster.findFirst({
      where: { id: rosterId },
      include: {
        students: { orderBy: BY_ARRIVAL, include: { _count: { select: { participants: true } } } },
      },
    });
    if (row === null) return null;
    return { id: row.id, name: row.name, students: row.students.map(readStudent) };
  }

  async create(input: { name: string; createdBy: string }): Promise<RosterSummary> {
    const id = newId();
    await this.prisma.quiz_Roster.create({ data: { id, name: input.name, createdBy: input.createdBy } });
    return { id, name: input.name, studentCount: 0 };
  }

  async rename(rosterId: string, name: string): Promise<void> {
    await this.prisma.quiz_Roster.updateMany({ where: { id: rosterId }, data: { name } });
  }

  async delete(rosterId: string): Promise<void> {
    await this.prisma.quiz_Roster.deleteMany({ where: { id: rosterId } });
  }

  async addStudent(rosterId: string, draft: StudentDraft): Promise<Student> {
    const id = newId();
    try {
      await this.prisma.quiz_Student.create({ data: { id, rosterId, ...studentColumns(draft) } });
    } catch (err) {
      if (violeLUnicite(err, 'nameKey')) throw new StudentNameTakenError(displayOf(draft));
      throw err;
    }
    return {
      id,
      rosterId,
      firstName: draft.firstName,
      lastName: draft.lastName,
      display: displayOf(draft),
      extraTime: draft.extraTime,
    };
  }

  async updateStudent(studentId: string, draft: StudentDraft): Promise<void> {
    try {
      await this.prisma.quiz_Student.updateMany({ where: { id: studentId }, data: studentColumns(draft) });
    } catch (err) {
      if (violeLUnicite(err, 'nameKey')) throw new StudentNameTakenError(displayOf(draft));
      throw err;
    }
  }

  async deleteStudent(studentId: string): Promise<void> {
    await this.prisma.quiz_Student.deleteMany({ where: { id: studentId } });
  }

  async inLiveSession(rosterId: string): Promise<boolean> {
    return (await this.prisma.quiz_Session.count({ where: { rosterId, status: { in: LIVE_STATUSES } } })) > 0;
  }

  async seatedInLiveSession(studentId: string): Promise<boolean> {
    const count = await this.prisma.quiz_Participant.count({
      where: { studentId, session: { status: { in: LIVE_STATUSES } } },
    });
    return count > 0;
  }
}
