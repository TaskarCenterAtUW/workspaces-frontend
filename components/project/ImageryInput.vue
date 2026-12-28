<template>
  <div class="project-imagery-input">
    <section
      class="project-imagery-options"
      aria-labelledby="workspace-imagery-heading"
    >
      <div class="project-imagery-options-header">
        <div>
          <h3 id="workspace-imagery-heading">Choose from workspace imagery</h3>
          <p>Use an imagery source already configured for this workspace.</p>
        </div>
        <app-spinner
          v-if="loading"
          size="sm"
        />
      </div>

      <div
        v-if="loadError"
        class="project-imagery-message project-imagery-message-error"
        role="status"
      >
        <span>Workspace imagery could not be loaded.</span>
        <button
          type="button"
          class="btn btn-sm btn-outline-primary"
          @click="loadWorkspaceImagery"
        >
          Try again
        </button>
      </div>

      <p
        v-else-if="!loading && sources.length === 0"
        class="project-imagery-message"
      >
        This workspace has no custom imagery options. You can enter imagery JSON below.
      </p>

      <fieldset
        v-else-if="sources.length > 0"
        class="project-imagery-source-list"
      >
        <legend class="visually-hidden">Workspace imagery sources</legend>
        <label
          v-for="(source, index) in sources"
          :key="`${source.id}-${index}`"
          class="project-imagery-source"
          :class="{ 'project-imagery-source-selected': selectedSourceIndex === index }"
        >
          <input
            type="radio"
            :name="`${id}-workspace-source`"
            :value="index"
            :checked="selectedSourceIndex === index"
            @change="selectSource(source)"
          >
          <span class="project-imagery-source-copy">
            <strong>{{ source.name }}</strong>
            <span v-if="source.description">{{ source.description }}</span>
          </span>
          <span
            v-if="selectedSourceIndex === index"
            class="project-imagery-selected-label"
          >Selected</span>
        </label>
      </fieldset>
    </section>

    <div
      class="project-imagery-divider"
      aria-hidden="true"
    >
      <span>or</span>
    </div>

    <div class="project-imagery-manual">
      <label
        :for="id"
        class="project-imagery-manual-label"
      >Enter imagery JSON manually</label>
      <textarea
        :id="id"
        :value="modelValue"
        class="form-control project-imagery-textarea"
        :class="{ 'is-invalid': error }"
        :rows="rows"
        :placeholder="placeholder"
        :aria-describedby="error ? `${id}-error` : undefined"
        :aria-invalid="Boolean(error)"
        @input="updateValue(($event.target as HTMLTextAreaElement).value)"
      />
      <p
        v-if="error"
        :id="`${id}-error`"
        class="project-imagery-field-error"
        role="alert"
      >
        {{ error }}
      </p>
      <p
        v-else-if="validating"
        class="project-imagery-field-help"
        aria-live="polite"
      >
        Validating custom imagery...
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { workspacesClient } from '~/services/index';

import type { ImagerySource } from '~/types/imagery';

interface Props {
  error: string | null;
  id: string;
  modelValue: string;
  placeholder?: string;
  rows?: number;
  validating: boolean;
  workspaceId: number;
}

const props = withDefaults(defineProps<Props>(), {
  placeholder: 'Paste a custom imagery object or array. The first array entry will be used.',
  rows: 8
});
const emit = defineEmits<{
  'update:modelValue': [value: string];
}>();

const loadError = ref(false);
const loading = ref(true);
const sources = ref<ImagerySource[]>([]);

const selectedSourceIndex = computed(() => {
  const current = parseSelectedSource(props.modelValue);
  if (!current) return -1;

  return sources.value.findIndex(source => jsonValuesEqual(source, current));
});

onMounted(loadWorkspaceImagery);

async function loadWorkspaceImagery() {
  loading.value = true;
  loadError.value = false;

  try {
    const settings = await workspacesClient.getImagerySettings(props.workspaceId);
    sources.value = Array.isArray(settings.definition) ? settings.definition : [];
  }
  catch (error) {
    console.warn('Could not load workspace imagery options:', error);
    sources.value = [];
    loadError.value = true;
  }
  finally {
    loading.value = false;
  }
}

function parseSelectedSource(value: string): Partial<ImagerySource> | null {
  try {
    const parsed: unknown = JSON.parse(value);
    const selected = Array.isArray(parsed) ? parsed[0] : parsed;
    return selected !== null && typeof selected === 'object'
      ? selected as Partial<ImagerySource>
      : null;
  }
  catch {
    return null;
  }
}

function jsonValuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;

  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left)
      && Array.isArray(right)
      && left.length === right.length
      && left.every((value, index) => jsonValuesEqual(value, right[index]));
  }

  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }

  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);

  return leftKeys.length === rightKeys.length
    && leftKeys.every(key => Object.hasOwn(rightRecord, key)
      && jsonValuesEqual(leftRecord[key], rightRecord[key]));
}

function selectSource(source: ImagerySource) {
  emit('update:modelValue', JSON.stringify(source, null, 2));
}

function updateValue(value: string) {
  emit('update:modelValue', value);
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.project-imagery-input {
  display: grid;
  gap: 1rem;
}

.project-imagery-options {
  display: grid;
  gap: 0.85rem;
  padding: 1rem;
  border: 1px solid rgba($text-navy, 0.14);
  border-radius: 0.75rem;
  background: rgba($light, 0.45);
}

.project-imagery-options-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
}

.project-imagery-options-header h3,
.project-imagery-options-header p,
.project-imagery-message,
.project-imagery-field-error,
.project-imagery-field-help {
  margin: 0;
}

.project-imagery-options-header h3 {
  color: $text-navy;
  font-size: 0.98rem;
  font-weight: 700;
}

.project-imagery-options-header p,
.project-imagery-message,
.project-imagery-source-copy span,
.project-imagery-field-help {
  color: #657091;
  font-size: 0.88rem;
  line-height: 1.45;
}

.project-imagery-message-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}

.project-imagery-source-list {
  max-height: 18rem;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 0.55rem;
  overflow-y: auto;
  border: 0;
}

.project-imagery-source {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 0.75rem;
  padding: 0.8rem;
  border: 1px solid rgba($text-navy, 0.12);
  border-radius: 0.55rem;
  background: #fff;
  cursor: pointer;
}

.project-imagery-source:hover,
.project-imagery-source-selected {
  border-color: rgba($primary, 0.75);
  background: rgba($primary, 0.05);
}

.project-imagery-source-copy {
  min-width: 0;
  display: grid;
  gap: 0.15rem;
}

.project-imagery-source-copy strong {
  color: $text-navy;
  overflow-wrap: anywhere;
}

.project-imagery-selected-label {
  color: $primary;
  font-size: 0.78rem;
  font-weight: 700;
  text-transform: uppercase;
}

.project-imagery-divider {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: #747d99;
  font-size: 0.82rem;
  text-transform: uppercase;
}

.project-imagery-divider::before,
.project-imagery-divider::after {
  height: 1px;
  flex: 1;
  background: rgba($text-navy, 0.14);
  content: '';
}

.project-imagery-manual {
  display: grid;
  gap: 0.55rem;
}

.project-imagery-manual-label {
  font-weight: 600;
}

.project-imagery-textarea {
  min-height: 13rem;
  resize: vertical;
  font-family: ui-monospace, SFMono-Regular, SF Mono, Menlo, monospace;
  font-size: 0.92rem;
}

.project-imagery-field-error,
.project-imagery-field-help {
  font-size: 0.88rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.project-imagery-field-error {
  color: #c7393a;
}
</style>
