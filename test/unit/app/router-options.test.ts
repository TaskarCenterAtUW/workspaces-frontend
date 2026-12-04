import { afterEach, describe, expect, it, vi } from 'vitest';
import nuxtRouterOptions from '#nuxt-router-options';
import routerOptions from '~/app/router.options';

import type { RouteLocationNormalized } from 'vue-router';

// Written to the @test unit outline in app/router.options.ts. Nuxt's own scroll
// behaviour needs a running app, so a stand-in records what it's given.
vi.mock('#nuxt-router-options', () => ({
  default: { scrollBehavior: vi.fn(() => ({ left: 0, top: 0 })) }
}));

const nuxtScrollBehavior = vi.mocked(nuxtRouterOptions.scrollBehavior!);

/** A route location as Vue Router gives it to scrollBehavior. */
function route(fullPath: string) {
  const url = new URL(fullPath, 'http://app.test');
  return {
    fullPath,
    path: url.pathname,
    hash: url.hash,
    query: Object.fromEntries(url.searchParams),
    params: {},
    name: undefined,
    matched: [],
    meta: {},
    redirectedFrom: undefined
  } as RouteLocationNormalized;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('router options: scrollBehavior', () => {
  // @test unit: a hash of parameters (name=value pairs, such as the map editors' #map=…&id=…) isn't a page anchor: Nuxt's scroll behaviour gets the route followed and the route left without it (and savedPosition as given), so Vue Router isn't asked to scroll to it as an element
  it('gives Nuxt a link into the editor without its parameters as the hash', () => {
    const to = route('/workspace/2/edit?datatype=osw#map=16/41/-71&id=n5');
    const from = route('/workspace/2/review');

    routerOptions.scrollBehavior(to, from, null);

    expect(nuxtScrollBehavior).toHaveBeenCalledOnce();
    expect(nuxtScrollBehavior).toHaveBeenCalledWith({ ...to, hash: '' }, from, null);
    expect(nuxtScrollBehavior.mock.calls[0]![1]).toBe(from);
    expect(to.hash).toBe('#map=16/41/-71&id=n5'); // the route itself is left as it was
  });

  // @test unit: a hash of parameters (name=value pairs, such as the map editors' #map=…&id=…) isn't a page anchor: Nuxt's scroll behaviour gets the route followed and the route left without it (and savedPosition as given), so Vue Router isn't asked to scroll to it as an element
  it('drops the parameters from the route left too, and passes the saved position on', () => {
    const to = route('/workspace/2/edit?datatype=osw#id=n6');
    const from = route('/workspace/2/edit?datatype=osw#map=16/41/-71&id=n5');
    const savedPosition = { left: 0, top: 120 };

    routerOptions.scrollBehavior(to, from, savedPosition);

    expect(nuxtScrollBehavior).toHaveBeenCalledWith({ ...to, hash: '' }, { ...from, hash: '' }, savedPosition);
    expect(nuxtScrollBehavior.mock.calls[0]![2]).toBe(savedPosition);
  });

  // @test unit: any other hash (a page anchor), or none, reaches Nuxt's scroll behaviour unchanged, with the same route objects, so the page scrolls as Nuxt has it; its result is returned as is
  for (const [what, toPath, fromPath] of [
    ['a page anchor', '/help#getting-started', '/dashboard'],
    ['no hash', '/dashboard', '/help#getting-started']
  ] as const) {
    it(`gives Nuxt ${what} as it is, and returns what Nuxt does`, () => {
      const to = route(toPath);
      const from = route(fromPath);
      const position = Promise.resolve({ left: 0, top: 0 });
      nuxtScrollBehavior.mockReturnValueOnce(position);

      expect(routerOptions.scrollBehavior(to, from, null)).toBe(position);

      expect(nuxtScrollBehavior).toHaveBeenCalledOnce();
      const [givenTo, givenFrom, givenPosition] = nuxtScrollBehavior.mock.calls[0]!;
      expect(givenTo).toBe(to);
      expect(givenFrom).toBe(from);
      expect(givenPosition).toBeNull();
    });
  }
});
