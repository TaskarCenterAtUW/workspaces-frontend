// Test outline → generated in test/unit/composables/useProjectDisplay.test.ts
// @test unit: taskSummary is "Not Started" at 0% and "<done>/<total> Tasks Executed" otherwise (10 tasks at 40% → "4/10 Tasks Executed")
// @test unit: completedTaskCount is taskCount × percentCompleted / 100 rounded down to a whole task, so an unfinished project never shows every task done (10 tasks at 96% → 9/10); progressPercent mirrors percentCompleted
// @test unit: createdDate formats createdAt as a short day/month/year date (e.g. "Mar 5, 2026" in en-US)
// @test unit: accepts a plain project or a ref, and recomputes every value when the ref's project changes

import { isRef, ref, computed } from 'vue';
import type { Ref } from 'vue';
import type { WorkspaceProject } from '~/types/projects';

export function useProjectDisplay(project: Ref<WorkspaceProject> | WorkspaceProject) {
  const projectRef = isRef(project) ? project : ref(project);

  const progressPercent = computed(() => projectRef.value.percentCompleted);

  // Round down, so a project that isn't finished never shows every task done.
  const completedTaskCount = computed(() =>
    Math.floor((projectRef.value.taskCount * projectRef.value.percentCompleted) / 100)
  );

  const taskSummary = computed(() =>
    progressPercent.value === 0
      ? 'Not Started'
      : `${completedTaskCount.value}/${projectRef.value.taskCount} Tasks Executed`,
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
