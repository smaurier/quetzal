import type { QuetzalModuleManifest } from '@quetzal/core';
import { QuizModule } from './quiz.module.js';
import { clientManifest } from './client.js';

export const manifest: QuetzalModuleManifest = {
  ...clientManifest,
  description: {
    fr: 'Quiz jouable en classe',
    en: 'Classroom quiz',
    es: 'Cuestionario para la clase',
  },
  version: '0.1.0',
  contractVersion: '1.0.0',
  enabledByDefault: true,
  apiModule: QuizModule,
  eventsPublished: [
    { name: 'quiz.session.started', typeRef: 'QuizSessionStartedEvent' },
    { name: 'quiz.question.opened', typeRef: 'QuizQuestionOpenedEvent' },
    { name: 'quiz.answer.recorded', typeRef: 'QuizAnswerRecordedEvent' },
    { name: 'quiz.question.closed', typeRef: 'QuizQuestionClosedEvent' },
    { name: 'quiz.session.finished', typeRef: 'QuizSessionFinishedEvent' },
  ],
  permissions: {
    'http:GET /api/modules/quiz/banks': ['owner', 'creator'],
    'http:GET /api/modules/quiz/banks/:id': ['owner', 'creator'],
    'http:POST /api/modules/quiz/banks': ['owner', 'creator'],
    'http:PATCH /api/modules/quiz/banks/:id': ['owner', 'creator'],
    'http:DELETE /api/modules/quiz/banks/:id': ['owner', 'creator'],
    'http:POST /api/modules/quiz/banks/:id/questions': ['owner', 'creator'],
    'http:PATCH /api/modules/quiz/banks/:id/questions/:questionId': ['owner', 'creator'],
    'http:DELETE /api/modules/quiz/banks/:id/questions/:questionId': ['owner', 'creator'],
    'http:GET /api/modules/quiz/images/:hash': ['owner', 'creator', 'learner', 'guest'],
    'http:POST /api/modules/quiz/questions/:questionId/image': ['owner', 'creator'],
    'http:POST /api/modules/quiz/images': ['owner', 'creator'],
    // Piloter la séance est un geste d'animatrice : l'écran est projeté devant
    // la classe, et un élève qui ouvrirait la question suivante jouerait seul.
    'http:GET /api/modules/quiz/sessions': ['owner', 'creator'],
    'http:GET /api/modules/quiz/sessions/:id': ['owner', 'creator'],
    'http:GET /api/modules/quiz/sessions/:id/report': ['owner', 'creator'],
    'http:POST /api/modules/quiz/sessions': ['owner', 'creator'],
    'http:POST /api/modules/quiz/sessions/:id/open': ['owner', 'creator'],
    'http:POST /api/modules/quiz/sessions/:id/start': ['owner', 'creator'],
    'http:POST /api/modules/quiz/sessions/:id/questions/next': ['owner', 'creator'],
    'http:POST /api/modules/quiz/sessions/:id/questions/close': ['owner', 'creator'],
    'http:POST /api/modules/quiz/sessions/:id/finish': ['owner', 'creator'],
    'http:PATCH /api/modules/quiz/sessions/:id/participants/:participantId': ['owner', 'creator'],
    'http:DELETE /api/modules/quiz/sessions/:id': ['owner', 'creator'],
    'http:POST /api/modules/quiz/sessions/:id/students/:studentId/release': ['owner', 'creator'],
    // Spec de l'étape 2, E6 : la confirmation de « Terminer ».
    'http:GET /api/modules/quiz/sessions/:id/composing': ['owner', 'creator'],
    // Une classe est une liste d'élèves, et leurs aménagements : gestes d'enseignante seulement.
    'http:GET /api/modules/quiz/rosters': ['owner', 'creator'],
    'http:POST /api/modules/quiz/rosters': ['owner', 'creator'],
    'http:GET /api/modules/quiz/rosters/:id': ['owner', 'creator'],
    'http:PATCH /api/modules/quiz/rosters/:id': ['owner', 'creator'],
    'http:DELETE /api/modules/quiz/rosters/:id': ['owner', 'creator'],
    'http:POST /api/modules/quiz/rosters/:id/students': ['owner', 'creator'],
    'http:PATCH /api/modules/quiz/rosters/:id/students/:studentId': ['owner', 'creator'],
    'http:DELETE /api/modules/quiz/rosters/:id/students/:studentId': ['owner', 'creator'],
    'ws:answer': ['guest', 'learner'],
    // Spec liste de classe, L6 : seul un invité choisit son nom ; un compte n'a pas de place à prendre.
    'ws:claim': ['guest'],
    // Spec de l'étape 2, § 6 : une copie appartient à un élève entré par son nom, donc à un invité.
    'ws:start-attempt': ['guest'],
    'ws:show-question': ['guest'],
    'ws:next': ['guest'],
    'ws:flag': ['guest'],
    'ws:submit': ['guest'],
    'ws:resume': ['guest'],
  },
  guestAccess: {
    enabled: true,
    tokenTTL: 7200,
    requireDisplayName: true,
    /**
     * MESURÉ sur le quiz le 10/12 (#82, `scripts/mesurer-la-charge-quiz.mjs`,
     * pile locale, une instance) : soixante téléphones lancés d'un coup,
     * 60/60 entrés (vague de 8,2 s : les créations de participants se font en
     * série), question diffusée en 52 ms de médiane, et soixante réponses dans
     * la même fenêtre toutes accusées (270 ms) et toutes recomptées en base,
     * aucune perdue. ⚠️ Le wifi d'un établissement, lui, ne se simule pas.
     *
     * Et le nombre décide vraiment de qui reste dehors : il est APPLIQUÉ depuis
     * #75 (PR #78), à `POST /api/guest-token`, contre les invités présents. La
     * spec § 7 le dit décoratif, ce n'est plus vrai.
     */
    maxConcurrentPerSession: 60,
  },
  prismaModels: 'prisma/models.prisma',
};
