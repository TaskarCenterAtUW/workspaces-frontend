// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';

import ProjectGroupPicker from '~/components/ProjectGroupPicker.vue';

// The picker makes no requests; the Nuxt test app's middleware would otherwise
// construct the real API clients.
vi.mock('~/services/index', () => ({}));

const CURRENT_PROJECT_GROUP_ID = '33333333-3333-3333-3333-333333333333';

const PUGET_SOUND = { tdei_project_group_id: '11111111-1111-1111-1111-111111111111', name: 'Puget Sound' };
const EASTSIDE = { tdei_project_group_id: '22222222-2222-2222-2222-222222222222', name: 'Eastside Trails' };
const CURRENT = { tdei_project_group_id: CURRENT_PROJECT_GROUP_ID, name: 'Current' };

// Mounts the picker as a page does, with v-model bound to the parent's value.
async function mountPicker(props: Record<string, unknown> = {}) {
  const wrapper = await mountSuspended(ProjectGroupPicker, {
    props: {
      'id': 'project-group-picker',
      'modelValue': CURRENT.tdei_project_group_id,
      'options': [PUGET_SOUND, EASTSIDE, CURRENT],
      'onUpdate:modelValue': async (value: string | null | undefined) => {
        await wrapper.setProps({ modelValue: value });
      },
      ...props
    },
    attachTo: document.body
  });
  return wrapper;
}

type PickerWrapper = Awaited<ReturnType<typeof mountPicker>>;

// Dispatches a real, cancelable keydown so defaultPrevented can be read.
async function press(wrapper: PickerWrapper, key: string): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  wrapper.get('input').element.dispatchEvent(event);
  await nextTick();
  return event;
}

function isListOpen(wrapper: PickerWrapper): boolean {
  return wrapper.find('.pg-dropdown').exists();
}

function highlightedNames(wrapper: PickerWrapper): string[] {
  return wrapper.findAll('.highlighted').map(item => item.text());
}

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

  it('keeps the selected group on Enter right after reopening following a pick from a filtered list', async () => {
    const wrapper = await mountPicker();
    await wrapper.get('input').trigger('focus');
    await wrapper.get('input').setValue('east');
    await press(wrapper, 'ArrowDown');
    expect(highlightedNames(wrapper)).toEqual(['Eastside Trails']);
    await press(wrapper, 'Enter');
    expect(wrapper.props('modelValue')).toBe(EASTSIDE.tdei_project_group_id);
    expect(isListOpen(wrapper)).toBe(false);

    await press(wrapper, 'ArrowDown');
    expect(isListOpen(wrapper)).toBe(true);
    expect(highlightedNames(wrapper)).toEqual([]);
    await press(wrapper, 'Enter');

    expect(wrapper.props('modelValue')).toBe(EASTSIDE.tdei_project_group_id);
    expect(wrapper.emitted('update:modelValue')).toEqual([[EASTSIDE.tdei_project_group_id]]);
  });

  it('keeps the selected group on Enter right after reopening following Escape', async () => {
    const wrapper = await mountPicker();
    await wrapper.get('input').trigger('focus');
    await press(wrapper, 'ArrowDown');
    await press(wrapper, 'ArrowDown');
    expect(highlightedNames(wrapper)).toEqual(['Eastside Trails']);
    await press(wrapper, 'Escape');
    expect(isListOpen(wrapper)).toBe(false);

    await press(wrapper, 'ArrowDown');
    expect(highlightedNames(wrapper)).toEqual([]);
    await press(wrapper, 'Enter');

    expect(wrapper.props('modelValue')).toBe(CURRENT.tdei_project_group_id);
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('gives screen readers combobox semantics', async () => {
    const wrapper = await mountPicker();
    const input = wrapper.get('input');
    expect(input.attributes('role')).toBe('combobox');
    expect(input.attributes('aria-expanded')).toBe('false');

    await input.trigger('focus');

    expect(input.attributes('aria-expanded')).toBe('true');
    const listbox = wrapper.get('[role="listbox"]');
    expect(input.attributes('aria-controls')).toBe(listbox.attributes('id'));
    const options = listbox.findAll('[role="option"]');
    expect(options.map(option => option.text())).toEqual(['Puget Sound', 'Eastside Trails', 'Current']);
    expect(options.map(option => option.attributes('aria-selected'))).toEqual(['false', 'false', 'true']);
    expect(input.attributes('aria-activedescendant')).toBeUndefined();

    await press(wrapper, 'ArrowDown');
    expect(input.attributes('aria-activedescendant')).toBe(options[0]!.attributes('id'));
    await press(wrapper, 'ArrowDown');
    expect(input.attributes('aria-activedescendant')).toBe(options[1]!.attributes('id'));

    await press(wrapper, 'Escape');
    expect(input.attributes('aria-expanded')).toBe('false');
    expect(input.attributes('aria-controls')).toBeUndefined();
    expect(input.attributes('aria-activedescendant')).toBeUndefined();
  });
});
