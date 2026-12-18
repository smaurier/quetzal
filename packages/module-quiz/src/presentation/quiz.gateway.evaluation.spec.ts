import { beforeEach, describe, expect, it } from 'vitest';
import { rooms } from '@quetzal/core';
import { AnswerInAttemptUseCase } from '../application/answer-in-attempt.use-case.js';
import { AnswerQuestionUseCase } from '../application/answer-question.use-case.js';
import { AttemptNavigationUseCase } from '../application/attempt-navigation.use-case.js';
import { ClaimStudentUseCase } from '../application/claim-student.use-case.js';
import { JoinSessionUseCase } from '../application/join-session.use-case.js';
import { ManageSessionUseCase } from '../application/manage-session.use-case.js';
import { RunQuestionUseCase } from '../application/run-question.use-case.js';
import { SeatKeyUseCase } from '../application/seat-key.use-case.js';
import { SessionReportUseCase } from '../application/session-report.use-case.js';
import { StartAttemptUseCase } from '../application/start-attempt.use-case.js';
import { FakeAttemptRepository } from '../application/testing/fake-attempt-repository.js';
import {
  FakeQuestionBankRepository,
  FakeSessionRepository,
  frozenQuestionOf,
  sessionOf,
} from '../application/testing/fake-repositories.js';
import { FakeRosterRepository } from '../application/testing/fake-roster-repository.js';
import { FakeSeatKeys } from '../application/testing/fake-seat-keys.js';
import { AttemptClosedError, SeatNotHeldError } from '../domain/errors.js';
import { EvaluationMessages } from './evaluation-messages.js';
import { QuizBroadcaster } from './quiz.broadcaster.js';
import { QuizGateway } from './quiz.gateway.js';
import { clesProfondes, fakeServer, fauxSocket, remoteSocket } from './testing/doublures-ws.js';

const T0 = 1_700_000_000_000;
const room = rooms.session('quiz', 'session-1');
const guest = (guestId: string) => ({ role: 'guest', guestId, displayName: 'Invité', sessionId: 'session-1' });
const LEAKS = ['isCorrect', 'points', 'score', 'acceptedAnswers', 'regles'];

/** Holds the next rewritten answer until released: the device's following message arrives meanwhile. */
class HeldWrite extends FakeSessionRepository {
  hold: Promise<void> | null = null;

  override async rewriteAnswer(...args: Parameters<FakeSessionRepository['rewriteAnswer']>) {
    const held = this.hold;
    this.hold = null;
    if (held !== null) await held;
    return super.rewriteAnswer(...args);
  }
}

/** A copy that turns closed, then unreadable: the name was released between the gesture and the reply. */
class ReleasedMeanwhile extends EvaluationMessages {
  override async next(): Promise<never> {
    throw new AttemptClosedError('expired');
  }

  override async view(): Promise<never> {
    throw new SeatNotHeldError('participant');
  }
}

