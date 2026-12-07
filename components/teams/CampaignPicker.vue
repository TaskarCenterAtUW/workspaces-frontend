<template>
  <div
    ref="pickerRef"
    class="campaign-picker position-relative"
    @focusout="onFocusOut"
  >
    <button
      :id="id"
      class="form-select text-start campaign-picker-toggle"
      type="button"
      :disabled="disabled"
      :aria-expanded="isOpen"
      :aria-controls="listboxId"
      :aria-activedescendant="activeDescendant"
      aria-haspopup="listbox"
      @click="toggleOpen"
      @keydown="onKeydown"
    >
      {{ selectedLabel }}
    </button>

    <div
      v-if="isOpen"
      class="campaign-dropdown position-absolute w-100 mt-1"
      @mousedown.prevent
    >
      <div class="campaign-header">
        <span class="campaign-count">
          <template v-if="total !== undefined">
            Showing {{ campaigns.length }} of {{ total }} campaigns
          </template>
          <template v-else>
            Showing {{ campaigns.length }} campaign{{ campaigns.length === 1 ? '' : 's' }}
          </template>
          <span
            v-if="hasMore && !loading"
            class="campaign-scroll-hint"
          >&#183; Scroll to continue loading</span>
        </span>
        <span
          v-if="loading"
          class="spinner-border spinner-border-sm ms-auto"
          role="status"
          aria-label="Loading campaigns"
        />
      </div>

      <div
        :id="listboxId"
        class="campaign-list-wrap"
        :class="{ 'campaign-has-more': hasMore && !loading }"
        role="listbox"
        @scroll="onScroll"
      >
        <ul class="list-group list-group-flush">
          <li
            v-for="(option, index) in options"
            :id="optionId(index)"
            :key="option.value"
            class="campaign-option list-group-item list-group-item-action"
            :class="{
              'highlighted': activeIndex === index,
              'fw-bold': model === option.value,
              'disabled': option.disabled,
              'cursor-pointer': !option.disabled
            }"
            role="option"
            :aria-selected="model === option.value"
            :aria-disabled="option.disabled"
            @click="selectOption(option.value)"
            @mouseenter="setActiveIndex(index)"
          >
            {{ option.text }}
          </li>

          <li
            v-if="campaigns.length === 0 && !loading"
            class="list-group-item text-muted"
          >
            No campaigns found.
          </li>
        </ul>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue';

import { campaignOptionLabel } from '~/util/team-invite';

import type { TdeiCampaign } from '~/types/tdei';
import type { WorkspaceTeamCampaign } from '~/types/workspaces';

interface Props {
  campaigns: TdeiCampaign[];
  disabled?: boolean;
  hasMore?: boolean;
  id?: string;
  linkedCampaign?: WorkspaceTeamCampaign | null;
  loading?: boolean;
  total?: number;
}

const NONE = '';

const props = withDefaults(defineProps<Props>(), {
  disabled: false,
  hasMore: false,
  id: undefined,
  linkedCampaign: null,
  loading: false,
  total: undefined
});
const emit = defineEmits<{ loadMore: [] }>();
const model = defineModel<string>({ required: true });

const pickerRef = ref<HTMLElement | null>(null);
const isOpen = ref(false);
const activeIndex = ref(-1);
const generatedId = useId();
const listboxId = computed(() => `${props.id || generatedId}-listbox`);
const activeDescendant = computed(() =>
  isOpen.value && activeIndex.value >= 0 ? optionId(activeIndex.value) : undefined
);

const options = computed(() => {
  const campaignOptions = [
    { value: NONE, text: 'None: only project-group members can join', disabled: false },
    ...props.campaigns.map(item => ({
      value: item.id,
      text: campaignOptionLabel(item),
      disabled: !item.usable
    }))
  ];

  if (props.linkedCampaign && !props.campaigns.some(item => item.id === props.linkedCampaign!.id)) {
    campaignOptions.push({
      value: props.linkedCampaign.id,
      text: `${props.linkedCampaign.code} (linked campaign)`,
      disabled: true
    });
  }

  return campaignOptions;
});

