// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import ContributorsTab from '~/components/workspace-project-details/ContributorsTab.vue';

import type { ProjectWizardWorkspaceUser } from '~/types/project-wizard';
import type { WorkspaceProjectContributor, WorkspaceProjectContributorRole } from '~/types/projects';

vi.mock('~/services/index', () => ({}));

const JAN = new Date('2026-01-15T12:00:00Z');

function person(
  id: string,
  name: string,
  role: WorkspaceProjectContributorRole = 'contributor',
  updatedAt: Date = JAN
): WorkspaceProjectContributor {
  return { id, name, role, updatedAt };
}

// The API always sends updated_at; the list still copes without one.
function undated(id: string, name: string): WorkspaceProjectContributor {
  return { ...person(id, name), updatedAt: undefined as unknown as Date };
}

const lead = person('lead-uid', 'Lena Lead', 'lead');
const vic = person('vic-uid', 'Vic Validator', 'validator');
const cara = person('cara-uid', 'Cara Contributor', 'contributor');
const team = [lead, vic, cara];

// Distinct, decreasing update times keep the listed order the same as the array's.
function manyPeople(count: number) {
  return Array.from({ length: count }, (_, index) =>
    person(`p${index + 1}`, `Person ${index + 1}`, 'contributor', new Date(Date.UTC(2026, 0, 1, 0, 0, count - index)))
  );
}

function availableUser(authUid: string, displayName: string): ProjectWizardWorkspaceUser {
  return { authUid, displayName, email: `${authUid}@example.com`, role: 'contributor' };
}

interface TabProps {
  canManage: boolean;
  addingContributor: boolean;
  availableUsers: ProjectWizardWorkspaceUser[];
  availableUsersLoading: boolean;
  contributors: WorkspaceProjectContributor[];
  loadFailed: boolean;
  updatingContributorIds: string[];
}

const mounted: { unmount(): void }[] = [];

beforeAll(() => {
  // The Add Contributor dialog renders into the app's #teleports element.
  if (!document.querySelector('#teleports')) {
    const target = document.createElement('div');
    target.id = 'teleports';
    document.body.appendChild(target);
  }
});

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
});

async function mountTab(props: Partial<TabProps> = {}) {
  const wrapper = await mountSuspended(ContributorsTab, {
    props: {
      canManage: true,
      addingContributor: false,
      availableUsers: [],
      availableUsersLoading: false,
      contributors: team,
      ...props
    },
    attachTo: document.body,
    // Real transitions, so the dialog reports when it has finished closing.
    global: { stubs: { transition: false } }
  });
  mounted.push(wrapper);
  return wrapper;
}

type TabWrapper = Awaited<ReturnType<typeof mountTab>>;

function card() {
  return document.querySelector<HTMLElement>('.project-detail-contributors-card')!;
}

function heading() {
  return card().querySelector('h2')?.textContent?.trim();
}

function rows() {
  return [...card().querySelectorAll<HTMLElement>('.project-detail-contributors-item')];
}

function rowNames() {
  return rows().map(row => row.querySelector('h3')?.textContent?.trim());
}

function row(name: string) {
  return rows().find(candidate => candidate.querySelector('h3')?.textContent?.trim() === name)!;
}

function footerText() {
  return card().querySelector('.project-detail-contributors-footer-copy p')?.textContent?.trim();
}

function listText() {
  return card().querySelector('.project-detail-contributors-list-wrap')?.textContent?.trim();
}

function roleSelect(contributor: WorkspaceProjectContributor) {
  return card().querySelector<HTMLButtonElement>(`#project-detail-contributor-role-${contributor.id}`);
}

function selectValue(toggle: HTMLElement) {
  return toggle.querySelector('.tdei-select-value')?.textContent?.trim();
}

function removeButton(name: string) {
  return card().querySelector<HTMLButtonElement>(`button[aria-label="Remove ${name}"]`);
}

function addContributorButton() {
  return card().querySelector<HTMLButtonElement>('.project-detail-contributors-add');
}

function pageButtons() {
  return [...card().querySelectorAll<HTMLButtonElement>('.project-detail-contributors-pagination button')]
    .filter(button => !button.getAttribute('aria-label'));
}

