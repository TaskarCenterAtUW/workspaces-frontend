// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { enableAutoUnmount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';

import ProjectGroupPicker from '~/components/ProjectGroupPicker.vue';

import type { TdeiProjectGroupItem } from '~/types/tdei';

// Written to the @test outline in components/ProjectGroupPicker.vue.

// The picker makes no requests; the Nuxt test app's middleware would otherwise
// construct the real API clients.
vi.mock('~/services/index', () => ({}));

const STORAGE_KEY = 'tdei-selected-project-group';

const PUGET_SOUND = { tdei_project_group_id: '11111111-1111-1111-1111-111111111111', name: 'Puget Sound' };
const EASTSIDE = { tdei_project_group_id: '22222222-2222-2222-2222-222222222222', name: 'Eastside Trails' };
const CURRENT = { tdei_project_group_id: '33333333-3333-3333-3333-333333333333', name: 'Current' };
const OTHER = { tdei_project_group_id: '44444444-4444-4444-4444-444444444444', name: 'Other Group' };
const OPTIONS = [PUGET_SOUND, EASTSIDE, CURRENT];

// Mounts the picker as a page does, with v-model bound to the parent's value.
// An update emitted while it mounts reaches the prop once mounting is done.
async function mountPicker(props: Record<string, unknown> = {}) {
  const parent: { setProps?: (props: { modelValue: string | null | undefined }) => Promise<void> } = {};
  const updatesDuringMount: (string | null | undefined)[] = [];
  const wrapper = await mountSuspended(ProjectGroupPicker, {
    props: {
      'id': 'project-group-picker',
      'modelValue': CURRENT.tdei_project_group_id,
      'options': OPTIONS,
      'onUpdate:modelValue': async (value: string | null | undefined) => {
        if (parent.setProps) {
          await parent.setProps({ modelValue: value });
        }
        else {
          updatesDuringMount.push(value);
        }
      },
      ...props
    },
    attachTo: document.body
  });
  parent.setProps = newProps => wrapper.setProps(newProps);
  for (const value of updatesDuringMount) {
    await wrapper.setProps({ modelValue: value });
  }
  return wrapper;
}

type PickerWrapper = Awaited<ReturnType<typeof mountPicker>>;

// Mounts the picker inside a page-like parent that holds the v-model value.
async function mountInParent(render: (picker: ReturnType<typeof h>) => ReturnType<typeof h>) {
  const Parent = defineComponent({
    setup() {
      const projectGroupId = ref<string | null | undefined>(CURRENT.tdei_project_group_id);
      return () => render(h(ProjectGroupPicker, {
        'id': 'parent_project_group',
        'modelValue': projectGroupId.value,
        'onUpdate:modelValue': (value: string | null | undefined) => {
          projectGroupId.value = value;
        },
        'options': OPTIONS
      }));
    }
  });
  return await mountSuspended(Parent, { attachTo: document.body });
}

function input(wrapper: { get: PickerWrapper['get'] }): HTMLInputElement {
  return wrapper.get('input').element as HTMLInputElement;
}

// Dispatches a real, cancelable keydown so defaultPrevented can be read.
async function press(wrapper: PickerWrapper, key: string): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  input(wrapper).dispatchEvent(event);
  await nextTick();
  return event;
}

async function focusInput(wrapper: PickerWrapper) {
  input(wrapper).focus();
  await nextTick();
}

function isListOpen(wrapper: { find: PickerWrapper['find'] }): boolean {
  return wrapper.find('.pg-dropdown').exists();
}

function optionNames(wrapper: PickerWrapper): string[] {
  return wrapper.findAll('[role="option"]').map(option => option.text());
}

function highlightedNames(wrapper: PickerWrapper): string[] {
  return wrapper.findAll('.highlighted').map(option => option.text());
}

function headerText(wrapper: PickerWrapper): string {
  return wrapper.get('.pg-header').text();
}

