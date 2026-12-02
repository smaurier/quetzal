import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { Controller, Get, Module, type INestApplication, type MiddlewareConsumer, type NestModule } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../app.module';

// Express 5 (NestJS 11) change la syntaxe des jokers de `forRoutes`, et un
// chemin qui ne matche plus rien ne lève aucune erreur : les middlewares
// cessent de tourner en silence. `x-request-id` sert de témoin de passage.

@Controller()
class TemoinController {
  @Get()
  racine(): string {
    return 'racine';
  }

  @Get('api/profond/chemin')
  imbrique(): string {
    return 'imbrique';
  }
}

@Module({ controllers: [TemoinController] })
class AppliTemoin implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    AppModule.prototype.configure.call(this, consumer);
  }
}

describe('routage des middlewares d’AppModule', () => {
  let app: INestApplication;
  let base: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppliTemoin] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.listen(0, '127.0.0.1');
    base = await app.getUrl();
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(['/', '/api/profond/chemin'])('passe par les middlewares sur %s', async (chemin) => {
    const res = await fetch(`${base}${chemin}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-request-id')).toEqual(expect.any(String));
  });
});
