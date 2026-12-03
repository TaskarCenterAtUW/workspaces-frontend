import { describe, expect, it } from 'vitest';
import {
  buildPersistedTaskGrid,
  resolveProjectDescriptionHtml,
  resolveProjectInstructionsHtml,
  resolveProjectTaskProgress,
  resolveSelectedTaskAction
} from '~/util/project-detail';

import type { Polygon } from 'geojson';
import type { SelectedTaskActionContext } from '~/util/project-detail';
import type { WorkspaceProjectTaskListItem, WorkspaceProjectTaskStatus } from '~/types/projects';

type SelectedTask = Parameters<typeof resolveSelectedTaskAction>[0];

const ME = 'me-user-id';
const SOMEONE_ELSE = 'other-user-id';

function task(status: WorkspaceProjectTaskStatus, overrides: Partial<SelectedTask> = {}): SelectedTask {
  return {
    lastMapperId: null,
    lock: null,
    locked: false,
    status,
    taskNumber: 3,
    ...overrides
  };
}

function lockedBy(userId: string): Pick<SelectedTask, 'lock' | 'locked'> {
  return {
    lock: {
      user_id: userId,
      user_name: userId === ME ? 'Tester' : 'Avery',
      locked_at: '2026-12-01T10:00:00Z',
      expires_at: '2026-12-01T12:00:00Z'
    },
    locked: true
  } as Pick<SelectedTask, 'lock' | 'locked'>;
}

function context(overrides: Partial<SelectedTaskActionContext> = {}): SelectedTaskActionContext {
  return {
    canMap: true,
    canValidate: false,
    currentUserId: ME,
    mutatingTaskNumber: null,
    projectIsDraft: false,
    ...overrides
  };
}

function statuses(...values: WorkspaceProjectTaskStatus[]) {
  return values.map(status => ({ status }));
}

function square(x: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [[[x, 0], [x + 0.001, 0], [x + 0.001, 0.001], [x, 0.001], [x, 0]]]
  };
}

describe('resolveSelectedTaskAction', () => {
  it.each(['ready_for_mapping', 'needs_more_mapping'] as const)(
    'offers "Map a Task" on a %s task to anyone who can map',
    (status) => {
      expect(resolveSelectedTaskAction(task(status), context())).toEqual({
        busy: false,
        disabled: false,
        label: 'Map a Task',
        visible: true
      });
    }
  );

  it('offers "Validate Task" on a task awaiting validation only to those who can validate', () => {
    expect(resolveSelectedTaskAction(task('ready_for_validation'), context({ canValidate: true }))).toEqual({
      busy: false,
      disabled: false,
      label: 'Validate Task',
      visible: true
    });
    expect(resolveSelectedTaskAction(task('ready_for_validation'), context({ canMap: true, canValidate: false })).visible)
      .toBe(false);
  });

  it('offers no action on a completed task, in a draft project, or to a role that can\'t do the task\'s work', () => {
    const everyone = context({ canMap: true, canValidate: true });

    expect(resolveSelectedTaskAction(task('completed'), everyone).visible).toBe(false);
    expect(resolveSelectedTaskAction(task('ready_for_mapping'), { ...everyone, projectIsDraft: true }).visible)
      .toBe(false);
    expect(resolveSelectedTaskAction(task('ready_for_validation'), { ...everyone, projectIsDraft: true }).visible)
      .toBe(false);
    expect(resolveSelectedTaskAction(task('ready_for_mapping'), context({ canMap: false, canValidate: true })).visible)
      .toBe(false);
    expect(resolveSelectedTaskAction(task('needs_more_mapping'), context({ canMap: false, canValidate: true })).visible)
      .toBe(false);
  });

  it('is a disabled "Task Locked" while someone else holds the task\'s lock', () => {
    const mapping = resolveSelectedTaskAction(task('ready_for_mapping', lockedBy(SOMEONE_ELSE)), context());
    const validating = resolveSelectedTaskAction(
      task('ready_for_validation', lockedBy(SOMEONE_ELSE)),
      context({ canValidate: true })
    );

    expect(mapping).toMatchObject({ disabled: true, label: 'Task Locked', visible: true });
    expect(validating).toMatchObject({ disabled: true, label: 'Task Locked', visible: true });
  });

  it('keeps its work label and stays enabled on a task the user holds', () => {
    const mapping = resolveSelectedTaskAction(task('ready_for_mapping', lockedBy(ME)), context());
    const validating = resolveSelectedTaskAction(
      task('ready_for_validation', { ...lockedBy(ME), lastMapperId: SOMEONE_ELSE }),
      context({ canValidate: true })
    );

    expect(mapping).toMatchObject({ disabled: false, label: 'Map a Task', visible: true });
    expect(validating).toMatchObject({ disabled: false, label: 'Validate Task', visible: true });
  });

  it('is a disabled "Cannot Validate Own Mapping" on a task awaiting validation the user mapped last', () => {
    const action = resolveSelectedTaskAction(
      task('ready_for_validation', { lastMapperId: ME }),
      context({ canValidate: true })
    );

    expect(action).toMatchObject({ disabled: true, label: 'Cannot Validate Own Mapping', visible: true });
  });

  it('lets a validator validate a task someone else mapped last', () => {
    const action = resolveSelectedTaskAction(
      task('ready_for_validation', { lastMapperId: SOMEONE_ELSE }),
      context({ canValidate: true })
    );

    expect(action).toMatchObject({ disabled: false, label: 'Validate Task' });
  });

  it('is busy and disabled while a lock or unlock request runs for the selected task', () => {
    expect(resolveSelectedTaskAction(task('ready_for_mapping'), context({ mutatingTaskNumber: 3 })))
      .toMatchObject({ busy: true, disabled: true, label: 'Map a Task' });
  });

  it('is left alone by a request for another task', () => {
    expect(resolveSelectedTaskAction(task('ready_for_mapping'), context({ mutatingTaskNumber: 4 })))
      .toMatchObject({ busy: false, disabled: false });
  });
});

