<template>
  <div
    ref="pickerRef"
    class="position-relative project-group-picker"
    @focusout="onFocusOut"
  >
    <input
      :id="props.id"
      v-model="searchText"
      type="text"
      class="form-select"
      role="combobox"
      aria-autocomplete="list"
      :aria-expanded="isOpen"
      :aria-controls="isOpen ? listboxId : undefined"
      :aria-activedescendant="activeOptionId"
      :disabled="props.disabled"
      :required="props.required"
      placeholder="Search project groups..."
      @focus="onFocus"
      @click="onInputClick"
      @input="onInput"
      @keydown="onKeydown"
    >
    <!-- click.prevent: inside a <label> (the merge page), a click on an option
         would otherwise be forwarded to the input and reopen the list. -->
    <div
      v-if="isOpen"
      class="pg-dropdown position-absolute w-100 mt-1"
      @mousedown.prevent
      @click.prevent
    >
      <div class="pg-header">
        <span
          v-if="projectGroups.length > 0"
          class="pg-count"
        >Showing all {{ projectGroups.length }} project group{{ projectGroups.length !== 1 ? 's' : '' }}</span>
      </div>
      <div
        ref="listRef"
        class="pg-list-wrap"
      >
        <!-- Kept out of the listbox, which may only contain options. -->
        <div
          v-if="projectGroups.length === 0"
          class="list-group list-group-flush"
        >
          <div class="list-group-item text-muted">
            No project groups found.
          </div>
        </div>
        <ul
          :id="listboxId"
          class="list-group list-group-flush"
          role="listbox"
          aria-label="Project groups"
        >
          <li
            v-for="(pg, index) in projectGroups"
            :id="optionId(index)"
            :key="pg.tdei_project_group_id"
            class="list-group-item list-group-item-action cursor-pointer"
            :class="{ 'highlighted': activeIndex === index, 'fw-bold': model === pg.tdei_project_group_id }"
            role="option"
            :aria-selected="model === pg.tdei_project_group_id"
            @click="selectGroup(pg.tdei_project_group_id)"
            @mouseenter="activeIndex = index"
          >
            {{ pg.name }}
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<script lang="ts">
</script>

<script setup lang="ts">
import { ref, watch, nextTick, useId } from 'vue'
import type { TdeiProjectGroupItem } from '~/types/tdei'

const STORAGE_KEY_PROJECT_GROUP = 'tdei-selected-project-group'

function loadCachedName(id: string): string | undefined {
  if (typeof window === 'undefined') return undefined
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY_PROJECT_GROUP)
    if (!raw) return undefined
    const stored = JSON.parse(raw) as { id: string; name: string }
    return stored.id === id ? stored.name : undefined
  } catch {
    return undefined
  }
}

function persistCachedName(id: string, name: string) {
  if (typeof window === 'undefined') return
  try {
    sessionStorage.setItem(STORAGE_KEY_PROJECT_GROUP, JSON.stringify({ id, name }))
  } catch { /* silently fail */ }
}

const props = withDefaults(defineProps<{ id?: string; disabled?: boolean; options: TdeiProjectGroupItem[]; rememberSelection?: boolean; required?: boolean }>(), {
  disabled: false,
  rememberSelection: false,
  required: false,
})

const model = defineModel<string | null | undefined>({ required: true })
const searchText = ref('')
const isOpen = ref(false)
const selectedGroupName = ref('')
const pickerRef = ref<HTMLElement | null>(null)
const listRef = ref<HTMLElement | null>(null)
const activeIndex = ref(-1)

const projectGroups = computed(() => {
  const query = searchText.value.trim().toLocaleLowerCase()
  const selectedName = selectedGroupName.value.trim().toLocaleLowerCase()

  // Show all groups until the user types a different name to search.
  if (!query || query === selectedName) return props.options

  return props.options.filter(group =>
    group.name.toLocaleLowerCase().includes(query)
  )
})

// Focus stays in the input; aria-activedescendant points screen readers at
// the highlighted option.
const baseId = useId()
const listboxId = `${baseId}-listbox`
const optionId = (index: number) => `${baseId}-option-${index}`
const activeOptionId = computed(() =>
  isOpen.value && projectGroups.value[activeIndex.value] ? optionId(activeIndex.value) : undefined
)

