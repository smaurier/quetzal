import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import * as Sentry from '@sentry/node';
import type { Event } from '@sentry/node';
import { initSentry } from './sentry';

const envoyes: Event[] = [];

describe('initSentry', () => {
  let dsnAvant: string | undefined;

  beforeAll(() => {
    dsnAvant = process.env['SENTRY_DSN_API'];
    process.env['SENTRY_DSN_API'] = 'https://cle@o0.ingest.sentry.io/0';
    initSentry();
    const transport = Sentry.getClient()?.getTransport();
    expect(transport).toBeDefined();
    if (transport) {
      transport.send = async (envelope) => {
        for (const [entete, contenu] of envelope[1]) {
          if (entete.type === 'event') envoyes.push(contenu as Event);
        }
        return {};
      };
    }
  });

  afterAll(async () => {
    await Sentry.close();
    if (dsnAvant === undefined) delete process.env['SENTRY_DSN_API'];
    else process.env['SENTRY_DSN_API'] = dsnAvant;
  });

  it('retire de l’événement envoyé tout ce qui identifie la personne', async () => {
    Sentry.captureEvent({
      message: 'témoin',
      user: { id: 'u1', email: 'eleve@ecole.fr', ip_address: '1.2.3.4' },
      request: {
        cookies: { session: 'secret' },
        headers: { authorization: 'Bearer jeton', cookie: 'session=secret', 'x-request-id': 'r1' },
      },
    });
    await Sentry.flush(2000);

    const evenement = envoyes.find((e) => e.message === 'témoin');
    expect(evenement?.user).toEqual({ id: 'u1' });
    expect(evenement?.request?.cookies).toEqual({ redacted: '[REDACTED]' });
    expect(evenement?.request?.headers).toEqual({ 'x-request-id': 'r1' });
  });
});
