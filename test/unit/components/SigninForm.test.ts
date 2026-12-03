// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { enableAutoUnmount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import SigninForm from '~/components/SigninForm.vue';
import { startTdeiSsoLogin } from '~/services/sso';

// Written to the @test outline in components/SigninForm.vue.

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

function link(wrapper: FormWrapper, name: string): HTMLAnchorElement {
  const links = wrapper.findAll('nav[aria-label="TDEI account"] a');
  return links.find(anchor => anchor.text() === name)!.element as HTMLAnchorElement;
}

// What the browser fires when it restores the page from its back-forward cache.
function restoreFromBackForwardCache() {
  const event = new Event('pageshow');
  Object.defineProperty(event, 'persisted', { value: true });
  window.dispatchEvent(event);
}

describe('SigninForm', () => {
  beforeEach(() => {
    vi.mocked(startTdeiSsoLogin).mockClear();
    vi.stubEnv('VITE_TDEI_PORTAL_URL', 'https://portal.test');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    delete window.rememberRoute;
  });

  it('shows "Welcome!", "Sign in with your TDEI account." and an enabled "TDEI Login" button, with no password sign-in', async () => {
    const wrapper = await mountForm();

    expect(wrapper.get('h1').text()).toBe('Welcome!');
    expect(wrapper.text()).toContain('Sign in with your TDEI account.');
    expect(wrapper.findAll('button').map(button => button.text())).toEqual(['TDEI Login']);
    expect(loginButton(wrapper).disabled).toBe(false);
    // No username or password field, and no Sign In button.
    expect(wrapper.findAll('input')).toHaveLength(0);
    expect(wrapper.findAll('label')).toHaveLength(0);
  });

  describe('TDEI Login', () => {
    it('disables itself, reads "Redirecting..." and starts single sign-on that returns to /dashboard', async () => {
      const wrapper = await mountForm();

      await wrapper.get('button').trigger('click');

      expect(loginButton(wrapper).disabled).toBe(true);
      expect(loginButton(wrapper).textContent!.trim()).toBe('Redirecting...');
      expect(startTdeiSsoLogin).toHaveBeenCalledTimes(1);
      expect(startTdeiSsoLogin).toHaveBeenCalledWith('/dashboard');
    });

    it('returns to the full path of the page the sign-in guard remembered', async () => {
      window.rememberRoute = { fullPath: '/workspace/5/edit?tab=review' };
      const wrapper = await mountForm();

      await wrapper.get('button').trigger('click');

      expect(startTdeiSsoLogin).toHaveBeenCalledWith('/workspace/5/edit?tab=review');
    });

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

  describe('TDEI account links', () => {
    it('links "Register Now" and "Forgot Password?" to the TDEI Portal\'s pages', async () => {
      const wrapper = await mountForm();

      expect(link(wrapper, 'Register Now').getAttribute('href')).toBe('https://portal.test/register');
      expect(link(wrapper, 'Forgot Password?').getAttribute('href')).toBe('https://portal.test/ForgotPassword');
    });

    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['not an absolute URL', 'portal.test']
    ])('still shows the form, with empty hrefs, when VITE_TDEI_PORTAL_URL is %s', async (_case, portalUrl) => {
      vi.stubEnv('VITE_TDEI_PORTAL_URL', portalUrl);
      const wrapper = await mountForm();

      expect(wrapper.get('h1').text()).toBe('Welcome!');
      expect(loginButton(wrapper).disabled).toBe(false);
      expect(link(wrapper, 'Register Now').getAttribute('href')).toBe('');
      expect(link(wrapper, 'Forgot Password?').getAttribute('href')).toBe('');
    });
  });
});
