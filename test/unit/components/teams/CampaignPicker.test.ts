// @vitest-environment happy-dom

import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';

import CampaignPicker from '~/components/teams/CampaignPicker.vue';

const campaigns = [
  {
    id: 'campaign-1',
    code: 'ACTIVE-CODE',
    name: 'Active campaign',
    usable: true,
    validFrom: null,
    validTo: null
  },
  {
    id: 'campaign-2',
    code: 'EXPIRED-CODE',
    name: 'Expired campaign',
    usable: false,
    validFrom: null,
    validTo: '2026-01-01T00:00:00Z'
  }
];

describe('CampaignPicker', () => {
  it('loads the next page when the open option list nears the bottom', async () => {
    const wrapper = mount(CampaignPicker, {
      props: {
        campaigns,
        hasMore: true,
        modelValue: '',
        total: 100
      }
    });

    await wrapper.get('.campaign-picker-toggle').trigger('click');
    const list = wrapper.get('.campaign-list-wrap');
    Object.defineProperties(list.element, {
      scrollTop: { configurable: true, value: 150 },
      clientHeight: { configurable: true, value: 100 },
      scrollHeight: { configurable: true, value: 300 }
    });

    await list.trigger('scroll');

    expect(wrapper.emitted('loadMore')).toHaveLength(1);
  });

  it('selects usable campaigns and disables unusable campaigns', async () => {
    const wrapper = mount(CampaignPicker, {
      props: {
        campaigns,
        modelValue: ''
      }
    });

    await wrapper.get('.campaign-picker-toggle').trigger('click');
    const options = wrapper.findAll('.campaign-option');

    expect(options[2]?.classes()).toContain('disabled');
    expect(options[2]?.attributes('aria-disabled')).toBe('true');
    await options[1]?.trigger('click');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['campaign-1']);
  });

  it('exposes the highlighted option through aria-activedescendant', async () => {
    const wrapper = mount(CampaignPicker, {
      props: {
        campaigns,
        id: 'campaign',
        modelValue: ''
      }
    });

    const toggle = wrapper.get('.campaign-picker-toggle');
    await toggle.trigger('click');

    expect(toggle.attributes('aria-controls')).toBe('campaign-listbox');
    expect(toggle.attributes('aria-activedescendant')).toBe('campaign-listbox-option-0');

    await toggle.trigger('keydown', { key: 'ArrowDown' });
    expect(toggle.attributes('aria-activedescendant')).toBe('campaign-listbox-option-1');
  });

  it('describes a linked campaign missing from the loaded page neutrally', () => {
    const wrapper = mount(CampaignPicker, {
      props: {
        campaigns: [],
        linkedCampaign: { id: 'linked-id', code: 'LINKED-CODE' },
        modelValue: 'linked-id'
      }
    });

    expect(wrapper.get('.campaign-picker-toggle').text()).toBe('LINKED-CODE (linked campaign)');
    expect(wrapper.text()).not.toContain('no longer in TDEI');
  });
});
