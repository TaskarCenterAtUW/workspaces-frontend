<!--
  Test outline → generated in test/unit/components/ProjectGroupPicker.test.ts
  @test unit: the selected group's name is in the input as soon as it mounts; with no selection, or one not among the options, it selects the first option (emitting update:modelValue) and shows its name: on mount, when the options change, and when the parent sets no group or one that isn't among them (rather than showing that group's saved name or a blank); with an empty options list it selects nothing and the empty input shows "Search project groups..."
  @test unit: when the parent changes the selection while the list is closed, the input shows the new group's name, or the first option's if the new group isn't among the options; while the list is open, the selection still changes (to the first option for a group not among them), but the typed text stays until the list closes
  @test unit: focusing the input opens the list and selects the input's text; clicking the input while the list is closed (e.g. after Escape or a pick) reopens it; the list shows every option, the selected one in bold, under "Showing all N project groups" ("1 project group" for one)
  @test unit: typing opens the list if it was closed and filters the options by name, ignoring case and surrounding spaces, and the header counts the matches; the selected group's own name or an empty input lists them all again; no match shows "No project groups found."
  @test unit: clicking an option emits update:modelValue with its id, closes the list and shows its name in the input, also when the picker sits inside a <label> (as on the merge page)
  @test unit: ArrowDown or ArrowUp on the closed input opens the list; while open they move the highlight, stopping at the last/first; hovering an option highlights it and typing clears the highlight; while the list is open, Enter picks the highlighted option without submitting the form, and does nothing when none is highlighted
  @test unit: reopening the list never brings back an old highlight: Enter right after reopening keeps the selected group, also after a pick from a filtered list or after Escape
  @test unit: moving the highlight past the visible part of the list scrolls the list just far enough to show it, downward or upward
  @test unit: Escape, or focus leaving the picker, closes the list without changing the selection and puts the selected group's name back in place of typed text; focus moving within the picker, or pressing on the list, keeps the list open and focus in the input
  @test unit: disabled disables the input; id goes on the input, so a label pointing at that id names it; required, which the create and export pages pass, makes the input required
  @test unit: with rememberSelection, whenever the input shows the selected group's name (on mount, after a pick, when the list closes), its id and name are saved in sessionStorage "tdei-selected-project-group"; with an empty options list, the saved name is shown if its id is the selected one, else the input is empty; unreadable or full storage is ignored; without rememberSelection, storage is never touched
  @test unit: screen readers get combobox semantics: the input has role combobox, aria-expanded and aria-controls pointing at the list, the list is a listbox of options, the selected group is marked aria-selected and the highlighted one is announced through aria-activedescendant
-->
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
  required: false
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
const baseId = useId();
const listboxId = `${baseId}-listbox`;
const optionId = (index: number) => `${baseId}-option-${index}`;
const activeOptionId = computed(() =>
  isOpen.value && projectGroups.value[activeIndex.value] ? optionId(activeIndex.value) : undefined
);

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

// While there are options, one of them is selected: with none selected, or a
// group that isn't among them (on mount, when the options change, or when the
// page sets one), the first. Its name shows once the page takes the update.
watch(
  [model, () => props.options],
  ([pgId, groups]) => {
    if (groups.length > 0 && !groups.some(pg => pg.tdei_project_group_id === pgId)) {
      model.value = groups[0]!.tdei_project_group_id;
    }
    if (!isOpen.value) {
      syncDisplayName();
    }
  },
  { immediate: true }
);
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
