<!--
  Test outline → generated in test/unit/components/WorkspaceProjectDetailsTaskLockControl.test.ts
  @test unit: when canUnlock is false it shows only a lock indicator (no button, no menu) titled "Locked by <lockedByName>"
  @test unit: when canUnlock is true it shows a lock button with aria-haspopup="menu" and aria-expanded="false", whose accessible name names the lock's holder: "Locked by you" for the user's own lock, otherwise "Locked by <lockedByName>" (a lead can unlock other people's locks), not its icon names
  @test unit: clicking the lock button opens a menu (role="menu") holding one "Unlock task" menuitem and sets aria-expanded="true"; clicking it again closes the menu
  @test unit: choosing "Unlock task" emits unlock once and closes the menu
  @test unit: while busy the lock button is disabled and opens no menu; a menu open when busy turns true closes, and stays closed when busy turns false
  @test unit: a pointerdown outside the control closes the open menu; one on the lock button or inside the menu leaves it open; with the menu closed, a pointerdown anywhere changes nothing
  @test unit: Escape, pressed on the lock button or in the open menu, closes the menu with focus on the lock button
  @test unit: focus leaving the control (e.g. Tab past "Unlock task") closes the menu; focus moving between the lock button and "Unlock task" keeps it open
  @test unit: removing the control also removes the page-wide pointerdown listener it added
-->
<template>
  <div
    ref="rootRef"
    class="project-detail-task-lock-control"
    @focusout="handleFocusOut"
    @keydown="handleKeydown"
  >
    <button
      v-if="canUnlock"
      ref="buttonRef"
      class="project-detail-task-lock-button"
      type="button"
      :disabled="busy"
      :aria-expanded="menuOpen ? 'true' : 'false'"
      aria-haspopup="menu"
      :aria-label="lockLabel"
      @click="toggleMenu"
    >
      <app-icon
        variant="lock"
        size="16"
        no-margin
        class="task-lock-icon-size"
      />
      <app-icon
        :variant="menuOpen ? 'keyboard_arrow_up' : 'keyboard_arrow_down'"
        size="16"
        no-margin
      />
    </button>

    <span
      v-else
      class="project-detail-task-lock-indicator"
      :title="lockLabel"
    >
      <app-icon
        variant="lock"
        size="16"
        no-margin
        class="task-lock-icon-size"
      />
    </span>

    <div
      v-if="canUnlock && menuOpen"
      class="project-detail-task-lock-menu"
      role="menu"
    >
      <button
        class="project-detail-task-lock-menu-item"
        type="button"
        role="menuitem"
        :disabled="busy"
        @click="handleUnlock"
      >
        Unlock task
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * Small row-level lock indicator / unlock menu.
 * This stays presentational: it only exposes an `unlock` event and leaves the actual API
 * mutation to the parent page so task state remains centralized.
 */
interface Props {
  busy?: boolean;
  canUnlock: boolean;
  /** The lock is the signed-in user's own. */
  heldByCurrentUser?: boolean;
  lockedByName?: string | null;
}

const props = defineProps<Props>();
const emit = defineEmits<{
  unlock: [];
}>();

const rootRef = useTemplateRef<HTMLDivElement>('rootRef');
const buttonRef = useTemplateRef<HTMLButtonElement>('buttonRef');
const menuOpen = ref(false);

// Names the lock's holder. It is also the lock button's accessible name, since the button shows
// only icons, and a lead's button can be on someone else's lock.
const lockLabel = computed(() => {
  if (props.heldByCurrentUser) {
    return 'Locked by you';
  }

  return props.lockedByName ? `Locked by ${props.lockedByName}` : 'Task is locked';
});

watch(
  () => props.busy,
  (isBusy) => {
    if (isBusy) {
      menuOpen.value = false;
    }
  },
);

onMounted(() => {
  if (!import.meta.client) {
    return;
  }

  window.addEventListener('pointerdown', handleWindowPointerDown);
});

onBeforeUnmount(() => {
  if (!import.meta.client) {
    return;
  }

  window.removeEventListener('pointerdown', handleWindowPointerDown);
});

function toggleMenu() {
  if (props.busy) {
    return;
  }

  menuOpen.value = !menuOpen.value;
}

function handleUnlock() {
  menuOpen.value = false;
  emit('unlock');
}

function handleWindowPointerDown(event: PointerEvent) {
  if (!menuOpen.value || !rootRef.value) {
    return;
  }

  if (rootRef.value.contains(event.target as Node)) {
    return;
  }

  menuOpen.value = false;
}

// Like AppSelect's list, the menu closes once focus leaves the control.
function handleFocusOut(event: FocusEvent) {
  if (!rootRef.value?.contains(event.relatedTarget as Node | null)) {
    menuOpen.value = false;
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !menuOpen.value) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  menuOpen.value = false;
  buttonRef.value?.focus();
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.project-detail-task-lock-control {
  position: relative;
  display: inline-flex;
  align-items: center;
}

.project-detail-task-lock-button,
.project-detail-task-lock-indicator {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  color: #d94f4f;
  background: #ffffff;
  border: 1px solid rgba($text-navy, 0.14);
  border-radius: 5px;
  padding: 2px 5px;
}

.project-detail-task-lock-button:disabled {
  opacity: 0.55;
}

.task-lock-icon-size {
  font-size: 18px;
}

.project-detail-task-lock-menu {
  position: absolute;
  left: 0;
  top: calc(100% + 0.45rem);
  z-index: 4;
  min-width: 10.25rem;
  padding: 0.35rem 0;
  background: #ffffff;
  border: 1px solid rgba($text-navy, 0.12);
  border-radius: 0.5rem;
  box-shadow: 0 0.75rem 1.6rem rgba($text-navy, 0.14);
}

.project-detail-task-lock-menu-item {
  width: 100%;
  display: flex;
  align-items: center;
  padding: 0.65rem 0.9rem;
  color: #4a5170;
  font-size: 0.95rem;
  text-align: left;
  background: transparent;
  border: 0;
}

.project-detail-task-lock-menu-item:hover:not(:disabled),
.project-detail-task-lock-menu-item:focus-visible:not(:disabled) {
  background: #f7f8fc;
}

.project-detail-task-lock-menu-item:disabled {
  opacity: 0.55;
}
</style>
