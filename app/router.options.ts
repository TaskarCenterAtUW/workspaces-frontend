// Test outline → generated in test/unit/app/router-options.test.ts
// @test unit: a hash of parameters (name=value pairs, such as the map editors' #map=…&id=…) isn't a page anchor: Nuxt's scroll behaviour gets the route followed and the route left without it (and savedPosition as given), so Vue Router isn't asked to scroll to it as an element
// @test unit: any other hash (a page anchor), or none, reaches Nuxt's scroll behaviour unchanged, with the same route objects, so the page scrolls as Nuxt has it; its result is returned as is

// Nuxt reads router options from <source folder>/app/router.options.ts, and this
// project's source folder is its root. Keep anything else out of app/: Nuxt 4
// would take an app/ folder holding other files as the source folder.

import type { RouterConfig } from 'nuxt/schema';
import type { RouteLocationNormalized } from 'vue-router';
import nuxtRouterOptions from '#nuxt-router-options';

/**
 * The route without its hash when the hash holds parameters (name=value pairs,
 * as in the map editors' #map=…&id=…) rather than naming an element.
 */
function withoutParameterHash<T extends RouteLocationNormalized>(route: T): T {
  return route.hash.includes('=') ? { ...route, hash: '' } : route;
}

export default {
  // Nuxt's scrolling, but without the editors' parameters: as an anchor, Vue
  // Router would look for an element "#map=…" and warn that it's an invalid
  // selector, on every link into the editor.
  scrollBehavior: (to, from, savedPosition) =>
    nuxtRouterOptions.scrollBehavior?.(withoutParameterHash(to), withoutParameterHash(from), savedPosition)
} satisfies RouterConfig;
