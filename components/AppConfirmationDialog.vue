<!--
  Test outline → generated in test/unit/components/AppConfirmationDialog.test.ts
  @test unit: renders nothing while visible is false; when visible, shows a modal dialog named by its title, with the message, a "Close dialog" button, the secondary button ("No, Cancel" unless secondaryActionLabel is given) and the primary button labeled primaryActionLabel
  @test unit: the Close, secondary and primary buttons emit close, secondary-action and primary-action; the dialog never hides itself, the parent does by setting visible to false
  @test unit: primaryVariant "danger" styles the primary button and the icon as destructive (red); the default, "primary", uses the standard style
  @test unit: while busy, all three buttons are disabled, the primary label is replaced by a spinner announced as "Loading...", and Escape does nothing
  @test unit: when it opens, focus moves to the secondary button; when it closes, or is unmounted while open, focus returns to the element that had it before
  @test unit: while open, Escape emits close; Tab on the last enabled button wraps to the first and Shift+Tab on the first wraps to the last; with every button disabled, Tab keeps focus on the dialog itself; once closed, it ignores these keys
  @test unit: Tab can't leave the open dialog: with focus on the dialog itself (after a click on its title or message, or left there by Tab while busy) or outside it, Tab moves focus to the first enabled button and Shift+Tab to the last
  @test unit: screen readers hear the message with the title: the dialog's aria-describedby points at the message
-->
<template>
  <div
    v-if="visible"
    class="app-confirmation-dialog-backdrop"
    role="presentation"
  >
    <section
      ref="dialogRef"
      class="app-confirmation-dialog"
      :class="`app-confirmation-dialog-theme-${primaryVariant}`"
      role="dialog"
      aria-modal="true"
      :aria-labelledby="titleId"
      :aria-describedby="messageId"
      tabindex="-1"
    >
      <button
        class="btn btn-link app-confirmation-dialog-close"
        type="button"
        :disabled="busy"
        aria-label="Close dialog"
        @click="emit('close')"
      >
        <app-icon
          variant="close"
          size="24"
          no-margin
        />
      </button>

      <div class="app-confirmation-dialog-icon-shell">
        <span class="app-confirmation-dialog-icon">
          <app-icon
            variant="info"
            size="22"
            no-margin
          />
        </span>
      </div>

      <div class="app-confirmation-dialog-body">
        <h2
          :id="titleId"
          class="app-confirmation-dialog-title"
        >
          {{ title }}
        </h2>

        <p
          :id="messageId"
          class="app-confirmation-dialog-message"
        >
          {{ message }}
        </p>
      </div>

      <div class="app-confirmation-dialog-actions">
        <button
          ref="secondaryActionRef"
          class="btn btn-outline-secondary app-confirmation-dialog-secondary"
          type="button"
          :disabled="busy"
          @click="emit('secondary-action')"
        >
          {{ secondaryActionLabel }}
        </button>

        <button
          ref="primaryActionRef"
          class="btn app-confirmation-dialog-primary"
          :class="{
            'app-confirmation-dialog-primary-danger': primaryVariant === 'danger',
            'app-confirmation-dialog-primary-default': primaryVariant === 'primary'
          }"
          type="button"
          :disabled="busy"
          @click="emit('primary-action')"
        >
          <app-spinner
            v-if="busy"
            size="sm"
          />
          <template v-else>
            {{ primaryActionLabel }}
          </template>
        </button>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
interface Props {
  busy?: boolean;
  message: string;
  primaryActionLabel: string;
  primaryVariant?: 'danger' | 'primary';
  secondaryActionLabel?: string;
  title: string;
  visible: boolean;
}

const props = withDefaults(defineProps<Props>(), {
  busy: false,
  primaryVariant: 'primary',
  secondaryActionLabel: 'No, Cancel',
});

const emit = defineEmits<{
  'close': [];
  'primary-action': [];
  'secondary-action': [];
}>();

const dialogRef = useTemplateRef<HTMLElement>('dialogRef');
const primaryActionRef = useTemplateRef<HTMLButtonElement>('primaryActionRef');
const secondaryActionRef = useTemplateRef<HTMLButtonElement>('secondaryActionRef');
const titleId = useId();
const messageId = useId();
let previouslyFocusedElement: HTMLElement | null = null;

watch(
  () => props.visible,
  async (isVisible) => {
    if (!isVisible) {
      previouslyFocusedElement?.focus();
      previouslyFocusedElement = null;
      return;
    }

    previouslyFocusedElement = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    await nextTick();
    (secondaryActionRef.value ?? primaryActionRef.value ?? dialogRef.value)?.focus();
  },
);

