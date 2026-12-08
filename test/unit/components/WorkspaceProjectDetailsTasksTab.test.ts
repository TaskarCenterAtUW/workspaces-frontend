// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import TasksTab from '~/components/workspace-project-details/TasksTab.vue';

import type { WorkspaceProjectTaskListItem } from '~/types/projects';

vi.mock('~/services/index', () => ({}));

type Wrapper = Awaited<ReturnType<typeof mountSuspended<typeof TasksTab>>>;

const ME = 'me';
const mounted: Wrapper[] = [];

function makeTask(n: number, overrides: Partial<WorkspaceProjectTaskListItem> = {}): WorkspaceProjectTaskListItem {
  return {
    id: String(4320 + n),
    label: `Task #${n}`,
    taskNumber: n,
    status: 'ready_for_mapping',
    apiStatus: 'to_map',
    lock: null,
    locked: false,
    mapperName: 'Unassigned',
    lastMapperId: null,
    updatedAt: 'Nov 30, 2026',
    // Later task numbers were updated later, unless a test says otherwise.
    updatedAtIso: new Date(Date.UTC(2026, 10, 30, 8) + n * 60_000).toISOString(),
    ...overrides
  };
}

function makeTasks(count: number) {
  return Array.from({ length: count }, (_, index) => makeTask(index + 1));
}

function lockedBy(userId: string, userName: string): Partial<WorkspaceProjectTaskListItem> {
  return {
    lock: {
      user_id: userId,
      user_name: userName,
      locked_at: '2026-12-01T10:00:00Z',
      expires_at: '2026-12-01T12:00:00Z'
    },
    locked: true
  } as Partial<WorkspaceProjectTaskListItem>;
}

async function mountTab(props: Record<string, unknown> = {}) {
  const wrapper = await mountSuspended(TasksTab, {
    props: { currentUserId: ME, tasks: makeTasks(3), ...props },
    attachTo: document.body
  });

  mounted.push(wrapper);

  return wrapper;
}

function rows(wrapper: Wrapper) {
  return wrapper.findAll('li.project-detail-task-item');
}

function rowLabels(wrapper: Wrapper) {
  return rows(wrapper).map(row => row.find('.project-detail-task-select').text());
}

function rowFor(wrapper: Wrapper, label: string) {
  const row = rows(wrapper).find(item => item.find('.project-detail-task-select').text() === label);

  expect(row, `row ${label}`).toBeDefined();

  return row!;
}

function cellValues(wrapper: Wrapper, label: string) {
  return rowFor(wrapper, label)
    .findAll('.project-detail-task-cell')
    .map(cell => cell.text().replace(/^(Task ID|Status|Locked By|Last Updated)\s*/, '').replace(/\s+/g, ' ').trim());
}

function footer(wrapper: Wrapper) {
  return wrapper.find('footer p').text();
}

function selects(wrapper: Wrapper) {
  const [status, sort] = wrapper.findAllComponents({ name: 'AppSelect' });

  return { status: status!, sort: sort! };
}

function pager(wrapper: Wrapper) {
  return wrapper.find('nav[aria-label="Tasks pagination"]');
}

function pagerItems(wrapper: Wrapper) {
  return pager(wrapper)
    .findAll('button:not([aria-label]), .project-detail-task-pagination-ellipsis')
    .map(item => item.text())
    .join(' ');
}

function pageButton(wrapper: Wrapper, page: number) {
  const button = pager(wrapper).findAll('button').find(item => item.text() === String(page));

  expect(button, `page ${page} button`).toBeDefined();

  return button!;
}

function previousButton(wrapper: Wrapper) {
  return pager(wrapper).find('button[aria-label="Previous page"]');
}

function nextButton(wrapper: Wrapper) {
  return pager(wrapper).find('button[aria-label="Next page"]');
}

function currentPageButton(wrapper: Wrapper) {
  return pager(wrapper).find('[aria-current="page"]');
}

async function search(wrapper: Wrapper, text: string) {
  await wrapper.find('#project-detail-task-search').setValue(text);
}

async function pick(select: ReturnType<typeof selects>['status'], value: string) {
  select.vm.$emit('update:modelValue', value);
  await nextTick();
}

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
});

