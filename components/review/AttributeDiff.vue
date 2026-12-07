<!--
  Test outline → generated in test/unit/components/ReviewAttributeDiff.test.ts
  @test unit: the header reads "<type> #<id> <created|modified|deleted|unchanged> by <user of the new version>", "unchanged" being for a noop action
  @test unit: element types read Node/Edge/Relation in an OSW workspace and Stop/Pathway/Relation in a pathways one
  @test unit: the metadata table lists version, timestamp, changeset and username, with a "Previous" column of old values only when there is an old version
  @test unit: tags from both versions are listed once each, sorted by key
  @test unit: an added tag is marked "+" on a table-success row with its new value; a removed tag "-" on a table-danger row with its old value
  @test unit: a changed tag is marked "~" on a table-warning row showing "old → new"; an unchanged tag has no marker, highlight or arrow
  @test unit: a tag whose value is an empty string counts as absent: emptying a tag shows it removed, and filling an empty one shows it added
  @test unit: with an imageUrl, a "View photo submission" button emits open-photo; without one there is no button
-->
<template>
  <section class="diff-attributes">
    <!--
    For small screens, display a button to view the photo submission. Otherwise
    we'll display a thumbnail as a separate component (FeatureImage.vue).
    -->
    <div
      v-if="props.imageUrl"
      class="d-lg-none"
    >
      <button
        class="diff-attributes__photo-btn"
        type="button"
        @click="emit('open-photo')"
      >
        <app-icon variant="photo_camera" />
        <span class="diff-attributes__photo-label">View photo submission</span>
      </button>
    </div>

    <header>
      <app-icon :variant="elementIcon" />
      {{ elementType }}
      <strong>#{{ elementId }}</strong>
      {{ elementAction }} by
      <strong>{{ props.diff.new.user }}</strong>
    </header>

    <div class="metadata-table-wrapper">
      <table class="table table-sm table-striped">
        <thead>
          <tr>
            <th />
            <th v-if="props.diff.old">
              Previous
            </th>
            <th>Current</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="(value, key) in metadataDiff"
            :key="key"
          >
            <th>{{ key }}</th>
            <td v-if="props.diff.old">
              {{ value.old }}
            </td>
            <td>{{ value.new }}</td>
          </tr>
        </tbody>
      </table>
    </div><!-- .metadata-table-wrapper -->

    <div class="tag-table-wrapper">
      <table class="table table-sm table-striped">
        <thead>
          <tr>
            <th />
            <th colspan="2">
              Attribute
            </th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="[key, vals] in tagDiff"
            :key="key"
            :class="tagClass(vals)"
          >
            <th v-if="!vals.new">
              -
            </th>
            <th v-else-if="!vals.old">
              +
            </th>
            <th v-else-if="vals.new !== vals.old">
              ~
            </th>
            <th v-else />
            <th>{{ key }}</th>
            <td>=</td>
            <td v-if="!vals.new">
              {{ vals.old }}
            </td>
            <td v-else-if="!vals.old || vals.old === vals.new">
              {{ vals.new }}
            </td>
            <td v-else>
              <span class="text-delete">{{ vals.old }}</span>
              &rarr;
              <span class="text-create">{{ vals.new }}</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div><!-- .tag-table-wrapper -->
  </section>
</template>

<script lang="ts">
</script>

<script setup lang="ts">
import { formatShort } from '~/util/time';
import type { AdiffAction } from '~/types/adiff';
import type { WorkspaceType } from '~/types/workspaces';

const displayTypeMap = {
  osw: {
    node: 'Node',
    way: 'Edge',
    relation: 'Relation',
  },
  pathways: {
    node: 'Stop',
    way: 'Pathway',
    relation: 'Relation',
  },
};

// A "noop" action is an element the diff includes without changing it.
const displayActionMap = {
  create: 'created',
  modify: 'modified',
  delete: 'deleted',
  noop: 'unchanged'
};

const elementIconMap = {
  create: 'add_circle_outline',
  modify: 'change_circle',
  delete: 'cancel',
  noop: 'radio_button_unchecked'
};

interface TagMapItem {
  old: string | undefined;
  new: string | undefined;
}

class TagMap {
  #map: Map<string, TagMapItem>;

  constructor() {
    this.#map = new Map();
  }

  getTag(tag: string) {
    let entry = this.#map.get(tag);

    if (!entry) {
      entry = { old: '', new: '' };
      this.#map.set(tag, entry);
    }

    return entry;
  }

