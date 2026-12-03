import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import { completedTasksFromPercent, useProjectDisplay } from '~/composables/useProjectDisplay';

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

// percent_completed as the API sends it: int(round(done / total * 100)) in Python,
// which rounds halves to even.
function apiPercentCompleted(done: number, total: number) {
  const exact = (done / total) * 100;
  const whole = Math.floor(exact);
  const fraction = exact - whole;

  if (fraction === 0.5) {
    return whole % 2 === 0 ? whole : whole + 1;
  }

  return fraction > 0.5 ? whole + 1 : whole;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useProjectDisplay taskSummary', () => {
  it('is "Not Started" at 0%, however many tasks there are', () => {
    expect(useProjectDisplay(project({ percentCompleted: 0 })).taskSummary.value).toBe('Not Started');
    expect(useProjectDisplay(project({ taskCount: 250, percentCompleted: 0 })).taskSummary.value).toBe('Not Started');
  });

  it('is "<done>/<total> Tasks Executed" once work has started', () => {
    expect(useProjectDisplay(project({ taskCount: 10, percentCompleted: 40 })).taskSummary.value)
      .toBe('4/10 Tasks Executed');
    expect(useProjectDisplay(project({ taskCount: 3, percentCompleted: 33 })).taskSummary.value)
      .toBe('1/3 Tasks Executed');
    expect(useProjectDisplay(project({ taskCount: 100, percentCompleted: 37 })).taskSummary.value)
      .toBe('37/100 Tasks Executed');
  });

  it('is "About <done>/<total> Tasks Executed" with more than 100 tasks, where the count can be off', () => {
    expect(useProjectDisplay(project({ taskCount: 101, percentCompleted: 50 })).taskSummary.value)
      .toBe('About 51/101 Tasks Executed');
    // 58 of 150 tasks is 38.7%, sent as 39%, which reads back as 59 tasks.
    expect(useProjectDisplay(project({ taskCount: 150, percentCompleted: 39 })).taskSummary.value)
      .toBe('About 59/150 Tasks Executed');
  });
});

describe('useProjectDisplay completedTaskCount and progressPercent', () => {
  it('is taskCount × percentCompleted / 100 when that is a whole number of tasks', () => {
    expect(useProjectDisplay(project({ taskCount: 10, percentCompleted: 40 })).completedTaskCount.value).toBe(4);
    expect(useProjectDisplay(project({ taskCount: 25, percentCompleted: 100 })).completedTaskCount.value).toBe(25);
    expect(useProjectDisplay(project({ taskCount: 0, percentCompleted: 0 })).completedTaskCount.value).toBe(0);
  });

  it('rounds to the nearest task', () => {
    expect(useProjectDisplay(project({ taskCount: 3, percentCompleted: 33 })).completedTaskCount.value).toBe(1);
    expect(useProjectDisplay(project({ taskCount: 3, percentCompleted: 67 })).completedTaskCount.value).toBe(2);
    expect(useProjectDisplay(project({ taskCount: 7, percentCompleted: 57 })).completedTaskCount.value).toBe(4);
  });

  it('recovers the real count from the API\'s whole-number percentage for up to 100 tasks', () => {
    for (let total = 1; total <= 100; total += 1) {
      for (let done = 0; done <= total; done += 1) {
        const percentCompleted = apiPercentCompleted(done, total);

        expect(useProjectDisplay(project({ taskCount: total, percentCompleted })).completedTaskCount.value).toBe(done);
      }
    }
  });

  it('mirrors percentCompleted as progressPercent', () => {
    expect(useProjectDisplay(project({ percentCompleted: 0 })).progressPercent.value).toBe(0);
    expect(useProjectDisplay(project({ percentCompleted: 96 })).progressPercent.value).toBe(96);
  });
});

describe('completedTasksFromPercent', () => {
  it('gives the count and an exact "<done>/<total>" label for up to 100 tasks', () => {
    expect(completedTasksFromPercent(3, 33)).toEqual({ done: 1, approximate: false, label: '1/3' });
    expect(completedTasksFromPercent(100, 100)).toEqual({ done: 100, approximate: false, label: '100/100' });
    expect(completedTasksFromPercent(0, 0)).toEqual({ done: 0, approximate: false, label: '0/0' });
  });

  it('marks the count approximate above 100 tasks', () => {
    expect(completedTasksFromPercent(101, 50)).toEqual({ done: 51, approximate: true, label: 'About 51/101' });
    expect(completedTasksFromPercent(150, 39)).toEqual({ done: 59, approximate: true, label: 'About 59/150' });
  });

  it('agrees with the project card\'s count', () => {
    for (const [taskCount, percentCompleted] of [[3, 33], [40, 18], [150, 39], [1200, 7]] as const) {
      const display = useProjectDisplay(project({ taskCount, percentCompleted }));
      const completed = completedTasksFromPercent(taskCount, percentCompleted);

      expect(display.completedTaskCount.value).toBe(completed.done);
      expect(display.taskSummary.value).toBe(`${completed.label} Tasks Executed`);
    }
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