/** Spec of step 2, E8, E9 and E12: the copy goes to the student's subgroup, and never tells a result. */
describe('QuizGateway, evaluation', () => {
  let sessions: HeldWrite;
  let gateway: QuizGateway;
  let broadcaster: QuizBroadcaster;
  let server: ReturnType<typeof fakeServer>;
  let lucasId: string;
  let now: number;
  let rosterIdOf: string;
  let rostersOf: FakeRosterRepository;
  let timing: 'global' | 'per_question';

  beforeEach(async () => {
    sessions = new HeldWrite();
    const rosters = new FakeRosterRepository();
    rostersOf = rosters;
    const rosterId = (await rosters.create({ name: 'Seconde B', createdBy: 'user-elda' })).id;
    rosterIdOf = rosterId;
    lucasId = (await rosters.addStudent(rosterId, {
      firstName: 'Lucas', lastName: 'M.', nameKey: 'lucas m.', extraTime: { kind: 'one_third' },
    })).id;
    now = T0;
    timing = 'global';
    const attempts = new FakeAttemptRepository(sessions);
    const clock = () => now;
    const manage = new ManageSessionUseCase(sessions, new FakeQuestionBankRepository(), rosters);
    broadcaster = new QuizBroadcaster(manage, new SessionReportUseCase(sessions));
    server = fakeServer();
    broadcaster.attach(server.server);
    gateway = new QuizGateway(
      new JoinSessionUseCase(sessions),
      new AnswerQuestionUseCase(sessions, clock),
      new RunQuestionUseCase(sessions, clock),
      manage,
      broadcaster,
      new ClaimStudentUseCase(sessions, rosters),
      new EvaluationMessages(
        new StartAttemptUseCase(sessions, rosters, attempts, clock),
        new AttemptNavigationUseCase(sessions, attempts, clock),
        new AnswerInAttemptUseCase(sessions, attempts, clock),
        new SeatKeyUseCase(sessions, rosters, new FakeSeatKeys())));
    gateway.afterInit(server.server);
  });

  async function seated(guestId = 'g-1') {
    if ((await sessions.findById('session-1')) === null) {
      sessions.add(sessionOf({
        id: 'session-1', rosterId: rosterIdOf, status: 'en-cours', mode: 'evaluation', participants: [], seats: [],
        evaluation: timing === 'global'
          ? { timing: 'global', globalTimeLimit: 600, allowGoBack: false }
          : { timing: 'per_question', globalTimeLimit: null, allowGoBack: false },
        questions: [1, 2].map((rank) => frozenQuestionOf(rank, { id: `sq-${rank}`, timeLimitResolved: timing === 'global' ? null : 20 })),
      }));
    }
    const device = fauxSocket(guest(guestId));
    await gateway.handleConnection(device.socket);
    await gateway.handleClaim({ studentId: lucasId }, device.socket);
    const participantId = String(device.socket.data.participantId);
    return { ...device, participantId };
  }

  function lastCopy(participantId: string) {
    const sent = server.emis.filter((e) => e.event === 'attempt' && e.room === rooms.subgroup('quiz', 'session-1', participantId));
    return sent.at(-1)?.payload as {
      closure: { kind: string; reason?: string };
      remainingMs: number | null;
      current: { question: { sessionQuestionId: string } } | null;
    } | undefined;
  }

  it('hands the device a seat key once it holds its name', async () => {
    const { emis } = await seated();
    expect(emis).toContainEqual({ event: 'seat-key', payload: { seatKey: 'key-1' } });
  });

  it('opens the copy at its first question on « Commencer », for that device only, and never says what is right', async () => {
    const { socket, participantId } = await seated();

    await gateway.handleStartAttempt({}, socket);

    const copy = lastCopy(participantId);
    expect(copy?.current?.question.sessionQuestionId).toBe('sq-1');
    expect(copy?.remainingMs).toBe(800_000);
    const keys = clesProfondes(copy);
    for (const leaked of LEAKS) expect(keys.has(leaked), leaked).toBe(false);
    expect(server.emis.filter((e) => e.event === 'attempt' && e.room === room)).toEqual([]);
  });

  it('moves on, and refuses a gesture the settings do not offer, to that socket only', async () => {
    const { socket, emis, participantId } = await seated();
    await gateway.handleStartAttempt({}, socket);

    await gateway.handleNext({ fromQuestionId: 'sq-1' }, socket);
    expect(lastCopy(participantId)?.current?.question.sessionQuestionId).toBe('sq-2');

    await gateway.handleShowQuestion({ sessionQuestionId: 'sq-1' }, socket);
    expect(emis.at(-1)).toEqual({ event: 'attempt-refused', payload: { reason: 'GestureNotAllowedError' } });
  });

  it('refuses a « next » that does not name the question it leaves', async () => {
    const { socket, emis } = await seated();
    await gateway.handleStartAttempt({}, socket);
    await gateway.handleNext({}, socket);
    expect(emis.at(-1)).toEqual({ event: 'attempt-refused', payload: { reason: 'InvalidGesture' } });
  });

  /** Independent review of 18/12: at the last question's zero, a bare refusal left the screen on the question. */
  it('gives the closed copy back when a gesture finds it closed, instead of a bare refusal', async () => {
    timing = 'per_question';
    const { socket, emis, participantId } = await seated();
    await gateway.handleStartAttempt({}, socket);
    await gateway.handleNext({ fromQuestionId: 'sq-1' }, socket);
    now = T0 + 60_000;

    await gateway.handleNext({ fromQuestionId: 'sq-2' }, socket);

    expect(lastCopy(participantId)?.closure).toEqual({ kind: 'closed', reason: 'expired' });
    expect(emis.filter((e) => e.event === 'attempt-refused')).toEqual([]);
  });

  /** Independent review of 18/12: a question that ran out while the student was away left no way forward. */
  it('catches a reconnecting student up past a question that ran out while away', async () => {
    timing = 'per_question';
    const first = await seated();
    await gateway.handleStartAttempt({}, first.socket);
    now = T0 + 30_000;
    const again = fauxSocket(guest('g-1'));

    await gateway.handleConnection(again.socket);

    const copy = again.emis.filter((e) => e.event === 'attempt').at(-1)?.payload as { current: { question: { sessionQuestionId: string } } | null };
    expect(copy.current?.question.sessionQuestionId).toBe('sq-2');
  });

  /**
   * Second independent review of 18/12: the gateway handled one device's messages concurrently, so a
   * slow save could land after the next one and leave the older value. They now apply in order.
   */
  it('applies the messages of one device in the order it sent them', async () => {
    const { socket } = await seated();
    await gateway.handleStartAttempt({}, socket);
    let release = (): void => undefined;
    sessions.hold = new Promise<void>((resolve) => { release = resolve; });

    const first = gateway.handleAnswer({ sessionQuestionId: 'sq-1', optionId: 'o-juste-1' }, socket);
    const second = gateway.handleAnswer({ sessionQuestionId: 'sq-1', optionId: 'o-faux-1' }, socket);
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await Promise.all([first, second]);

    expect((await sessions.answersFor('sq-1')).map((answer) => answer.optionId)).toEqual(['o-faux-1']);
  });

  /** Second independent review of 18/12: a gesture answered by nothing left its buttons waiting forever. */
  it('cuts the device when its closed copy cannot be read back because the name was released', async () => {
    const { socket, etat } = await seated();
    const copies = new ReleasedMeanwhile(
      new StartAttemptUseCase(sessions, rostersOf, new FakeAttemptRepository(sessions), () => now),
      new AttemptNavigationUseCase(sessions, new FakeAttemptRepository(sessions), () => now),
      new AnswerInAttemptUseCase(sessions, new FakeAttemptRepository(sessions), () => now),
      new SeatKeyUseCase(sessions, rostersOf, new FakeSeatKeys()));
    const other = new QuizGateway(
      new JoinSessionUseCase(sessions),
      new AnswerQuestionUseCase(sessions, () => now),
      new RunQuestionUseCase(sessions, () => now),
      new ManageSessionUseCase(sessions, new FakeQuestionBankRepository(), rostersOf),
      broadcaster,
      new ClaimStudentUseCase(sessions, rostersOf),
      copies);

    await other.handleNext({ fromQuestionId: 'sq-1' }, socket);

    expect(etat.coupe).toBe(true);
  });

  it('saves an evaluation answer and says only that it is saved', async () => {
    const { socket, emis } = await seated();
    await gateway.handleStartAttempt({}, socket);

    await gateway.handleAnswer({ sessionQuestionId: 'sq-1', optionId: 'o-juste-1' }, socket);

    expect(emis.at(-1)).toEqual({ event: 'answer-saved', payload: { sessionQuestionId: 'sq-1', dansLaGrace: false } });
    expect(server.emis.filter((e) => e.event === 'answer-result')).toEqual([]);
  });

  it('hands the copy in', async () => {
    const { socket, participantId } = await seated();
    await gateway.handleStartAttempt({}, socket);

    await gateway.handleSubmit({}, socket);

    expect(lastCopy(participantId)?.closure).toEqual({ kind: 'closed', reason: 'submitted' });
  });

  it('gives a reloaded device its name back with its key, and tells and cuts the device it leaves', async () => {
    const old = await seated('g-old');
    await gateway.handleStartAttempt({}, old.socket);
    const formerDevice = remoteSocket('g-old');
    server.roomSockets.set(rooms.subgroup('quiz', 'session-1', old.participantId), [formerDevice]);
    const reloaded = fauxSocket(guest('g-new'));
    await gateway.handleConnection(reloaded.socket);

    await gateway.handleResume({ seatKey: 'key-1' }, reloaded.socket);

    expect(reloaded.socket.data.participantId).toBe(old.participantId);
    expect(reloaded.emis).toContainEqual({ event: 'seat-key', payload: { seatKey: 'key-2' } });
    expect(reloaded.emis).toContainEqual(expect.objectContaining({ event: 'attempt' }));
    expect([formerDevice.told, formerDevice.cut]).toEqual([['seat-moved'], true]);
  });

  it('refuses a wrong key to that socket only, without seating it', async () => {
    await seated('g-old');
    const stranger = fauxSocket(guest('g-new'));
    await gateway.handleConnection(stranger.socket);

    await gateway.handleResume({ seatKey: 'forged' }, stranger.socket);

    expect(stranger.emis.at(-1)).toEqual({ event: 'resume-refused', payload: { reason: 'SeatKeyRejectedError' } });
    expect(stranger.socket.data.participantId).toBeUndefined();
  });

  it('gives its copy back to a student who reconnects', async () => {
    const first = await seated();
    await gateway.handleStartAttempt({}, first.socket);
    const again = fauxSocket(guest('g-1'));

    await gateway.handleConnection(again.socket);

    expect(again.emis).toContainEqual(expect.objectContaining({ event: 'attempt' }));
  });

  it('tells the room no score, and no ranking at the end', async () => {
    const { socket } = await seated();
    await gateway.handleStartAttempt({}, socket);
    await gateway.handleAnswer({ sessionQuestionId: 'sq-1', optionId: 'o-juste-1' }, socket);

    await broadcaster.sessionChanged('session-1');
    await sessions.setStatus('session-1', 'terminee');
    await broadcaster.sessionFinished('session-1');

    const changed = server.emis.filter((e) => e.event === 'session-changed').at(-1)?.payload as { participants: { score: number }[] };
    expect(changed.participants.map((p) => p.score)).toEqual([0]);
    const finished = server.emis.filter((e) => e.event === 'session-finished').at(-1)?.payload as { classement: unknown[] };
    expect(finished.classement).toEqual([]);
  });
});