  toArray() {
    return [...this.#map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }
}

interface Props {
  datasetType: WorkspaceType;
  diff: AdiffAction;
  imageUrl?: string;
}

const props = defineProps<Props>();
const emit = defineEmits(['open-photo']);

const elementId = computed(() => props.diff.new?.id ?? props.diff.old?.id);
const elementType = computed(() => {
  const map = props.datasetType === 'pathways'
    ? displayTypeMap.pathways
    : displayTypeMap.osw;
  const featureType = props.diff.new?.type ?? props.diff.old?.type;

  return map[featureType];
});
const elementAction = computed(() => displayActionMap[props.diff.type]);
const elementIcon = computed(() => elementIconMap[props.diff.type]);

const metadataDiff = computed(() => ({
  version: {
    old: props.diff.old?.version,
    new: props.diff.new.version,
  },
  timestamp: {
    old: props.diff.old ? formatShort(new Date(props.diff.old.timestamp)) : undefined,
    new: formatShort(new Date(props.diff.new.timestamp)),
  },
  changeset: {
    old: props.diff.old?.changeset,
    new: props.diff.new.changeset,
  },
  username: {
    old: props.diff.old?.user,
    new: props.diff.new.user,
  },
}));

const tagDiff = computed(() => {
  const tagMap = new TagMap();

  if (props.diff.old) {
    for (const key in props.diff.old.tags) {
      tagMap.getTag(key).old = props.diff.old.tags[key];
    }
  }

  for (const key in props.diff.new.tags) {
    tagMap.getTag(key).new = props.diff.new.tags[key];
  }

  return tagMap.toArray();
});

function tagClass(vals: TagMapItem) {
  if (!vals.old) {
    return 'table-success';
  }
  if (!vals.new) {
    return 'table-danger';
  }
  if (vals.old !== vals.new) {
    return 'table-warning';
  }
}
</script>

<style lang="scss">
@import "assets/scss/theme.scss";

.diff-attributes {
  position: absolute;
  min-width: 25rem;
  max-width: 50%;
  bottom: 2rem;
  right: 0.6rem;
  overflow: hidden;
  font-size: 0.875em;

  @include media-breakpoint-down(md) {
    & {
      min-width: 0;
      max-width: calc(100vw - 1.2rem);
    }
  }

  > * {
    background: var(--bs-body-bg);
    box-shadow: var(--bs-box-shadow);
    border-radius: var(--bs-border-radius);
    margin-bottom: 0.5rem;
  }

  &__photo-btn {
    display: flex;
    align-items: center;
    width: 100%;
    background: none;
    border: none;
    padding: 0.5em;
    gap: 0.25em;
    cursor: pointer;
    text-align: left;

    &:hover .diff-attributes__photo-label {
      color: var(--bs-link-hover-color);
    }

    i {
      margin-top: 0;
    }
  }

  &__photo-label {
    color: var(--bs-link-color);
    text-decoration: underline;
    text-underline-offset: 2px;
  }

  header {
    padding: 0.25em 0.5em;
  }

  table {
    margin: 0;
  }

  tbody th {
    font-weight: normal;
  }

  th, td {
    line-height: 1;
  }

  th:first-child {
    padding-left: 0.5em;
  }

  .metadata-table-wrapper,
  .tag-table-wrapper {
    max-height: calc(70vh - $navbar-height - 5rem);
    overflow: auto;
  }

  .metadata-table-wrapper th:first-child {
    text-transform: capitalize;
  }

  .tag-table-wrapper tbody {
    font-family: monospace;
  }

  .table-success {
    --bs-table-bg: #{lighten($review-create-color, 35%)};
    --bs-table-striped-bg: #{lighten($review-create-color, 31%)};
    --bs-table-border-color: #{lighten($review-create-color, 20%)};
    --bs-table-color: #{darken($review-create-color, 32%)};
    --bs-table-striped-color: #{darken($review-create-color, 30%)};
  }
  .table-warning {
    --bs-table-bg: #{lighten($review-modify-color, 46%)};
    --bs-table-striped-bg: #{lighten($review-modify-color, 43%)};
    --bs-table-border-color: #{lighten($review-modify-color, 30%)};
    --bs-table-color: #{darken($review-modify-color, 22%)};
    --bs-table-striped-color: #{darken($review-modify-color, 20%)};
  }
  .table-danger {
    --bs-table-bg: #{lighten($review-delete-color, 40%)};
    --bs-table-striped-bg: #{lighten($review-delete-color, 35%)};
    --bs-table-border-color: #{lighten($review-delete-color, 32%)};
    --bs-table-color: #{darken($review-delete-color, 10%)};
    --bs-table-striped-color: #{darken($review-delete-color, 15%)};
  }
}
</style>
