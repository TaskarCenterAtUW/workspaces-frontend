// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import AddContributorDialog from '~/components/workspace-project-details/AddContributorDialog.vue';

import type { ProjectWizardWorkspaceUser } from '~/types/project-wizard';

vi.mock('~/services/index', () => ({}));

// Users as the page passes them: TDEI project-group users, with no `id` (decision #24).
function user(authUid: string, displayName: string, email = `${authUid}@example.com`): ProjectWizardWorkspaceUser {
  return { authUid, displayName, email, role: 'contributor' };
}

const ada = user('ada-uid', 'Ada Lovelace', 'ada@example.com');
const bob = user('bob-uid', 'Bob Baker', 'bob@example.com');
const cara = user('cara-uid', 'Cara Cole', 'cara@example.com');

function manyUsers(count: number) {
  return Array.from({ length: count }, (_, index) => user(`u${index + 1}`, `User ${index + 1}`));
}

interface DialogProps {
  existingUserIds: string[];
  loading: boolean;
  saving: boolean;
  users: ProjectWizardWorkspaceUser[];
}

const mounted: { unmount(): void }[] = [];

beforeAll(() => {
  // Modals render into the app's #teleports element.
  if (!document.querySelector('#teleports')) {
    const target = document.createElement('div');
    target.id = 'teleports';
    document.body.appendChild(target);
  }
});

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
});

async function mountDialog(props: Partial<DialogProps> = {}) {
  const wrapper = await mountSuspended(AddContributorDialog, {
    props: { existingUserIds: [], loading: false, saving: false, users: [ada, bob, cara], ...props },
    attachTo: document.body,
    // Real transitions, so the modal reports when it has finished closing.
    global: { stubs: { transition: false } }
  });
  mounted.push(wrapper);
  return wrapper;
}

type DialogWrapper = Awaited<ReturnType<typeof mountDialog>>;

async function show(wrapper: DialogWrapper) {
  wrapper.vm.show();
  await vi.waitFor(() => expect(isOpen()).toBe(true));
}

async function openDialog(props: Partial<DialogProps> = {}) {
  const wrapper = await mountDialog(props);
  await show(wrapper);
  return wrapper;
}

function modal() {
  return document.querySelector<HTMLElement>('.modal')!;
}

function isOpen() {
  return document.querySelector('.modal')?.classList.contains('show') ?? false;
}

// A tick and an animation frame: long enough for a close the dialog started to show.
async function settle() {
  await nextTick();
  await new Promise(resolve => setTimeout(resolve, 50));
}

function results() {
  return modal().querySelector<HTMLElement>('.project-detail-add-contributor-results')!;
}

function listbox() {
  return modal().querySelector<HTMLElement>('[role="listbox"][aria-label="Available users"]');
}

function options() {
  return [...(listbox()?.children ?? [])] as HTMLButtonElement[];
}

function nameOf(option: HTMLElement) {
  return option.querySelector('strong')?.textContent?.trim();
}

function optionNames() {
  return options().map(nameOf);
}

function option(name: string) {
  return options().find(candidate => nameOf(candidate) === name)!;
}

function selectedNames() {
  return options().filter(candidate => candidate.getAttribute('aria-selected') === 'true').map(nameOf);
}

function moreLine() {
  return modal().querySelector<HTMLElement>('.project-detail-add-contributor-more');
}

function searchInput() {
  return modal().querySelector<HTMLInputElement>('#project-detail-add-contributor-search')!;
}

function roleToggle() {
  return modal().querySelector<HTMLButtonElement>('#project-detail-add-contributor-role')!;
}

function roleValue() {
  return roleToggle().querySelector('.tdei-select-value')?.textContent?.trim();
}

function roleOptionLabels() {
  return [...modal().querySelectorAll('.tdei-select-menu [role="option"]')].map(node => node.textContent?.trim());
}

