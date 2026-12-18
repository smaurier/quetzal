import { Module } from '@nestjs/common';
import { eventBus } from '@quetzal/core';
import { IMAGE_MODULE_SLUG, PrismaCardImageStore } from '@quetzal/core/images';
import { AnswerInAttemptUseCase } from './application/answer-in-attempt.use-case.js';
import { AnswerQuestionUseCase } from './application/answer-question.use-case.js';
import { AttemptNavigationUseCase } from './application/attempt-navigation.use-case.js';
import { ClaimStudentUseCase } from './application/claim-student.use-case.js';
import { EvaluationProgressUseCase } from './application/evaluation-progress.use-case.js';
import { FinishSessionUseCase } from './application/finish-session.use-case.js';
import { ManageBankUseCase } from './application/manage-bank.use-case.js';
import { JoinSessionUseCase } from './application/join-session.use-case.js';
import { ManageRosterUseCase } from './application/manage-roster.use-case.js';
import { ManageSessionUseCase } from './application/manage-session.use-case.js';
import { ReleaseStudentUseCase } from './application/release-student.use-case.js';
import { RunQuestionUseCase, type Horloge } from './application/run-question.use-case.js';
import { SeatKeyUseCase } from './application/seat-key.use-case.js';
import { SessionReportUseCase } from './application/session-report.use-case.js';
import { StartAttemptUseCase } from './application/start-attempt.use-case.js';
import type { AttemptRepository } from './domain/ports/attempt.repository.js';
import type { QuestionBankRepository } from './domain/ports/question-bank.repository.js';
import type { RosterRepository } from './domain/ports/roster.repository.js';
import type { SeatKeys } from './domain/ports/seat-keys.js';
import type { SessionRepository } from './domain/ports/session.repository.js';
import { NodeSeatKeys } from './infrastructure/node-seat-keys.js';
import { PrismaAttemptRepository } from './infrastructure/prisma-attempt.repository.js';
import { PrismaQuestionBankRepository } from './infrastructure/prisma-question-bank.repository.js';
import { PrismaRosterRepository } from './infrastructure/prisma-roster.repository.js';
import { PrismaSessionRepository } from './infrastructure/prisma-session.repository.js';
import { BankController } from './presentation/bank.controller.js';
import { EvaluationController } from './presentation/evaluation.controller.js';
import { EvaluationMessages } from './presentation/evaluation-messages.js';
import { QuizImageController, QUIZ_IMAGE_STORE } from './presentation/image.controller.js';
import { QuizBroadcaster } from './presentation/quiz.broadcaster.js';
import { QuizGateway } from './presentation/quiz.gateway.js';
import { RosterController } from './presentation/roster.controller.js';
import { SessionController } from './presentation/session.controller.js';

const BANKS = 'QuizQuestionBankRepository';
const ROSTERS = 'QuizRosterRepository';
export const QUIZ_SESSIONS = 'QuizSessionRepository';
const HORLOGE = 'QuizHorloge';
const ATTEMPTS = 'QuizAttemptRepository';
const SEAT_KEYS = 'QuizSeatKeys';

const horlogeMurale: Horloge = () => Date.now();

