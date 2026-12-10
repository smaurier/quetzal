import { getControllerClasses, type PermissionMatrix, type QuetzalModuleManifest } from '@quetzal/core';

export interface HttpRegistry {
  /** La matrice du module qui porte ce contrôleur, ou null pour une route de la plateforme. */
  permissions(controller: unknown): PermissionMatrix | null;
}

export function buildHttpRegistry(manifests: readonly QuetzalModuleManifest[]): HttpRegistry {
  const parControleur = new Map<unknown, PermissionMatrix>();
  for (const manifest of manifests) {
    for (const controleur of getControllerClasses(manifest.apiModule)) {
      parControleur.set(controleur, manifest.permissions);
    }
  }
  return {
    permissions(controller) {
      return parControleur.get(controller) ?? null;
    },
  };
}
