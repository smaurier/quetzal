import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { AppModule } from './app.module';
import { loadManifests, upsertModuleCatalogue, composeAppModules } from './module-registry';
import { initSentry } from './observability/sentry';
import { GlobalExceptionFilter } from './filters/global-exception.filter';
import { QuetzalIoAdapter } from './ws/quetzal-io.adapter';
import { buildWsRegistry } from './ws/ws-policies';
import { handshakeVerifiers } from './ws/handshake-verifiers';
import { WsPermissionsGuard } from './ws/ws-permissions.guard';
import { buildHttpRegistry } from './http/http-policies';
import { HttpPermissionsGuard } from './http/http-permissions.guard';
import { roleOf } from './auth/role-of';
import helmet from 'helmet';
import { logger, eventBus, guestPolicies } from '@quetzal/core';
import { rootPrisma } from '@quetzal/db';

async function bootstrap() {
  initSentry();

  const slugs = (process.env['MODULES'] ?? '').split(',').map(s => s.trim()).filter(Boolean);
  if (slugs.length === 0) {
    logger.warn('No MODULES env variable — starting with core only');
  }

  const manifests = await loadManifests(slugs);
  await upsertModuleCatalogue(manifests);

  // Issue #75 : `maxConcurrentPerSession` etait declare et lu par personne.
  // `POST /api/guest-token` est un controleur d `AppModule`, importe
  // statiquement, qui ne voit pas ces manifestes : on les lui depose ici.
  // ⛔ Avant `NestFactory.create`, sinon la premiere requete pourrait arriver
  // sur un registre vide et `admitGuest` refuserait tout le monde.
  for (const m of manifests) guestPolicies.register(m.slug, m.guestAccess);

  @Module({
    imports: [AppModule, ...composeAppModules(manifests)],
  })
  class RootModule {}

  const app = await NestFactory.create(RootModule, { bufferLogs: true });

  app.useGlobalFilters(new GlobalExceptionFilter());

  // WebSockets: identity resolved once at handshake,every message checked against the manifest.
  const wsRegistry = buildWsRegistry(manifests);
  app.useWebSocketAdapter(new QuetzalIoAdapter(app, { registry: wsRegistry, verifiers: handshakeVerifiers }));
  // HTTP : chaque route de module contre sa matrice, comme les messages (#113).
  app.useGlobalGuards(new WsPermissionsGuard(wsRegistry), new HttpPermissionsGuard(buildHttpRegistry(manifests), roleOf));

  app.use(helmet({ contentSecurityPolicy: false }));

  const hostUrl = process.env['HOST_URL'] ?? 'http://localhost:3000';
  app.enableCors({
    origin: hostUrl.split(','),
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Request-Id'],
  });

  const rootContext = {
    logger,
    config: process.env as Readonly<Record<string, string | undefined>>,
    eventBus,
    prisma: rootPrisma,
  };
  for (const m of manifests) {
    if (m.onBoot) await m.onBoot(rootContext);
  }

  const port = parseInt(process.env['PORT'] ?? '3001', 10);
  await app.listen(port);
  logger.info({ port, modules: slugs }, 'quetzal-api listening');
}

bootstrap().catch(err => {
  console.error(err);
  process.exit(1);
});