watch(
  () => props.visible,
  (isVisible) => {
    if (!import.meta.client) {
      return;
    }

    if (isVisible) {
      window.addEventListener('keydown', handleWindowKeydown);
      return;
    }

    window.removeEventListener('keydown', handleWindowKeydown);
  },
);

onBeforeUnmount(() => {
  if (import.meta.client) {
    window.removeEventListener('keydown', handleWindowKeydown);
    previouslyFocusedElement?.focus();
  }
});

function handleWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && !props.busy) {
    emit('close');
    return;
  }

  if (event.key !== 'Tab' || !dialogRef.value) {
    return;
  }

  const focusableElements = Array.from(dialogRef.value.querySelectorAll<HTMLElement>(
    'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  ));

  if (focusableElements.length === 0) {
    event.preventDefault();
    dialogRef.value.focus();
    return;
  }

  const firstElement = focusableElements[0];
  const lastElement = focusableElements.at(-1);

  // From the dialog itself (after a click on its text) or from outside it, the
  // browser's own Tab could leave the modal, so focus enters at either end.
  if (!focusableElements.includes(document.activeElement as HTMLElement)) {
    event.preventDefault();
    (event.shiftKey ? lastElement : firstElement)?.focus();
  }
  else if (event.shiftKey && document.activeElement === firstElement) {
    event.preventDefault();
    lastElement?.focus();
  }
  else if (!event.shiftKey && document.activeElement === lastElement) {
    event.preventDefault();
    firstElement?.focus();
  }
}
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.app-confirmation-dialog-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1100;
  display: grid;
  place-items: center;
  padding: 1.5rem;
  background-color: rgba($text-navy, 0.42);
  backdrop-filter: blur(2px);
}

.app-confirmation-dialog {
  position: relative;
  width: min(40rem, 100%);
  display: grid;
  gap: 30px;
  padding: 30px;
  background: #ffffff;
  border-radius: 1.15rem;
  box-shadow: 0 1.25rem 3rem rgba($text-navy, 0.18);
}

.app-confirmation-dialog-close {
  position: absolute;
  top: 1rem;
  right: 1rem;
  color: rgba($text-navy, 0.72);
  text-decoration: none;
}

.app-confirmation-dialog-icon-shell {
  display: flex;
}

.app-confirmation-dialog-icon {
  width: 50px;
  height: 50px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 999px;
}

.app-confirmation-dialog-theme-primary .app-confirmation-dialog-icon {
  color: #4b5f95;
  background: rgba(111, 133, 196, 0.1);
}

.app-confirmation-dialog-theme-danger .app-confirmation-dialog-icon {
  color: $danger-red;
  background: rgba(199, 57, 58, 0.08);
}

.app-confirmation-dialog-title {
  margin: 0;
  color: $text-navy;
  font-size: 20px;
  font-weight: 700;
  line-height: 1.12;
  letter-spacing: -0.03em;
}

.app-confirmation-dialog-body {
    display: grid;
    gap: 15px;
}

.app-confirmation-dialog-message {
  margin: 0;
  color: $text-secondary;
  font-size: 1rem;
  line-height: 1.55;
}

.app-confirmation-dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 1rem;
  padding-top: 0.4rem;
}

.app-confirmation-dialog-secondary,
.app-confirmation-dialog-primary {
  min-height: 40px;
  font-size: 1rem;
  font-weight: 600;
}

.app-confirmation-dialog-primary-default {
  color: #ffffff;
  background: #4d158d;
  border: 1px solid #4d158d;
}

.app-confirmation-dialog-primary-default:hover,
.app-confirmation-dialog-primary-default:focus-visible {
  color: #ffffff;
  background: #421178;
  border-color: #421178;
}

.app-confirmation-dialog-primary-danger {
  color: #ffffff;
  background: #d64545;
  border: 1px solid #d64545;
}

.app-confirmation-dialog-primary-danger:hover,
.app-confirmation-dialog-primary-danger:focus-visible {
  color: #ffffff;
  background: #bf3636;
  border-color: #bf3636;
}

@include media-breakpoint-down(sm) {
  .app-confirmation-dialog {
    padding: 1.6rem 1.25rem 1.35rem;
  }

  .app-confirmation-dialog-title {
    font-size: 20px;
  }

  .app-confirmation-dialog-actions {
    flex-direction: column;
  }

  .app-confirmation-dialog-secondary,
  .app-confirmation-dialog-primary {
    width: 100%;
  }
}
</style>
