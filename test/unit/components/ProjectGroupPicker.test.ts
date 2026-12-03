// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, ref } from 'vue';

import ProjectGroupPicker from '~/components/ProjectGroupPicker.vue';

// The picker makes no requests; the Nuxt test app's middleware would otherwise
// construct the real API clients.
vi.mock('~/services/index', () => ({}));

const CURRENT_PROJECT_GROUP_ID = '33333333-3333-3333-3333-333333333333';

describe('ProjectGroupPicker', () => {
  it('shows the current option immediately without requiring interaction', async () => {
    sessionStorage.setItem('tdei-selected-project-group', JSON.stringify({
      id: CURRENT_PROJECT_GROUP_ID,
      name: 'Current Project Group'
    }));

    const wrapper = await mountSuspended(ProjectGroupPicker, {
      props: {
        id: 'project-group-picker',
        modelValue: CURRENT_PROJECT_GROUP_ID,
        options: [
          {
            tdei_project_group_id: '11111111-1111-1111-1111-111111111111',
            name: 'First Project Group'
          },
          {
            tdei_project_group_id: CURRENT_PROJECT_GROUP_ID,
            name: 'Current Project Group'
          }
        ],
        rememberSelection: true
      }
    });

    expect(wrapper.get('input').element.value).toBe('Current Project Group');
  });

  it('filters supplied project groups by name and selects the result', async () => {
    const wrapper = await mountSuspended(ProjectGroupPicker, {
      props: {
        id: 'project-group-picker',
        modelValue: CURRENT_PROJECT_GROUP_ID,
        options: [
          {
            tdei_project_group_id: '11111111-1111-1111-1111-111111111111',
            name: 'Puget Sound'
          },
          {
            tdei_project_group_id: '22222222-2222-2222-2222-222222222222',
            name: 'Eastside Trails'
          },
          {
            tdei_project_group_id: CURRENT_PROJECT_GROUP_ID,
            name: 'Current Project Group'
          }
        ]
      }
    });

    await wrapper.get('input').setValue('EASTSIDE');

    const results = wrapper.findAll('.list-group-item-action');
    expect(results).toHaveLength(1);
    expect(results[0]?.text()).toBe('Eastside Trails');

    await results[0]?.trigger('click');

    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([
      '22222222-2222-2222-2222-222222222222'
    ]);
    expect(wrapper.get('input').element.value).toBe('Eastside Trails');
  });

  it('closes the list after a pick also when the picker sits inside a <label>', async () => {
    // The merge page wraps the picker in its <label>, which forwards clicks
    // inside it to the input.
    const LabelledPicker = defineComponent({
      setup() {
        const projectGroupId = ref<string | null | undefined>(CURRENT_PROJECT_GROUP_ID);
        return () => h('label', { for: 'merge_project_group' }, [
          'Project Group',
          h(ProjectGroupPicker, {
            'id': 'merge_project_group',
            'modelValue': projectGroupId.value,
            'onUpdate:modelValue': (value: string | null | undefined) => {
              projectGroupId.value = value;
            },
            'options': [
              { tdei_project_group_id: '11111111-1111-1111-1111-111111111111', name: 'Puget Sound' },
              { tdei_project_group_id: CURRENT_PROJECT_GROUP_ID, name: 'Current Project Group' }
            ]
          })
        ]);
      }
    });
    const wrapper = await mountSuspended(LabelledPicker, { attachTo: document.body });

    await wrapper.get('input').trigger('click');
    expect(wrapper.find('.pg-dropdown').exists()).toBe(true);

    await wrapper.findAll('.list-group-item-action')[0]!.trigger('click');

    expect(wrapper.find('.pg-dropdown').exists()).toBe(false);
    expect(wrapper.get('input').element.value).toBe('Puget Sound');
    wrapper.unmount();
  });

  it('makes the input required when the page asks for it', async () => {
    const options = [{ tdei_project_group_id: CURRENT_PROJECT_GROUP_ID, name: 'Current Project Group' }];
    const required = await mountSuspended(ProjectGroupPicker, {
      props: { modelValue: CURRENT_PROJECT_GROUP_ID, options, required: true }
    });
    expect((required.get('input').element as HTMLInputElement).required).toBe(true);
    expect(required.get('.project-group-picker').attributes('required')).toBeUndefined();

    const optional = await mountSuspended(ProjectGroupPicker, {
      props: { modelValue: CURRENT_PROJECT_GROUP_ID, options }
    });
    expect((optional.get('input').element as HTMLInputElement).required).toBe(false);
  });
});
