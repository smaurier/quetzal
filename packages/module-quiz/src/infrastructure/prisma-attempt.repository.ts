import { Injectable } from '@nestjs/common';
import { getTenantScopedPrisma } from '@quetzal/core';
import { newId } from '@quetzal/db';
import { AttemptNotFoundError } from '../domain/errors.js';
import { extraTimeOf, type ExtraTime } from '../domain/extra-time.js';
import type { Attempt, AttemptRepository } from '../domain/ports/attempt.repository.js';
import { violeLUnicite } from './prisma-session.repository.js';

interface AttemptQuestionRow {
  sessionQuestionId: string;
  openedAt: Date;
  deadlineAt: Date | null;
  closedAt: Date | null;
  flagged: boolean;
}

interface AttemptRow {
  id: string;
  participantId: string;
  startedAt: Date;
  deadlineAt: Date | null;
  extraTimeKind: string;
  extraTimePercent: number | null;
  submittedAt: Date | null;
  questions: AttemptQuestionRow[];
}

const WITH_QUESTIONS = {
  questions: {
    orderBy: [{ openedAt: 'asc' as const }, { id: 'asc' as const }],
    select: { sessionQuestionId: true, openedAt: true, deadlineAt: true, closedAt: true, flagged: true },
  },
};

function readAttempt(row: AttemptRow): Attempt {
  return {
    id: row.id,
    participantId: row.participantId,
    startedAt: row.startedAt,
    deadlineAt: row.deadlineAt,
    extraTime: extraTimeOf(row.extraTimeKind, row.extraTimePercent),
    submittedAt: row.submittedAt,
    seen: row.questions.map((question) => ({ ...question })),
  };
}

/** `findFirst` and the `*Many` variants only, like the other repositories: composite keys. */
@Injectable()
export class PrismaAttemptRepository implements AttemptRepository {
  private get prisma() {
    return getTenantScopedPrisma() as unknown as {
      quiz_Attempt: {
        create(args: unknown): Promise<unknown>;
        findFirst(args: unknown): Promise<AttemptRow | null>;
        findMany(args: unknown): Promise<AttemptRow[]>;
        updateMany(args: unknown): Promise<{ count: number }>;
      };
      quiz_AttemptQuestion: {
        create(args: unknown): Promise<unknown>;
        updateMany(args: unknown): Promise<{ count: number }>;
      };
    };
  }

  async start(input: { participantId: string; startedAt: Date; deadlineAt: Date | null; extraTime: ExtraTime }): Promise<Attempt> {
    try {
      await this.prisma.quiz_Attempt.create({
        data: {
          id: newId(),
          participantId: input.participantId,
          startedAt: input.startedAt,
          deadlineAt: input.deadlineAt,
          extraTimeKind: input.extraTime.kind,
          extraTimePercent: input.extraTime.kind === 'custom' ? input.extraTime.percent : null,
        },
      });
    } catch (err) {
      // Two « Commencer » at once: the database keeps one copy, the second start reads it back.
      if (!violeLUnicite(err, 'participantId')) throw err;
    }
    const attempt = await this.findByParticipant(input.participantId);
    if (attempt === null) throw new AttemptNotFoundError(input.participantId);
    return attempt;
  }

  async findByParticipant(participantId: string): Promise<Attempt | null> {
    const row = await this.prisma.quiz_Attempt.findFirst({ where: { participantId }, include: WITH_QUESTIONS });
    return row === null ? null : readAttempt(row);
  }

  async listForSession(sessionId: string): Promise<readonly Attempt[]> {
    const rows = await this.prisma.quiz_Attempt.findMany({
      where: { participant: { sessionId } },
      orderBy: [{ startedAt: 'asc' }, { id: 'asc' }],
      include: WITH_QUESTIONS,
    });
    return rows.map(readAttempt);
  }

  async openQuestion(input: { attemptId: string; sessionQuestionId: string; openedAt: Date; deadlineAt: Date | null }): Promise<void> {
    try {
      await this.prisma.quiz_AttemptQuestion.create({
        data: {
          id: newId(),
          attemptId: input.attemptId,
          sessionQuestionId: input.sessionQuestionId,
          openedAt: input.openedAt,
          deadlineAt: input.deadlineAt,
        },
      });
    } catch (err) {
      // Already seen: its first opening, and the deadline that came with it, stay.
      if (!violeLUnicite(err, 'attemptId', 'sessionQuestionId')) throw err;
    }
  }

  async closeQuestion(input: { attemptId: string; sessionQuestionId: string; closedAt: Date }): Promise<void> {
    await this.prisma.quiz_AttemptQuestion.updateMany({
      where: { attemptId: input.attemptId, sessionQuestionId: input.sessionQuestionId, closedAt: null },
      data: { closedAt: input.closedAt },
    });
  }

  async setFlag(input: { attemptId: string; sessionQuestionId: string; flagged: boolean }): Promise<void> {
    await this.prisma.quiz_AttemptQuestion.updateMany({
      where: { attemptId: input.attemptId, sessionQuestionId: input.sessionQuestionId },
      data: { flagged: input.flagged },
    });
  }

  async submit(input: { attemptId: string; submittedAt: Date }): Promise<boolean> {
    const { count } = await this.prisma.quiz_Attempt.updateMany({
      where: { id: input.attemptId, submittedAt: null },
      data: { submittedAt: input.submittedAt },
    });
    return count > 0;
  }
}
