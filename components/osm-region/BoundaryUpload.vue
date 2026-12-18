<!--
  Test outline → generated in test/e2e/create-osm.spec.ts
  @test e2e: uploading a GeoJSON polygon (via the picker or a drop) emits it as the boundary and names the file
  @test e2e: an invalid upload (not JSON, no polygon, bad coordinates) shows the validation message and emits no boundary
  @test e2e: a file over MAX_UPLOAD_BYTES is refused with a message saying so, without being read
  @test e2e: a MultiPolygon or an upload holding more than one polygon is refused with a message asking for one Polygon
-->
<template>
  <div class="boundary-upload">
    <div
      class="boundary-upload-dropzone"
      :class="{ 'boundary-upload-dropzone-active': dragging }"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <input
        ref="fileInput"
        class="visually-hidden"
        type="file"
        accept=".json,.geojson,application/json,application/geo+json"
        aria-label="Upload a GeoJSON boundary file"
        @change="onFileChange"
      >
      <button
        class="boundary-upload-button"
        type="button"
        @click="fileInput?.click()"
      >
        <img
          :src="uploadIcon"
          alt=""
        >
        <span class="boundary-upload-copy">Choose a GeoJSON file or drop it here</span>
        <span class="boundary-upload-meta">A .geojson or .json file with one polygon in longitude/latitude, up to {{ maxUploadLabel }}. MultiPolygons are not supported.</span>
      </button>
    </div>

    <div
      v-if="fileName && !error"
      class="boundary-upload-file"
    >
      <app-icon
        variant="description"
        size="18"
        no-margin
        aria-hidden="true"
      />
      {{ fileName }}
    </div>
    <div
      v-if="error"
      class="alert alert-danger py-2 mt-2 mb-0"
      role="alert"
    >
      {{ error }}
    </div>
    <div
      v-else-if="warning"
      class="alert alert-warning py-2 mt-2 mb-0"
      role="status"
    >
      {{ warning }}
    </div>
  </div>
</template>

<script setup lang="ts">
import uploadIcon from '~/assets/img/upload.svg';
import { parseProjectWizardAoiFileContent } from '~/services/project-wizard-aoi';
import { MAX_POLYGON_BYTES, MAX_POLYGON_LABEL, plainAreaWarning } from '~/util/osm-region';

import type { OsmRegionBoundary } from '~/types/workspaces';

// Big enough for any sensible boundary; anything larger is probably a whole dataset.
// Same as the polygon limit: a file bigger than that can't hold a polygon we can send.
const MAX_UPLOAD_BYTES = MAX_POLYGON_BYTES;
const maxUploadLabel = MAX_POLYGON_LABEL;

const emit = defineEmits<{
  upload: [boundary: OsmRegionBoundary, fileName: string];
}>();

const fileInput = useTemplateRef<HTMLInputElement>('fileInput');
// True while a file is dragged over the drop area, to highlight it.
const dragging = ref(false);
const fileName = ref('');
const error = ref<string | null>(null);
const warning = ref<string | null>(null);

// A file picked with the file chooser.
function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];

  // Cleared so choosing the same file again (after fixing it) reads it again.
  input.value = '';

  if (file) {
    void readBoundary(file);
  }
}

// A file dropped onto the box.
function onDrop(event: DragEvent) {
  dragging.value = false;

  const file = event.dataTransfer?.files?.[0];

  if (file) {
    void readBoundary(file);
  }
}

// Reads the file and checks it holds a usable polygon. If it does, the page
// gets it; if not, we show what's wrong.
async function readBoundary(file: File) {
  fileName.value = file.name;
  error.value = null;
  warning.value = null;

  if (file.size > MAX_UPLOAD_BYTES) {
    error.value = `${file.name} is larger than ${maxUploadLabel}. Simplify the boundary and try again.`;
    return;
  }

  try {
    const content = await file.text();

    rejectMultiplePolygons(content);

    // Same coordinate and area checks as a project's area upload. Holes and
    // unrelated non-polygon features may still be ignored with a warning.
    const result = parseProjectWizardAoiFileContent(content);

    // Say in plain words what was left out of the file, if anything.
    warning.value = plainAreaWarning(result.warning, 'file');
    emit('upload', result.feature, file.name);
  }
  catch (e) {
    error.value = e instanceof Error ? e.message : 'The file could not be read.';
  }
}

// The shared AOI parser deliberately chooses the largest polygon from a
// multi-part upload. This flow must be stricter: importing its bbox would also
// include everything between disjoint polygons, which can be unexpectedly
// large. Count typed GeoJSON polygon geometries before normalizing the file.
function rejectMultiplePolygons(content: string) {
  let value: unknown;

  try {
    value = JSON.parse(content) as unknown;
  }
  catch {
    return; // The shared parser supplies the standard invalid-JSON message.
  }

  let polygonCount = 0;
  let hasMultiPolygon = false;
  const visited = new WeakSet<object>();

  function inspect(item: unknown) {
    if (!item || typeof item !== 'object' || visited.has(item)) {
      return;
    }

    visited.add(item);
    const record = item as Record<string, unknown>;

    if (record.type === 'MultiPolygon') {
      hasMultiPolygon = true;
      return;
    }

    if (record.type === 'Polygon') {
      polygonCount += 1;
      return;
    }

    for (const nested of Object.values(record)) {
      if (Array.isArray(nested)) {
        nested.forEach(inspect);
      }
      else {
        inspect(nested);
      }
    }
  }

  inspect(value);

  if (hasMultiPolygon || polygonCount > 1) {
    throw new Error('MultiPolygon boundaries are not supported. Upload a single Polygon.');
  }
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.boundary-upload-dropzone {
  border: 1.5px dashed $border-subtle;
  border-radius: 10px;
  background: $surface-subtle;
  transition: border-color 0.15s, background-color 0.15s;
}

.boundary-upload-dropzone-active {
  border-color: $brand-accent;
  background: $purple-background-light;
}

.boundary-upload-button {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 18px 12px;
  background: none;
  border: 0;

  img {
    width: 32px;
  }

  &:focus-visible {
    outline: 2px solid $brand-accent;
    outline-offset: 2px;
    border-radius: 10px;
  }
}

.boundary-upload-copy {
  color: $text-navy;
  font-size: 14px;
  font-weight: 600;
}

.boundary-upload-meta {
  color: $text-secondary;
  font-size: 12px;
  text-align: center;
}

.boundary-upload-file {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 8px;
  color: $text-navy;
  font-size: 14px;
  font-weight: 500;
}
</style>
