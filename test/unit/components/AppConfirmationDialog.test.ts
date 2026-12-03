// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { enableAutoUnmount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';

import AppConfirmationDialog from '~/components/AppConfirmationDialog.vue';

// Written to the @test outline in components/AppConfirmationDialog.vue.

// The dialog makes no requests; the Nuxt test app's middleware would otherwise
// construct the real API clients.
vi.mock('~/services/index', () => ({}));

const PROPS = {
  message: 'This action is permanent and cannot be undone.',
  primaryActionLabel: 'Yes, Reset',
  title: 'Reset this project?'
};

enableAutoUnmount(afterEach);

// Mounts the dialog hidden, then opens it, as the pages do.
async function openDialog(props: Record<string, unknown> = {}) {
  const wrapper = await mountSuspended(AppConfirmationDialog, {
    props: { ...PROPS, visible: false, ...props },
    attachTo: document.body
  });
  await wrapper.setProps({ visible: true });
  await nextTick();
  await nextTick();
  return wrapper;
}

function dialog(): HTMLElement {
  return document.querySelector('[role="dialog"]') as HTMLElement;
}

function button(name: 'close' | 'secondary' | 'primary'): HTMLButtonElement {
  return document.querySelector(`.app-confirmation-dialog-${name}`) as HTMLButtonElement;
}

// The dialog listens on window. Returns the event so defaultPrevented can be read.
function pressOnWindow(key: string, shiftKey = false): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true });
  window.dispatchEvent(event);
  return event;
}

describe('AppConfirmationDialog', () => {
  it('has screen readers read the message along with the title', async () => {
    await openDialog();

    const message = document.querySelector('.app-confirmation-dialog-message') as HTMLElement;
    expect(dialog().getAttribute('aria-describedby')).toBe(message.id);
    expect(message.id).not.toBe('');
    expect(message.textContent?.trim()).toBe('This action is permanent and cannot be undone.');
  });

  describe('Tab never leaves the open dialog', () => {
    it('enters at the first or last button from the dialog itself', async () => {
      await openDialog();

      dialog().focus();
      expect(pressOnWindow('Tab').defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(button('close'));

      dialog().focus();
      expect(pressOnWindow('Tab', true).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(button('primary'));
    });

    it('enters at the first or last button from outside the dialog', async () => {
      await openDialog();

      (document.activeElement as HTMLElement).blur();
      expect(document.activeElement).toBe(document.body);
      expect(pressOnWindow('Tab').defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(button('close'));

      (document.activeElement as HTMLElement).blur();
      expect(pressOnWindow('Tab', true).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(button('primary'));
    });

    it('goes back to the buttons from where Tab left focus while busy', async () => {
      const wrapper = await openDialog();
      await wrapper.setProps({ busy: true });
      pressOnWindow('Tab');
      expect(document.activeElement).toBe(dialog());

      await wrapper.setProps({ busy: false });

      expect(pressOnWindow('Tab', true).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(button('primary'));
    });
  });
});
