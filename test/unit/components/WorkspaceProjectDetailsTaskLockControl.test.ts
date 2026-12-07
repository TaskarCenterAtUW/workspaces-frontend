// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TaskLockControl from '~/components/workspace-project-details/TaskLockControl.vue';

vi.mock('~/services/index', () => ({}));

type Wrapper = Awaited<ReturnType<typeof mountSuspended<typeof TaskLockControl>>>;

const mounted: Wrapper[] = [];
const outsideElements: HTMLElement[] = [];

async function mountControl(props: Record<string, unknown> = {}) {
  const wrapper = await mountSuspended(TaskLockControl, {
    props: { canUnlock: true, lockedByName: 'Avery', ...props },
    attachTo: document.body
  });

  mounted.push(wrapper);

  return wrapper;
}

function addOutsideButton(label: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  document.body.appendChild(button);
  outsideElements.push(button);

  return button;
}

function pointerDownOn(target: Element) {
  target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
}

function lockButton(wrapper: Wrapper) {
  return wrapper.find('.project-detail-task-lock-button');
}

async function openMenu(wrapper: Wrapper) {
  await lockButton(wrapper).trigger('click');
  expect(wrapper.find('[role="menu"]').exists()).toBe(true);
}

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
  outsideElements.splice(0).forEach(element => element.remove());
  vi.restoreAllMocks();
});

