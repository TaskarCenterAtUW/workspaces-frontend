// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { describe, expect, it, vi } from 'vitest';
import ReviewDetails from '~/components/review/Details.vue';
import { $CHANGESET, $FEEDBACK, $FIXME, $NOTE, ReviewListItem } from '~/services/review';
import { formatShort } from '~/util/time';

import type { OsmChangeset, OsmFixme, OsmNote, OsmTags } from '~/types/osm';
import type { TdeiFeedback } from '~/types/tdei';

vi.mock('~/services/index', () => ({}));

const CREATED = new Date('2026-06-10T10:00:00Z');
const CLOSED = new Date('2026-06-10T10:05:00Z');
const UPDATED = new Date('2026-06-13T09:00:00Z');
const DUE = new Date('2026-06-20T17:00:00Z');

function changeset(overrides: Partial<OsmChangeset> = {}): OsmChangeset {
  return {
    id: 42,
    created_at: CREATED,
    closed_at: CLOSED,
    open: false,
    user: 'ada',
    uid: 7,
    min_lat: 47.6,
    min_lon: -122.4,
    max_lat: 47.7,
    max_lon: -122.3,
    comments_count: 0,
    changes_count: 3,
    tags: {
      comment: 'Added curb ramps',
      created_by: 'Rapid 2.5',
      source: 'survey',
      imagery_used: 'Bing aerial imagery',
      hashtags: '#tdei'
    },
    ...overrides
  } as OsmChangeset;
}

function feedback(overrides: Partial<TdeiFeedback> = {}): TdeiFeedback {
  return {
    id: 555,
    status: 'resolved',
    location_latitude: 47.6,
    location_longitude: -122.3,
    customer_email: 'rider@example.com',
    feedback_text: 'The curb ramp is missing.',
    created_at: CREATED,
    updated_at: UPDATED,
    due_date: DUE,
    resolution_status: 'fixed',
    resolution_description: 'Ramp added',
    resolved_by: 'val',
    project_group: { tdei_project_group_id: 'pg-1', name: 'Puget Sound' },
    dataset: { tdei_dataset_id: 'ds-1', name: 'Seattle Sidewalks' },
    ...overrides
  };
}

async function mountDetails(type: symbol, data: OsmChangeset | TdeiFeedback | OsmNote | OsmFixme) {
  return await mountSuspended(ReviewDetails, {
    props: { item: new ReviewListItem(type, data) }
  });
}

type DetailsWrapper = Awaited<ReturnType<typeof mountDetails>>;

function fields(wrapper: DetailsWrapper): [string, string][] {
  return wrapper.findAll('tbody tr').map(row => [row.get('th').text(), row.get('td').text()]);
}

function field(wrapper: DetailsWrapper, name: string): string | undefined {
  return fields(wrapper).find(([key]) => key === name)?.[1];
}

