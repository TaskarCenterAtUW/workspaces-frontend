// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { describe, expect, it, vi } from 'vitest';
import ReviewAttributeDiff from '~/components/review/AttributeDiff.vue';
import { formatShort } from '~/util/time';

import type { AdiffAction, AdiffElement } from '~/types/adiff';
import type { OsmElementType, OsmTags } from '~/types/osm';
import type { WorkspaceType } from '~/types/workspaces';

vi.mock('~/services/index', () => ({}));

const OLD_TIME = '2026-06-01T12:00:00Z';
const NEW_TIME = '2026-06-10T09:30:00Z';

function element(overrides: { type?: OsmElementType; tags?: OsmTags; old?: boolean } = {}): AdiffElement {
  const old = overrides.old ?? false;

  return {
    type: overrides.type ?? 'node',
    id: 5,
    version: old ? 1 : 2,
    changeset: old ? 10 : 11,
    timestamp: new Date(old ? OLD_TIME : NEW_TIME),
    user: old ? 'bob' : 'ada',
    uid: old ? 2 : 1,
    lat: 47.6,
    lon: -122.3,
    tags: overrides.tags ?? {}
  } as AdiffElement;
}

function modify(oldTags: OsmTags, newTags: OsmTags): AdiffAction {
  return {
    type: 'modify',
    old: element({ old: true, tags: oldTags }),
    new: element({ tags: newTags })
  };
}

async function mountDiff(diff: AdiffAction, props: { datasetType?: WorkspaceType; imageUrl?: string } = {}) {
  return await mountSuspended(ReviewAttributeDiff, {
    props: { datasetType: 'osw', diff, ...props }
  });
}

type DiffWrapper = Awaited<ReturnType<typeof mountDiff>>;

