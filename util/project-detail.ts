// Test outline → generated in test/unit/util/project-detail.test.ts
// @test unit: the selected task's action is "Map a Task" on a task ready for mapping or needing more mapping for anyone who can map, and "Validate Task" on a task awaiting validation only for those who can validate; there is none for a completed task, in a draft project, or for a role that can't do the task's work
// @test unit: the action is a disabled "Task Locked" while someone else holds the task's lock; on a task the user holds, it keeps its work label ("Map a Task" or "Validate Task") and stays enabled
// @test unit: on a task awaiting validation that the user mapped last, the action is a disabled "Cannot Validate Own Mapping"
// @test unit: while a lock or unlock request runs for the selected task, its action is busy and disabled; a request for another task leaves it alone
// @test unit: task progress counts the listed tasks with status completed, out of the larger of the project's task count and the number listed, with the percent rounded to the nearest whole percent (2 of 3 → "2/3" and 67%, 1 of 3 → 33%, no tasks → "0/0" and 0%); a task list that hasn't loaded gives no progress at all
// @test unit: a project that reports a percent complete gets the project cards' count from it, "About" included (completedTasksFromPercent), and that percent
// @test unit: the description renders as plain text, its markup escaped, with a paragraph per block between blank lines and a line break per newline; the instructions' HTML passes through; each falls back to "Project description is not available." / "Project instructions are not available." when blank or only whitespace
// @test unit: the saved tasks' map grid is a FeatureCollection of the tasks that have a geometry, each tagged with its taskNumber, or null when none have one

import { completedTasksFromPercent } from '~/composables/useProjectDisplay';
import { isTaskSelfValidation } from '~/util/task-access';

import type { ProjectWizardGeneratedTaskFeatureCollection } from '~/types/project-wizard';
import type { WorkspaceProjectTaskListItem } from '~/types/projects';

type SelectedTask = Pick<
  WorkspaceProjectTaskListItem,
  'lastMapperId' | 'lock' | 'locked' | 'status' | 'taskNumber'
>;

export interface SelectedTaskActionContext {
  canMap: boolean;
  canValidate: boolean;
  currentUserId: string | null;
  /** The task number of the lock or unlock request in flight, if any. */
  mutatingTaskNumber: number | null;
  /** A draft project isn't open for mapping yet. */
  projectIsDraft: boolean;
}

/** The primary action of the selected-task bar. */
export interface SelectedTaskAction {
  busy: boolean;
  disabled: boolean;
  label: string;
  visible: boolean;
}

export interface ProjectTaskProgress {
  completed: number;
  /** "<completed>/<total>", or "About ..." where the count can be off. */
  label: string;
  percent: number;
  total: number;
}

export function isTaskLockedByUser(
  task: Pick<WorkspaceProjectTaskListItem, 'lock'>,
  userId: string | null
): boolean {
  return Boolean(task.lock?.user_id) && task.lock?.user_id === userId;
}

function resolveTaskWorkActionLabel(status: WorkspaceProjectTaskListItem['status']): string {
  switch (status) {
    case 'ready_for_validation':
      return 'Validate Task';
    case 'completed':
      return 'View Task';
    case 'needs_more_mapping':
    case 'ready_for_mapping':
    default:
      return 'Map a Task';
  }
}

/**
 * The selected-task bar's action: what it says, whether it shows, and whether it can be used.
 * A task awaiting validation that the user mapped last can't be validated by them, and a task
 * someone else holds can't be opened.
 */
export function resolveSelectedTaskAction(
  task: SelectedTask,
  context: SelectedTaskActionContext
): SelectedTaskAction {
  const lockedByUser = isTaskLockedByUser(task, context.currentUserId);
  const selfValidation = isTaskSelfValidation(task, context.currentUserId);
  const busy = context.mutatingTaskNumber === task.taskNumber;
  const workLabel = resolveTaskWorkActionLabel(task.status);

  let label = workLabel;

  if (task.locked) {
    label = lockedByUser ? workLabel : 'Task Locked';
  }
  else if (selfValidation) {
    label = 'Cannot Validate Own Mapping';
  }

  let visible = !context.projectIsDraft && task.status !== 'completed';

  if (visible) {
    visible = task.status === 'ready_for_validation' ? context.canValidate : context.canMap;
  }

  return {
    busy,
    disabled: busy || selfValidation || (task.locked && !lockedByUser),
    label,
    visible
  };
}

/**
 * The header's "<completed>/<total> Tasks Completed" and percent. Counting the loaded task list
 * is exact; with no task list there is nothing to count, so there is no progress to show.
 */
export function resolveProjectTaskProgress(
  tasks: readonly Pick<WorkspaceProjectTaskListItem, 'status'>[] | null,
  taskCount: number,
  percentCompleted: number = 0
): ProjectTaskProgress | null {
  if (!tasks) {
    return null;
  }

  const total = Math.max(taskCount, tasks.length);

  // Given percent_completed, count tasks the way the project cards do, so the page and the
  // cards agree, "About" included.
  if (percentCompleted > 0 && total > 0) {
    const { done, label } = completedTasksFromPercent(total, percentCompleted);

    return { completed: done, label, percent: percentCompleted, total };
  }

  const completed = tasks.filter(task => task.status === 'completed').length;

  return {
    completed,
    label: `${completed}/${total}`,
    percent: total === 0 ? 0 : Math.round((completed / total) * 100),
    total
  };
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\'', '&#39;');
}

/**
 * The description is plain text: any markup in it shows as typed. Its line breaks are kept, a
 * blank line starting a new paragraph.
 */
export function resolveProjectDescriptionHtml(description: string | null | undefined): string {
  const text = description?.replace(/\r\n?/g, '\n').trim();

  if (!text) {
    return '<p>Project description is not available.</p>';
  }

  return text
    .split(/\n\s*\n/)
    .map(paragraph => `<p>${escapeHtml(paragraph).replaceAll('\n', '<br>')}</p>`)
    .join('');
}

/** The instructions are rich text, which RichTextContent sanitizes when it renders them. */
export function resolveProjectInstructionsHtml(instructions: string): string {
  return instructions.trim()
    ? instructions
    : '<p>Project instructions are not available.</p>';
}

/** The saved tasks' outlines for the project map, each tagged with its task number. */
export function buildPersistedTaskGrid(
  tasks: readonly Pick<WorkspaceProjectTaskListItem, 'geometry' | 'taskNumber'>[]
): ProjectWizardGeneratedTaskFeatureCollection | null {
  const features = tasks
    .filter(task => task.geometry)
    .map(task => ({
      type: 'Feature' as const,
      geometry: task.geometry!,
      properties: {
        taskNumber: task.taskNumber
      }
    }));

  return features.length > 0
    ? {
        type: 'FeatureCollection',
        features
      }
    : null;
}