describe('resolveProjectTaskProgress', () => {
  it('counts the listed completed tasks, rounding the percent to the nearest whole percent', () => {
    expect(resolveProjectTaskProgress(statuses('completed', 'completed', 'ready_for_mapping'), 3)).toEqual({
      completed: 2,
      label: '2/3',
      percent: 67,
      total: 3
    });
    expect(resolveProjectTaskProgress(statuses('completed', 'ready_for_validation', 'needs_more_mapping'), 3))
      .toMatchObject({ completed: 1, label: '1/3', percent: 33 });
  });

  it('reads "0/0" and 0% with no tasks', () => {
    expect(resolveProjectTaskProgress([], 0)).toEqual({ completed: 0, label: '0/0', percent: 0, total: 0 });
  });

  it('counts out of the larger of the project\'s task count and the number listed', () => {
    expect(resolveProjectTaskProgress(statuses('completed'), 4))
      .toMatchObject({ completed: 1, label: '1/4', percent: 25, total: 4 });
    expect(resolveProjectTaskProgress(statuses('completed', 'ready_for_mapping', 'ready_for_mapping', 'completed'), 2))
      .toMatchObject({ completed: 2, label: '2/4', percent: 50, total: 4 });
  });

  it('gives no progress at all while the task list hasn\'t loaded', () => {
    expect(resolveProjectTaskProgress(null, 5)).toBeNull();
    expect(resolveProjectTaskProgress(null, 5, 40)).toBeNull();
  });

  it('takes the project cards\' count from a reported percent complete, and that percent', () => {
    expect(resolveProjectTaskProgress(statuses('ready_for_mapping', 'ready_for_mapping', 'ready_for_mapping', 'ready_for_mapping'), 4, 50))
      .toEqual({ completed: 2, label: '2/4', percent: 50, total: 4 });
  });

  it('marks a count taken from the percent "About" where it can be off', () => {
    expect(resolveProjectTaskProgress([], 250, 40))
      .toEqual({ completed: 100, label: 'About 100/250', percent: 40, total: 250 });
  });
});

describe('resolveProjectDescriptionHtml', () => {
  it('escapes markup, making a paragraph per block between blank lines and a line break per newline', () => {
    const description = 'Map every curb ramp.\nInclude the <b>tactile</b> paving.\n\nAsk Avery & "Sam" if it\'s unclear.';

    expect(resolveProjectDescriptionHtml(description)).toBe(
      '<p>Map every curb ramp.<br>Include the &lt;b&gt;tactile&lt;/b&gt; paving.</p>'
      + '<p>Ask Avery &amp; &quot;Sam&quot; if it&#39;s unclear.</p>'
    );
  });

  it('treats Windows and old Mac line endings as newlines, and blank lines holding spaces as blank', () => {
    expect(resolveProjectDescriptionHtml('One\r\nTwo\r \r\nThree\rFour')).toBe('<p>One<br>Two</p><p>Three<br>Four</p>');
  });

  it.each([null, undefined, '', '   \n\t '])('falls back when the description is %j', (description) => {
    expect(resolveProjectDescriptionHtml(description)).toBe('<p>Project description is not available.</p>');
  });
});

describe('resolveProjectInstructionsHtml', () => {
  it('passes the instructions\' HTML through', () => {
    const instructions = '<p>Use <strong>survey</strong> imagery.</p><ul><li>Check ramps</li></ul>';

    expect(resolveProjectInstructionsHtml(instructions)).toBe(instructions);
  });

  it.each(['', '  \n '])('falls back when the instructions are %j', (instructions) => {
    expect(resolveProjectInstructionsHtml(instructions)).toBe('<p>Project instructions are not available.</p>');
  });
});

describe('buildPersistedTaskGrid', () => {
  it('is a FeatureCollection of the tasks that have a geometry, each tagged with its taskNumber', () => {
    const tasks: Pick<WorkspaceProjectTaskListItem, 'geometry' | 'taskNumber'>[] = [
      { geometry: square(0), taskNumber: 1 },
      { taskNumber: 2 },
      { geometry: square(1), taskNumber: 3 }
    ];

    expect(buildPersistedTaskGrid(tasks)).toEqual({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', geometry: square(0), properties: { taskNumber: 1 } },
        { type: 'Feature', geometry: square(1), properties: { taskNumber: 3 } }
      ]
    });
  });

  it('is null when no task has a geometry', () => {
    expect(buildPersistedTaskGrid([{ taskNumber: 1 }, { taskNumber: 2 }])).toBeNull();
    expect(buildPersistedTaskGrid([])).toBeNull();
  });
});