function paginationText() {
  return [...card().querySelectorAll('.project-detail-contributors-pagination > button, .project-detail-contributors-pagination-ellipsis')]
    .filter(node => !node.getAttribute('aria-label'))
    .map(node => node.textContent?.trim())
    .join(' ');
}

function previousButton() {
  return card().querySelector<HTMLButtonElement>('button[aria-label="Previous page"]')!;
}

function nextButton() {
  return card().querySelector<HTMLButtonElement>('button[aria-label="Next page"]')!;
}

async function click(element: HTMLElement) {
  element.click();
  await nextTick();
}

function optionsOf(toggle: HTMLElement) {
  return [...toggle.closest('.tdei-select')!.querySelectorAll<HTMLButtonElement>('[role="option"]')];
}

async function pick(toggle: HTMLElement, label: string) {
  await click(toggle);
  await click(optionsOf(toggle).find(option => option.textContent?.trim() === label)!);
}

async function search(wrapper: TabWrapper, text: string) {
  await wrapper.find('#project-detail-contributors-search').setValue(text);
}

async function filterByRole(label: string) {
  await pick(card().querySelector<HTMLElement>('#project-detail-contributors-role')!, label);
}

async function setRowsPerPage(label: string) {
  await pick(card().querySelector<HTMLElement>('#project-detail-contributors-page-size')!, label);
}

async function goToPage(page: number) {
  await click(pageButtons().find(button => button.textContent?.trim() === String(page))!);
}

function dialog() {
  return document.querySelector<HTMLElement>('.modal')!;
}

function isDialogOpen() {
  return document.querySelector('.modal')?.classList.contains('show') ?? false;
}

function dialogOptions() {
  return [...dialog().querySelectorAll<HTMLButtonElement>('[role="listbox"][aria-label="Available users"] [role="option"]')];
}

function dialogAddButton() {
  return dialog().querySelectorAll<HTMLButtonElement>('.project-detail-add-contributor-actions button')[1]!;
}

async function openAddContributor() {
  await click(addContributorButton()!);
  await vi.waitFor(() => expect(isDialogOpen()).toBe(true));
}