function savedSelection(): unknown {
  const raw = sessionStorage.getItem(STORAGE_KEY);
  return raw === null ? null : JSON.parse(raw);
}

enableAutoUnmount(afterEach);

describe('ProjectGroupPicker', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  describe('showing the selection', () => {
    it('shows the selected group\'s name as soon as it mounts', async () => {
      const wrapper = await mountPicker();

      expect(input(wrapper).value).toBe('Current');
      expect(isListOpen(wrapper)).toBe(false);
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it('selects and shows the first option when nothing is selected', async () => {
      const wrapper = await mountPicker({ modelValue: null });
      await nextTick();

      expect(wrapper.emitted('update:modelValue')).toEqual([[PUGET_SOUND.tdei_project_group_id]]);
      expect(input(wrapper).value).toBe('Puget Sound');
    });

    it('selects the first option when the selected group is not among the options', async () => {
      const wrapper = await mountPicker({ modelValue: OTHER.tdei_project_group_id });
      await nextTick();

      expect(wrapper.emitted('update:modelValue')).toEqual([[PUGET_SOUND.tdei_project_group_id]]);
      expect(input(wrapper).value).toBe('Puget Sound');
    });

    it('selects the first new option when the options change and leave out the selection', async () => {
      const wrapper = await mountPicker();

      await wrapper.setProps({ options: [OTHER, EASTSIDE] });
      await nextTick();

      expect(wrapper.emitted('update:modelValue')).toEqual([[OTHER.tdei_project_group_id]]);
      expect(input(wrapper).value).toBe('Other Group');
    });

    it('keeps a selection that the changed options still hold', async () => {
      const wrapper = await mountPicker();

      await wrapper.setProps({ options: [OTHER, CURRENT] });
      await nextTick();

      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
      expect(input(wrapper).value).toBe('Current');
    });

    it('selects nothing with an empty options list and shows the placeholder', async () => {
      const wrapper = await mountPicker({ modelValue: null, options: [] });
      await nextTick();

      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
      expect(input(wrapper).value).toBe('');
      expect(input(wrapper).placeholder).toBe('Search project groups...');
    });

    it('shows the new group when the parent changes the selection while the list is closed', async () => {
      const wrapper = await mountPicker();

      await wrapper.setProps({ modelValue: EASTSIDE.tdei_project_group_id });

      expect(input(wrapper).value).toBe('Eastside Trails');
    });

    it('keeps the typed text while the list is open until the list closes', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);
      await wrapper.get('input').setValue('pug');

      await wrapper.setProps({ modelValue: EASTSIDE.tdei_project_group_id });
      expect(input(wrapper).value).toBe('pug');

      await press(wrapper, 'Escape');
      expect(input(wrapper).value).toBe('Eastside Trails');
    });

    it('selects and shows the first option when the parent sets a group that is not among the options', async () => {
      const wrapper = await mountPicker();

      await wrapper.setProps({ modelValue: OTHER.tdei_project_group_id });
      await nextTick();

      expect(wrapper.emitted('update:modelValue')).toEqual([[PUGET_SOUND.tdei_project_group_id]]);
      expect(input(wrapper).value).toBe('Puget Sound');
    });

    it('shows the first option, not the saved name, of a group the parent sets that is not among the options', async () => {
      const wrapper = await mountPicker({ rememberSelection: true });
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ id: OTHER.tdei_project_group_id, name: 'Other Group' }));

      await wrapper.setProps({ modelValue: OTHER.tdei_project_group_id });
      await nextTick();

      expect(wrapper.emitted('update:modelValue')).toEqual([[PUGET_SOUND.tdei_project_group_id]]);
      expect(input(wrapper).value).toBe('Puget Sound');
      expect(savedSelection()).toEqual({ id: PUGET_SOUND.tdei_project_group_id, name: 'Puget Sound' });
    });

    it('selects and shows the first option when the parent clears the selection', async () => {
      const wrapper = await mountPicker();

      await wrapper.setProps({ modelValue: null });
      await nextTick();

      expect(wrapper.emitted('update:modelValue')).toEqual([[PUGET_SOUND.tdei_project_group_id]]);
      expect(input(wrapper).value).toBe('Puget Sound');
    });

    it('selects the first option at once when the parent sets an unlisted group while the list is open, and shows it once the list closes', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);
      await wrapper.get('input').setValue('eas');

      await wrapper.setProps({ modelValue: OTHER.tdei_project_group_id });
      await nextTick();
      expect(wrapper.emitted('update:modelValue')).toEqual([[PUGET_SOUND.tdei_project_group_id]]);
      expect(input(wrapper).value).toBe('eas');

      await press(wrapper, 'Escape');
      expect(input(wrapper).value).toBe('Puget Sound');
    });
  });

  describe('opening the list', () => {
    it('opens the list and selects the input\'s text on focus', async () => {
      const wrapper = await mountPicker();

      await focusInput(wrapper);

      expect(isListOpen(wrapper)).toBe(true);
      expect(input(wrapper).selectionStart).toBe(0);
      expect(input(wrapper).selectionEnd).toBe('Current'.length);
    });

    it('reopens the list on a click after Escape or a pick', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);
      await press(wrapper, 'Escape');
      expect(isListOpen(wrapper)).toBe(false);

      await wrapper.get('input').trigger('click');
      expect(isListOpen(wrapper)).toBe(true);

      await wrapper.findAll('[role="option"]')[0]!.trigger('click');
      expect(isListOpen(wrapper)).toBe(false);

      await wrapper.get('input').trigger('click');
      expect(isListOpen(wrapper)).toBe(true);
    });

    it('lists every option, the selected one in bold, under a count', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);

      expect(optionNames(wrapper)).toEqual(['Puget Sound', 'Eastside Trails', 'Current']);
      expect(wrapper.findAll('.fw-bold').map(option => option.text())).toEqual(['Current']);
      expect(headerText(wrapper)).toBe('Showing all 3 project groups');
    });

    it('counts a single option as "1 project group"', async () => {
      const wrapper = await mountPicker({ options: [CURRENT] });
      await focusInput(wrapper);

      expect(headerText(wrapper)).toBe('Showing all 1 project group');
    });
  });

  describe('typing', () => {
    it('filters the options by name, ignoring case and surrounding spaces, and counts the matches', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);

      await wrapper.get('input').setValue('  EASTSIDE ');

      expect(optionNames(wrapper)).toEqual(['Eastside Trails']);
      expect(headerText(wrapper)).toBe('Showing all 1 project group');
    });

    it('opens the closed list as soon as the user types', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);
      await press(wrapper, 'Escape');

      await wrapper.get('input').setValue('sound');

      expect(isListOpen(wrapper)).toBe(true);
      expect(optionNames(wrapper)).toEqual(['Puget Sound']);
    });

    it('lists every option again for the selected group\'s own name or an empty input', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);

      await wrapper.get('input').setValue('current');
      expect(optionNames(wrapper)).toEqual(['Puget Sound', 'Eastside Trails', 'Current']);

      await wrapper.get('input').setValue('east');
      expect(optionNames(wrapper)).toEqual(['Eastside Trails']);

      await wrapper.get('input').setValue('');
      expect(optionNames(wrapper)).toEqual(['Puget Sound', 'Eastside Trails', 'Current']);
    });

    it('says when no group matches', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);

      await wrapper.get('input').setValue('zzz');

      expect(optionNames(wrapper)).toEqual([]);
      expect(wrapper.get('.pg-list-wrap').text()).toBe('No project groups found.');
      expect(headerText(wrapper)).toBe('');
    });
  });

  describe('picking with the mouse', () => {
    it('emits the option\'s id, closes the list and shows its name', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);
      await wrapper.get('input').setValue('east');

      await wrapper.findAll('[role="option"]')[0]!.trigger('click');

      expect(wrapper.emitted('update:modelValue')).toEqual([[EASTSIDE.tdei_project_group_id]]);
      expect(isListOpen(wrapper)).toBe(false);
      expect(input(wrapper).value).toBe('Eastside Trails');
    });

    it('closes the list after a pick also when the picker sits inside a <label>', async () => {
      // The merge page wraps the picker in its <label>, which forwards clicks
      // inside it to the input.
      const wrapper = await mountInParent(picker =>
        h('label', { for: 'parent_project_group' }, ['Project Group', picker])
      );
      await wrapper.get('input').trigger('click');
      expect(isListOpen(wrapper)).toBe(true);

      await wrapper.findAll('[role="option"]')[0]!.trigger('click');

      expect(isListOpen(wrapper)).toBe(false);
      expect(input(wrapper).value).toBe('Puget Sound');
    });
  });

  describe('keyboard', () => {
    it('opens the closed list with ArrowDown or ArrowUp', async () => {
      const wrapper = await mountPicker();

      const down = await press(wrapper, 'ArrowDown');
      expect(isListOpen(wrapper)).toBe(true);
      expect(down.defaultPrevented).toBe(true);
      expect(highlightedNames(wrapper)).toEqual([]);

      await press(wrapper, 'Escape');
      const up = await press(wrapper, 'ArrowUp');
      expect(isListOpen(wrapper)).toBe(true);
      expect(up.defaultPrevented).toBe(true);
    });

    it('moves the highlight with the arrow keys, stopping at the last and the first option', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);

      await press(wrapper, 'ArrowDown');
      expect(highlightedNames(wrapper)).toEqual(['Puget Sound']);
      await press(wrapper, 'ArrowDown');
      await press(wrapper, 'ArrowDown');
      expect(highlightedNames(wrapper)).toEqual(['Current']);
      await press(wrapper, 'ArrowDown');
      expect(highlightedNames(wrapper)).toEqual(['Current']);

      await press(wrapper, 'ArrowUp');
      expect(highlightedNames(wrapper)).toEqual(['Eastside Trails']);
      await press(wrapper, 'ArrowUp');
      const up = await press(wrapper, 'ArrowUp');
      expect(highlightedNames(wrapper)).toEqual(['Puget Sound']);
      expect(up.defaultPrevented).toBe(true);
    });

    it('highlights an option on hover and clears the highlight when the user types', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);

      await wrapper.findAll('[role="option"]')[1]!.trigger('mouseenter');
      expect(highlightedNames(wrapper)).toEqual(['Eastside Trails']);

      await wrapper.get('input').setValue('s');
      expect(highlightedNames(wrapper)).toEqual([]);
    });

    it('picks the highlighted option on Enter without submitting the form', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);
      await press(wrapper, 'ArrowDown');
      await press(wrapper, 'ArrowDown');

      const enter = await press(wrapper, 'Enter');

      expect(enter.defaultPrevented).toBe(true);
      expect(wrapper.emitted('update:modelValue')).toEqual([[EASTSIDE.tdei_project_group_id]]);
      expect(isListOpen(wrapper)).toBe(false);
      expect(input(wrapper).value).toBe('Eastside Trails');
    });

    it('does nothing on Enter when no option is highlighted', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);

      const enter = await press(wrapper, 'Enter');

      expect(enter.defaultPrevented).toBe(true);
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
      expect(isListOpen(wrapper)).toBe(true);
    });

    it('keeps the selected group on Enter right after reopening following a pick from a filtered list', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);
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
      await focusInput(wrapper);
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
  });

  describe('scrolling the highlight into view', () => {
    // happy-dom has no layout: give each option a 40 px row in a 100 px list.
    async function openWithLayout() {
      const options = Array.from({ length: 6 }, (_, index) => ({
        tdei_project_group_id: `00000000-0000-0000-0000-00000000000${index}`,
        name: `Group ${index}`
      }));
      const wrapper = await mountPicker({ modelValue: options[0]!.tdei_project_group_id, options });
      await focusInput(wrapper);
      const list = wrapper.get('.pg-list-wrap').element as HTMLElement;
      Object.defineProperty(list, 'clientHeight', { configurable: true, value: 100 });
      wrapper.findAll('[role="option"]').forEach((option, index) => {
        Object.defineProperty(option.element, 'offsetTop', { configurable: true, value: index * 40 });
        Object.defineProperty(option.element, 'offsetHeight', { configurable: true, value: 40 });
      });
      return { wrapper, list };
    }

    it('scrolls down just far enough to show an option below the visible part', async () => {
      const { wrapper, list } = await openWithLayout();

      await press(wrapper, 'ArrowDown');
      await press(wrapper, 'ArrowDown');
      await nextTick();
      expect(list.scrollTop).toBe(0);

      await press(wrapper, 'ArrowDown');
      await nextTick();
      expect(list.scrollTop).toBe(20);
    });

    it('scrolls up just far enough to show an option above the visible part', async () => {
      const { wrapper, list } = await openWithLayout();
      for (let i = 0; i < 4; i++) {
        await press(wrapper, 'ArrowDown');
      }
      await nextTick();
      expect(list.scrollTop).toBe(60);

      await press(wrapper, 'ArrowUp');
      await nextTick();
      expect(list.scrollTop).toBe(60);

      await press(wrapper, 'ArrowUp');
      await nextTick();
      expect(list.scrollTop).toBe(40);
    });
  });

  describe('closing the list', () => {
    it('closes on Escape without changing the selection and restores the selected name', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);
      await wrapper.get('input').setValue('east');
      await press(wrapper, 'ArrowDown');

      const escape = await press(wrapper, 'Escape');

      expect(escape.defaultPrevented).toBe(true);
      expect(isListOpen(wrapper)).toBe(false);
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
      expect(input(wrapper).value).toBe('Current');
    });

    it('closes when focus leaves the picker and restores the selected name', async () => {
      const outside = document.createElement('button');
      document.body.appendChild(outside);
      const wrapper = await mountPicker();
      await focusInput(wrapper);
      await wrapper.get('input').setValue('east');

      await wrapper.get('.project-group-picker').trigger('focusout', { relatedTarget: outside });

      expect(isListOpen(wrapper)).toBe(false);
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
      expect(input(wrapper).value).toBe('Current');
      outside.remove();
    });

    it('stays open while focus moves within the picker', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);

      await wrapper.get('.project-group-picker').trigger('focusout', { relatedTarget: input(wrapper) });

      expect(isListOpen(wrapper)).toBe(true);
    });

    it('keeps the list open and focus in the input when the list is pressed', async () => {
      const wrapper = await mountPicker();
      await focusInput(wrapper);

      const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
      wrapper.get('.pg-dropdown').element.dispatchEvent(mousedown);
      await nextTick();

      expect(mousedown.defaultPrevented).toBe(true);
      expect(isListOpen(wrapper)).toBe(true);
      expect(document.activeElement).toBe(input(wrapper));
    });
  });

  describe('attributes', () => {
    it('disables the input when disabled', async () => {
      const wrapper = await mountPicker({ disabled: true });

      expect(input(wrapper).disabled).toBe(true);
    });

    it('puts the id on the input, so a label for that id names it', async () => {
      const wrapper = await mountInParent(picker =>
        h('div', [h('label', { for: 'parent_project_group' }, 'Project Group'), picker])
      );

      expect(input(wrapper).id).toBe('parent_project_group');
      expect((wrapper.get('label').element as HTMLLabelElement).control).toBe(input(wrapper));
    });

    it('makes the input required when the page asks for it', async () => {
      const required = await mountPicker({ required: true });
      expect(input(required).required).toBe(true);
      expect(required.get('.project-group-picker').attributes('required')).toBeUndefined();

      const optional = await mountPicker();
      expect(input(optional).required).toBe(false);
    });
  });

  describe('rememberSelection', () => {
    it('saves the selected group whenever its name is shown', async () => {
      const wrapper = await mountPicker({ rememberSelection: true });
      expect(savedSelection()).toEqual({ id: CURRENT.tdei_project_group_id, name: 'Current' });

      await focusInput(wrapper);
      await wrapper.findAll('[role="option"]')[0]!.trigger('click');
      expect(savedSelection()).toEqual({ id: PUGET_SOUND.tdei_project_group_id, name: 'Puget Sound' });

      sessionStorage.clear();
      await wrapper.get('input').trigger('click');
      await press(wrapper, 'Escape');
      expect(savedSelection()).toEqual({ id: PUGET_SOUND.tdei_project_group_id, name: 'Puget Sound' });
    });

    it('shows the saved name for the selected group when the options list is empty', async () => {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ id: OTHER.tdei_project_group_id, name: 'Other Group' }));

      const wrapper = await mountPicker({
        modelValue: OTHER.tdei_project_group_id,
        options: [],
        rememberSelection: true
      });

      expect(input(wrapper).value).toBe('Other Group');
    });

    it('leaves the input empty when the saved group is not the selected one', async () => {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ id: CURRENT.tdei_project_group_id, name: 'Current' }));

      const wrapper = await mountPicker({
        modelValue: OTHER.tdei_project_group_id,
        options: [],
        rememberSelection: true
      });

      expect(input(wrapper).value).toBe('');
    });

    it('ignores unreadable storage', async () => {
      sessionStorage.setItem(STORAGE_KEY, '{');

      const wrapper = await mountPicker({
        modelValue: OTHER.tdei_project_group_id,
        options: [],
        rememberSelection: true
      });

      expect(input(wrapper).value).toBe('');
    });

    it('ignores full storage', async () => {
      const setItem = vi.spyOn(sessionStorage, 'setItem').mockImplementation(() => {
        throw new Error('quota');
      });

      const wrapper = await mountPicker({ rememberSelection: true });

      expect(setItem).toHaveBeenCalled();
      expect(input(wrapper).value).toBe('Current');
    });

    it('never touches storage without rememberSelection', async () => {
      const getItem = vi.spyOn(sessionStorage, 'getItem');
      const setItem = vi.spyOn(sessionStorage, 'setItem');

      const wrapper = await mountPicker({ modelValue: OTHER.tdei_project_group_id, options: [] });
      await wrapper.setProps({ options: OPTIONS as TdeiProjectGroupItem[] });
      await focusInput(wrapper);
      await wrapper.findAll('[role="option"]')[1]!.trigger('click');

      expect(getItem).not.toHaveBeenCalled();
      expect(setItem).not.toHaveBeenCalled();
    });
  });

  it('gives screen readers combobox semantics', async () => {
    const wrapper = await mountPicker();
    const combobox = wrapper.get('input');
    expect(combobox.attributes('role')).toBe('combobox');
    expect(combobox.attributes('aria-expanded')).toBe('false');

    await focusInput(wrapper);

    expect(combobox.attributes('aria-expanded')).toBe('true');
    const listbox = wrapper.get('[role="listbox"]');
    expect(combobox.attributes('aria-controls')).toBe(listbox.attributes('id'));
    const options = listbox.findAll('[role="option"]');
    expect(options.map(option => option.text())).toEqual(['Puget Sound', 'Eastside Trails', 'Current']);
    expect(options.map(option => option.attributes('aria-selected'))).toEqual(['false', 'false', 'true']);
    expect(combobox.attributes('aria-activedescendant')).toBeUndefined();

    await press(wrapper, 'ArrowDown');
    expect(combobox.attributes('aria-activedescendant')).toBe(options[0]!.attributes('id'));
    await press(wrapper, 'ArrowDown');
    expect(combobox.attributes('aria-activedescendant')).toBe(options[1]!.attributes('id'));

    await press(wrapper, 'Escape');
    expect(combobox.attributes('aria-expanded')).toBe('false');
    expect(combobox.attributes('aria-controls')).toBeUndefined();
    expect(combobox.attributes('aria-activedescendant')).toBeUndefined();
  });
});
