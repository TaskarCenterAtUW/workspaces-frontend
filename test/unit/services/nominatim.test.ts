import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { NominatimClient, NominatimError } from '~/services/nominatim';
import { server } from '../../mocks/server';

const BASE = 'http://nominatim.test/';

const seattle = {
  place_id: 101,
  display_name: 'Seattle, King County, Washington, United States',
  category: 'boundary',
  type: 'administrative',
  boundingbox: ['47.4', '47.8', '-122.5', '-122.2'],
  geojson: { type: 'Polygon', coordinates: [[[-122.5, 47.4], [-122.2, 47.4], [-122.2, 47.8], [-122.5, 47.4]]] }
};
const spaceNeedle = {
  place_id: '202',
  display_name: 'Space Needle, Seattle',
  class: 'tourism',
  type: 'attraction',
  boundingbox: ['47.62', '47.621', '-122.35', '-122.349'],
  geojson: { type: 'Point', coordinates: [-122.3493, 47.6205] }
};
const pioneerSquare = {
  place_id: 303,
  display_name: 'Pioneer Square, Seattle',
  category: 'place',
  type: 'neighbourhood',
  boundingbox: ['47.598', '47.604', '-122.338', '-122.329']
};

describe('NominatimClient.search', () => {
  it('sends a jsonv2 polygon search and normalizes the results', async () => {
    let url: URL | undefined;
    let headers: Headers | undefined;

    server.use(
      http.get(`${BASE}search`, ({ request }) => {
        url = new URL(request.url);
        headers = request.headers;
        return HttpResponse.json([pioneerSquare, spaceNeedle, seattle, { place_id: 3, boundingbox: ['x'] }]);
      })
    );

    const results = await new NominatimClient('http://nominatim.test').search('  Seattle ', { limit: 5 });

    expect(Object.fromEntries(url!.searchParams)).toEqual({
      q: 'Seattle',
      format: 'jsonv2',
      polygon_geojson: '1',
      polygon_threshold: '0.0005',
      addressdetails: '0',
      limit: '20'
    });
    expect(headers?.get('authorization')).toBeNull();
    expect(results).toEqual([
      {
        placeId: 101,
        displayName: seattle.display_name,
        category: 'boundary',
        type: 'administrative',
        bounds: [[-122.5, 47.4], [-122.2, 47.8]],
        geometry: seattle.geojson
      },
      {
        placeId: 303,
        displayName: 'Pioneer Square, Seattle',
        category: 'place',
        type: 'neighbourhood',
        bounds: [[-122.338, 47.598], [-122.329, 47.604]],
        geometry: null
      }
    ]);
  });

  it('returns [] for a blank query without a request', async () => {
    let requested = false;

    server.use(http.get(`${BASE}search`, () => {
      requested = true;
      return HttpResponse.json([]);
    }));

    await expect(new NominatimClient(BASE).search('   ')).resolves.toEqual([]);
    expect(requested).toBe(false);
  });

  it('throws a NominatimError on a failed response', async () => {
    server.use(http.get(`${BASE}search`, () => new HttpResponse(null, { status: 429 })));

    const error = await new NominatimClient(BASE).search('Seattle').catch(e => e);

    expect(error).toBeInstanceOf(NominatimError);
    expect(error.status).toBe(429);
    expect(error.message).toContain('429');
  });

  it('passes the abort signal to fetch', async () => {
    server.use(http.get(`${BASE}search`, () => HttpResponse.json([seattle])));

    const controller = new AbortController();
    controller.abort();

    await expect(new NominatimClient(BASE).search('Seattle', { signal: controller.signal }))
      .rejects.toThrow();
  });
});
