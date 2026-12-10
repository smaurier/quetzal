import { RequestMethod, type Type } from '@nestjs/common';
import { MODULE_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import type { PermissionMatrix, QuetzalRole } from '../module-contract.js';

export function isType(value: unknown): value is Type<unknown> {
  return typeof value === 'function';
}

// Nest accepts a single path or an array of paths on both @Controller and
// @Get/@Post/etc; anything else means the decorator was never applied.
function toPathList(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value];
  if (Array.isArray(value) && value.every((v): v is string => typeof v === 'string')) return value;
  return ['/'];
}

function joinRoutePath(prefix: string, path: string): string {
  const segments = [prefix, path]
    .map(segment => segment.replace(/^\/+|\/+$/g, ''))
    .filter(segment => segment.length > 0);
  return `/${segments.join('/')}`;
}

// METHOD_METADATA is only ever set by @Get/@Post/etc, so its presence (not
// just its value) is what tells a route handler apart from a plain method.
function isHttpMethodCode(value: unknown): value is RequestMethod {
  return typeof value === 'number' && RequestMethod[value] !== undefined;
}

export interface ControllerRoute {
  readonly httpMethod: string;
  readonly path: string;
}

export function getControllerClasses(apiModule: Type<unknown>): readonly Type<unknown>[] {
  // Nest stores a @Module()'s controller classes as reflect-metadata on the
  // module class itself; there is no typed accessor for it outside the
  // framework's own DI container, so the runtime shape is `unknown` until
  // narrowed here.
  const raw: unknown = Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, apiModule);
  return Array.isArray(raw) ? raw.filter(isType) : [];
}

function routesOfHandler(controller: Type<unknown>, handler: unknown): readonly ControllerRoute[] {
  if (typeof handler !== 'function') return [];
  const methodCode: unknown = Reflect.getMetadata(METHOD_METADATA, handler);
  if (!isHttpMethodCode(methodCode)) return []; // not an HTTP route handler

  const prefixes = toPathList(Reflect.getMetadata(PATH_METADATA, controller) as unknown);
  const handlerPaths = toPathList(Reflect.getMetadata(PATH_METADATA, handler) as unknown);
  const httpMethod = RequestMethod[methodCode];
  return prefixes.flatMap(prefix =>
    handlerPaths.map(handlerPath => ({ httpMethod, path: joinRoutePath(prefix, handlerPath) })));
}

export function getControllerRoutes(controller: Type<unknown>): readonly ControllerRoute[] {
  const proto = controller.prototype as Record<string, unknown>;
  return Object.getOwnPropertyNames(proto)
    .filter(name => name !== 'constructor')
    .flatMap(name => routesOfHandler(controller, proto[name]));
}

/** Les clés de matrice (`http:<VERBE> <chemin>`) d'un gestionnaire ; vide s'il n'est pas une route. */
export function routeKeysOf(controller: Type<unknown>, handler: unknown): readonly string[] {
  return routesOfHandler(controller, handler).map(route => `http:${route.httpMethod} ${route.path}`);
}

/**
 * Rend `:id` et `:itemId` comparables, pour qu'un manifeste qui nomme un
 * paramètre autrement que le contrôleur corresponde quand même.
 *
 * ⛔ Ne normalise QUE la partie chemin, et c'est l'objet de l'issue #87. La
 * première version appliquait la regex à la clé entière, donc le préfixe
 * `http:DELETE` devenait `http:param`, exactement comme `http:GET` : les quatre
 * verbes d'un même chemin convergeaient vers une seule clé, et le garde ne
 * voyait plus une méthode manquante dès qu'une autre existait sur ce chemin.
 *
 * Le séparateur est l'espace qui suit le verbe. Une clé sans espace n'a pas de
 * chemin à normaliser et sort telle quelle.
 */
export function normalizeRouteParams(routeKey: string): string {
  const separateur = routeKey.indexOf(' ');
  if (separateur === -1) return routeKey;
  const prefixe = routeKey.slice(0, separateur);
  const chemin = routeKey.slice(separateur);
  return prefixe + chemin.replace(/:[^/\s]+/g, ':param');
}

/**
 * Issue #113. Fail closed : une route que la matrice ne déclare pas est
 * refusée à tout le monde. Une requête sans rôle vaut un invité : un `<img>`
 * sur le téléphone d'un élève ne porte aucun jeton.
 */
export function canCallHttpRoute(
  permissions: PermissionMatrix,
  routeKeys: readonly string[],
  role: QuetzalRole | undefined): boolean {
  const cherchees = new Set(routeKeys.map(normalizeRouteParams));
  const qui: QuetzalRole = role ?? 'guest';
  return Object.entries(permissions).some(
    ([cle, roles]) => cle.startsWith('http:') && cherchees.has(normalizeRouteParams(cle)) && roles.includes(qui));
}
