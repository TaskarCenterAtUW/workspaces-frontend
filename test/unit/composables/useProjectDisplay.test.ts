import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { useProjectDisplay } from '~/composables/useProjectDisplay';

import type { WorkspaceProject } from '~/types/projects';

function project(overrides: Partial<WorkspaceProject> = {}): WorkspaceProject {
  return {
    id: 18,
    workspaceId: 1,
    name: 'Example Project 1',
    summary: undefined,
    status: 'in_progress',
    taskCount: 10,
    percentCompleted: 40,
    createdBy: 'user-1',
    // Local noon, so the date is the same in every time zone the test runs in.
    createdAt: new Date(2026, 2, 5, 12),
    updatedAt: new Date(2026, 2, 6, 12),
    createdByName: 'Ada Lovelace',
    description: undefined,
    ...overrides
  };
}

// Dates are formatted in the user's locale. Pin an unspecified locale to en-US
// so the expected text doesn't depend on the machine running the tests.
function useEnUsAsTheUsersLocale() {
  const toLocaleDateString = Date.prototype.toLocaleDateString;

  vi.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (
    this: Date,
    locales?: Intl.LocalesArgument,
    options?: Intl.DateTimeFormatOptions
  ) {
    return toLocaleDateString.call(this, locales ?? 'en-US', options);
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useProjectDisplay taskSummary', () => {
  it('is "Not Started" at 0%', () => {
    expect(useProjectDisplay(project({ percentCompleted: 0 })).taskSummary.value).toBe('Not Started');
  });

  it('is "<done>/<total> Tasks Executed" once work has started', () => {
    expect(useProjectDisplay(project({ taskCount: 10, percentCompleted: 40 })).taskSummary.value)
      .toBe('4/10 Tasks Executed');
  });

  it('never shows every task done before the project reaches 100%', () => {
    expect(useProjectDisplay(project({ taskCount: 10, percentCompleted: 96 })).taskSummary.value)
      .toBe('9/10 Tasks Executed');
  });
});

describe('useProjectDisplay completedTaskCount and progressPercent', () => {
  it('is taskCount × percentCompleted / 100 when that is a whole number of tasks', () => {
    expect(useProjectDisplay(project({ taskCount: 10, percentCompleted: 40 })).completedTaskCount.value).toBe(4);
    expect(useProjectDisplay(project({ taskCount: 25, percentCompleted: 100 })).completedTaskCount.value).toBe(25);
    expect(useProjectDisplay(project({ taskCount: 0, percentCompleted: 0 })).completedTaskCount.value).toBe(0);
  });

  it('rounds a fractional task count down', () => {
    expect(useProjectDisplay(project({ taskCount: 10, percentCompleted: 96 })).completedTaskCount.value).toBe(9);
    expect(useProjectDisplay(project({ taskCount: 10, percentCompleted: 45 })).completedTaskCount.value).toBe(4);
    expect(useProjectDisplay(project({ taskCount: 3, percentCompleted: 67 })).completedTaskCount.value).toBe(2);
  });

  it('mirrors percentCompleted as progressPercent', () => {
    expect(useProjectDisplay(project({ percentCompleted: 0 })).progressPercent.value).toBe(0);
    expect(useProjectDisplay(project({ percentCompleted: 96 })).progressPercent.value).toBe(96);
  });
});

describe('useProjectDisplay createdDate', () => {
  it('formats createdAt as a short day/month/year date ("Mar 5, 2026" in en-US)', () => {
    useEnUsAsTheUsersLocale();

    expect(useProjectDisplay(project()).createdDate.value).toBe('Mar 5, 2026');
  });

  it('formats a createdAt that arrives as an ISO string', () => {
    useEnUsAsTheUsersLocale();
    const createdAt = new Date(2026, 10, 30, 12).toISOString() as unknown as Date;

    expect(useProjectDisplay(project({ createdAt })).createdDate.value).toBe('Nov 30, 2026');
  });
});

describe('useProjectDisplay inputs', () => {
  it('accepts a plain project', () => {
    useEnUsAsTheUsersLocale();
    const display = useProjectDisplay(project({ taskCount: 20, percentCompleted: 50 }));

    expect(display.progressPercent.value).toBe(50);
    expect(display.completedTaskCount.value).toBe(10);
    expect(display.taskSummary.value).toBe('10/20 Tasks Executed');
    expect(display.createdDate.value).toBe('Mar 5, 2026');
  });

  it('accepts a ref and recomputes every value when its project changes', () => {
    useEnUsAsTheUsersLocale();
    const projectRef = ref(project({ taskCount: 10, percentCompleted: 0 }));
    const display = useProjectDisplay(projectRef);

    expect(display.progressPercent.value).toBe(0);
    expect(display.completedTaskCount.value).toBe(0);
    expect(display.taskSummary.value).toBe('Not Started');
    expect(display.createdDate.value).toBe('Mar 5, 2026');

    projectRef.value = project({
      taskCount: 8,
      percentCompleted: 75,
      createdAt: new Date(2025, 11, 24, 12)
    });

    expect(display.progressPercent.value).toBe(75);
    expect(display.completedTaskCount.value).toBe(6);
    expect(display.taskSummary.value).toBe('6/8 Tasks Executed');
    expect(display.createdDate.value).toBe('Dec 24, 2025');
  });

  it('recomputes when a field of the ref\'s project changes in place', () => {
    const projectRef = ref(project({ taskCount: 10, percentCompleted: 40 }));
    const display = useProjectDisplay(projectRef);

    expect(display.taskSummary.value).toBe('4/10 Tasks Executed');

    projectRef.value.percentCompleted = 70;

    expect(display.progressPercent.value).toBe(70);
    expect(display.taskSummary.value).toBe('7/10 Tasks Executed');
  });
});
