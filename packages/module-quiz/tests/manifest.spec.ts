import { describe, it, expect } from 'vitest';
import { runContractSuite } from '@quetzal/core/testing/index';
import { resolve } from 'node:path';
import { manifest } from '../src/manifest.js';

runContractSuite(manifest, { moduleRoot: resolve(import.meta.dirname, '..') });

const ROUTES_DE_SEANCE = Object.entries(manifest.permissions).filter(([cle]) =>
  cle.startsWith('http:') && cle.includes('/api/modules/quiz/sessions'));

describe('manifeste du quiz, la seance', () => {
  it('declare les treize routes de seance, liberation d un nom et compte des copies compris', () => {
    expect(ROUTES_DE_SEANCE).toHaveLength(13);
    expect(manifest.permissions['http:POST /api/modules/quiz/sessions/:id/students/:studentId/release']).toBeDefined();
    expect(manifest.permissions['http:GET /api/modules/quiz/sessions/:id/composing']).toBeDefined();
  });

  /** Piloter la séance est un geste d'animatrice : l'écran est projeté devant la classe. */
  it.each(ROUTES_DE_SEANCE)('reserve %s a owner et creator', (_cle, roles) => {
    expect([...roles].sort()).toEqual(['creator', 'owner']);
  });

  it('declare les messages entrants : la reponse, le nom, et les gestes de la copie', () => {
    const messages = Object.keys(manifest.permissions).filter((cle) => cle.startsWith('ws:'));
    expect(messages.sort()).toEqual([
      'ws:answer', 'ws:claim', 'ws:flag', 'ws:next', 'ws:resume', 'ws:show-question', 'ws:start-attempt', 'ws:submit',
    ]);
    expect([...(manifest.permissions['ws:answer'] ?? [])].sort()).toEqual(['guest', 'learner']);
  });

  /** Spec liste de classe, L6 : seul un invité choisit son nom, un compte n'a pas de place à prendre. */
  it('reserve ws:claim aux invites', () => {
    expect(manifest.permissions['ws:claim']).toEqual(['guest']);
  });

  /** Spec of step 2, § 6: a copy belongs to a student entered by name, so to a guest. */
  it.each(['ws:start-attempt', 'ws:show-question', 'ws:next', 'ws:flag', 'ws:submit', 'ws:resume'])(
    'reserve %s aux invites', (message) => {
      expect(manifest.permissions[message]).toEqual(['guest']);
    });

  it('accepte les invites, jusqu a 60 par seance', () => {
    expect(manifest.guestAccess?.enabled).toBe(true);
    expect(manifest.guestAccess?.maxConcurrentPerSession).toBe(60);
  });

  it('declare les cinq evenements que les cas d usage emettent', () => {
    expect(manifest.eventsPublished.map((e) => e.name).sort()).toEqual([
      'quiz.answer.recorded',
      'quiz.question.closed',
      'quiz.question.opened',
      'quiz.session.finished',
      'quiz.session.started',
    ]);
  });
});

const ROSTER_ROUTES = Object.entries(manifest.permissions).filter(([key]) =>
  key.startsWith('http:') && key.includes('/api/modules/quiz/rosters'));

describe('manifeste du quiz, les classes', () => {
  it('declare les huit routes des classes', () => {
    expect(ROSTER_ROUTES).toHaveLength(8);
  });

  /** Une classe porte les aménagements des élèves : gestes d'enseignante seulement. */
  it.each(ROSTER_ROUTES)('reserve %s a owner et creator', (_key, roles) => {
    expect([...roles].sort()).toEqual(['creator', 'owner']);
  });
});
