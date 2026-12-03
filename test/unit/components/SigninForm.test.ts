// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { enableAutoUnmount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';

import SigninForm from '~/components/SigninForm.vue';

// The form makes no requests; the Nuxt test app's middleware would otherwise
// construct the real API clients.
vi.mock('~/services/index', () => ({}));

// Starting single sign-on leaves the page, so record it instead.
vi.mock('~/services/sso', async importOriginal => ({
  ...await importOriginal<typeof import('~/services/sso')>(),
  startTdeiSsoLogin: vi.fn()
}));

enableAutoUnmount(afterEach);

async function mountForm() {
  return await mountSuspended(SigninForm, { attachTo: document.body });
}

type FormWrapper = Awaited<ReturnType<typeof mountForm>>;

function loginButton(wrapper: FormWrapper): HTMLButtonElement {
  return wrapper.get('button').element as HTMLButtonElement;
}

// What the browser fires when it restores the page from its back-forward cache.
function restoreFromBackForwardCache() {
  const event = new Event('pageshow');
  Object.defineProperty(event, 'persisted', { value: true });
  window.dispatchEvent(event);
}

describe('SigninForm', () => {
  describe('TDEI Login', () => {
    it('is enabled and reads "TDEI Login" again when the browser restores the page from its back-forward cache', async () => {
      const wrapper = await mountForm();
      await wrapper.get('button').trigger('click');
      expect(loginButton(wrapper).disabled).toBe(true);

      restoreFromBackForwardCache();
      await wrapper.vm.$nextTick();

      expect(loginButton(wrapper).disabled).toBe(false);
      expect(loginButton(wrapper).textContent!.trim()).toBe('TDEI Login');
    });
  });
});
