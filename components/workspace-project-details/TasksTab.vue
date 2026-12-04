<!--
  Test outline → generated in test/unit/components/WorkspaceProjectDetailsTasksTab.test.ts and test/e2e/project-detail.spec.ts (e2e)
  @test unit: under Task ID, Status, Locked By and Last Updated headings, each task on the page is a row with its "Task #N" button, its status, its lock holder's name ("Not locked" when unlocked) and its last-updated date
  @test e2e: each row names its columns ("Task ID", "Status", "Locked By", "Last Updated") to assistive technology at every width, though the names show on the rows only in the narrow layout (playwright ARIA snapshot the list wide and narrow)
  @test unit: clicking a row's "Task #N" button emits select-task with that task's id; the row whose id equals selectedTaskId is highlighted as selected
  @test unit: an unlocked task's status reads "Ready for mapping", "Ready for validation", "More mapping required" or "Completed"; a locked one reads "Mapping" (ready for mapping) or "Validating" (ready for validation), while a locked "More mapping required" or "Completed" keeps its label; each shows its status's color swatch
  @test unit: only locked rows show a lock control: an "Unlock task" menu on the user's own lock (named "Locked by you") and, with canUnlockAnyLock (a workspace lead or project-group POC), on everyone else's too (named "Locked by <name>"); without it, someone else's lock shows a passive indicator titled "Locked by <name>"
  @test unit: choosing "Unlock task" in a row emits unlock-task with that row's task number
  @test unit: while mutatingTaskNumber equals a row's task number, that row's lock button is disabled; other rows' lock buttons stay enabled
  @test unit: the search box (labelled "Search tasks by id"; trimmed, case-insensitive) keeps tasks whose shown ID ("Task #N") contains the text: "12" matches Task #12 and Task #112, " task #12 " only Task #12, and a task whose hidden database id contains "12" but whose number doesn't is not shown
  @test unit: the status filter (labelled "Filter tasks by status") starts at All and offers All, Ready for mapping, Ready for validation, More mapping required and Completed; picking one keeps only tasks with that status, combined with any search text; a locked task counts under its own status, so a "Mapping" row stays under Ready for mapping
  @test unit: Sort By (labelled "Sort tasks") offers Latest, Oldest, Task # Low to High and Task # High to Low and starts at Latest, which lists the most recently updated task first; Oldest lists the least recently updated first; tasks updated at the same moment stay in task-number order (low to high), so neither depends on the order the tasks prop arrives in
  @test unit: "Task # Low to High" and "Task # High to Low" order the rows by task number; every sort orders all matching tasks before paging, so page 1 of High to Low starts at the highest number
  @test unit: when no task matches (or tasks is empty) the headings and list give way to "No tasks match these filters.", the footer reads "Showing 0 entries", and Previous and Next are disabled
  @test unit: tasks show 6 per page: with 14 tasks the footer reads "Showing 1 to 6 of 14 entries" and the pager offers Previous, 1, 2, 3 and Next, with 1 marked aria-current="page" and Previous disabled
  @test unit: Next, Previous and the page buttons change page: page 2 reads "Showing 7 to 12 of 14 entries"; page 3 shows 2 rows, reads "Showing 13 to 14 of 14 entries" and disables Next
  @test unit: past 7 pages the pager collapses with "...": 60 tasks show 1 2 3 4 5 6 ... 10 on page 1, 1 ... 3 4 5 6 7 ... 10 on page 5, and 1 ... 5 6 7 8 9 10 on page 10
  @test unit: changing the search text, status filter or sort order returns to page 1
  @test unit: a new tasks list (such as the refresh after an unlock) keeps the current page: on page 3 of 14 tasks, a refreshed list of 14 stays on page 3, and a list of 8 shows its last page, "Showing 7 to 8 of 8 entries"