function normalized(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function headerText(wrapper: DiffWrapper): string {
  return normalized(wrapper.get('header').text());
}

function rowCells(row: { findAll(selector: string): { text(): string }[] }): string[] {
  return row.findAll('th, td').map(cell => normalized(cell.text()));
}

function metadataTable(wrapper: DiffWrapper) {
  return wrapper.get('.metadata-table-wrapper table');
}

function tagRows(wrapper: DiffWrapper) {
  return wrapper.findAll('.tag-table-wrapper tbody tr');
}

function tagRow(wrapper: DiffWrapper, key: string) {
  const row = tagRows(wrapper).find(r => normalized(r.findAll('th')[1]!.text()) === key);
  expect(row, `row for ${key}`).toBeDefined();
  return row!;
}

describe('ReviewAttributeDiff', () => {
  describe('the header', () => {
    it.each<[AdiffAction['type'] | 'noop', string]>([
      ['create', 'created'],
      ['modify', 'modified'],
      ['delete', 'deleted'],
      ['noop', 'unchanged']
    ])('reads "<type> #<id> <verb> by <user>" for a %s action', async (type, verb) => {
      const diff = {
        type: type as AdiffAction['type'],
        old: type === 'create' ? undefined : element({ old: true }),
        new: element()
      };

      const wrapper = await mountDiff(diff);

      expect(headerText(wrapper)).toBe(`Node #5 ${verb} by ada`);
    });

    it.each<[WorkspaceType, OsmElementType, string]>([
      ['osw', 'node', 'Node'],
      ['osw', 'way', 'Edge'],
      ['osw', 'relation', 'Relation'],
      ['pathways', 'node', 'Stop'],
      ['pathways', 'way', 'Pathway'],
      ['pathways', 'relation', 'Relation']
    ])('names a %s %s a %s', async (datasetType, type, displayType) => {
      const diff: AdiffAction = {
        type: 'modify',
        old: element({ old: true, type }),
        new: element({ type })
      };

      const wrapper = await mountDiff(diff, { datasetType });

      expect(headerText(wrapper)).toBe(`${displayType} #5 modified by ada`);
    });
  });

  describe('the metadata table', () => {
    it('lists version, timestamp, changeset and username, previous and current, when there is an old version', async () => {
      const wrapper = await mountDiff(modify({}, {}));
      const table = metadataTable(wrapper);

      expect(table.findAll('thead th').map(cell => normalized(cell.text()))).toEqual(['', 'Previous', 'Current']);
      expect(table.findAll('tbody tr').map(rowCells)).toEqual([
        ['version', '1', '2'],
        ['timestamp', formatShort(new Date(OLD_TIME)), formatShort(new Date(NEW_TIME))],
        ['changeset', '10', '11'],
        ['username', 'bob', 'ada']
      ]);
    });

    it('has no "Previous" column without an old version', async () => {
      const wrapper = await mountDiff({ type: 'create', new: element() });
      const table = metadataTable(wrapper);

      expect(table.findAll('thead th').map(cell => normalized(cell.text()))).toEqual(['', 'Current']);
      expect(table.findAll('tbody tr').map(rowCells)).toEqual([
        ['version', '2'],
        ['timestamp', formatShort(new Date(NEW_TIME))],
        ['changeset', '11'],
        ['username', 'ada']
      ]);
    });
  });

  describe('the tag table', () => {
    it('lists the tags of both versions once each, sorted by key', async () => {
      const wrapper = await mountDiff(modify(
        { surface: 'asphalt', highway: 'footway', width: '2' },
        { width: '2', footway: 'sidewalk', surface: 'concrete' }
      ));

      expect(tagRows(wrapper).map(row => normalized(row.findAll('th')[1]!.text())))
        .toEqual(['footway', 'highway', 'surface', 'width']);
    });

    it('marks an added tag "+" on a table-success row with its new value', async () => {
      const wrapper = await mountDiff(modify({}, { footway: 'sidewalk' }));
      const row = tagRow(wrapper, 'footway');

      expect(row.classes()).toContain('table-success');
      expect(rowCells(row)).toEqual(['+', 'footway', '=', 'sidewalk']);
    });

    it('marks a removed tag "-" on a table-danger row with its old value', async () => {
      const wrapper = await mountDiff(modify({ highway: 'footway' }, {}));
      const row = tagRow(wrapper, 'highway');

      expect(row.classes()).toContain('table-danger');
      expect(rowCells(row)).toEqual(['-', 'highway', '=', 'footway']);
    });

    it('marks a changed tag "~" on a table-warning row showing "old → new"', async () => {
      const wrapper = await mountDiff(modify({ surface: 'asphalt' }, { surface: 'concrete' }));
      const row = tagRow(wrapper, 'surface');

      expect(row.classes()).toContain('table-warning');
      expect(rowCells(row)).toEqual(['~', 'surface', '=', 'asphalt → concrete']);
      expect(row.find('.text-delete').text()).toBe('asphalt');
      expect(row.find('.text-create').text()).toBe('concrete');
    });

    it('gives an unchanged tag no marker, highlight or arrow', async () => {
      const wrapper = await mountDiff(modify({ width: '2' }, { width: '2' }));
      const row = tagRow(wrapper, 'width');

      expect(row.classes()).not.toContain('table-success');
      expect(row.classes()).not.toContain('table-danger');
      expect(row.classes()).not.toContain('table-warning');
      expect(rowCells(row)).toEqual(['', 'width', '=', '2']);
      expect(row.text()).not.toContain('→');
    });

    it('counts an empty value as absent: an emptied tag shows removed, a filled one added', async () => {
      const wrapper = await mountDiff(modify(
        { name: 'Main St', note: '' },
        { name: '', note: 'check width' }
      ));

      const emptied = tagRow(wrapper, 'name');
      expect(emptied.classes()).toContain('table-danger');
      expect(rowCells(emptied)).toEqual(['-', 'name', '=', 'Main St']);

      const filled = tagRow(wrapper, 'note');
      expect(filled.classes()).toContain('table-success');
      expect(rowCells(filled)).toEqual(['+', 'note', '=', 'check width']);
    });
  });

  describe('the photo submission', () => {
    it('offers a "View photo submission" button that emits open-photo when there is an imageUrl', async () => {
      const wrapper = await mountDiff(modify({}, {}), { imageUrl: 'https://images.test/photo.jpg' });
      const button = wrapper.findAll('button').find(b => b.text().includes('View photo submission'));

      expect(button).toBeDefined();
      await button!.trigger('click');

      expect(wrapper.emitted('open-photo')).toHaveLength(1);
    });

    it('has no photo button without an imageUrl', async () => {
      const wrapper = await mountDiff(modify({}, {}));

      expect(wrapper.text()).not.toContain('View photo submission');
      expect(wrapper.find('.diff-attributes__photo-btn').exists()).toBe(false);
    });
  });
});
