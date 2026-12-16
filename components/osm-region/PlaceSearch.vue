<!--
  Test outline → generated in test/e2e/create-osm.spec.ts
  @test e2e: typing does not search; submitting the form searches Nominatim once and lists the results by display name
  @test e2e: selecting a result emits it (the page zooms the map to it and uses its polygon, or its bounding box when it has none, as the boundary) and marks it selected
  @test e2e: a search with no results says "No places found"; a failed search shows an error and keeps the form usable
-->
<template>
  <div class="place-search">
    <form
      class="place-search-form"
      role="search"
      @submit.prevent="search"
    >
      <label
        class="visually-hidden"
        :for="inputId"
      >
        Search for a place
      </label>
      <div class="input-group">
        <input
          :id="inputId"
          v-model="query"
          type="search"
          class="form-control"
          placeholder="City, county, neighborhood…"
          autocomplete="off"
        >
        <button
          class="btn btn-primary"
          type="submit"
          :disabled="!query.trim() || searching"
        >
          <app-spinner
            v-if="searching"
            size="sm"
          />
          <template v-else>Search</template>
        </button>
      </div>
    </form>

    <div
      v-if="error"
      class="alert alert-danger py-2 mt-2 mb-0"
      role="alert"
    >
      {{ error }}
    </div>
    <p
      v-else-if="searched && !searching && results.length === 0"
      class="place-search-empty"
      role="status"
    >
      No places found for “{{ lastQuery }}”. Try a different name.
    </p>

    <ul
      v-if="results.length > 0"
      class="place-search-results"
      aria-label="Search results"
    >
      <li
        v-for="place in results"
        :key="place.placeId"
      >
        <button
          type="button"
          class="place-search-result"
          :class="{ 'place-search-result-selected': place.placeId === selectedPlaceId }"
          :aria-pressed="place.placeId === selectedPlaceId"
          @click="select(place)"
        >
          <app-icon
            :variant="place.geometry ? 'crop_free' : 'place'"
            size="18"
            no-margin
            aria-hidden="true"
          />
          <span class="place-search-result-text">
            <span class="place-search-result-name">{{ place.displayName }}</span>
            <span class="place-search-result-meta">
              {{ describePlace(place) }}
            </span>
          </span>
        </button>
      </li>
    </ul>
    <p class="place-search-attribution">
      Search by <a
        href="https://nominatim.org/"
        target="_blank"
        rel="noopener"
      >Nominatim</a>, data © OpenStreetMap contributors.
    </p>
  </div>
</template>

<script setup lang="ts">
import { nominatimClient } from '~/services/index';

import type { NominatimPlace } from '~/services/nominatim';

interface Props {
  selectedPlaceId?: number | null;
}

withDefaults(defineProps<Props>(), {
  selectedPlaceId: null
});
const emit = defineEmits<{
  select: [place: NominatimPlace];
}>();

const inputId = useId();
// What's typed, and what we last searched for (for the "no results" message).
const query = ref('');
const lastQuery = ref('');
const results = ref<NominatimPlace[]>([]);
const searching = ref(false);
const searched = ref(false);
const error = ref<string | null>(null);
// Lets us cancel a search that's still running if a new one starts.
let controller: AbortController | null = null;

onBeforeUnmount(() => controller?.abort());

// Runs only when the user presses Search (or Enter). Nominatim's usage
// policy doesn't allow searching on every keystroke.
async function search() {
  const q = query.value.trim();

  if (!q) {
    return;
  }

  controller?.abort();
  controller = new AbortController();
  searching.value = true;
  error.value = null;
  lastQuery.value = q;

  try {
    results.value = await nominatimClient.search(q, { signal: controller.signal });
    searched.value = true;
  }
  catch (e) {
    // A newer search replaced this one; nothing to show.
    if (e instanceof DOMException && e.name === 'AbortError') {
      return;
    }

    results.value = [];
    error.value = e instanceof Error ? e.message : 'Place search failed.';
  }
  finally {
    searching.value = false;
  }
}

function select(place: NominatimPlace) {
  emit('select', place);
}

// The small grey line under each result, e.g. "boundary · administrative · outline".
function describePlace(place: NominatimPlace): string {
  const kind = [place.category, place.type]
    .filter(Boolean)
    .map(part => part.replace(/_/g, ' '))
    .join(' · ');

  return place.geometry ? `${kind} · outline` : `${kind} · bounding box`;
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.place-search-empty {
  margin: 10px 0 0;
  color: $text-secondary;
  font-size: 14px;
}

.place-search-results {
  max-height: 240px;
  margin: 10px 0 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
  border: 1px solid $border-card;
  border-radius: 8px;

  li + li {
    border-top: 1px solid $border-card;
  }
}

.place-search-result {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  width: 100%;
  padding: 8px 10px;
  color: $text-navy;
  text-align: left;
  background: $white;
  border: 0;

  &:hover,
  &:focus-visible {
    background: $purple-background-subtle;
  }

  :deep(.material-icons) {
    margin-top: 2px;
    color: $brand-accent;
  }
}

.place-search-result-selected {
  background: $purple-background-light;
  box-shadow: inset 3px 0 0 $primary;
}

.place-search-result-text {
  display: grid;
  gap: 2px;
  min-width: 0;
}

.place-search-result-name {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
}

.place-search-result-meta {
  color: $text-secondary;
  font-size: 12px;
  text-transform: capitalize;
}

.place-search-attribution {
  margin: 8px 0 0;
  color: $text-disabled;
  font-size: 11px;
}
</style>