const onInputClick = () => {
  isOpen.value = true
}

const onInput = () => {
  isOpen.value = true
  activeIndex.value = -1
}

function syncDisplayName(): void {
  const currentId = model.value;
  if (!currentId) {
    searchText.value = '';
    selectedGroupName.value = '';
    return;
  }

  const pg = props.options.find(p => p.tdei_project_group_id === currentId);
  if (pg) {
    searchText.value = pg.name;
    selectedGroupName.value = pg.name;
    if (props.rememberSelection) {
      persistCachedName(pg.tdei_project_group_id, pg.name);
    }
    return;
  }

  if (props.rememberSelection) {
    const cached = loadCachedName(currentId);
    if (cached) {
      searchText.value = cached;
      selectedGroupName.value = cached;
      return;
    }
  }

  searchText.value = '';
  selectedGroupName.value = '';
}

watch(
  model,
  () => {
    if (!isOpen.value) {
      syncDisplayName();
    }
  },
  { immediate: true }
);

const selectGroup = (id: string) => {
  model.value = id
  closeDropdown()
}

const onFocus = (e: Event) => {
  isOpen.value = true
  const target = e.target as HTMLInputElement
  if (target) {
    target.select()
  }
}

const scrollToActive = () => {
  nextTick(() => {
    if (!listRef.value || activeIndex.value < 0) return
    const activeEl = listRef.value.querySelector(`[id="${optionId(activeIndex.value)}"]`) as HTMLElement
    if (activeEl) {
      const list = listRef.value
      const top = activeEl.offsetTop
      const bottom = top + activeEl.offsetHeight

      if (top < list.scrollTop) {
        list.scrollTop = top
      } else if (bottom > list.scrollTop + list.clientHeight) {
        list.scrollTop = bottom - list.clientHeight
      }
    }
  })
}

const onKeydown = (e: KeyboardEvent) => {
  if (!isOpen.value) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      onFocus(e)
      e.preventDefault()
    }
    return
  }

  if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (activeIndex.value < projectGroups.value.length - 1) {
      activeIndex.value++
      scrollToActive()
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (activeIndex.value > 0) {
      activeIndex.value--
      scrollToActive()
    }
  } else if (e.key === 'Enter') {
    e.preventDefault()
    if (activeIndex.value >= 0 && activeIndex.value < projectGroups.value.length) {
      const pg = projectGroups.value[activeIndex.value]
      if (pg) selectGroup(pg.tdei_project_group_id)
    }
  } else if (e.key === 'Escape') {
    e.preventDefault()
    closeDropdown()
  }
}

// Clearing the highlight means a reopened list can't send Enter to a group
// highlighted earlier.
const closeDropdown = () => {
  isOpen.value = false
  activeIndex.value = -1
  syncDisplayName()
}

const onFocusOut = (e: FocusEvent) => {
  if (!pickerRef.value?.contains(e.relatedTarget as Node)) {
    if (isOpen.value) closeDropdown()
  }
}

watch(
  () => props.options,
  (groups) => {
    if (groups.length > 0) {
      const pgId = model.value as string | undefined
      if (!pgId || !groups.some(pg => pg.tdei_project_group_id === pgId)) {
        model.value = groups[0]?.tdei_project_group_id
      }
      if (!isOpen.value) {
        syncDisplayName()
      }
    }
  },
  { immediate: true }
)
</script>

<style lang="scss" scoped>
@import "assets/scss/theme.scss";

.cursor-pointer {
  cursor: pointer;
}
.pg-dropdown {
  background: #fff;
  border: 1px solid rgba(0, 0, 0, 0.15);
  border-radius: 0.375rem;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  overflow: hidden;
  z-index: $zindex-popover;
}
.pg-header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 5px 12px;
  border-bottom: 1px solid $gray-200;
  background: $gray-100;
  min-height: 30px;
}
.pg-count {
  font-size: 0.74rem;
  color: $gray-700;
  flex: 1;
}
.pg-list-wrap {
  position: relative;
  max-height: 220px;
  overflow-y: auto;
}
.list-group-item.highlighted {
  background-color: rgba(13, 110, 253, 0.15);
  color: inherit;
}
</style>