describe('TasksTab rows', () => {
  it('lists each task under Task ID, Status, Locked By and Last Updated headings', async () => {
    const wrapper = await mountTab({
      tasks: [
        makeTask(1, { updatedAt: 'Nov 28, 2026' }),
        makeTask(2, { ...lockedBy('other', 'Avery'), updatedAt: 'Nov 29, 2026' })
      ]
    });

    expect(wrapper.findAll('.project-detail-task-list-header span').map(span => span.text()))
      .toEqual(['Task ID', 'Status', 'Locked By', 'Last Updated']);
    expect(rows(wrapper)).toHaveLength(2);
    expect(cellValues(wrapper, 'Task #1')).toEqual(['Task #1', 'Ready for mapping', 'Not locked', 'Nov 28, 2026']);
    expect(cellValues(wrapper, 'Task #2')).toEqual(['Task #2', 'Mapping', 'Avery', 'Nov 29, 2026']);
  });

  it('emits select-task with the task\'s id when its "Task #N" button is clicked', async () => {
    const wrapper = await mountTab();

    await rowFor(wrapper, 'Task #2').find('.project-detail-task-select').trigger('click');

    expect(wrapper.emitted('select-task')).toEqual([['4322']]);
  });

  it('highlights the row whose id equals selectedTaskId', async () => {
    const wrapper = await mountTab({ selectedTaskId: '4323' });

    expect(rowFor(wrapper, 'Task #3').classes()).toContain('project-detail-task-item-selected');
    expect(rowFor(wrapper, 'Task #1').classes()).not.toContain('project-detail-task-item-selected');
    expect(wrapper.findAll('.project-detail-task-item-selected')).toHaveLength(1);
  });

  it('labels each status, with "Mapping" or "Validating" for a locked task being worked on, and its color swatch', async () => {
    const locked = lockedBy('other', 'Avery');
    const wrapper = await mountTab({
      tasks: [
        makeTask(1, { status: 'ready_for_mapping' }),
        makeTask(2, { status: 'ready_for_validation' }),
        makeTask(3, { status: 'needs_more_mapping' }),
        makeTask(4, { status: 'completed' }),
        makeTask(5, { status: 'ready_for_mapping', ...locked }),
        makeTask(6, { status: 'ready_for_validation', ...locked })
      ],
      viewerProjectRole: 'contributor'
    });
    const tasks = [
      [1, 'Ready for mapping', 'ready_for_mapping'],
      [2, 'Ready for validation', 'ready_for_validation'],
      [3, 'More mapping required', 'needs_more_mapping'],
      [4, 'Completed', 'completed'],
      [5, 'Mapping', 'ready_for_mapping'],
      [6, 'Validating', 'ready_for_validation']
    ] as const;

    for (const [n, label, status] of tasks) {
      const statusCell = rowFor(wrapper, `Task #${n}`).find('.project-detail-task-status');

      expect(statusCell.text(), `Task #${n}`).toBe(label);
      expect(statusCell.find(`.project-detail-task-status-swatch.project-detail-task-status-${status}`).exists())
        .toBe(true);
    }
  });

  it('keeps the label of a locked task that needs more mapping or is completed', async () => {
    const locked = lockedBy('other', 'Avery');
    const wrapper = await mountTab({
      tasks: [
        makeTask(1, { status: 'needs_more_mapping', ...locked }),
        makeTask(2, { status: 'completed', ...locked })
      ]
    });

    expect(rowFor(wrapper, 'Task #1').find('.project-detail-task-status').text()).toBe('More mapping required');
    expect(rowFor(wrapper, 'Task #2').find('.project-detail-task-status').text()).toBe('Completed');
  });
});

