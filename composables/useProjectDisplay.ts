// Test outline → generated in test/unit/composables/useProjectDisplay.test.ts
// @test unit: taskSummary is "Not Started" at 0% and "<done>/<total> Tasks Executed" otherwise (10 tasks at 40% → "4/10 Tasks Executed"), or "About <done>/<total> Tasks Executed" with more than 100 tasks, where the count can be off
// @test unit: completedTaskCount is taskCount × percentCompleted / 100 rounded to the nearest task, which recovers the real count from the API's whole-number percentage for up to 100 tasks (1 of 3 tasks at 33% → 1/3); progressPercent mirrors percentCompleted
// @test unit: completedTasksFromPercent, which the project page shares, gives that count and its "<done>/<total>" label, marked approximate ("About ...") only above 100 tasks
// @test unit: createdDate formats createdAt as a short day/month/year date (e.g. "Mar 5, 2026" in en-US)
// @test unit: accepts a plain project or a ref, and recomputes every value when the ref's project changes

import { isRef, ref, computed } from 'vue';
import type { Ref } from 'vue';
import type { WorkspaceProject } from '~/types/projects';

// The API rounds percent_completed to a whole number from the real counts. Rounding
// back to the nearest task recovers the real count for up to this many tasks.
const EXACT_TASK_COUNT_LIMIT = 100;

/** Tasks done at percentCompleted, with its "<done>/<total>" label, marked "About" where it can be off. */
export function completedTasksFromPercent(taskCount: number, percentCompleted: number) {
  const done = Math.round((taskCount * percentCompleted) / 100);
  const approximate = taskCount > EXACT_TASK_COUNT_LIMIT;

  return { done, approximate, label: `${approximate ? 'About ' : ''}${done}/${taskCount}` };
}

export function useProjectDisplay(project: Ref<WorkspaceProject> | WorkspaceProject) {
  const projectRef = isRef(project) ? project : ref(project);

  const progressPercent = computed(() => projectRef.value.percentCompleted);

  const completedTasks = computed(() =>
    completedTasksFromPercent(projectRef.value.taskCount, projectRef.value.percentCompleted)
  );

  const completedTaskCount = computed(() => completedTasks.value.done);

  const taskSummary = computed(() =>
    progressPercent.value === 0
      ? 'Not Started'
      : `${completedTasks.value.label} Tasks Executed`
  );

  const createdDate = computed(() =>
    new Date(projectRef.value.createdAt).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }),
  );

  return { progressPercent, completedTaskCount, taskSummary, createdDate };
}
