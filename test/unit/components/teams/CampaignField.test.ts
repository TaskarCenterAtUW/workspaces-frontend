// @vitest-environment happy-dom

import { flushPromises, mount } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import CampaignField from '~/components/teams/CampaignField.vue';

const api = vi.hoisted(() => ({
  getMyRolesForProjectGroupById: vi.fn(),
  getProjectGroupCampaigns: vi.fn()
}));

vi.mock('~/services/index', () => ({ tdeiUserClient: api }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function mountField() {
  return mount(CampaignField, {
    props: { modelValue: null },
    global: {
      provide: {
        workspace: { id: 1, tdeiProjectGroupId: 'pg-1' }
      },
      stubs: {
        AppSpinner: true,
        BAlert: { template: '<div><slot /></div>' },
        TeamsCampaignPicker: {
          name: 'TeamsCampaignPicker',
          props: ['campaigns'],
          template: '<div class="campaigns">{{ campaigns.map(c => c.code).join(",") }}</div>'
        }
      }
    }
  });
}

describe('CampaignField', () => {
  beforeEach(() => {
    api.getMyRolesForProjectGroupById.mockReset();
    api.getProjectGroupCampaigns.mockReset();
    api.getMyRolesForProjectGroupById.mockResolvedValue(['poc']);
  });

  it('ignores a campaign response from an older dialog open', async () => {
    const oldRequest = deferred<{ items: any[]; total: number }>();
    api.getProjectGroupCampaigns
      .mockReturnValueOnce(oldRequest.promise)
      .mockResolvedValueOnce({
        items: [{ id: 'new', code: 'NEW', name: 'New', usable: true, validFrom: null, validTo: null }],
        total: 1
      });
    const wrapper = mountField();

    const firstLoad = (wrapper.vm as unknown as { load: () => Promise<void> }).load();
    await flushPromises();
    const secondLoad = (wrapper.vm as unknown as { load: () => Promise<void> }).load();
    await flushPromises();

    expect(wrapper.get('.campaigns').text()).toBe('NEW');

    oldRequest.resolve({
      items: [{ id: 'old', code: 'OLD', name: 'Old', usable: true, validFrom: null, validTo: null }],
      total: 1
    });
    await firstLoad;
    await secondLoad;
    await flushPromises();

    expect(wrapper.get('.campaigns').text()).toBe('NEW');
  });

  it('does not claim there are no campaigns after a failed lookup', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    api.getProjectGroupCampaigns.mockRejectedValue(new Error('unavailable'));
    const wrapper = mountField();

    await (wrapper.vm as unknown as { load: () => Promise<void> }).load();
    await flushPromises();

    expect(wrapper.text()).toContain('Couldn\'t load the project group\'s campaigns from TDEI.');
    expect(wrapper.text()).not.toContain('This project group has no active campaigns.');
  });
});