describe('TasksTab lock controls', () => {
  function lockTasks() {
    return [
      makeTask(1),
      makeTask(2, lockedBy(ME, 'Tester')),
      makeTask(3, lockedBy('other', 'Avery'))
    ];
  }

  it('shows a lock control only on locked rows', async () => {
    const wrapper = await mountTab({ tasks: lockTasks() });

    expect(rowFor(wrapper, 'Task #1').find('.project-detail-task-lock-control').exists()).toBe(false);
    expect(rowFor(wrapper, 'Task #2').find('.project-detail-task-lock-control').exists()).toBe(true);
    expect(rowFor(wrapper, 'Task #3').find('.project-detail-task-lock-control').exists()).toBe(true);
  });

  it('offers an "Unlock task" menu named "Locked by you" on the user\'s own lock', async () => {
    const wrapper = await mountTab({ tasks: lockTasks() });
    const button = rowFor(wrapper, 'Task #2').find('.project-detail-task-lock-button');

    expect(button.attributes('aria-label')).toBe('Locked by you');

    await button.trigger('click');

    expect(rowFor(wrapper, 'Task #2').find('[role="menuitem"]').text()).toBe('Unlock task');
  });

  it('shows a passive indicator titled for the holder on someone else\'s lock', async () => {
    const wrapper = await mountTab({ tasks: lockTasks() });
    const row = rowFor(wrapper, 'Task #3');

    expect(row.find('.project-detail-task-lock-button').exists()).toBe(false);
    expect(row.find('.project-detail-task-lock-indicator').attributes('title')).toBe('Locked by Avery');
  });

  it('offers an "Unlock task" menu named for the holder on everyone\'s locks with canUnlockAnyLock', async () => {
    const wrapper = await mountTab({ canUnlockAnyLock: true, tasks: lockTasks() });
    const theirs = rowFor(wrapper, 'Task #3').find('.project-detail-task-lock-button');

    expect(rowFor(wrapper, 'Task #2').find('.project-detail-task-lock-button').attributes('aria-label'))
      .toBe('Locked by you');
    expect(theirs.attributes('aria-label')).toBe('Locked by Avery');
    expect(wrapper.find('.project-detail-task-lock-indicator').exists()).toBe(false);

    await theirs.trigger('click');

    expect(rowFor(wrapper, 'Task #3').find('[role="menuitem"]').text()).toBe('Unlock task');
  });

  it('emits unlock-task with the row\'s task number when "Unlock task" is chosen', async () => {
    const wrapper = await mountTab({ canUnlockAnyLock: true, tasks: lockTasks() });

    await rowFor(wrapper, 'Task #3').find('.project-detail-task-lock-button').trigger('click');
    await rowFor(wrapper, 'Task #3').find('[role="menuitem"]').trigger('click');

    expect(wrapper.emitted('unlock-task')).toEqual([[3]]);
  });

  it('disables only the lock button of the row whose task number is mutating', async () => {
    const wrapper = await mountTab({ canUnlockAnyLock: true, mutatingTaskNumber: 3, tasks: lockTasks() });

    expect(rowFor(wrapper, 'Task #3').find('.project-detail-task-lock-button').attributes('disabled')).toBeDefined();
    expect(rowFor(wrapper, 'Task #2').find('.project-detail-task-lock-button').attributes('disabled')).toBeUndefined();
  });
});

describe('TasksTab search and filters', () => {
  it('labels the search box "Search tasks by id"', async () => {
    const wrapper = await mountTab();

    expect(wrapper.find('label[for="project-detail-task-search"]').text()).toBe('Search tasks by id');
  });

  it('keeps tasks whose shown ID contains the trimmed, case-insensitive search text', async () => {
    const wrapper = await mountTab({
      tasks: [makeTask(1), makeTask(2), makeTask(12), makeTask(112), makeTask(5, { id: '9123' })]
    });

    await search(wrapper, '12');
    expect(rowLabels(wrapper).sort()).toEqual(['Task #112', 'Task #12']);

    await search(wrapper, ' task #12 ');
    expect(rowLabels(wrapper)).toEqual(['Task #12']);

    await search(wrapper, 'TASK #112');
    expect(rowLabels(wrapper)).toEqual(['Task #112']);
  });

  it('does not match a task\'s hidden database id', async () => {
    const wrapper = await mountTab({ tasks: [makeTask(5, { id: '9123' }), makeTask(6)] });

    await search(wrapper, '12');

    expect(rows(wrapper)).toHaveLength(0);
    expect(wrapper.text()).toContain('No tasks match these filters.');
  });

  it('offers the status filter, labelled "Filter tasks by status", starting at All', async () => {
    const wrapper = await mountTab();
    const { status } = selects(wrapper);

    expect(status.props('ariaLabel')).toBe('Filter tasks by status');
    expect(status.props('modelValue')).toBe('all');
    expect(status.props('options').map((option: { label: string }) => option.label)).toEqual([
      'All',
      'Ready for mapping',
      'Ready for validation',
      'More mapping required',
      'Completed'
    ]);
  });

  it('keeps only tasks with the picked status, combined with the search text, counting a locked task under its own status', async () => {
    const wrapper = await mountTab({
      tasks: [
        makeTask(1),
        makeTask(2, { status: 'completed' }),
        makeTask(3, lockedBy('other', 'Avery')),
        makeTask(4, { status: 'ready_for_validation' }),
        makeTask(13, { status: 'completed' })
      ]
    });

    await pick(selects(wrapper).status, 'ready_for_mapping');
    expect(rowLabels(wrapper).sort()).toEqual(['Task #1', 'Task #3']);
    expect(rowFor(wrapper, 'Task #3').find('.project-detail-task-status').text()).toBe('Mapping');

    await pick(selects(wrapper).status, 'completed');
    expect(rowLabels(wrapper).sort()).toEqual(['Task #13', 'Task #2']);

    await search(wrapper, '3');
    expect(rowLabels(wrapper)).toEqual(['Task #13']);

    await pick(selects(wrapper).status, 'all');
    expect(rowLabels(wrapper).sort()).toEqual(['Task #13', 'Task #3']);
  });
});

