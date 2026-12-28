import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { ref } from 'vue';
import { validateProjectCustomImagery } from '~/services/project-custom-imagery';
import { server } from '../../mocks/server';

const SCHEMA_URL = 'http://api.test/imagery-schema.json';

// The shared ASR/project imagery schema is an array of imagery sources.
const imagerySchema = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  type: 'array',
  items: {
    type: 'object',
    required: ['id', 'name', 'type', 'url'],
    properties: {
      id: { type: 'string' },
      name: { type: 'string' },
      type: { type: 'string', enum: ['tms', 'wmts', 'xyz'] },
      url: { type: 'string' }
    }
  }
};

const imagery = {
  id: 'example-source',
  name: 'Example Source',
  type: 'tms',
  url: 'https://tiles.example.com/{z}/{x}/{y}.png'
};

// Serves the schema and counts how often it is fetched.
function serveSchema(schema: object = imagerySchema) {
  const requests = { count: 0 };

  server.use(
    http.get(SCHEMA_URL, () => {
      requests.count += 1;
      return HttpResponse.json(schema);
    })
  );

  return requests;
}

describe('validateProjectCustomImagery blank input', () => {
  it('returns no data and no error for blank or whitespace input, without fetching the schema', async () => {
    const requests = serveSchema();
    const cachedSchema = ref<object>();

    for (const customImagery of ['', '   ', '\n\t ']) {
      await expect(validateProjectCustomImagery(customImagery, SCHEMA_URL, cachedSchema))
        .resolves.toEqual({ data: null, error: null });
    }

    expect(requests.count).toBe(0);
    expect(cachedSchema.value).toBeUndefined();
  });
});

describe('validateProjectCustomImagery malformed input', () => {
  it('reports malformed JSON as "Custom imagery is not valid JSON."', async () => {
    serveSchema();

    for (const customImagery of ['{', '{"id": "example-source",}', 'not json', '{\'id\': 1}']) {
      await expect(validateProjectCustomImagery(customImagery, SCHEMA_URL, ref<object>()))
        .resolves.toEqual({ data: null, error: 'Custom imagery is not valid JSON.' });
    }
  });

  it('rejects JSON without a selectable object', async () => {
    serveSchema();

    for (const customImagery of [
      '[]',
      '[null]',
      '[42]',
      'null',
      '42',
      '"text"',
      'true'
    ]) {
      await expect(validateProjectCustomImagery(customImagery, SCHEMA_URL, ref<object>()))
        .resolves.toEqual({ data: null, error: 'Custom imagery must contain at least one JSON object.' });
    }
  });
});

describe('validateProjectCustomImagery schema validation', () => {
  it('returns an object after validating it as a one-item list', async () => {
    serveSchema();

    await expect(validateProjectCustomImagery(JSON.stringify(imagery), SCHEMA_URL, ref<object>()))
      .resolves.toEqual({ data: imagery, error: null });
  });

  it('validates and returns only the first entry from a multi-source list', async () => {
    serveSchema();
    const second = { ...imagery, id: 'second-source', name: 'Second Source' };

    await expect(validateProjectCustomImagery(JSON.stringify([imagery, second]), SCHEMA_URL, ref<object>()))
      .resolves.toEqual({ data: imagery, error: null });
  });

  it('validates the object as a list of exactly one source', async () => {
    serveSchema({ ...imagerySchema, minItems: 1, maxItems: 1 });

    await expect(validateProjectCustomImagery(`  ${JSON.stringify(imagery)}\n`, SCHEMA_URL, ref<object>()))
      .resolves.toEqual({ data: imagery, error: null });
  });

  it('returns a "Custom imagery JSON is not valid: ..." error for an object that fails the schema', async () => {
    serveSchema();
    const withoutUrl: Record<string, string> = { ...imagery };
    delete withoutUrl.url;

    const missingUrl = await validateProjectCustomImagery(JSON.stringify(withoutUrl), SCHEMA_URL, ref<object>());
    const unknownType = await validateProjectCustomImagery(
      JSON.stringify({ ...imagery, type: 'wms' }),
      SCHEMA_URL,
      ref<object>()
    );

    expect(missingUrl.data).toBeNull();
    expect(missingUrl.error).toMatch(/^Custom imagery JSON is not valid: .*url/);
    expect(unknownType.data).toBeNull();
    expect(unknownType.error).toMatch(/^Custom imagery JSON is not valid: .*allowed values/);
  });
});

describe('validateProjectCustomImagery schema fetching', () => {
  it('fetches the schema from schemaUrl once and reuses it afterwards', async () => {
    const requests = serveSchema();
    const cachedSchema = ref<object>();

    await expect(validateProjectCustomImagery(JSON.stringify(imagery), SCHEMA_URL, cachedSchema))
      .resolves.toEqual({ data: imagery, error: null });
    expect(requests.count).toBe(1);
    expect(cachedSchema.value).toEqual(imagerySchema);

    await validateProjectCustomImagery(JSON.stringify({ ...imagery, id: 'another-source' }), SCHEMA_URL, cachedSchema);
    await validateProjectCustomImagery(JSON.stringify({ ...imagery, type: 'wms' }), SCHEMA_URL, cachedSchema);

    expect(requests.count).toBe(1);
  });

  it('uses an already cached schema without fetching', async () => {
    const requests = serveSchema();

    await expect(validateProjectCustomImagery(JSON.stringify(imagery), SCHEMA_URL, ref<object>(imagerySchema)))
      .resolves.toEqual({ data: imagery, error: null });
    expect(requests.count).toBe(0);
  });

  it('returns an error instead of throwing when the schema request fails', async () => {
    server.use(http.get(SCHEMA_URL, () => new HttpResponse(null, { status: 500, statusText: 'Server Error' })));

    const result = await validateProjectCustomImagery(JSON.stringify(imagery), SCHEMA_URL, ref<object>());

    expect(result.data).toBeNull();
    expect(result.error).toMatch(/^Failed to validate custom imagery: .*schema.*Server Error/);
  });

  it('returns an error instead of throwing when the schema can\'t be reached', async () => {
    server.use(http.get(SCHEMA_URL, () => HttpResponse.error()));

    const result = await validateProjectCustomImagery(JSON.stringify(imagery), SCHEMA_URL, ref<object>());

    expect(result.data).toBeNull();
    expect(result.error).toMatch(/^Failed to validate custom imagery/);
  });
});