function actionButtons() {
  return [...modal().querySelectorAll<HTMLButtonElement>('.project-detail-add-contributor-actions button')];
}

function cancelButton() {
  return actionButtons()[0]!;
}

function addButton() {
  return actionButtons()[1]!;
}

function closeButton() {
  return modal().querySelector<HTMLButtonElement>('.modal-header .btn-close')!;
}

function pressEscape() {
  searchInput().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
}

// The modal covers the page around its dialog box, so a click outside the box lands on it.
function clickOutside() {
  modal().dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
}

async function click(element: HTMLElement) {
  element.click();
  await nextTick();
}

async function type(text: string) {
  const input = searchInput();
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await nextTick();
}

async function pickRole(label: string) {
  await click(roleToggle());
  const choice = [...modal().querySelectorAll<HTMLButtonElement>('.tdei-select-menu [role="option"]')]
    .find(node => node.textContent?.trim() === label)!;
  await click(choice);
}

describe('AddContributorDialog', () => {
  // @test unit: show() opens the "Add Contributor" dialog; Cancel and hide() close it
  it('opens with show() and closes with Cancel or hide()', async () => {
    const wrapper = await mountDialog();
    expect(isOpen()).toBe(false);

    await show(wrapper);
    expect(modal().querySelector('.modal-title')?.textContent?.trim()).toBe('Add Contributor');
    // The dialog is named by its title.
    expect(document.getElementById(modal().getAttribute('aria-labelledby')!)?.textContent?.trim()).toBe('Add Contributor');

    await click(cancelButton());
    await vi.waitFor(() => expect(isOpen()).toBe(false));

    await show(wrapper);
    wrapper.vm.hide();
    await vi.waitFor(() => expect(isOpen()).toBe(false));
  });

  // @test unit: the dialog has no footer: its own Cancel and "Add Contributor" are its only actions, with no second Cancel and no OK
  it('has no footer, so Cancel and Add Contributor are its only actions', async () => {
    await openDialog();

    expect(modal().querySelector('.modal-footer')).toBeNull();
    const buttonLabels = [...modal().querySelectorAll('button')].map(button => button.textContent?.trim());
    expect(buttonLabels.filter(label => label === 'Cancel')).toHaveLength(1);
    expect(buttonLabels).not.toContain('OK');
    expect(actionButtons().map(button => button.textContent?.trim())).toEqual(['Cancel', 'Add Contributor']);
  });

  // @test unit: the results area is a polite live region; while loading it shows "Loading users..." in place of the list, and with no users "No users match your search."
  it('shows loading and no-match states in a polite live region', async () => {
    const wrapper = await openDialog();
    expect(results().getAttribute('aria-live')).toBe('polite');
    expect(options()).toHaveLength(3);

    await wrapper.setProps({ loading: true });
    expect(results().textContent).toContain('Loading users...');
    expect(listbox()).toBeNull();
    expect(results().textContent).not.toContain('No users match your search.');

    await wrapper.setProps({ loading: false, users: [] });
    expect(results().textContent).toContain('No users match your search.');
    expect(results().textContent).not.toContain('Loading users...');
    expect(listbox()).toBeNull();
  });

  // @test unit: users are listed in the order given until 10 who can be added are shown; people already on the project (authUid in existingUserIds) among them still appear but don't count toward the 10; each row shows the initial of the display name (uppercased, "?" when blank), the display name and the e-mail
  it('lists users in order until 10 who can be added are shown, not counting people already added', async () => {
    // u2 and u5 are already added, so u1-u12 hold 10 who can be added. u13 (already added)
    // and u14 come after the tenth.
    await openDialog({ users: manyUsers(14), existingUserIds: ['u2', 'u5', 'u13'] });

    expect(optionNames()).toEqual(manyUsers(12).map(candidate => candidate.displayName));
    expect(options().filter(candidate => !candidate.disabled)).toHaveLength(10);
  });

  it('lists the first 10 users when none is on the project yet', async () => {
    await openDialog({ users: manyUsers(12) });

    expect(optionNames()).toEqual(manyUsers(10).map(candidate => candidate.displayName));
  });

  it('shows each user\'s initial, display name and e-mail', async () => {
    await openDialog({
      users: [
        user('a', 'ada lovelace', 'ada@example.com'),
        user('z', '  zed', 'zed@example.com'),
        user('b', ' ', 'blank@example.com')
      ]
    });

    expect(options().map(candidate => [
      candidate.querySelector('.project-detail-add-contributor-avatar')?.textContent?.trim(),
      nameOf(candidate),
      candidate.querySelector('.project-detail-add-contributor-user-copy > span')?.textContent?.trim()
    ])).toEqual([
      ['A', 'ada lovelace', 'ada@example.com'],
      ['Z', 'zed', 'zed@example.com'],
      ['?', '', 'blank@example.com']
    ]);
  });

  // @test unit: when more people who can be added match than are shown, the list ends with "Showing 10 of <n>. Search by name or email to find others.", n counting only people who can be added; with 10 or fewer there is no such line
  it('says when more people could be added than are shown', async () => {
    const users = manyUsers(14);
    const wrapper = await openDialog({ users, existingUserIds: ['u2', 'u5', 'u13'] });

    expect(moreLine()?.textContent?.trim()).toBe('Showing 10 of 11. Search by name or email to find others.');
    // It follows the list, inside the live region but not inside the listbox.
    expect(results().contains(moreLine())).toBe(true);
    expect(listbox()!.contains(moreLine())).toBe(false);

    // 13 users, 3 of them already added: exactly 10 can be added, and all are shown.
    await wrapper.setProps({ users: users.slice(0, 13) });
    expect(moreLine()).toBeNull();

    await wrapper.setProps({ users: manyUsers(33), existingUserIds: [] });
    expect(moreLine()?.textContent?.trim()).toBe('Showing 10 of 33. Search by name or email to find others.');

    await wrapper.setProps({ loading: true });
    expect(moreLine()).toBeNull();
  });

  // @test unit: the list is an "Available users" listbox whose users are options; clicking a user marks that option selected (aria-selected="true") and unmarks the previous one
  it('is a listbox of options that marks the clicked user selected', async () => {
    await openDialog();

    expect(options()).toHaveLength(3);
    expect(options().every(candidate => candidate.getAttribute('role') === 'option')).toBe(true);
    expect(options().map(candidate => candidate.getAttribute('aria-selected'))).toEqual(['false', 'false', 'false']);

    await click(option('Ada Lovelace'));
    expect(selectedNames()).toEqual(['Ada Lovelace']);

    await click(option('Cara Cole'));
    expect(options().map(candidate => candidate.getAttribute('aria-selected'))).toEqual(['false', 'false', 'true']);
  });

  // @test unit: people already on the project are disabled options marked "Already added", and clicking one selects nothing
  it('disables people already on the project, so they can\'t be picked', async () => {
    await openDialog({ existingUserIds: ['bob-uid'] });

    expect(option('Bob Baker').disabled).toBe(true);
    expect(option('Bob Baker').textContent).toContain('Already added');
    expect(option('Ada Lovelace').disabled).toBe(false);
    expect(option('Ada Lovelace').textContent).not.toContain('Already added');

    // Fire the click even though the button is disabled: the dialog still ignores it.
    option('Bob Baker').dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();

    expect(selectedNames()).toEqual([]);
    expect(addButton().disabled).toBe(true);
  });

  // @test unit: typing in "Search users" emits update:search with the typed text on every input
  it('emits the search text on every input', async () => {
    const wrapper = await openDialog();

    await type('a');
    await type('ad');
    await type('');

    expect(wrapper.emitted('update:search')).toEqual([['a'], ['ad'], ['']]);
  });

  // @test unit: when the list changes (e.g. after a search) and no longer offers the selected user, the selection clears and "Add Contributor" is disabled again; a selected user who is still offered stays selected
  it('drops a pick the new list no longer offers, and keeps one it still offers', async () => {
    const wrapper = await openDialog();
    await click(option('Ada Lovelace'));
    expect(addButton().disabled).toBe(false);

    await wrapper.setProps({ users: [cara, ada] });
    expect(selectedNames()).toEqual(['Ada Lovelace']);
    expect(addButton().disabled).toBe(false);

    await wrapper.setProps({ users: [bob] });
    expect(selectedNames()).toEqual([]);
    expect(addButton().disabled).toBe(true);

    // Ada coming back doesn't bring the old pick back with her.
    await wrapper.setProps({ users: [ada, bob] });
    expect(selectedNames()).toEqual([]);
    await click(addButton());
    expect(wrapper.emitted('submit')).toBeUndefined();
  });

  it('drops a pick once that person is on the project', async () => {
    const wrapper = await openDialog();
    await click(option('Ada Lovelace'));

    await wrapper.setProps({ existingUserIds: ['ada-uid'] });

    expect(selectedNames()).toEqual([]);
    expect(addButton().disabled).toBe(true);
  });

  // @test unit: the role select offers only Validator and Contributor and starts on Contributor
  it('offers Validator and Contributor, starting on Contributor', async () => {
    await openDialog();
    expect(roleValue()).toBe('Contributor');

    await click(roleToggle());

    expect(roleOptionLabels()).toEqual(['Validator', 'Contributor']);
  });

  // @test unit: "Add Contributor" is disabled until a user is selected; clicking it emits submit { role, userId } with the chosen role and the user's authUid, and the dialog stays open with that user and role still chosen until it is closed (the page closes it once the add is saved)
  it('submits the pick and stays open with it still chosen', async () => {
    const wrapper = await openDialog();
    expect(addButton().textContent?.trim()).toBe('Add Contributor');
    expect(addButton().disabled).toBe(true);

    await click(option('Bob Baker'));
    await pickRole('Validator');
    await click(addButton());

    expect(wrapper.emitted('submit')).toEqual([[{ role: 'validator', userId: 'bob-uid' }]]);
    await settle();
    expect(isOpen()).toBe(true);
    expect(selectedNames()).toEqual(['Bob Baker']);
    expect(roleValue()).toBe('Validator');
    expect(addButton().disabled).toBe(false);
  });

  it('submits the default Contributor role', async () => {
    const wrapper = await openDialog();

    await click(option('Ada Lovelace'));
    await click(addButton());

    expect(wrapper.emitted('submit')).toEqual([[{ role: 'contributor', userId: 'ada-uid' }]]);
  });

  // @test unit: while users are loading (e.g. a new search), "Add Contributor" is disabled and submits nothing, even with a user picked from the previous list; once the list arrives and still offers them, they stay picked and it is enabled again
  it('can\'t add the previous pick while a new list loads', async () => {
    const wrapper = await openDialog();
    await click(option('Ada Lovelace'));
    expect(addButton().disabled).toBe(false);

    await wrapper.setProps({ loading: true });

    expect(results().textContent).toContain('Loading users...');
    expect(addButton().disabled).toBe(true);
    // Fire the click even though the button is disabled: the dialog still submits nothing.
    addButton().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await nextTick();
    expect(wrapper.emitted('submit')).toBeUndefined();

    await wrapper.setProps({ loading: false, users: [ada, cara] });

    expect(selectedNames()).toEqual(['Ada Lovelace']);
    expect(addButton().disabled).toBe(false);
    await click(addButton());
    expect(wrapper.emitted('submit')).toEqual([[{ role: 'contributor', userId: 'ada-uid' }]]);
  });

  // @test unit: while saving, Cancel, "Add Contributor" and the header close button are disabled, the Add button shows a spinner instead of its label, and neither Escape nor a click outside closes the dialog (as other project dialogs do while busy); hide() still closes it, as the page does once the add is saved
  it('disables Cancel, Add and the close button, with a spinner on Add, while saving', async () => {
    const wrapper = await openDialog();
    await click(option('Ada Lovelace'));
    await click(addButton());
    expect(closeButton().disabled).toBe(false);

    await wrapper.setProps({ saving: true });

    expect(cancelButton().disabled).toBe(true);
    expect(addButton().disabled).toBe(true);
    expect(closeButton().disabled).toBe(true);
    expect(addButton().querySelector('[role="status"].spinner-border')).not.toBeNull();
    expect(addButton().textContent).not.toContain('Add Contributor');

    await wrapper.setProps({ saving: false });

    expect(cancelButton().disabled).toBe(false);
    expect(addButton().disabled).toBe(false);
    expect(closeButton().disabled).toBe(false);
    expect(addButton().textContent?.trim()).toBe('Add Contributor');
  });

  it('stays open on Escape or a click outside while saving, and hide() still closes it', async () => {
    const wrapper = await openDialog();
    await click(option('Ada Lovelace'));
    await pickRole('Validator');
    await click(addButton());
    await wrapper.setProps({ saving: true });

    pressEscape();
    clickOutside();
    // Fire the click even though the button is disabled: it still doesn't close the dialog.
    closeButton().dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await settle();

    expect(isOpen()).toBe(true);
    expect(selectedNames()).toEqual(['Ada Lovelace']);
    expect(roleValue()).toBe('Validator');
    expect(wrapper.emitted('closed')).toBeUndefined();

    wrapper.vm.hide();
    await vi.waitFor(() => expect(isOpen()).toBe(false));
    expect(wrapper.emitted('closed')).toEqual([[]]);
  });

  // @test unit: however the dialog closes (Cancel, the header close button, Escape, a click outside or hide()), it emits closed once, as it starts to close, then clears the search text and the selected user and resets the role to Contributor; clearing the search this way emits no update:search, so closing starts no search
  it.each<[string, (wrapper: DialogWrapper) => void]>([
    ['Cancel', () => cancelButton().click()],
    ['the header close button', () => closeButton().click()],
    ['Escape', pressEscape],
    ['a click outside', clickOutside],
    ['hide()', wrapper => wrapper.vm.hide()]
  ])('says it closed, and resets the search, pick and role, when closed by %s', async (_, close) => {
    const wrapper = await openDialog();
    await type('ad');
    await click(option('Ada Lovelace'));
    await pickRole('Validator');

    close(wrapper);

    // At once, before its closing transition has run.
    expect(wrapper.emitted('closed')).toEqual([[]]);
    await vi.waitFor(() => expect(isOpen()).toBe(false));
    await settle();
    expect(wrapper.emitted('closed')).toEqual([[]]);
    // Only the search typed: none for the search box being cleared.
    expect(wrapper.emitted('update:search')).toEqual([['ad']]);

    await show(wrapper);
    expect(searchInput().value).toBe('');
    expect(selectedNames()).toEqual([]);
    expect(roleValue()).toBe('Contributor');
    expect(addButton().disabled).toBe(true);
  });

  // @test unit: Escape in the open role list closes only the list; the dialog stays open with the selected user and role kept
  it('closes only the open role list on Escape', async () => {
    const wrapper = await openDialog();
    await click(option('Ada Lovelace'));
    await pickRole('Validator');
    await click(roleToggle());
    expect(roleToggle().getAttribute('aria-expanded')).toBe('true');

    roleToggle().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await settle();

    expect(roleToggle().getAttribute('aria-expanded')).toBe('false');
    expect(isOpen()).toBe(true);
    expect(selectedNames()).toEqual(['Ada Lovelace']);
    expect(roleValue()).toBe('Validator');
    expect(wrapper.emitted('update:search')).toBeUndefined();
    expect(wrapper.emitted('closed')).toBeUndefined();
  });
});