describe('TasksTab sorting', () => {
  // Prop order 3, 1, 4, 2, 5. #3 and #4 were updated at the same moment.
  const updated = {
    1: '2026-11-03T08:00:00.000000Z',
    2: '2026-11-01T08:00:00.000000Z',
    3: '2026-11-02T08:00:00.000000Z',
    4: '2026-11-02T08:00:00.000000Z',
    5: '2026-11-04T08:00:00.000000Z'
  } as Record<number, string>;
  const sortTasks = [3, 1, 4, 2, 5].map(n => makeTask(n, { updatedAtIso: updated[n] }));

  it('offers Latest, Oldest and task-number orders under "Sort tasks", starting at Latest', async () => {
    const wrapper = await mountTab({ tasks: sortTasks });
    const { sort } = selects(wrapper);

    expect(sort.props('ariaLabel')).toBe('Sort tasks');
    expect(sort.props('modelValue')).toBe('latest');
    expect(sort.props('options').map((option: { label: string }) => option.label))
      .toEqual(['Latest', 'Oldest', 'Task # Low to High', 'Task # High to Low']);
  });

  it('lists the most recently updated task first under Latest, ties in task-number order', async () => {
    const wrapper = await mountTab({ tasks: sortTasks });

    expect(rowLabels(wrapper)).toEqual(['Task #5', 'Task #1', 'Task #3', 'Task #4', 'Task #2']);

    await wrapper.setProps({ tasks: [...sortTasks].reverse() });

    expect(rowLabels(wrapper)).toEqual(['Task #5', 'Task #1', 'Task #3', 'Task #4', 'Task #2']);
  });

  it('lists the least recently updated task first under Oldest, ties in task-number order', async () => {
    const wrapper = await mountTab({ tasks: sortTasks });

    await pick(selects(wrapper).sort, 'oldest');
    expect(rowLabels(wrapper)).toEqual(['Task #2', 'Task #3', 'Task #4', 'Task #1', 'Task #5']);

    await wrapper.setProps({ tasks: [...sortTasks].reverse() });
    expect(rowLabels(wrapper)).toEqual(['Task #2', 'Task #3', 'Task #4', 'Task #1', 'Task #5']);
  });

  it('orders the rows by task number, low to high or high to low', async () => {
    const wrapper = await mountTab({ tasks: sortTasks });

    await pick(selects(wrapper).sort, 'task_asc');
    expect(rowLabels(wrapper)).toEqual(['Task #1', 'Task #2', 'Task #3', 'Task #4', 'Task #5']);

    await pick(selects(wrapper).sort, 'task_desc');
    expect(rowLabels(wrapper)).toEqual(['Task #5', 'Task #4', 'Task #3', 'Task #2', 'Task #1']);
  });

  it('sorts all matching tasks before paging, so page 1 of High to Low starts at the highest number', async () => {
    // Updated in task-number order, so Latest alone would not put #14 first.
    const tasks = makeTasks(14).map(task => ({ ...task, updatedAtIso: updated[1]! }));
    const wrapper = await mountTab({ tasks });

    await pick(selects(wrapper).sort, 'task_desc');

    expect(rowLabels(wrapper)).toEqual(['Task #14', 'Task #13', 'Task #12', 'Task #11', 'Task #10', 'Task #9']);
  });
});

