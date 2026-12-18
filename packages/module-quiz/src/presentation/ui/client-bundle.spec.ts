import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ⛔ Every screen ends up in the browser bundle built by the host (Next). Reaching the root of
 * `@quetzal/core` or any `@nestjs/*` package from there breaks `next build` (`class-validator` not
 * found), and no unit test sees it: the 17/12 roster editor imported a domain constant whose file
 * imported the domain errors, hence `DomainError`, hence NestJS. Type-only imports are erased and
 * do not count.
 */
const UI_DIR = resolve(import.meta.dirname);
const FORBIDDEN = (specifier: string): boolean => specifier === '@quetzal/core' || specifier.startsWith('@nestjs/');

const VALUE_IMPORT = /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;

function valueSpecifiers(source: string): string[] {
  return [...source.matchAll(VALUE_IMPORT)].map((match) => match[1] ?? '');
}

function resolveRelative(fromFile: string, specifier: string): string | null {
  const base = join(dirname(fromFile), specifier.replace(/\.js$/, ''));
  for (const candidate of [`${base}.ts`, `${base}.tsx`, join(base, 'index.ts')]) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/** The chain from the screen to the first forbidden package, or `null`. */
function forbiddenChain(entry: string): string[] | null {
  const seen = new Set<string>();
  const walk = (file: string, chain: string[]): string[] | null => {
    if (seen.has(file)) return null;
    seen.add(file);
    for (const specifier of valueSpecifiers(readFileSync(file, 'utf-8'))) {
      if (FORBIDDEN(specifier)) return [...chain, specifier];
      if (!specifier.startsWith('.')) continue;
      const next = resolveRelative(file, specifier);
      if (next === null) continue;
      const found = walk(next, [...chain, next]);
      if (found !== null) return found;
    }
    return null;
  };
  return walk(entry, [entry]);
}

const SCREENS = readdirSync(UI_DIR).filter((name) => name.endsWith('.tsx'));

describe('les écrans du quiz, côté navigateur', () => {
  it('trouve les écrans à vérifier', () => {
    expect(SCREENS).toContain('roster-editor.tsx');
  });

  it.each(SCREENS)('%s n atteint ni la racine de @quetzal/core ni NestJS', (screen) => {
    expect(forbiddenChain(join(UI_DIR, screen))).toBeNull();
  });

  it('voit un import de valeur interdit, et laisse passer un import de type', () => {
    expect(valueSpecifiers("import { DomainError } from '@quetzal/core';").filter(FORBIDDEN)).toHaveLength(1);
    expect(valueSpecifiers("import type { GuestJoinProps } from '@quetzal/core';").filter(FORBIDDEN)).toHaveLength(0);
  });
});
