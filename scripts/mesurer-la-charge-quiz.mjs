#!/usr/bin/env node
/**
 * COMBIEN DE TÉLÉPHONES UNE SÉANCE DE QUIZ TIENT-ELLE ?
 *
 * Issue #82. Le manifeste du quiz déclare `maxConcurrentPerSession: 60`, et ce
 * nombre était EMPRUNTÉ à la mesure du loto (#32). Le chemin de réponse du quiz
 * diffère : jusqu'à N réponses dans la même seconde, chacune avec une écriture,
 * un calcul de score et un incrément, contre des `mark` étalés au loto.
 *
 * Ce script mesure ce que le SERVEUR fait :
 * - l'entrée de N téléphones lancés d'un coup (la classe qui scanne le QR) ;
 * - la diffusion de la question à tous ;
 * - les N réponses envoyées À LA RÉCEPTION de la question, donc dans la même
 *   fenêtre : latence de l'accusé, refus, et surtout réponses PERDUES,
 *   recomptées en base par le retour de séance.
 * La tenue du wifi d'un établissement, elle, ne se simule pas.
 *
 *   node scripts/mesurer-la-charge-quiz.mjs                 # 40 invités, pile locale
 *   node scripts/mesurer-la-charge-quiz.mjs 60              # le plafond du manifeste
 *   node scripts/mesurer-la-charge-quiz.mjs 40 <host> <api>
 *
 * ⚠️ `@Throttle({ limit: 100, ttl: 3600_000 })` sur `/api/guest-token` : cent
 * jetons par heure. Enchaîner 40 puis 60 en consomme cent ; redémarrer l'API
 * locale remet le compteur à zéro (il est en mémoire). Un 429 n'est pas une
 * latence.
 *
 * Le script crée SA banque et SA séance, et les supprime en partant.
 */

import { io } from 'socket.io-client';

const NB_INVITES = Number(process.argv[2] ?? 40);
const HOST = (process.argv[3] ?? 'http://localhost:3010').replace(/\/$/, '');
const API = (process.argv[4] ?? 'http://localhost:3011').replace(/\/$/, '');

const EMAIL = process.env['SEED_OWNER_EMAIL'] ?? 'elda@test.dev';
const MOT_DE_PASSE = process.env['SEED_OWNER_PASSWORD'] ?? '';

/** Médiane, 95e centile et maximum : une moyenne cache le téléphone qui rame. */
function centiles(valeurs) {
  const triees = [...valeurs].sort((a, b) => a - b);
  const au = (p) => triees[Math.min(triees.length - 1, Math.floor((p / 100) * triees.length))];
  return { p50: au(50), p95: au(95), max: triees[triees.length - 1] };
}

const ms = (n) => `${Math.round(n)} ms`;

async function jsonOuMeurs(reponse, quoi) {
  if (!reponse.ok) {
    throw new Error(`${quoi} : HTTP ${reponse.status} ${(await reponse.text()).slice(0, 200)}`);
  }
  return reponse.json();
}

function attendre(socket, evenement, delaiMs) {
  return new Promise((resolve, reject) => {
    const minuteur = setTimeout(() => reject(new Error(`aucun ${evenement} en ${delaiMs} ms`)), delaiMs);
    socket.once(evenement, (payload) => {
      clearTimeout(minuteur);
      resolve(payload);
    });
  });
}

