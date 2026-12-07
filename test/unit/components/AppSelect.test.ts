// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { BModal } from 'bootstrap-vue-next/components/BModal';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defineComponent, h, nextTick, ref } from 'vue';
import AppSelect from '~/components/AppSelect.vue';

vi.mock('~/services/index', () => ({}));

type Value = string | number | null;

const options = [
  { label: 'Contributor', value: 'contributor' },
  { label: 'Validator', value: 'validator' },
  { label: 'Lead', value: 'lead' }
];

const mounted: { unmount(): void }[] = [];

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
});

async function mountSelect(props: { modelValue?: Value; disabled?: boolean; placeholder?: string } = {}) {
  const wrapper = await mountSuspended(AppSelect, {
    props: {
      options,
      modelValue: 'validator',
      ariaLabel: 'Select contributor role',
      ...props
    },
    attachTo: document.body
  });
  mounted.push(wrapper);
  return wrapper;
}

type SelectWrapper = Awaited<ReturnType<typeof mountSelect>>;

function toggleOf(wrapper: SelectWrapper): HTMLButtonElement {
  return wrapper.get('.tdei-select-toggle').element as HTMLButtonElement;
}

function optionButton(wrapper: SelectWrapper, label: string): HTMLElement {
  const option = wrapper.findAll('.tdei-select-option').find(o => o.text() === label);
  expect(option, `option ${label}`).toBeDefined();
  return option!.element as HTMLElement;
}

function activeLabel(wrapper: SelectWrapper): string | undefined {
  const active = wrapper.findAll('.tdei-select-option-active');
  expect(active.length).toBeLessThanOrEqual(1);
  return active[0]?.text();
}

function isOpen(wrapper: SelectWrapper): boolean {
  return toggleOf(wrapper).getAttribute('aria-expanded') === 'true'
    && wrapper.find('.tdei-select-menu').exists();
}

async function click(element: HTMLElement) {
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  await nextTick();
}

// Dispatched directly (not with VTU's trigger) so the component's own guards run
// even on a disabled toggle.
async function press(element: HTMLElement, key: string) {
  element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await nextTick();
}

/** Enough of the accessible-name computation for a combobox, which is named by its author. */
function accessibleName(element: Element): string {
  const labelledBy = element.getAttribute('aria-labelledby');

  if (labelledBy) {
    return labelledBy.split(/\s+/)
      .map(id => document.getElementById(id)?.textContent?.trim() ?? '')
      .join(' ');
  }

  return element.getAttribute('aria-label') ?? '';
}