describe('ReviewDetails', () => {
  describe('a changeset', () => {
    it('shows its tags, author and dates', async () => {
      const wrapper = await mountDetails($CHANGESET, changeset());

      expect(wrapper.get('h4').text()).toBe('Details');
      expect(fields(wrapper)).toEqual([
        ['Comment', 'Added curb ramps'],
        ['Editor', 'Rapid 2.5'],
        ['Source', 'survey'],
        ['Imagery', 'Bing aerial imagery'],
        ['Hashtags', '#tdei'],
        ['Review Status', 'N/A'],
        ['Created By', 'ada'],
        ['User ID', '7'],
        ['Created At', formatShort(CREATED)],
        ['Closed At', formatShort(CLOSED)]
      ]);
    });

    it.each<[string, OsmTags, string]>([
      ['reviewed', { reviewed_by: 'val', review_requested: 'yes' }, 'Reviewed by val'],
      ['awaiting review', { review_requested: 'yes' }, 'Needs Review'],
      ['not asking for review', { review_requested: 'no' }, 'N/A'],
      ['with neither tag', {}, 'N/A']
    ])('shows the Review Status of a changeset %s', async (_, tags, status) => {
      const wrapper = await mountDetails($CHANGESET, changeset({ tags }));

      expect(field(wrapper, 'Review Status')).toBe(status);
    });

    it.each<[string, Date | undefined]>([
      ['an Invalid Date, as the client parses a missing closed_at', new Date(Number.NaN)],
      ['missing', undefined]
    ])('shows an open changeset whose closed_at is %s, with "N/A" for Closed At', async (_, closedAt) => {
      const wrapper = await mountDetails($CHANGESET, changeset({ open: true, closed_at: closedAt as Date }));

      expect(field(wrapper, 'Comment')).toBe('Added curb ramps');
      expect(field(wrapper, 'Created At')).toBe(formatShort(CREATED));
      expect(field(wrapper, 'Closed At')).toBe('N/A');
    });

    it('shows "N/A" for tags it does not have, or has empty', async () => {
      const wrapper = await mountDetails($CHANGESET, changeset({ tags: { comment: '', created_by: 'Rapid 2.5' } }));

      expect(field(wrapper, 'Comment')).toBe('N/A');
      expect(field(wrapper, 'Editor')).toBe('Rapid 2.5');
      expect(field(wrapper, 'Source')).toBe('N/A');
      expect(field(wrapper, 'Imagery')).toBe('N/A');
      expect(field(wrapper, 'Hashtags')).toBe('N/A');
    });

    it('shows "N/A" for every tag of a changeset with none', async () => {
      const wrapper = await mountDetails($CHANGESET, changeset({ tags: undefined }));

      for (const name of ['Comment', 'Editor', 'Source', 'Imagery', 'Hashtags', 'Review Status']) {
        expect(field(wrapper, name), name).toBe('N/A');
      }
      expect(field(wrapper, 'Created By')).toBe('ada');
    });
  });

  describe('a feedback', () => {
    it('shows its dataset, project group, contact, dates, status and resolution', async () => {
      const wrapper = await mountDetails($FEEDBACK, feedback());

      expect(fields(wrapper)).toEqual([
        ['TDEI Dataset', 'Seattle Sidewalks'],
        ['TDEI Project Group', 'Puget Sound'],
        ['Contact E-mail Address', 'rider@example.com'],
        ['Due Date', formatShort(DUE)],
        ['Created At', formatShort(CREATED)],
        ['Updated At', formatShort(UPDATED)],
        ['Status', 'resolved'],
        ['Resolution Status', 'fixed'],
        ['Resolution', 'Ramp added'],
        ['Resolved By', 'val']
      ]);
    });

    it.each<[string, Date | null]>([
      ['the epoch, as the client parses a null due_date', new Date(0)],
      ['null', null]
    ])('shows "N/A" for a Due Date that is %s', async (_, dueDate) => {
      const wrapper = await mountDetails($FEEDBACK, feedback({ due_date: dueDate as Date }));

      expect(field(wrapper, 'Due Date')).toBe('N/A');
      expect(field(wrapper, 'Created At')).toBe(formatShort(CREATED));
    });

    it('shows "N/A" for the resolution of an unresolved feedback', async () => {
      const wrapper = await mountDetails($FEEDBACK, feedback({
        status: 'open',
        resolution_status: null,
        resolution_description: null,
        resolved_by: null
      }));

      expect(field(wrapper, 'Status')).toBe('open');
      expect(field(wrapper, 'Resolution Status')).toBe('N/A');
      expect(field(wrapper, 'Resolution')).toBe('N/A');
      expect(field(wrapper, 'Resolved By')).toBe('N/A');
    });
  });

  describe('a note', () => {
    const note = (comments: OsmNote['comments']): OsmNote => ({
      id: 9,
      status: 'open',
      lat: 47.6,
      lon: -122.3,
      created_at: CREATED,
      comments
    });

    it('shows the first comment\'s user as its creator, its creation date and status', async () => {
      const wrapper = await mountDetails($NOTE, note([
        { action: 'opened', date: CREATED, user: 'mapper1', uid: 3, text: 'Check this', html: '<p>Check this</p>' },
        { action: 'commented', date: UPDATED, user: 'mapper2', uid: 4, text: 'Done', html: '<p>Done</p>' }
      ]));

      expect(fields(wrapper)).toEqual([
        ['Created By', 'mapper1'],
        ['Created At', formatShort(CREATED)],
        ['Status', 'open']
      ]);
    });

    it.each<[string, OsmNote['comments']]>([
      ['an anonymous first comment', [{ action: 'opened', date: CREATED, text: 'Check this', html: '<p>Check this</p>' }]],
      ['no comments', []]
    ])('shows "Anonymous" as the creator of a note with %s', async (_, comments) => {
      const wrapper = await mountDetails($NOTE, note(comments));

      expect(field(wrapper, 'Created By')).toBe('Anonymous');
    });
  });

  describe('a fixme', () => {
    it('shows its element, tag key as written, version, changeset and last edit', async () => {
      const wrapper = await mountDetails($FIXME, {
        type: 'node',
        id: 5,
        version: 3,
        changeset: 99,
        created_at: UPDATED,
        key: 'FIXME',
        note: 'check the width',
        lat: 47.6,
        lon: -122.3,
        tags: { FIXME: 'check the width' }
      });

      expect(fields(wrapper)).toEqual([
        ['Element', 'node 5'],
        ['Tag', 'FIXME'],
        ['Version', '3'],
        ['Changeset', '99'],
        ['Last Edited', formatShort(UPDATED)]
      ]);
    });
  });
});
