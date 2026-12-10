<template>
  <section
    class="project-detail-task-action-bar"
    aria-label="Selected task actions"
  >
    <button
      class="btn btn-link project-detail-task-action-close"
      type="button"
      @click="$emit('close')"
    >
      <app-icon
        variant="close"
        size="20"
        no-margin
      />
      Close
    </button>

    <div class="project-detail-task-action-summary">
      <div class="project-detail-task-action-copy">
        <span>Selected Task</span>
        <strong>{{ task.label }}</strong>
      </div>

      <div class="project-detail-task-action-status">
        <span>Current Status</span>
        <strong>
          <span
            class="project-detail-task-action-status-swatch"
            :class="`project-detail-task-action-status-${task.status}`"
          />
          {{ statusLabel }}
        </strong>
      </div>
    </div>

    <!-- Opens the task in its editor: for an OSW workspace, Rapid 3 (the default) or Rapid 2 (legacy) -->
    <rapid-editor-dropdown
      v-if="showActionButton"
      class="project-detail-task-action"
      :workspace-type="workspaceType"
      :variant="null"
      button-class="project-detail-task-action-primary"
      toggle-class="project-detail-task-action-toggle"
      :disabled="actionDisabled"
      @open="$emit('action', $event)"
    >
      <app-spinner
        v-if="busy"
        size="sm"
      />
      <template v-else>
        {{ actionLabel }}
      </template>
    </rapid-editor-dropdown>
  </section>
</template>

<script setup lang="ts">
import type { WorkspaceProjectTaskListItem } from '~/types/projects';
import type { WorkspaceType } from '~/types/workspaces';
import type { RapidEditor } from '~/util/osm';

interface Props {
  actionDisabled: boolean;
  actionLabel: string;
  busy: boolean;
  showActionButton: boolean;
  statusLabel: string;
  task: WorkspaceProjectTaskListItem;
  workspaceType: WorkspaceType;
}

defineProps<Props>();

defineEmits<{
  action: [editor: RapidEditor];
  close: [];
}>();
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.project-detail-task-action-bar {
  min-height: 90px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1.5rem;
  padding: 1rem 2.2rem;
  background: rgba(255, 255, 255, 0.98);
  border: 1px solid rgba($text-navy, 0.12);
  border-top: 0;
  border-radius: 0 0 1rem 1rem;
  box-shadow: 0 -0.6rem 1.8rem rgba($text-navy, 0.08);
  backdrop-filter: blur(8px);
}

.project-detail-task-action-close {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0;
  color: #db4b4b;
  font-size: 1rem;
  font-weight: 700;
  text-decoration: none;
}

.project-detail-task-action-close:hover,
.project-detail-task-action-close:focus-visible {
  color: #c93c3c;
}

.project-detail-task-action-summary {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2rem;
}

.project-detail-task-action-copy,
.project-detail-task-action-status {
  display: grid;
  gap: 0.28rem;
  min-width: 0;
}

.project-detail-task-action-copy span,
.project-detail-task-action-status span {
  color: $text-secondary;
  font-size: 14px;
  font-weight: 500;
}

.project-detail-task-action-copy strong,
.project-detail-task-action-status strong {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  color: $text-navy;
  font-size: 1rem;
  font-weight: 700;
}

.project-detail-task-action-status {
  padding-left: 1.8rem;
  border-left: 1px solid rgba($text-navy, 0.12);
}

.project-detail-task-action-status-swatch {
  width: 1rem;
  height: 1rem;
  flex-shrink: 0;
  border: 1px solid rgba(90, 96, 123, 0.12);
}

.project-detail-task-action-status-ready_for_mapping {
  background: #fde9aa;
}

.project-detail-task-action-status-ready_for_validation {
  background: #a8d8f8;
}

.project-detail-task-action-status-needs_more_mapping {
  background: #f8be90;
}

.project-detail-task-action-status-completed {
  background: #aae8cd;
}

// The action's buttons are inside the editor dropdown, so reached with :deep(). Bootstrap's
// button group squares off the corners where its two buttons meet.
.project-detail-task-action-bar :deep(.project-detail-task-action-primary),
.project-detail-task-action-bar :deep(.project-detail-task-action-toggle) {
  min-height: 3.35rem;
  color: #ffffff;
  font-size: 1rem;
  font-weight: 700;
  background: #4d158d;
  border: 1px solid #4d158d;
  border-radius: 0.55rem;
}

.project-detail-task-action-bar :deep(.project-detail-task-action-primary) {
  min-width: 11.5rem;
  padding-inline: 1.5rem;
}

.project-detail-task-action-bar :deep(.project-detail-task-action-toggle) {
  border-left-color: rgba(255, 255, 255, 0.35);
}

.project-detail-task-action-bar :deep(.project-detail-task-action-primary:hover:not(:disabled)),
.project-detail-task-action-bar :deep(.project-detail-task-action-primary:focus-visible:not(:disabled)),
.project-detail-task-action-bar :deep(.project-detail-task-action-toggle:hover:not(:disabled)),
.project-detail-task-action-bar :deep(.project-detail-task-action-toggle:focus-visible:not(:disabled)) {
  color: #ffffff;
  background: #421178;
  border-color: #421178;
}

.project-detail-task-action-bar :deep(.project-detail-task-action-primary:disabled),
.project-detail-task-action-bar :deep(.project-detail-task-action-toggle:disabled) {
  opacity: 0.62;
}

@include media-breakpoint-down(xl) {
  .project-detail-task-action-bar {
    padding-left: 1.75rem;
    padding-right: 1.75rem;
  }
}

@include media-breakpoint-down(lg) {
  .project-detail-task-action-bar {
    flex-wrap: wrap;
    padding: 1rem 1.75rem;
    position: fixed;
    bottom: 0px;
    width: 100%
  }

  // .project-detail-task-action-summary {
  //   justify-content: flex-start;
  // }
}

@include media-breakpoint-down(md) {
  // .project-detail-task-action-summary {
  //   width: 100%;
  //   flex-direction: column;
  //   align-items: flex-start;
  //   gap: 1rem;
  // }

  .project-detail-task-action-status {
    padding-left: 0;
    border-left: 0;
  }
}

@include media-breakpoint-down(sm) {
  .project-detail-task-action-bar {
    padding: 1rem;
  }

  .project-detail-task-action {
    width: 100%;
  }

  .project-detail-task-action-bar :deep(.project-detail-task-action-primary) {
    flex: 1;
  }
}
</style>