describe('TaskLockControl', () => {
  it('shows only a lock indicator titled for the holder when the user can\'t unlock', async () => {
    const wrapper = await mountControl({ canUnlock: false, lockedByName: 'Avery' });
    const indicator = wrapper.find('.project-detail-task-lock-indicator');

    expect(wrapper.find('button').exists()).toBe(false);
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    expect(indicator.attributes('title')).toBe('Locked by Avery');
  });

  it('names the lock button for the user\'s own lock "Locked by you"', async () => {
    const wrapper = await mountControl({ heldByCurrentUser: true, lockedByName: 'Tester' });
    const button = lockButton(wrapper);

    expect(button.attributes('aria-label')).toBe('Locked by you');
    expect(button.attributes('aria-haspopup')).toBe('menu');
    expect(button.attributes('aria-expanded')).toBe('false');
  });

  it('names the lock button on someone else\'s lock for its holder, not its icons', async () => {
    const wrapper = await mountControl({ heldByCurrentUser: false, lockedByName: 'Avery' });
    const button = lockButton(wrapper);

    expect(button.attributes('aria-label')).toBe('Locked by Avery');
    expect(button.attributes('aria-label')).not.toMatch(/lock$|keyboard_arrow/);
    expect(button.attributes('aria-haspopup')).toBe('menu');
    expect(button.attributes('aria-expanded')).toBe('false');
  });

  it('opens a menu holding one "Unlock task" item on click, and closes it on a second click', async () => {
    const wrapper = await mountControl();

    await lockButton(wrapper).trigger('click');

    const items = wrapper.findAll('[role="menu"] [role="menuitem"]');
    expect(items).toHaveLength(1);
    expect(items[0]!.text()).toBe('Unlock task');
    expect(lockButton(wrapper).attributes('aria-expanded')).toBe('true');

    await lockButton(wrapper).trigger('click');

    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    expect(lockButton(wrapper).attributes('aria-expanded')).toBe('false');
  });

  it('emits unlock once and closes the menu when "Unlock task" is chosen', async () => {
    const wrapper = await mountControl();

    await openMenu(wrapper);
    await wrapper.find('[role="menuitem"]').trigger('click');

    expect(wrapper.emitted('unlock')).toEqual([[]]);
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    expect(lockButton(wrapper).attributes('aria-expanded')).toBe('false');
  });

  it('disables the lock button while busy, so it opens no menu', async () => {
    const wrapper = await mountControl({ busy: true });

    expect(lockButton(wrapper).attributes('disabled')).toBeDefined();

    await lockButton(wrapper).trigger('click');

    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
  });

  it('closes an open menu when busy turns true, and keeps it closed when busy turns false', async () => {
    const wrapper = await mountControl({ busy: false });

    await openMenu(wrapper);
    await wrapper.setProps({ busy: true });

    expect(wrapper.find('[role="menu"]').exists()).toBe(false);

    await wrapper.setProps({ busy: false });

    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    expect(lockButton(wrapper).attributes('aria-expanded')).toBe('false');
  });

  it('closes the open menu on a pointerdown outside the control', async () => {
    const wrapper = await mountControl();
    const outside = addOutsideButton('Task #2');

    await openMenu(wrapper);
    pointerDownOn(outside);
    await nextTick();

    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
  });

  it('leaves the menu open on a pointerdown on the lock button or inside the menu', async () => {
    const wrapper = await mountControl();

    await openMenu(wrapper);
    pointerDownOn(lockButton(wrapper).element);
    pointerDownOn(wrapper.find('[role="menu"]').element);
    pointerDownOn(wrapper.find('[role="menuitem"]').element);
    await nextTick();

    expect(wrapper.find('[role="menu"]').exists()).toBe(true);
  });

  it('changes nothing on a pointerdown anywhere while the menu is closed', async () => {
    const wrapper = await mountControl();

    pointerDownOn(document.body);
    pointerDownOn(lockButton(wrapper).element);
    await nextTick();

    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    expect(lockButton(wrapper).attributes('aria-expanded')).toBe('false');
    expect(wrapper.emitted('unlock')).toBeUndefined();
  });

  it('closes the menu on Escape in the menu, with focus back on the lock button', async () => {
    const wrapper = await mountControl();

    await openMenu(wrapper);
    const item = wrapper.find('[role="menuitem"]');
    (item.element as HTMLElement).focus();
    await item.trigger('keydown', { key: 'ArrowDown' });

    expect(wrapper.find('[role="menu"]').exists()).toBe(true);

    await item.trigger('keydown', { key: 'Escape' });

    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    expect(document.activeElement).toBe(lockButton(wrapper).element);
  });

  it('closes the menu on Escape on the lock button, which keeps focus', async () => {
    const wrapper = await mountControl();

    await openMenu(wrapper);
    (lockButton(wrapper).element as HTMLElement).focus();
    await lockButton(wrapper).trigger('keydown', { key: 'Escape' });

    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
    expect(lockButton(wrapper).attributes('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(lockButton(wrapper).element);
  });

  it('closes the menu when focus leaves the control, as on Tab past "Unlock task"', async () => {
    const wrapper = await mountControl();
    const next = addOutsideButton('Task #2');

    await openMenu(wrapper);
    (wrapper.find('[role="menuitem"]').element as HTMLElement).focus();
    next.focus();
    await nextTick();

    expect(document.activeElement).toBe(next);
    expect(wrapper.find('[role="menu"]').exists()).toBe(false);
  });

  it('keeps the menu open while focus moves between the lock button and "Unlock task"', async () => {
    const wrapper = await mountControl();

    await openMenu(wrapper);
    (lockButton(wrapper).element as HTMLElement).focus();
    (wrapper.find('[role="menuitem"]').element as HTMLElement).focus();
    await nextTick();

    expect(wrapper.find('[role="menu"]').exists()).toBe(true);

    (lockButton(wrapper).element as HTMLElement).focus();
    await nextTick();

    expect(wrapper.find('[role="menu"]').exists()).toBe(true);
  });

  it('removes the page-wide pointerdown listener it added when it is removed', async () => {
    const addListener = vi.spyOn(window, 'addEventListener');
    const removeListener = vi.spyOn(window, 'removeEventListener');
    const wrapper = await mountControl();

    const added = addListener.mock.calls.find(([type]) => String(type) === 'pointerdown');
    expect(added).toBeDefined();

    wrapper.unmount();
    mounted.splice(mounted.indexOf(wrapper), 1);

    expect(removeListener).toHaveBeenCalledWith('pointerdown', added![1]);
  });
});