-->
<template>
  <section class="project-detail-card project-detail-task-card">
    <div class="project-detail-task-toolbar">
      <div class="project-detail-task-search">
        <label
          class="visually-hidden"
          for="project-detail-task-search"
        >Search tasks by id</label>
        <input
          id="project-detail-task-search"
          v-model.trim="searchQuery"
          class="form-control"
          type="search"
          placeholder="Search tasks by id"
        >
        <span
          class="project-detail-task-search-icon"
          aria-hidden="true"
        >
          <app-icon
            variant="search"
            size="20"
            no-margin
          />
        </span>
      </div>

      <div class="project-detail-task-filter">
        <span>Status</span>
        <app-select
          id="project-detail-task-status"
          v-model="selectedStatus"
          :options="statusOptions"
          :aria-label="'Filter tasks by status'"
        />
      </div>

      <div class="project-detail-task-filter">
        <span>Sort By</span>
        <app-select
          id="project-detail-task-sort"
          v-model="sortBy"
          :options="sortOptions"
          :aria-label="'Sort tasks'"
        />
      </div>
    </div>

    <div class="project-detail-task-list-wrap">
      <div
        v-if="paginatedTasks.length > 0"
        class="project-detail-task-list-header"
        aria-hidden="true"
      >
        <span>Task ID</span>
        <span>Status</span>
        <span>Locked By</span>
        <span>Last Updated</span>
      </div>

      <ul
        v-if="paginatedTasks.length > 0"
        class="project-detail-task-list"
      >
        <li
          v-for="{ statusLabel, task } in displayedTasks"
          :key="task.id"
          class="project-detail-task-item"
          :class="{ 'project-detail-task-item-selected': task.id === selectedTaskId }"
        >
          <div class="project-detail-task-cell project-detail-task-cell-id">
            <span class="project-detail-task-mobile-label">Task ID</span>
            <div class="project-detail-task-id-copy">
              <button
                class="project-detail-task-select"
                type="button"
                @click="emit('select-task', task.id)"
              >
                <strong>{{ task.label }}</strong>
              </button>

              <workspace-project-details-task-lock-control
                v-if="task.locked"
                :busy="mutatingTaskNumber === task.taskNumber"
                :can-unlock="canUnlockAnyLock || task.lock?.user_id === currentUserId"
                :held-by-current-user="task.lock?.user_id === currentUserId"
                :locked-by-name="task.lock?.user_name ?? null"
                @unlock="emit('unlock-task', task.taskNumber)"
              />
            </div>
          </div>

          <div class="project-detail-task-cell">
            <span class="project-detail-task-mobile-label">Status</span>
            <span class="project-detail-task-status">
              <span
                class="project-detail-task-status-swatch"
                :class="`project-detail-task-status-${task.status}`"
              />
              {{ statusLabel }}
            </span>
          </div>

          <div class="project-detail-task-cell">
            <span class="project-detail-task-mobile-label">Locked By</span>
            <span class="project-detail-task-value">{{ task.lock?.user_name ?? 'Not locked' }}</span>
          </div>

          <div class="project-detail-task-cell">
            <span class="project-detail-task-mobile-label">Last Updated</span>
            <span class="project-detail-task-value">{{ task.updatedAt }}</span>
          </div>
        </li>
      </ul>

      <p
        v-else
        class="project-detail-task-empty"
      >
        No tasks match these filters.
      </p>
    </div>

    <footer class="project-detail-task-footer">
      <p>{{ paginationSummary }}</p>

      <nav
        class="project-detail-task-pagination"
        aria-label="Tasks pagination"
      >
        <button
          type="button"
          :disabled="currentPage === 1"
          aria-label="Previous page"
          @click="currentPage -= 1"
        >
          <app-icon
            variant="chevron_left"
            size="22"
            no-margin
          />
        </button>

        <template
          v-for="item in visiblePaginationItems"
          :key="item.key"
        >
          <span
            v-if="item.type === 'ellipsis'"
            class="project-detail-task-pagination-ellipsis"
            aria-hidden="true"
          >
            ...
          </span>

          <button
            v-else
            type="button"
            :class="{ 'project-detail-task-pagination-active': item.page === currentPage }"
            :aria-current="item.page === currentPage ? 'page' : undefined"
            @click="currentPage = item.page"
          >
            {{ item.page }}
          </button>
        </template>

        <button
          type="button"
          :disabled="currentPage === totalPages"
          aria-label="Next page"
          @click="currentPage += 1"
        >
          <app-icon
            variant="chevron_right"
            size="22"
            no-margin
          />
        </button>
      </nav>
    </footer>
  </section>
