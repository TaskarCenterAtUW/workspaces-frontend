<!--
  Test outline → generated in test/unit/components/AppSelect.test.ts
  @test unit: the toggle shows the label of the option whose value equals v-model, or the placeholder when none does (e.g. null)
  @test unit: clicking the toggle opens the option list (aria-expanded="true") with the current value marked selected; clicking again closes it
  @test unit: clicking an option sets v-model to its value and closes the list
  @test unit: on the closed toggle, ArrowDown, ArrowUp, Enter or Space opens the list with the current option active (the first if none)
  @test unit: while open, ArrowDown/ArrowUp move the active option, stopping at the last/first; Enter or Space picks it; Escape closes without changing v-model
  @test unit: focus leaving the component closes the list; focus moving to one of its options does not
  @test unit: when disabled, the toggle is disabled and neither clicks nor keys open the list
-->
<template>
  <div
    ref="rootRef"
    class="tdei-select"
    :class="{ 'tdei-select-open': isOpen, 'tdei-select-disabled': disabled }"
    @focusout="onFocusOut"
  >
    <button
      :id="id"
      class="tdei-select-toggle"
      type="button"
      :disabled="disabled"
      :aria-expanded="isOpen"
      :aria-label="ariaLabel"
      @click="toggleOpen"
      @keydown="onKeydown"
    >
      <span class="tdei-select-value">
        {{ selectedLabel }}
      </span>
      <app-icon
        :variant="isOpen ? 'expand_less' : 'expand_more'"
        size="20"
        no-margin
      />
    </button>

    <div
      v-if="isOpen"
      class="tdei-select-menu"
      @mousedown.prevent
    >
      <button
        v-for="(option, index) in options"
        :key="String(option.value)"
        :ref="(el) => { if (el) optionRefs[index] = el as HTMLElement; }"
        class="tdei-select-option"
        :class="{
          'tdei-select-option-active': index === activeIndex,
          'tdei-select-option-selected': option.value === model
        }"
        type="button"
        @click="selectOption(option.value)"
        @mouseenter="activeIndex = index"
      >
        {{ option.label }}
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
interface AppSelectOption {
  label: string;
  value: string | number;
}

interface Props {
  ariaLabel?: string;
  disabled?: boolean;
  id?: string;
  options: AppSelectOption[];
  placeholder?: string;
}

const props = withDefaults(defineProps<Props>(), {
  ariaLabel: undefined,
  disabled: false,
  id: undefined,
  placeholder: '',
});

const model = defineModel<string | number | null>({ required: true });

const rootRef = ref<HTMLElement | null>(null);
const isOpen = ref(false);
const activeIndex = ref(-1);
const optionRefs: HTMLElement[] = [];

const selectedOption = computed(() =>
  props.options.find(option => option.value === model.value),
);

const selectedLabel = computed(() =>
  selectedOption.value?.label ?? props.placeholder,
);

watch(isOpen, (open) => {
  if (!open) {
    activeIndex.value = -1;
    optionRefs.length = 0;
    return;
  }

  optionRefs.length = 0;
  const selectedIndex = props.options.findIndex(option => option.value === model.value);
  activeIndex.value = selectedIndex >= 0 ? selectedIndex : 0;
});

function toggleOpen() {
  if (props.disabled) {
    return;
  }

  isOpen.value = !isOpen.value;
}

function closeMenu() {
  isOpen.value = false;
}

function selectOption(value: string | number) {
  model.value = value;
  closeMenu();
}

function onFocusOut(event: FocusEvent) {
  if (!rootRef.value?.contains(event.relatedTarget as Node | null)) {
    closeMenu();
  }
}

function onKeydown(event: KeyboardEvent) {
  if (props.disabled) {
    return;
  }

  if (!isOpen.value && ['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
    event.preventDefault();
    isOpen.value = true;
    return;
  }

  if (!isOpen.value) {
    return;
  }

  if (event.key === 'ArrowDown') {
    event.preventDefault();
    activeIndex.value = Math.min(activeIndex.value + 1, props.options.length - 1);
    void nextTick(() => optionRefs[activeIndex.value]?.scrollIntoView({ block: 'nearest' }));
    return;
  }

  if (event.key === 'ArrowUp') {
    event.preventDefault();
    activeIndex.value = Math.max(activeIndex.value - 1, 0);
    void nextTick(() => optionRefs[activeIndex.value]?.scrollIntoView({ block: 'nearest' }));
    return;
  }

  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    const option = props.options[activeIndex.value];
    if (option) {
      selectOption(option.value);
    }
    return;
  }

  if (event.key === 'Escape') {
    event.preventDefault();
    closeMenu();
  }
}
</script>