@Module({
  controllers: [BankController, QuizImageController, SessionController, RosterController, EvaluationController],
  providers: [
    { provide: BANKS, useClass: PrismaQuestionBankRepository },
    { provide: QUIZ_SESSIONS, useClass: PrismaSessionRepository },
    { provide: ROSTERS, useClass: PrismaRosterRepository },
    { provide: QUIZ_IMAGE_STORE, useClass: PrismaCardImageStore },
    // #81/#84 : chaque image retient le module qui l'a téléversée.
    { provide: IMAGE_MODULE_SLUG, useValue: 'quiz' },
    { provide: HORLOGE, useValue: horlogeMurale },
    { provide: ATTEMPTS, useClass: PrismaAttemptRepository },
    { provide: SEAT_KEYS, useClass: NodeSeatKeys },
    {
      provide: StartAttemptUseCase,
      useFactory: (sessions: SessionRepository, rosters: RosterRepository, attempts: AttemptRepository, now: Horloge) =>
        new StartAttemptUseCase(sessions, rosters, attempts, now),
      inject: [QUIZ_SESSIONS, ROSTERS, ATTEMPTS, HORLOGE],
    },
    {
      provide: AttemptNavigationUseCase,
      useFactory: (sessions: SessionRepository, attempts: AttemptRepository, now: Horloge) =>
        new AttemptNavigationUseCase(sessions, attempts, now),
      inject: [QUIZ_SESSIONS, ATTEMPTS, HORLOGE],
    },
    {
      provide: AnswerInAttemptUseCase,
      useFactory: (sessions: SessionRepository, attempts: AttemptRepository, now: Horloge) =>
        new AnswerInAttemptUseCase(sessions, attempts, now),
      inject: [QUIZ_SESSIONS, ATTEMPTS, HORLOGE],
    },
    {
      provide: EvaluationProgressUseCase,
      useFactory: (sessions: SessionRepository, attempts: AttemptRepository, now: Horloge) =>
        new EvaluationProgressUseCase(sessions, attempts, now),
      inject: [QUIZ_SESSIONS, ATTEMPTS, HORLOGE],
    },
    {
      provide: SeatKeyUseCase,
      useFactory: (sessions: SessionRepository, rosters: RosterRepository, keys: SeatKeys) =>
        new SeatKeyUseCase(sessions, rosters, keys),
      inject: [QUIZ_SESSIONS, ROSTERS, SEAT_KEYS],
    },
    {
      provide: ManageBankUseCase,
      useFactory: (banks: QuestionBankRepository) => new ManageBankUseCase(banks),
      inject: [BANKS],
    },
    {
      provide: ManageRosterUseCase,
      useFactory: (rosters: RosterRepository) => new ManageRosterUseCase(rosters),
      inject: [ROSTERS],
    },
    {
      provide: ManageSessionUseCase,
      useFactory: (sessions: SessionRepository, banks: QuestionBankRepository, rosters: RosterRepository) =>
        new ManageSessionUseCase(sessions, banks, rosters, eventBus),
      inject: [QUIZ_SESSIONS, BANKS, ROSTERS],
    },
    {
      provide: RunQuestionUseCase,
      useFactory: (sessions: SessionRepository, maintenant: Horloge) =>
        new RunQuestionUseCase(sessions, maintenant, eventBus),
      inject: [QUIZ_SESSIONS, HORLOGE],
    },
    {
      provide: JoinSessionUseCase,
      useFactory: (sessions: SessionRepository) => new JoinSessionUseCase(sessions),
      inject: [QUIZ_SESSIONS],
    },
    {
      provide: ClaimStudentUseCase,
      useFactory: (sessions: SessionRepository, rosters: RosterRepository) => new ClaimStudentUseCase(sessions, rosters),
      inject: [QUIZ_SESSIONS, ROSTERS],
    },
    {
      provide: ReleaseStudentUseCase,
      useFactory: (sessions: SessionRepository) => new ReleaseStudentUseCase(sessions),
      inject: [QUIZ_SESSIONS],
    },
    {
      provide: AnswerQuestionUseCase,
      useFactory: (sessions: SessionRepository, maintenant: Horloge) =>
        new AnswerQuestionUseCase(sessions, maintenant, eventBus),
      inject: [QUIZ_SESSIONS, HORLOGE],
    },
    {
      provide: FinishSessionUseCase,
      useFactory: (sessions: SessionRepository, maintenant: Horloge) =>
        new FinishSessionUseCase(sessions, maintenant, eventBus),
      inject: [QUIZ_SESSIONS, HORLOGE],
    },
    {
      provide: SessionReportUseCase,
      useFactory: (sessions: SessionRepository) => new SessionReportUseCase(sessions),
      inject: [QUIZ_SESSIONS],
    },
    QuizBroadcaster,
    EvaluationMessages,
    QuizGateway,
  ],
})
export class QuizModule {}