</template>

<script setup lang="ts">
/**
 * TasksTab.vue
 *
 * Displays the paginated, filterable, sortable list of project tasks.
 * All filtering/sorting/pagination happens client-side — the full task list is passed
 * in as a prop and this component applies the transformations locally.
 *
 * Data pipeline:
 *   props.tasks → filteredTasks (search + status) → sortedTasks → paginatedTasks (rendered)
 *
 * Emits `select-task` when a task row is clicked, so the parent page can highlight it on the map.
 */
import { usePagination } from '~/composables/usePagination';
import type { WorkspaceProjectTaskListItem, WorkspaceProjectTaskStatus } from '~/types/projects';
import type { WorkspaceRole } from '~/types/workspaces';
import { resolveWorkspaceProjectTaskStatusLabel } from '~/util/task-status';

type TaskSortOption = 'latest' | 'oldest' | 'task_asc' | 'task_desc';
type TaskStatusFilter = WorkspaceProjectTaskStatus | 'all';

interface SelectOption {
  label: string;
  value: string;
}

interface Props {
  /** The user may release anyone's lock (a workspace lead or project-group POC), not just their own. */
  canUnlockAnyLock?: boolean;
  /** Auth subject of the signed-in user. Used to decide whether a lock can be unlocked locally. */
  currentUserId?: string | null;
  /** Task number currently being locked/unlocked so only the affected row shows a busy state. */
  mutatingTaskNumber?: number | null;
  /** The task ID currently highlighted on the map (synced from the parent page). */
  selectedTaskId?: string | null;
  /** Effective role of the signed-in user within this project. */
  viewerProjectRole?: WorkspaceRole | null;
  /** Full list of tasks for this project. Filtering/sorting is applied in this component. */
  tasks: WorkspaceProjectTaskListItem[];
}

const props = defineProps<Props>();
const emit = defineEmits<{
  'select-task': [taskId: string];
  'unlock-task': [taskNumber: number];
}>();

/** Keep the page short enough to fit the panel while matching the requested 6-row layout. */
const pageSize = 6;
const searchQuery = ref('');
const selectedStatus = ref<TaskStatusFilter>('all');
const sortBy = ref<TaskSortOption>('latest');

const statusOptions: SelectOption[] = [
  { label: 'All', value: 'all' },
  { label: 'Ready for mapping', value: 'ready_for_mapping' },
  { label: 'Ready for validation', value: 'ready_for_validation' },
  { label: 'More mapping required', value: 'needs_more_mapping' },
  { label: 'Completed', value: 'completed' }
];

const sortOptions: SelectOption[] = [
  { label: 'Latest', value: 'latest' },
  { label: 'Oldest', value: 'oldest' },
  { label: 'Task # Low to High', value: 'task_asc' },
  { label: 'Task # High to Low', value: 'task_desc' },
];

/**
 * Step 1 — Filter: apply the search query and status filter.
 * Search matches the ID the user sees: the label ("Task #3") and the task number. Not the task's
 * database id, which is never shown, so a match on it would list rows with no visible match.
 * An empty search query matches everything, so no conditional logic is needed in the template.
 */
const filteredTasks = computed(() => {
  const normalizedSearch = searchQuery.value.toLowerCase();

  return props.tasks.filter((task) => {
    const matchesSearch = !normalizedSearch
      || task.label.toLowerCase().includes(normalizedSearch)
      || String(task.taskNumber).includes(normalizedSearch);

    const matchesStatus = selectedStatus.value === 'all' || task.status === selectedStatus.value;

    return matchesSearch && matchesStatus;
  });
});

/**
 * Step 2 — Sort: apply the selected sort order to the filtered list.
 * We spread into a new array before calling `.sort()` because `.sort()` mutates in place,
 * and mutating the computed output directly would cause Vue reactivity issues.
 * 'latest' and 'oldest' sort by the last update. The API lists tasks by number, not date, and
 * tasks updated together (e.g. by a project reset) are common, so ties go by task number.
 */