describe('AppSelect', () => {
  describe('the toggle', () => {
    it('shows the label of the option whose value equals v-model', async () => {
      const wrapper = await mountSelect({ modelValue: 'lead' });

      expect(toggleOf(wrapper).textContent?.trim()).toBe('Lead');
    });

    it.each<[string, Value]>([
      ['null', null],
      ['a value no option has', 'owner']
    ])('shows the placeholder when v-model is %s', async (_, modelValue) => {
      const wrapper = await mountSelect({ modelValue, placeholder: 'All Roles' });

      expect(toggleOf(wrapper).textContent?.trim()).toBe('All Roles');
    });

    it('is a combobox whose accessible name includes the current value', async () => {
      const wrapper = await mountSelect({ modelValue: 'validator' });
      const toggle = toggleOf(wrapper);

      expect(toggle.getAttribute('role')).toBe('combobox');
      expect(accessibleName(toggle)).toBe('Select contributor role: Validator');

      await wrapper.setProps({ modelValue: 'lead' });

      expect(accessibleName(toggle)).toBe('Select contributor role: Lead');
    });

    it('names the placeholder as the value when no option is selected, and only the aria-label without one', async () => {
      const withPlaceholder = await mountSelect({ modelValue: null, placeholder: 'All Roles' });
      const withoutPlaceholder = await mountSelect({ modelValue: null });

      expect(accessibleName(toggleOf(withPlaceholder))).toBe('Select contributor role: All Roles');
      expect(accessibleName(toggleOf(withoutPlaceholder))).toBe('Select contributor role');
    });
  });

  describe('opening and choosing with the mouse', () => {
    it('opens a listbox of options with the current value selected, and closes it on a second click', async () => {
      const wrapper = await mountSelect({ modelValue: 'validator' });
      const toggle = toggleOf(wrapper);

      expect(toggle.getAttribute('aria-expanded')).toBe('false');

      await click(toggle);

      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      const listbox = wrapper.find('[role="listbox"]');
      expect(listbox.exists()).toBe(true);
      const listOptions = listbox.findAll('[role="option"]');
      expect(listOptions.map(o => o.text())).toEqual(['Contributor', 'Validator', 'Lead']);
      expect(listOptions.map(o => o.attributes('aria-selected') === 'true')).toEqual([false, true, false]);

      await click(toggle);

      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(wrapper.find('[role="listbox"]').exists()).toBe(false);
    });

    it('sets v-model to a clicked option\'s value and closes the list', async () => {
      const wrapper = await mountSelect({ modelValue: 'validator' });

      await click(toggleOf(wrapper));
      await click(optionButton(wrapper, 'Lead'));

      expect(wrapper.emitted('update:modelValue')).toEqual([['lead']]);
      expect(isOpen(wrapper)).toBe(false);
    });
  });

  describe('the keyboard', () => {
    it.each(['ArrowDown', 'ArrowUp', 'Enter', ' '])('opens the closed list with %j, the current option active', async (key) => {
      const wrapper = await mountSelect({ modelValue: 'lead' });

      await press(toggleOf(wrapper), key);

      expect(isOpen(wrapper)).toBe(true);
      expect(activeLabel(wrapper)).toBe('Lead');
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it('opens with the first option active when no option is selected', async () => {
      const wrapper = await mountSelect({ modelValue: null });

      await press(toggleOf(wrapper), 'ArrowDown');

      expect(isOpen(wrapper)).toBe(true);
      expect(activeLabel(wrapper)).toBe('Contributor');
    });

    it('moves the active option with ArrowDown and ArrowUp, stopping at the last and first', async () => {
      const wrapper = await mountSelect({ modelValue: 'validator' });
      const toggle = toggleOf(wrapper);
      await click(toggle);

      await press(toggle, 'ArrowDown');
      expect(activeLabel(wrapper)).toBe('Lead');
      await press(toggle, 'ArrowDown');
      expect(activeLabel(wrapper)).toBe('Lead');

      await press(toggle, 'ArrowUp');
      expect(activeLabel(wrapper)).toBe('Validator');
      await press(toggle, 'ArrowUp');
      expect(activeLabel(wrapper)).toBe('Contributor');
      await press(toggle, 'ArrowUp');
      expect(activeLabel(wrapper)).toBe('Contributor');
    });

    it('references the active option, as moved by the keys or hovering, with aria-activedescendant', async () => {
      const wrapper = await mountSelect({ modelValue: 'validator' });
      const toggle = toggleOf(wrapper);
      const activeDescendant = () => {
        const id = toggle.getAttribute('aria-activedescendant');
        const option = id ? document.getElementById(id) : null;
        expect(option?.getAttribute('role')).toBe('option');
        return option?.textContent?.trim();
      };

      expect(toggle.hasAttribute('aria-activedescendant')).toBe(false);

      await click(toggle);
      expect(activeDescendant()).toBe('Validator');

      await press(toggle, 'ArrowDown');
      expect(activeDescendant()).toBe('Lead');

      optionButton(wrapper, 'Contributor').dispatchEvent(new MouseEvent('mouseenter'));
      await nextTick();
      expect(activeLabel(wrapper)).toBe('Contributor');
      expect(activeDescendant()).toBe('Contributor');

      await click(toggle);
      expect(toggle.hasAttribute('aria-activedescendant')).toBe(false);
    });

    it.each(['Enter', ' '])('picks the active option with %j', async (key) => {
      const wrapper = await mountSelect({ modelValue: 'validator' });
      const toggle = toggleOf(wrapper);
      await press(toggle, 'ArrowDown');
      await press(toggle, 'ArrowDown');

      await press(toggle, key);

      expect(wrapper.emitted('update:modelValue')).toEqual([['lead']]);
      expect(isOpen(wrapper)).toBe(false);
    });

    it('closes the list on Escape without changing v-model', async () => {
      const wrapper = await mountSelect({ modelValue: 'validator' });
      const toggle = toggleOf(wrapper);
      await press(toggle, 'ArrowDown');
      await press(toggle, 'ArrowDown');

      await press(toggle, 'Escape');

      expect(isOpen(wrapper)).toBe(false);
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });
  });

  describe('in a b-modal', () => {
    // Modals render into the app's #teleports element.
    beforeAll(() => {
      if (!document.querySelector('#teleports')) {
        const target = document.createElement('div');
        target.id = 'teleports';
        document.body.appendChild(target);
      }
    });

    it('closes only the open list on Escape; with the list closed, Escape closes the dialog', async () => {
      const hideTriggers: unknown[] = [];
      const show = ref(true);
      const Dialog = defineComponent({
        setup() {
          const role = ref<Value>('contributor');

          return () => h(BModal, {
            'modelValue': show.value,
            'onUpdate:modelValue': (value: boolean) => {
              show.value = value;
            },
            'onHide': (event: { trigger?: unknown }) => {
              hideTriggers.push(event.trigger);
            },
            'title': 'Add Contributor'
          }, {
            default: () => h(AppSelect, {
              'id': 'dialog-role',
              'modelValue': role.value,
              'onUpdate:modelValue': (value: Value) => {
                role.value = value;
              },
              'options': options,
              'ariaLabel': 'Select contributor role'
            })
          });
        }
      });
      mounted.push(await mountSuspended(Dialog, { attachTo: document.body }));
      await vi.waitFor(() => expect(document.getElementById('dialog-role')).not.toBeNull());
      const toggle = document.getElementById('dialog-role') as HTMLButtonElement;

      await click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('true');

      await press(toggle, 'Escape');

      expect(toggle.getAttribute('aria-expanded')).toBe('false');
      expect(hideTriggers).toEqual([]);
      expect(show.value).toBe(true);

      await press(toggle, 'Escape');

      await vi.waitFor(() => expect(hideTriggers).toEqual(['esc']));
      await vi.waitFor(() => expect(show.value).toBe(false));
    });
  });

  describe('focus', () => {
    it('keeps the list open when focus moves to one of its options', async () => {
      const wrapper = await mountSelect();
      const toggle = toggleOf(wrapper);
      await click(toggle);

      toggle.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: optionButton(wrapper, 'Lead') }));
      await nextTick();

      expect(isOpen(wrapper)).toBe(true);
    });

    it.each<[string, () => HTMLElement | null]>([
      ['another control', () => {
        const outside = document.createElement('button');
        document.body.appendChild(outside);
        return outside;
      }],
      ['nowhere', () => null]
    ])('closes the list when focus leaves the component for %s', async (_, relatedTarget) => {
      const wrapper = await mountSelect();
      const toggle = toggleOf(wrapper);
      await click(toggle);

      toggle.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: relatedTarget() }));
      await nextTick();

      expect(isOpen(wrapper)).toBe(false);
    });
  });

  describe('when disabled', () => {
    it('disables the toggle, and neither clicks nor keys open the list', async () => {
      const wrapper = await mountSelect({ disabled: true });
      const toggle = toggleOf(wrapper);

      expect(toggle.disabled).toBe(true);

      await click(toggle);
      expect(isOpen(wrapper)).toBe(false);

      for (const key of ['ArrowDown', 'ArrowUp', 'Enter', ' ']) {
        await press(toggle, key);
        expect(isOpen(wrapper)).toBe(false);
      }
    });
  });
});