describe('ContributorsTab', () => {
  // @test unit: the heading counts every contributor, whatever the search or Role filter ("Contributors (3)"); each row shows an avatar initial (first letter of the trimmed name, uppercased, "?" when blank), the name and "<Role> access" ("Lead access", "Validator access", "Contributor access")
  it('counts every contributor in the heading, whatever the filters', async () => {
    const wrapper = await mountTab();
    expect(heading()).toBe('Contributors (3)');

    await search(wrapper, 'vic');
    expect(rowNames()).toEqual(['Vic Validator']);
    expect(heading()).toBe('Contributors (3)');

    await search(wrapper, '');
    await filterByRole('Lead');
    expect(rowNames()).toEqual(['Lena Lead']);
    expect(heading()).toBe('Contributors (3)');
  });

  it('shows each contributor\'s initial, name and role access', async () => {
    await mountTab({
      contributors: [
        person('a', 'lena lead', 'lead', new Date('2026-04-01T00:00:00Z')),
        person('b', '  vic', 'validator', new Date('2026-03-01T00:00:00Z')),
        person('c', ' ', 'contributor', new Date('2026-02-01T00:00:00Z'))
      ]
    });

    expect(rows().map(candidate => [
      candidate.querySelector('.project-detail-contributors-avatar')?.textContent?.trim(),
      candidate.querySelector('h3')?.textContent?.trim(),
      candidate.querySelector('.project-detail-contributors-person p')?.textContent?.trim()
    ])).toEqual([
      ['L', 'lena lead', 'Lead access'],
      ['V', 'vic', 'Validator access'],
      ['?', '', 'Contributor access']
    ]);
  });

  // @test unit: rows are sorted by updatedAt, newest first, with missing or invalid dates last; ties are ordered by name A→Z
  it('lists the most recently updated first, undated last, and ties by name', async () => {
    await mountTab({
      contributors: [
        person('1', 'Zed', 'contributor', new Date('2026-01-01T00:00:00Z')),
        undated('2', 'Bea'),
        person('3', 'Amy', 'contributor', new Date('2026-03-01T00:00:00Z')),
        person('4', 'Al', 'contributor', new Date('not a date')),
        person('5', 'Cy', 'contributor', new Date('2026-01-01T00:00:00Z'))
      ]
    });

    expect(rowNames()).toEqual(['Amy', 'Cy', 'Zed', 'Al', 'Bea']);
  });

  // @test unit: the search box (trimmed, case-insensitive) keeps contributors whose name or role contains the text, not ones that match only on their hidden user id; the Role filter (All Roles, Lead, Validator, Contributor) keeps one role and combines with the search
  it('searches the names and roles shown, never the hidden user id', async () => {
    // Neither these names nor their roles contain "ad" (a lead's would: "lead").
    const idOnly = person('ad000000-0000-4000-8000-000000000001', 'Zed Example', 'contributor');
    const adam = person('u-adam', 'Adam Ant', 'validator', new Date('2026-02-01T00:00:00Z'));
    const wrapper = await mountTab({ contributors: [vic, idOnly, adam] });

    await search(wrapper, 'ad');
    expect(rowNames()).toEqual(['Adam Ant']);

    await search(wrapper, '  ADAM  ');
    expect(rowNames()).toEqual(['Adam Ant']);

    await search(wrapper, 'valid');
    expect(rowNames()).toEqual(['Adam Ant', 'Vic Validator']);

    await search(wrapper, 'contrib');
    expect(rowNames()).toEqual(['Zed Example']);
  });

  it('filters by one role, together with the search', async () => {
    const vera = person('vera-uid', 'Vera Validator', 'validator', new Date('2026-02-01T00:00:00Z'));
    const wrapper = await mountTab({ contributors: [...team, vera] });
    const filter = card().querySelector<HTMLElement>('#project-detail-contributors-role')!;
    expect(selectValue(filter)).toBe('All Roles');

    await click(filter);
    expect(optionsOf(filter).map(option => option.textContent?.trim())).toEqual(['All Roles', 'Lead', 'Validator', 'Contributor']);
    await click(filter);

    await filterByRole('Validator');
    expect(rowNames()).toEqual(['Vera Validator', 'Vic Validator']);

    await search(wrapper, 'vic');
    expect(rowNames()).toEqual(['Vic Validator']);

    await filterByRole('Contributor');
    expect(rowNames()).toEqual([]);

    await filterByRole('All Roles');
    expect(rowNames()).toEqual(['Vic Validator']);
  });

  // @test unit: when nothing matches, the list shows "No contributors match these filters." and the footer "Showing 0 contributors"
  it('says when nothing matches', async () => {
    const wrapper = await mountTab();

    await search(wrapper, 'nobody');

    expect(rows()).toHaveLength(0);
    expect(listText()).toBe('No contributors match these filters.');
    expect(footerText()).toBe('Showing 0 contributors');
  });

  // @test unit: the lead's row shows a read-only "Lead" label with no role select and no Remove button; every other row has a role select whose name starts "Change role for <name>", offering only Validator and Contributor
  it('makes the lead read-only and offers the others Validator or Contributor', async () => {
    await mountTab();

    expect(row('Lena Lead').querySelector('.project-detail-contributors-role-readonly')?.textContent?.trim()).toBe('Lead');
    expect(row('Lena Lead').querySelector('.tdei-select')).toBeNull();
    expect(removeButton('Lena Lead')).toBeNull();

    for (const contributor of [vic, cara]) {
      const toggle = roleSelect(contributor)!;
      expect(toggle.getAttribute('aria-label')).toMatch(new RegExp(`^Change role for ${contributor.name}`));
      expect(row(contributor.name).querySelector('.project-detail-contributors-role-readonly')).toBeNull();
      expect(removeButton(contributor.name)).not.toBeNull();

      await click(toggle);
      expect(optionsOf(toggle).map(option => option.textContent?.trim())).toEqual(['Validator', 'Contributor']);
      await click(toggle);
    }
    expect(selectValue(roleSelect(vic)!)).toBe('Validator');
    expect(selectValue(roleSelect(cara)!)).toBe('Contributor');
  });

  // @test unit: picking a different role emits update-role { contributorId, role } and the select shows it at once; switching back to the row's saved role before the page updates the list emits nothing more
  it('emits a role change and shows it at once', async () => {
    const wrapper = await mountTab();

    await pick(roleSelect(cara)!, 'Validator');

    expect(wrapper.emitted('update-role')).toEqual([[{ contributorId: 'cara-uid', role: 'validator' }]]);
    expect(selectValue(roleSelect(cara)!)).toBe('Validator');

    // Back to her saved role before the page has updated the list: nothing to save.
    await pick(roleSelect(cara)!, 'Contributor');

    expect(wrapper.emitted('update-role')).toHaveLength(1);
    expect(selectValue(roleSelect(cara)!)).toBe('Contributor');
  });

  // @test unit: when the contributors prop changes, each role select shows that prop's role again (e.g. the page puts the old role back after a failed save)
  it('shows the roles from a new contributors list', async () => {
    const wrapper = await mountTab();
    await pick(roleSelect(cara)!, 'Validator');
    expect(selectValue(roleSelect(cara)!)).toBe('Validator');

    await wrapper.setProps({ contributors: [lead, vic, { ...cara }] });

    expect(selectValue(roleSelect(cara)!)).toBe('Contributor');
  });

  // @test unit: Remove ("Remove <name>") emits remove-contributor with that contributor; while updatingContributorIds lists a row's id, that row's role select and Remove are disabled and other rows stay enabled; several rows can be busy at once, each until its id leaves the list
  it('emits Remove with the contributor, and disables the row being updated', async () => {
    const wrapper = await mountTab();

    await click(removeButton('Vic Validator')!);
    expect(wrapper.emitted('remove-contributor')).toEqual([[vic]]);

    await wrapper.setProps({ updatingContributorIds: ['vic-uid'] });

    expect(roleSelect(vic)!.disabled).toBe(true);
    expect(removeButton('Vic Validator')!.disabled).toBe(true);
    expect(roleSelect(cara)!.disabled).toBe(false);
    expect(removeButton('Cara Contributor')!.disabled).toBe(false);
  });

  it('keeps each of several rows being updated disabled until its own id leaves the list', async () => {
    const dee = person('dee-uid', 'Dee Contributor');
    const wrapper = await mountTab({ contributors: [...team, dee], updatingContributorIds: ['vic-uid', 'cara-uid'] });

    expect(roleSelect(vic)!.disabled).toBe(true);
    expect(removeButton('Vic Validator')!.disabled).toBe(true);
    expect(roleSelect(cara)!.disabled).toBe(true);
    expect(removeButton('Cara Contributor')!.disabled).toBe(true);
    expect(roleSelect(dee)!.disabled).toBe(false);
    expect(removeButton('Dee Contributor')!.disabled).toBe(false);

    await wrapper.setProps({ updatingContributorIds: ['cara-uid'] });

    expect(roleSelect(vic)!.disabled).toBe(false);
    expect(removeButton('Vic Validator')!.disabled).toBe(false);
    expect(roleSelect(cara)!.disabled).toBe(true);
    expect(removeButton('Cara Contributor')!.disabled).toBe(true);

    await wrapper.setProps({ updatingContributorIds: [] });

    expect(roleSelect(cara)!.disabled).toBe(false);
    expect(removeButton('Cara Contributor')!.disabled).toBe(false);
  });

  // @test unit: without canManage there is no Add Contributor button and no Remove buttons, and every role select is disabled
  it('offers no changes without canManage', async () => {
    await mountTab({ canManage: false });

    expect(addContributorButton()).toBeNull();
    expect(card().querySelectorAll('.project-detail-contributors-delete')).toHaveLength(0);
    expect(roleSelect(vic)!.disabled).toBe(true);
    expect(roleSelect(cara)!.disabled).toBe(true);
  });

  // @test unit: 10 rows per page by default; Rows per page offers 10, 20 or 50 and shows that many; the footer reads "<first>-<last> of <total>" (23 contributors: page 2 → "11-20 of 23", page 3 → "21-23 of 23"); changing the search, Role filter or rows per page returns to page 1
  it('shows 10 rows per page, with the range in the footer', async () => {
    await mountTab({ contributors: manyPeople(23) });

    expect(rows()).toHaveLength(10);
    expect(rowNames()[0]).toBe('Person 1');
    expect(footerText()).toBe('1-10 of 23');

    await goToPage(2);
    expect(rowNames()[0]).toBe('Person 11');
    expect(footerText()).toBe('11-20 of 23');

    await goToPage(3);
    expect(rowNames()).toEqual(['Person 21', 'Person 22', 'Person 23']);
    expect(footerText()).toBe('21-23 of 23');
  });

  it('shows as many rows as Rows per page says', async () => {
    await mountTab({ contributors: manyPeople(60) });
    const pageSize = card().querySelector<HTMLElement>('#project-detail-contributors-page-size')!;
    expect(selectValue(pageSize)).toBe('10');

    await click(pageSize);
    expect(optionsOf(pageSize).map(option => option.textContent?.trim())).toEqual(['10', '20', '50']);
    await click(pageSize);

    await setRowsPerPage('20');
    expect(rows()).toHaveLength(20);
    expect(footerText()).toBe('1-20 of 60');

    await setRowsPerPage('50');
    expect(rows()).toHaveLength(50);
    expect(footerText()).toBe('1-50 of 60');
  });

  it.each<[string, (wrapper: TabWrapper) => Promise<void>]>([
    ['the search', wrapper => search(wrapper, 'Person')],
    ['the Role filter', () => filterByRole('Contributor')],
    ['the rows per page', () => setRowsPerPage('20')]
  ])('goes back to page 1 when %s changes', async (_, change) => {
    const wrapper = await mountTab({ contributors: manyPeople(45) });
    await goToPage(3);
    expect(footerText()).toBe('21-30 of 45');

    await change(wrapper);

    expect(rowNames()[0]).toBe('Person 1');
    expect(footerText()).toMatch(/^1-/);
  });

  // @test unit: Previous is disabled on page 1 and Next on the last page; Next and Previous move one page and page buttons go to their page, with the current one marked aria-current="page"; past 7 pages the buttons collapse with an ellipsis (80 contributors, page 1 → 1 2 3 4 5 6 ... 8)
  it('moves between pages with Next, Previous and the page buttons', async () => {
    await mountTab({ contributors: manyPeople(23) });

    expect(previousButton().disabled).toBe(true);
    expect(nextButton().disabled).toBe(false);
    expect(pageButtons().map(button => button.getAttribute('aria-current'))).toEqual(['page', null, null]);

    await click(nextButton());
    expect(footerText()).toBe('11-20 of 23');
    expect(previousButton().disabled).toBe(false);
    expect(pageButtons().map(button => button.getAttribute('aria-current'))).toEqual([null, 'page', null]);

    await click(nextButton());
    expect(footerText()).toBe('21-23 of 23');
    expect(nextButton().disabled).toBe(true);

    await click(previousButton());
    expect(footerText()).toBe('11-20 of 23');

    await goToPage(1);
    expect(footerText()).toBe('1-10 of 23');
    expect(previousButton().disabled).toBe(true);
  });

  it('collapses the page buttons past 7 pages', async () => {
    await mountTab({ contributors: manyPeople(80) });

    expect(paginationText()).toBe('1 2 3 4 5 6 ... 8');
  });

  // @test unit: when the list shrinks so the current page no longer exists (e.g. the only row on the last page is removed), the new last page shows
  it('shows the new last page when the current one goes away', async () => {
    const people = manyPeople(21);
    const wrapper = await mountTab({ contributors: people });
    await goToPage(3);
    expect(rowNames()).toEqual(['Person 21']);

    await wrapper.setProps({ contributors: people.slice(0, 20) });

    expect(footerText()).toBe('11-20 of 20');
    expect(rowNames()[0]).toBe('Person 11');
    expect(nextButton().disabled).toBe(true);
  });

  // @test unit: Add Contributor (disabled while addingContributor) emits open-add-contributor and opens the Add Contributor dialog; closeAddContributorDialog() closes it; however the dialog closes, it emits close-add-contributor once, and no search-available-users
  it('opens the Add Contributor dialog, and closes it when asked', async () => {
    const wrapper = await mountTab();
    expect(isDialogOpen()).toBe(false);

    await openAddContributor();
    expect(wrapper.emitted('open-add-contributor')).toEqual([[]]);
    expect(dialog().querySelector('.modal-title')?.textContent?.trim()).toBe('Add Contributor');
    expect(wrapper.emitted('close-add-contributor')).toBeUndefined();

    wrapper.vm.closeAddContributorDialog();
    await vi.waitFor(() => expect(isDialogOpen()).toBe(false));
    expect(wrapper.emitted('close-add-contributor')).toEqual([[]]);
    expect(wrapper.emitted('search-available-users')).toBeUndefined();
  });

  it('says when the dialog closes, without a search, however it was closed', async () => {
    const wrapper = await mountTab({ availableUsers: [availableUser('new-uid', 'Nia New')] });
    await openAddContributor();
    const input = dialog().querySelector<HTMLInputElement>('#project-detail-add-contributor-search')!;
    input.value = 'nia';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();

    // The dialog's own Cancel.
    await click(dialog().querySelectorAll<HTMLButtonElement>('.project-detail-add-contributor-actions button')[0]!);
    await vi.waitFor(() => expect(isDialogOpen()).toBe(false));

    expect(wrapper.emitted('close-add-contributor')).toEqual([[]]);
    // Only the search typed: clearing the box on close starts none.
    expect(wrapper.emitted('search-available-users')).toEqual([['nia']]);
  });

  it('disables Add Contributor while an add is saving', async () => {
    await mountTab({ addingContributor: true });

    expect(addContributorButton()!.disabled).toBe(true);
  });

  // @test unit: the dialog lists availableUsers with current contributors marked "Already added" and shows "Loading users..." while availableUsersLoading; adding a user there emits add-contributor { role, userId } and leaves the dialog open, its Add button a spinner while addingContributor; typing in its search emits search-available-users with the text
  it('lists the available users, marking people already on the project', async () => {
    const wrapper = await mountTab({
      availableUsers: [availableUser('vic-uid', 'Vic Validator'), availableUser('new-uid', 'Nia New')],
      availableUsersLoading: true
    });
    await openAddContributor();
    expect(dialog().textContent).toContain('Loading users...');

    await wrapper.setProps({ availableUsersLoading: false });

    expect(dialogOptions().map(option => [
      option.querySelector('strong')?.textContent?.trim(),
      option.disabled,
      option.textContent?.includes('Already added')
    ])).toEqual([
      ['Vic Validator', true, true],
      ['Nia New', false, false]
    ]);
  });

  it('emits the add and the dialog\'s searches, and stays open while the add saves', async () => {
    const wrapper = await mountTab({ availableUsers: [availableUser('new-uid', 'Nia New')] });
    await openAddContributor();

    const input = dialog().querySelector<HTMLInputElement>('#project-detail-add-contributor-search')!;
    input.value = 'nia';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await nextTick();
    expect(wrapper.emitted('search-available-users')).toEqual([['nia']]);

    await click(dialogOptions()[0]!);
    await click(dialogAddButton());
    expect(wrapper.emitted('add-contributor')).toEqual([[{ role: 'contributor', userId: 'new-uid' }]]);

    await wrapper.setProps({ addingContributor: true });
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(isDialogOpen()).toBe(true);
    expect(dialogAddButton().disabled).toBe(true);
    expect(dialogAddButton().querySelector('.spinner-border')).not.toBeNull();
  });

  // @test unit: with loadFailed, it says "Contributors couldn't be loaded. Refresh the page to try again." where the list would be, with no count in the heading and no search, Role filter, paging or Add Contributor button
  it('says the contributors couldn\'t be loaded, and offers nothing to act on', async () => {
    await mountTab({ contributors: [], loadFailed: true });

    expect(heading()).toBe('Contributors');
    expect(card().querySelector('[role="alert"]')?.textContent?.trim())
      .toBe('Contributors couldn\'t be loaded. Refresh the page to try again.');
    expect(listText()).not.toContain('No contributors match these filters.');
    expect(addContributorButton()).toBeNull();
    expect(card().querySelector('#project-detail-contributors-search')).toBeNull();
    expect(card().querySelector('#project-detail-contributors-role')).toBeNull();
    expect(card().querySelector('.project-detail-contributors-footer')).toBeNull();
  });

  it('shows the list again once it has loaded', async () => {
    const wrapper = await mountTab({ contributors: [], loadFailed: true });

    await wrapper.setProps({ contributors: team, loadFailed: false });

    expect(heading()).toBe('Contributors (3)');
    expect(rowNames()).toEqual(['Cara Contributor', 'Lena Lead', 'Vic Validator']);
    expect(card().querySelector('[role="alert"]')).toBeNull();
    expect(addContributorButton()).not.toBeNull();
  });
});