const sortedTasks = computed(() => {
  const tasks = [...filteredTasks.value];
  const byTaskNumber = (a: WorkspaceProjectTaskListItem, b: WorkspaceProjectTaskListItem) =>
    a.taskNumber - b.taskNumber;

  switch (sortBy.value) {
    case 'oldest':
      return tasks.sort((a, b) => updatedTime(a) - updatedTime(b) || byTaskNumber(a, b));
    case 'task_asc':
      return tasks.sort(byTaskNumber);
    case 'task_desc':
      return tasks.sort((a, b) => b.taskNumber - a.taskNumber);
    case 'latest':
    default:
      return tasks.sort((a, b) => updatedTime(b) - updatedTime(a) || byTaskNumber(a, b));
  }
});

function updatedTime(task: WorkspaceProjectTaskListItem): number {
  return Date.parse(task.updatedAtIso) || 0;
}

const { currentPage, totalPages, paginatedItems: paginatedTasks, visiblePaginationItems } = usePagination(
  () => sortedTasks.value,
  () => pageSize
);
const displayedTasks = computed(() =>
  paginatedTasks.value.map(task => ({
    statusLabel: resolveWorkspaceProjectTaskStatusLabel(task, props.viewerProjectRole),
    task,
  })),
);

const paginationSummary = computed(() => {
  if (sortedTasks.value.length === 0) {
    return 'Showing 0 entries';
  }

  const start = (currentPage.value - 1) * pageSize + 1;
  const end = start + paginatedTasks.value.length - 1;

  return `Showing ${start} to ${end} of ${sortedTasks.value.length} entries`;
});

watch([searchQuery, selectedStatus, sortBy], () => {
  currentPage.value = 1;
});
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.project-detail-card {
  background: $surface-card;
}

.project-detail-task-card {
  container-type: inline-size;
}

.project-detail-task-toolbar {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(8.75rem, 0.78fr) minmax(8.75rem, 0.78fr);
  gap: 0.85rem;
  align-items: end;
  margin-bottom: 1rem;
}

.project-detail-task-search {
  position: relative;
}

.project-detail-task-search .form-control {
  border-radius: 0.375rem;
}

.project-detail-task-search-icon {
  position: absolute;
  right: 0.9rem;
  top: 50%;
  color: $text-secondary;
  transform: translateY(-50%);
}

.project-detail-task-filter {
  display: grid;
  gap: 0.35rem;
}

.project-detail-task-filter span {
  color: $text-navy;
  font-size: 0.9rem;
  font-weight: 600;
}

.project-detail-card :deep(.tdei-select-toggle),
.project-detail-card :deep(.tdei-select-menu) {
  border-radius: 0.375rem;
}

.project-detail-task-list-wrap {
  position: relative;
  display: grid;
  gap: 0;
  border: 1px solid rgba($text-navy, 0.08);
  border-radius: 0.625rem;
  overflow: visible;
}

.project-detail-task-list-header,
.project-detail-task-item {
  display: grid;
  grid-template-columns: minmax(5.5rem, 1fr) minmax(9.5rem, 1.4fr) minmax(7.5rem, 1fr) minmax(6.5rem, 0.9fr);
  gap: 0.75rem;
}

.project-detail-task-list-header {
  padding: 1rem 1.35rem 0.95rem;
  color: $text-secondary;
  font-size: 0.88rem;
  font-weight: 700;
  background: $surface-subtle;
  border-radius: 0.625rem 0.625rem 0.25rem 0.25rem;
}

.project-detail-task-list {
  margin: 0;
  padding: 0;
  list-style: none;
  overflow: visible;
}

.project-detail-task-item {
  align-items: center;
  padding: 1.1rem 1.35rem;
  background: $surface-card;
  border-top: 1px solid rgba($text-navy, 0.08);
}

.project-detail-task-item:last-child {
  border-radius: 0 0 0.625rem 0.625rem;
}

.project-detail-task-item-selected {
  background: rgba(214, 233, 250, 0.42);
}