describe('TasksTab paging', () => {
  it('shows "No tasks match these filters." in place of the headings and list when nothing matches', async () => {
    const wrapper = await mountTab({ tasks: makeTasks(3) });

    await search(wrapper, 'nothing like this');

    expect(wrapper.find('.project-detail-task-list-header').exists()).toBe(false);
    expect(wrapper.find('ul.project-detail-task-list').exists()).toBe(false);
    expect(wrapper.find('.project-detail-task-empty').text()).toBe('No tasks match these filters.');
    expect(footer(wrapper)).toBe('Showing 0 entries');
    expect(previousButton(wrapper).attributes('disabled')).toBeDefined();
    expect(nextButton(wrapper).attributes('disabled')).toBeDefined();
  });

  it('shows the empty message for an empty task list too', async () => {
    const wrapper = await mountTab({ tasks: [] });

    expect(wrapper.find('.project-detail-task-list-header').exists()).toBe(false);
    expect(wrapper.find('.project-detail-task-empty').text()).toBe('No tasks match these filters.');
    expect(footer(wrapper)).toBe('Showing 0 entries');
    expect(previousButton(wrapper).attributes('disabled')).toBeDefined();
    expect(nextButton(wrapper).attributes('disabled')).toBeDefined();
  });

  it('shows 6 tasks per page, with a pager for the rest', async () => {
    const wrapper = await mountTab({ tasks: makeTasks(14) });

    expect(rows(wrapper)).toHaveLength(6);
    expect(footer(wrapper)).toBe('Showing 1 to 6 of 14 entries');
    expect(pagerItems(wrapper)).toBe('1 2 3');
    expect(previousButton(wrapper).exists()).toBe(true);
    expect(nextButton(wrapper).exists()).toBe(true);
    expect(currentPageButton(wrapper).text()).toBe('1');
    expect(pager(wrapper).findAll('[aria-current]')).toHaveLength(1);
    expect(previousButton(wrapper).attributes('disabled')).toBeDefined();
    expect(nextButton(wrapper).attributes('disabled')).toBeUndefined();
  });

  it('changes page with Next, Previous and the page buttons', async () => {
    const wrapper = await mountTab({ tasks: makeTasks(14) });

    await nextButton(wrapper).trigger('click');
    expect(footer(wrapper)).toBe('Showing 7 to 12 of 14 entries');
    expect(rows(wrapper)).toHaveLength(6);
    expect(currentPageButton(wrapper).text()).toBe('2');
    expect(previousButton(wrapper).attributes('disabled')).toBeUndefined();

    await pageButton(wrapper, 3).trigger('click');
    expect(rows(wrapper)).toHaveLength(2);
    expect(footer(wrapper)).toBe('Showing 13 to 14 of 14 entries');
    expect(currentPageButton(wrapper).text()).toBe('3');
    expect(nextButton(wrapper).attributes('disabled')).toBeDefined();

    await previousButton(wrapper).trigger('click');
    expect(footer(wrapper)).toBe('Showing 7 to 12 of 14 entries');

    await pageButton(wrapper, 1).trigger('click');
    expect(footer(wrapper)).toBe('Showing 1 to 6 of 14 entries');
  });

  it('collapses the pager with "..." past 7 pages', async () => {
    const wrapper = await mountTab({ tasks: makeTasks(60) });

    expect(pagerItems(wrapper)).toBe('1 2 3 4 5 6 ... 10');

    await pageButton(wrapper, 5).trigger('click');
    expect(pagerItems(wrapper)).toBe('1 ... 3 4 5 6 7 ... 10');
    expect(currentPageButton(wrapper).text()).toBe('5');

    await pageButton(wrapper, 10).trigger('click');
    expect(pagerItems(wrapper)).toBe('1 ... 5 6 7 8 9 10');
    expect(footer(wrapper)).toBe('Showing 55 to 60 of 60 entries');
  });

  it.each([
    ['the search text', async (wrapper: Wrapper) => search(wrapper, 'Task')],
    ['the status filter', async (wrapper: Wrapper) => pick(selects(wrapper).status, 'ready_for_mapping')],
    ['the sort order', async (wrapper: Wrapper) => pick(selects(wrapper).sort, 'task_asc')]
  ])('returns to page 1 when %s changes', async (_, change) => {
    const wrapper = await mountTab({ tasks: makeTasks(14) });

    await pageButton(wrapper, 3).trigger('click');
    expect(currentPageButton(wrapper).text()).toBe('3');

    await change(wrapper);

    expect(currentPageButton(wrapper).text()).toBe('1');
    expect(footer(wrapper)).toBe('Showing 1 to 6 of 14 entries');
  });

  it('keeps the current page for a refreshed task list, or shows its last page when the list shrinks', async () => {
    const tasks = makeTasks(14);
    const wrapper = await mountTab({ tasks });

    await pageButton(wrapper, 3).trigger('click');
    await wrapper.setProps({ tasks: tasks.map(task => ({ ...task })) });

    expect(currentPageButton(wrapper).text()).toBe('3');
    expect(footer(wrapper)).toBe('Showing 13 to 14 of 14 entries');

    await wrapper.setProps({ tasks: tasks.slice(0, 8) });

    expect(currentPageButton(wrapper).text()).toBe('2');
    expect(rows(wrapper)).toHaveLength(2);
    expect(footer(wrapper)).toBe('Showing 7 to 8 of 8 entries');
  });
});
