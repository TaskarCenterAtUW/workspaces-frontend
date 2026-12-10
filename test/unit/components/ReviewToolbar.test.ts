// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { describe, expect, it, vi } from 'vitest';
import ReviewToolbar from '~/components/review/Toolbar.vue';

import type { ReviewListItem } from '~/services/review';
import type { Workspace } from '~/types/workspaces';

vi.mock('~/services/index', () => ({
  rapid3Manager: {}
}));

const item = {
  id: 555,
  badgeIcon: 'chat_bubble',
  badgeClass: 'bg-danger',
  displayType: 'Feedback',
  isChangeset: false,
  isFeedback: true,
  isNote: false,
  isResolved: false,
  hasComments: false,
  commentCount: 0,
  needsReview: false
} as ReviewListItem;

const workspace = { role: 'lead' } as Workspace;

describe('ReviewToolbar', () => {
  it('offers Rapid 3 (default), then Rapid 2 (legacy), for an OSW workspace', async () => {
    const wrapper = await mountSuspended(ReviewToolbar, {
      props: { item, workspaceType: 'osw' },
      global: { provide: { workspace } }
    });

    const items = Array.from(document.body.querySelectorAll('.dropdown-item'));
    expect(items.map(button => button.textContent?.trim())).toEqual(['Rapid 3 (default)', 'Rapid 2 (legacy)']);

    (items[0] as HTMLElement).click();
    await nextTick();
    expect(wrapper.emitted('edit')).toEqual([['rapid3']]);

    (items[1] as HTMLElement).click();
    await nextTick();
    expect(wrapper.emitted('edit')).toEqual([['rapid3'], ['rapid']]);
  });

  it('opens Rapid 3 from the primary Edit Here action', async () => {
    const wrapper = await mountSuspended(ReviewToolbar, {
      props: { item, workspaceType: 'osw' },
      global: { provide: { workspace } }
    });

    const editButton = wrapper.findAll('button')
      .find(button => button.text().includes('Edit Here'));
    await editButton?.trigger('click');

    expect(wrapper.emitted('edit')).toEqual([['rapid3']]);
  });
});
