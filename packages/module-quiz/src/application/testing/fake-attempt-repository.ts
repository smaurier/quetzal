import type { Attempt, AttemptQuestion, AttemptRepository } from '../../domain/ports/attempt.repository.js';
import type { ExtraTime } from '../../domain/extra-time-kinds.js';
import type { FakeSessionRepository } from './fake-repositories.js';

let counter = 0;

/**
 * Written by hand (CLAUDE.md § 11 forbids `vi.mock`). It holds what the database holds: one copy per
 * participant, one line per question, the first opening and closing kept, a conditional hand-in.
 * It reads the participants' sessions from the session double it is given.
 */
export class FakeAttemptRepository implements AttemptRepository {
  private readonly attempts = new Map<string, Attempt>();

  constructor(private readonly sessions: FakeSessionRepository) {}

  async start(input: { participantId: string; startedAt: Date; deadlineAt: Date | null; extraTime: ExtraTime }): Promise<Attempt> {
    const existing = this.byParticipant(input.participantId);
    if (existing !== undefined) return structuredClone(existing);
    counter += 1;
    const attempt: Attempt = {
      id: `attempt-gen-${counter}`,
      participantId: input.participantId,
      startedAt: input.startedAt,
      deadlineAt: input.deadlineAt,
      extraTime: input.extraTime,
      submittedAt: null,
      seen: [],
    };
    this.attempts.set(attempt.id, attempt);
    return structuredClone(attempt);
  }

  async findByParticipant(participantId: string): Promise<Attempt | null> {
    const attempt = this.byParticipant(participantId);
    return attempt === undefined ? null : structuredClone(attempt);
  }

  async listForSession(sessionId: string): Promise<readonly Attempt[]> {
    return [...this.attempts.values()]
      .filter((attempt) => this.sessions.sessionIdOf(attempt.participantId) === sessionId)
      .map((attempt) => structuredClone(attempt));
  }

  async openQuestion(input: { attemptId: string; sessionQuestionId: string; openedAt: Date; deadlineAt: Date | null }): Promise<void> {
    this.change(input.attemptId, (attempt) =>
      attempt.seen.some((question) => question.sessionQuestionId === input.sessionQuestionId)
        ? attempt
        : {
          ...attempt,
          seen: [...attempt.seen, {
            sessionQuestionId: input.sessionQuestionId, openedAt: input.openedAt, deadlineAt: input.deadlineAt,
            closedAt: null, flagged: false,
          }],
        });
  }

  async closeQuestion(input: { attemptId: string; sessionQuestionId: string; closedAt: Date }): Promise<void> {
    this.changeQuestion(input.attemptId, input.sessionQuestionId, (question) =>
      question.closedAt === null ? { ...question, closedAt: input.closedAt } : question);
  }

  async setFlag(input: { attemptId: string; sessionQuestionId: string; flagged: boolean }): Promise<void> {
    this.changeQuestion(input.attemptId, input.sessionQuestionId, (question) => ({ ...question, flagged: input.flagged }));
  }

  async submit(input: { attemptId: string; submittedAt: Date }): Promise<boolean> {
    const attempt = this.attempts.get(input.attemptId);
    if (attempt === undefined || attempt.submittedAt !== null) return false;
    this.attempts.set(attempt.id, { ...attempt, submittedAt: input.submittedAt });
    return true;
  }

  private byParticipant(participantId: string): Attempt | undefined {
    return [...this.attempts.values()].find((attempt) => attempt.participantId === participantId);
  }

  private change(attemptId: string, update: (attempt: Attempt) => Attempt): void {
    const attempt = this.attempts.get(attemptId);
    if (attempt !== undefined) this.attempts.set(attemptId, update(attempt));
  }

  private changeQuestion(attemptId: string, sessionQuestionId: string, update: (question: AttemptQuestion) => AttemptQuestion): void {
    this.change(attemptId, (attempt) => ({
      ...attempt,
      seen: attempt.seen.map((question) => (question.sessionQuestionId === sessionQuestionId ? update(question) : question)),
    }));
  }
}