const selectedLabel = computed(() =>
  options.value.find(option => option.value === model.value)?.text
  ?? 'Select a campaign'
);

watch(isOpen, (open) => {
  if (!open) {
    activeIndex.value = -1;
    return;
  }

  const selectedIndex = options.value.findIndex(option => option.value === model.value);
  activeIndex.value = selectedIndex >= 0 ? selectedIndex : firstEnabledIndex();
});

function firstEnabledIndex(): number {
  return options.value.findIndex(option => !option.disabled);
}

function toggleOpen(): void {
  if (!props.disabled) {
    isOpen.value = !isOpen.value;
  }
}

function closeDropdown(): void {
  isOpen.value = false;
}

function setActiveIndex(index: number): void {
  if (!options.value[index]?.disabled) {
    activeIndex.value = index;
  }
}

function selectOption(value: string): void {
  const option = options.value.find(item => item.value === value);
  if (!option || option.disabled) {
    return;
  }

  model.value = value;
  closeDropdown();
}

function nextEnabledIndex(direction: 1 | -1): number {
  let index = activeIndex.value;
  while (index + direction >= 0 && index + direction < options.value.length) {
    index += direction;
    if (!options.value[index]?.disabled) {
      return index;
    }
  }
  return activeIndex.value;
}

function scrollToActive(): void {
  void nextTick(() => {
    const active = document.getElementById(optionId(activeIndex.value));
    active?.scrollIntoView({ block: 'nearest' });
  });
}

function optionId(index: number): string {
  return `${listboxId.value}-option-${index}`;
}

function onKeydown(event: KeyboardEvent): void {
  if (!isOpen.value && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
    event.preventDefault();
    isOpen.value = true;
    return;
  }

  if (!isOpen.value) {
    return;
  }

  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    activeIndex.value = nextEnabledIndex(event.key === 'ArrowDown' ? 1 : -1);
    scrollToActive();
  }
  else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    const option = options.value[activeIndex.value];
    if (option) {
      selectOption(option.value);
    }
  }
  else if (event.key === 'Escape') {
    event.preventDefault();
    closeDropdown();
  }
}

function onFocusOut(event: FocusEvent): void {
  if (!pickerRef.value?.contains(event.relatedTarget as Node | null)) {
    closeDropdown();
  }
}

function onScroll(event: Event): void {
  const target = event.target as HTMLElement;
  if (
    props.hasMore
    && !props.loading
    && target.scrollTop + target.clientHeight >= target.scrollHeight * 0.8
  ) {
    emit('loadMore');
  }
}
</script>

<style lang="scss" scoped>
@import "assets/scss/theme.scss";

.campaign-picker-toggle {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.campaign-dropdown {
  background: #fff;
  border: 1px solid rgba(0, 0, 0, 0.15);
  border-radius: 0.375rem;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.12);
  overflow: hidden;
  z-index: $zindex-popover;
}

.campaign-header {
  align-items: center;
  background: $gray-100;
  border-bottom: 1px solid $gray-200;
  display: flex;
  gap: 8px;
  min-height: 30px;
  padding: 5px 12px;
}

.campaign-count {
  color: $gray-700;
  flex: 1;
  font-size: 0.74rem;
}

.campaign-scroll-hint {
  color: $primary;
}

.campaign-list-wrap {
  max-height: 220px;
  overflow-y: auto;
  position: relative;
}

.campaign-list-wrap.campaign-has-more::after {
  background: linear-gradient(to bottom, transparent, rgba(255, 255, 255, 0.95));
  bottom: 0;
  content: '';
  display: block;
  height: 44px;
  margin-top: -44px;
  pointer-events: none;
  position: sticky;
}

.cursor-pointer {
  cursor: pointer;
}

.campaign-option.highlighted {
  background-color: rgba(13, 110, 253, 0.15);
  color: inherit;
}
</style>
