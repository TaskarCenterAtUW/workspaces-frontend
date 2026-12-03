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

async function mountDialog(props: Record<string, unknown> = {}) {
  return await mountSuspended(AppConfirmationDialog, {
    props: { ...PROPS, visible: false, ...props },
    attachTo: document.body
  });
}

// Mounts the dialog hidden, then opens it, as the pages do. Focus moves after
// the watcher's own nextTick.
async function openDialog(props: Record<string, unknown> = {}) {
  const wrapper = await mountDialog(props);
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

// A control on the page behind the dialog that has focus before it opens.
function focusOpener(): HTMLButtonElement {
  const opener = document.createElement('button');
  opener.textContent = 'Reset';
  document.body.appendChild(opener);
  opener.focus();
  return opener;
}

describe('AppConfirmationDialog', () => {
  afterEach(() => {
    document.querySelectorAll('body > button').forEach(element => element.remove());
  });

  describe('rendering', () => {
    it('renders nothing while not visible', async () => {
      await mountDialog();

      expect(dialog()).toBeNull();
      expect(document.body.textContent).not.toContain('Reset this project?');
    });

    it('shows a modal dialog named by its title, with the message and its three buttons', async () => {
      await openDialog();

      expect(dialog().getAttribute('aria-modal')).toBe('true');
      const titleId = dialog().getAttribute('aria-labelledby');
      expect(document.getElementById(titleId!)?.textContent?.trim()).toBe('Reset this project?');
      expect(dialog().textContent).toContain('This action is permanent and cannot be undone.');
      expect(button('close').getAttribute('aria-label')).toBe('Close dialog');
      expect(button('secondary').textContent?.trim()).toBe('No, Cancel');
      expect(button('primary').textContent?.trim()).toBe('Yes, Reset');
    });

    it('labels the secondary button with secondaryActionLabel when given', async () => {
      await openDialog({ secondaryActionLabel: 'Keep editing' });

      expect(button('secondary').textContent?.trim()).toBe('Keep editing');
    });

    it('has screen readers read the message along with the title', async () => {
      await openDialog();

      const message = document.querySelector('.app-confirmation-dialog-message') as HTMLElement;
      expect(dialog().getAttribute('aria-describedby')).toBe(message.id);
      expect(message.id).not.toBe('');
      expect(message.textContent?.trim()).toBe('This action is permanent and cannot be undone.');
    });
  });

  describe('buttons', () => {
    it('emits close, secondary-action and primary-action, and stays open until the parent hides it', async () => {
      const wrapper = await openDialog();

      button('close').click();
      button('secondary').click();
      button('primary').click();
      await nextTick();

      expect(wrapper.emitted('close')).toHaveLength(1);
      expect(wrapper.emitted('secondary-action')).toHaveLength(1);
      expect(wrapper.emitted('primary-action')).toHaveLength(1);
      expect(dialog()).not.toBeNull();

      await wrapper.setProps({ visible: false });
      expect(dialog()).toBeNull();
    });

    it('styles the primary button and the icon as destructive for primaryVariant "danger"', async () => {
      await openDialog({ primaryVariant: 'danger' });

      expect(button('primary').classList).toContain('app-confirmation-dialog-primary-danger');
      expect(dialog().classList).toContain('app-confirmation-dialog-theme-danger');
    });

    it('uses the standard style by default', async () => {
      await openDialog();

      expect(button('primary').classList).toContain('app-confirmation-dialog-primary-default');
      expect(button('primary').classList).not.toContain('app-confirmation-dialog-primary-danger');
      expect(dialog().classList).toContain('app-confirmation-dialog-theme-primary');
    });
  });

  describe('busy', () => {
    it('disables all three buttons and shows a spinner announced as "Loading..." in place of the primary label', async () => {
      const wrapper = await openDialog();

      await wrapper.setProps({ busy: true });

      expect(button('close').disabled).toBe(true);
      expect(button('secondary').disabled).toBe(true);
      expect(button('primary').disabled).toBe(true);
      expect(button('primary').querySelector('[role="status"]')?.textContent?.trim()).toBe('Loading...');
      expect(button('primary').textContent).not.toContain('Yes, Reset');
    });

    it('ignores Escape', async () => {
      const wrapper = await openDialog({ busy: true });

      pressOnWindow('Escape');

      expect(wrapper.emitted('close')).toBeUndefined();
    });
  });

  describe('focus', () => {
    it('moves focus to the secondary button when it opens and back to the opener when it closes', async () => {
      const opener = focusOpener();
      const wrapper = await openDialog();

      expect(document.activeElement).toBe(button('secondary'));

      await wrapper.setProps({ visible: false });

      expect(document.activeElement).toBe(opener);
    });

    it('returns focus to the opener when unmounted while open', async () => {
      const opener = focusOpener();
      const wrapper = await openDialog();

      wrapper.unmount();

      expect(document.activeElement).toBe(opener);
    });
  });

  describe('keys', () => {
    it('emits close on Escape while open', async () => {
      const wrapper = await openDialog();

      pressOnWindow('Escape');

      expect(wrapper.emitted('close')).toHaveLength(1);
    });

    it('wraps Tab from the last enabled button to the first, and Shift+Tab from the first to the last', async () => {
      await openDialog();

      button('primary').focus();
      expect(pressOnWindow('Tab').defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(button('close'));

      expect(pressOnWindow('Tab', true).defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(button('primary'));
    });

    it('leaves Tab between two of its buttons to the browser', async () => {
      await openDialog();

      button('secondary').focus();

      expect(pressOnWindow('Tab').defaultPrevented).toBe(false);
      expect(pressOnWindow('Tab', true).defaultPrevented).toBe(false);
    });

    it('keeps focus on the dialog itself on Tab while every button is disabled', async () => {
      await openDialog({ busy: true });

      expect(pressOnWindow('Tab').defaultPrevented).toBe(true);

      expect(document.activeElement).toBe(dialog());
    });

    it('ignores Escape and Tab once closed', async () => {
      const wrapper = await openDialog();
      await wrapper.setProps({ visible: false });

      pressOnWindow('Escape');
      const tab = pressOnWindow('Tab');

      expect(wrapper.emitted('close')).toBeUndefined();
      expect(tab.defaultPrevented).toBe(false);
    });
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