.project-detail-task-cell {
  min-width: 0;
}

.project-detail-task-select {
  width: auto;
  display: grid;
  gap: 0.2rem;
  padding: 0;
  color: inherit;
  text-align: left;
  background: transparent;
  border: 0;
}

.project-detail-task-select:hover strong,
.project-detail-task-select:focus-visible strong {
  color: $link-text;
}

.project-detail-task-cell-id strong {
  color: $text-navy;
  font-size: 0.95rem;
  font-weight: 700;
}

.project-detail-task-id-copy {
  display: flex;
  align-items: center;
  gap: 0.55rem;
}

.project-detail-task-status {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  color: $text-navy;
  line-height: 1.35;
  font-weight: 500;
  font-size: 0.9375rem;
}

.project-detail-task-status-swatch {
  width: 0.95rem;
  height: 0.95rem;
  flex-shrink: 0;
  border: 1px solid rgba($text-secondary, 0.12);
}

.project-detail-task-status-ready_for_mapping {
  background: $task-ready-mapping;
}

.project-detail-task-status-ready_for_validation {
  background: $task-ready-validation;
}

.project-detail-task-status-needs_more_mapping {
  background: $task-remap;
}

.project-detail-task-status-completed {
  background: $task-completed;
}

.project-detail-task-value {
  display: inline-block;
  color: $text-navy;
  line-height: 1.35;
  word-break: break-word;
  font-weight: 500;
  font-size: 0.9375rem;
}

// Each cell names its column. The wide layout shows the names in the header row instead, which
// is hidden from screen readers, so there the cells' names are visually hidden but still read.
.project-detail-task-mobile-label {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
  color: $text-secondary;
  font-size: 0.8rem;
  font-weight: 700;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}

.project-detail-task-empty {
  margin: 0;
  padding: 1.25rem;
  color: $text-secondary;
  text-align: center;
}

.project-detail-task-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
  padding-top: 1rem;
}

.project-detail-task-footer p {
  margin: 0;
  color: $text-secondary;
  font-size: 0.95rem;
  flex: 0 1 auto;
}

.project-detail-task-pagination {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  flex: 1 1 auto;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.project-detail-task-pagination button {
  min-width: 2.15rem;
  width: 2.15rem;
  height: 2.15rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: $text-secondary;
  background: transparent;
  border: 0;
  border-radius: 0.45rem;
}

.project-detail-task-pagination .project-detail-task-pagination-active {
  color: $white;
  background: $primary;
}

.project-detail-task-pagination-ellipsis {
  min-width: 1.5rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: $text-secondary;
  font-size: 1rem;
}

.project-detail-task-pagination button:disabled {
  opacity: 0.45;
}

@container (max-width: 640px) {
  .project-detail-task-toolbar {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .project-detail-task-search {
    grid-column: 1 / -1;
  }
}

@container (max-width: 560px) {
  .project-detail-task-toolbar {
    grid-template-columns: 1fr;
  }

  .project-detail-task-search {
    grid-column: auto;
  }

  .project-detail-task-list-header {
    display: none;
  }

  .project-detail-task-item {
    grid-template-columns: repeat(2, minmax(0, 1fr));
    align-items: start;
    padding-top: 1rem;
    padding-bottom: 1rem;
  }

  .project-detail-task-mobile-label {
    position: static;
    display: block;
    width: auto;
    height: auto;
    margin: 0 0 0.28rem;
    overflow: visible;
    clip: auto;
    white-space: normal;
  }

  .project-detail-task-empty {
    text-align: left;
  }

  .project-detail-task-footer {
    flex-direction: column;
    align-items: flex-start;
  }

  .project-detail-task-pagination {
    justify-content: flex-start;
  }
}

@container (max-width: 420px) {
  .project-detail-task-item {
    grid-template-columns: 1fr;
  }
}

@include media-breakpoint-down(sm) {
  .project-detail-card {
    padding: 1rem;
  }

  .project-detail-task-footer {
    flex-direction: column;
    align-items: flex-start;
  }

  .project-detail-task-pagination {
    justify-content: flex-start;
  }
}
</style>