async function main() {
  if (MOT_DE_PASSE === '') {
    console.error('SEED_OWNER_PASSWORD est vide : exporter les variables de la pile e2e.');
    process.exitCode = 1;
    return;
  }

  // --- L'animatrice, une seule connexion (Better-Auth plafonne les tentatives).
  const connexion = await fetch(`${HOST}/api/auth/sign-in/email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: HOST },
    body: JSON.stringify({ email: EMAIL, password: MOT_DE_PASSE }),
  });
  const cookies = connexion.headers.getSetCookie?.() ?? [];
  await jsonOuMeurs(connexion, 'connexion animatrice');
  const cookie = cookies.map((c) => c.split(';')[0]).join('; ');
  const { token } = await jsonOuMeurs(await fetch(`${HOST}/api/auth/token`, { headers: { cookie } }), 'jeton JWT');
  const auth = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  // ⛔ On ne lit que `tenantId`, et on n'affiche JAMAIS le jeton.
  const tenantId = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')).tenantId;
  if (typeof tenantId !== 'string' || tenantId === '') throw new Error('le JWT ne porte pas de tenantId');

  // --- Une banque d'une question, et une séance de défi au plafond du manifeste.
  const banque = await jsonOuMeurs(
    await fetch(`${HOST}/api/modules/quiz/banks`, {
      method: 'POST', headers: auth, body: JSON.stringify({ name: `mesure de charge ${Date.now()}` }),
    }),
    'banque');
  const question = await jsonOuMeurs(
    await fetch(`${HOST}/api/modules/quiz/banks/${banque.id}/questions`, {
      method: 'POST', headers: auth, body: JSON.stringify({ prompt: 'Capitale du Mexique ?', answerMode: 'choix' }),
    }),
    'question');
  await jsonOuMeurs(
    await fetch(`${HOST}/api/modules/quiz/banks/${banque.id}/questions/${question.id}`, {
      method: 'PATCH',
      headers: auth,
      body: JSON.stringify({
        options: [
          { rank: 1, label: 'Mexico', imageId: null, isCorrect: true },
          { rank: 2, label: 'Lima', imageId: null, isCorrect: false },
        ],
      }),
    }),
    'propositions');
  const seance = await jsonOuMeurs(
    await fetch(`${HOST}/api/modules/quiz/sessions`, {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ deckId: banque.id, mode: 'defi', maxParticipants: 60, defaultTimeLimit: 60 }),
    }),
    'séance');
  await jsonOuMeurs(
    await fetch(`${HOST}/api/modules/quiz/sessions/${seance.id}/open`, { method: 'POST', headers: auth }),
    'ouverture');

  console.log(`invités demandés  : ${NB_INVITES}`);
  console.log(`séance            : ${seance.id}  (code ${seance.joinCode})`);
  console.log('');

  // --- L'ENTRÉE, tous lancés d'un coup.
  const sockets = [];
  const entrees = [];
  const refus = [];
  const debutVague = Date.now();
  await Promise.all(
    Array.from({ length: NB_INVITES }, async (_, i) => {
      const t0 = Date.now();
      try {
        const jeton = await fetch(`${API}/api/guest-token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ tenantId, sessionId: seance.id, moduleSlug: 'quiz', displayName: `Eleve ${i + 1}` }),
        });
        if (!jeton.ok) {
          refus.push(`jeton: HTTP ${jeton.status}`);
          return;
        }
        const { token: guestToken } = await jeton.json();
        const socket = io(`${API}/ws/quiz`, { transports: ['websocket'], auth: { guestToken }, reconnection: false });
        await new Promise((resolve, reject) => {
          const minuteur = setTimeout(() => reject(new Error('aucun état en 30 s')), 30_000);
          socket.once('state', () => { clearTimeout(minuteur); resolve(); });
          socket.once('join-failed', (p) => { clearTimeout(minuteur); reject(new Error(`refus : ${p?.reason ?? '?'}`)); });
          socket.once('connect_error', (err) => { clearTimeout(minuteur); reject(err); });
        });
        sockets.push(socket);
        entrees.push(Date.now() - t0);
      } catch (err) {
        refus.push(String(err?.message ?? err).slice(0, 80));
      }
    }),
  );
  const vague = Date.now() - debutVague;
  console.log(`ENTRÉE — ${entrees.length} entrés, ${refus.length} refusés`);
  if (entrees.length > 0) {
    const c = centiles(entrees);
    console.log(`  par invité        : médiane ${ms(c.p50)} · p95 ${ms(c.p95)} · max ${ms(c.max)}`);
  }
  console.log(`  vague entière     : ${ms(vague)}`);
  if (refus.length > 0) console.log(`  motifs de refus   : ${[...new Set(refus)].slice(0, 3).join(' | ')}`);
  console.log('');

  // --- LA QUESTION, puis N réponses dans la même fenêtre : chaque téléphone
  // --- répond à l'instant où la question lui arrive.
  await jsonOuMeurs(await fetch(`${HOST}/api/modules/quiz/sessions/${seance.id}/start`, { method: 'POST', headers: auth }), 'démarrage');
  const diffusions = [];
  const accuses = [];
  const refusDeReponse = [];
  const sansAccuse = [];
  const t0Question = Date.now();
  const courses = sockets.map(async (socket) => {
    let q;
    try {
      q = await attendre(socket, 'question-opened', 15_000);
    } catch {
      sansAccuse.push('question jamais reçue');
      return;
    }
    diffusions.push(Date.now() - t0Question);
    const juste = q.options.find((o) => o.rank === 1);
    const tReponse = Date.now();
    const accuse = new Promise((resolve) => {
      const minuteur = setTimeout(() => resolve('aucun accusé en 15 s'), 15_000);
      socket.once('answer-result', () => { clearTimeout(minuteur); accuses.push(Date.now() - tReponse); resolve(null); });
      socket.once('answer-refused', (p) => { clearTimeout(minuteur); resolve(`refus : ${p?.reason ?? '?'}`); });
    });
    socket.emit('answer', { sessionQuestionId: q.sessionQuestionId, optionId: juste.id });
    const probleme = await accuse;
    if (probleme !== null) (probleme.startsWith('refus') ? refusDeReponse : sansAccuse).push(probleme);
  });
  await jsonOuMeurs(
    await fetch(`${HOST}/api/modules/quiz/sessions/${seance.id}/questions/next`, { method: 'POST', headers: auth }),
    'ouverture de la question');
  await Promise.all(courses);

  console.log(`DIFFUSION — ${diffusions.length} / ${sockets.length} téléphones ont reçu la question`);
  if (diffusions.length > 0) {
    const c = centiles(diffusions);
    console.log(`  latence           : médiane ${ms(c.p50)} · p95 ${ms(c.p95)} · max ${ms(c.max)}`);
  }
  console.log(`RÉPONSES — ${accuses.length} accusées, ${refusDeReponse.length} refusées, ${sansAccuse.length} sans accusé`);
  if (accuses.length > 0) {
    const c = centiles(accuses);
    console.log(`  accusé            : médiane ${ms(c.p50)} · p95 ${ms(c.p95)} · max ${ms(c.max)}`);
  }
  if (refusDeReponse.length + sansAccuse.length > 0) {
    console.log(`  motifs            : ${[...new Set([...refusDeReponse, ...sansAccuse])].slice(0, 3).join(' | ')}`);
  }

  // --- Le RECOMPTE en base : une réponse accusée mais non enregistrée serait
  // --- perdue sans que le téléphone le sache.
  await fetch(`${HOST}/api/modules/quiz/sessions/${seance.id}/questions/close`, { method: 'POST', headers: auth });
  const rapport = await jsonOuMeurs(
    await fetch(`${HOST}/api/modules/quiz/sessions/${seance.id}/report`, { headers: auth }), 'retour de séance');
  const enBase = rapport.questions[0]?.answerCount ?? 0;
  console.log(`RECOMPTE — ${enBase} réponses en base pour ${accuses.length} accusées`);
  if (enBase !== accuses.length) console.log('  ⛔ écart entre accusés et base : des réponses sont PERDUES ou fantômes.');

  // --- Ménage. Une séance ne se supprime pas, elle se TERMINE (sa route
  // `DELETE` termine aussi : son retour reste lisible). La banque, elle, part ;
  // la séance survit à sa banque (tâche 6b).
  for (const socket of sockets) socket.close();
  const f = await fetch(`${HOST}/api/modules/quiz/sessions/${seance.id}/finish`, { method: 'POST', headers: auth });
  const b = await fetch(`${HOST}/api/modules/quiz/banks/${banque.id}`, { method: 'DELETE', headers: auth });
  console.log('');
  console.log(f.ok && b.ok ? 'ménage : séance terminée, banque supprimée.' : `⚠️ ménage incomplet (fin ${f.status}, banque ${b.status}).`);
}

await main();
