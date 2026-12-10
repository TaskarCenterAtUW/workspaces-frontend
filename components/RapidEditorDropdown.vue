<!--
  Test outline → generated in test/unit/components/RapidEditorDropdown.test.ts and test/e2e/merge-*.spec.ts
  @test unit: for an OSW workspace, where Rapid 3 is deployed, is a split button: the button opens Rapid 3, and its menu
              lists "Rapid 3 (default)" then "Rapid 2 (legacy)", each opening that version
  @test unit: for a pathways or flex workspace, or where no Rapid 3 is deployed, is a plain button that opens the editor
              (Rapid 3 where it can: editorRoute and the edit page fall back from it)
  @test unit: given `route`, the button and each choice link to route(editor) and emit nothing; without it, choosing emits
              open with the editor
  @test unit: disabled disables the button and its menu
  @test unit: buttonClass goes on the button that opens the default editor and toggleClass on the menu's button; a null variant
              leaves the buttons without Bootstrap's variant classes
-->
<template>
  <b-dropdown
    v-if="offersChoice"
    split
    class="rapid-editor-dropdown"
    :class="{ 'rapid-editor-dropdown-inline': inline }"
    :split-to="route?.('rapid3')"
    :split-class="buttonClass"
    :toggle-class="toggleClass"
    :split-variant="variant"
    :variant="variant"
    :size="size"
    :disabled="disabled"
    teleport-to="body"
    strategy="fixed"
    @split-click="open('rapid3')"
  >
    <template #button-content>
      <slot />
    </template>
    <b-dropdown-item
      :to="route?.('rapid3')"
      @click="open('rapid3')"
    >
      Rapid 3 (default)
    </b-dropdown-item>
    <b-dropdown-item
      :to="route?.('rapid')"
      @click="open('rapid')"
    >
      Rapid 2 (legacy)
    </b-dropdown-item>
  </b-dropdown>
  <b-button
    v-else
    :class="[buttonClass, { 'rapid-editor-dropdown-inline': inline }]"
    :to="route?.('rapid3')"
    :variant="variant"
    :size="size"
    :disabled="disabled"
    @click="open('rapid3')"
  >
    <slot />
  </b-button>
</template>

<script setup lang="ts">
import { rapid3Manager } from '~/services/index';

import type { ButtonVariant, Size } from 'bootstrap-vue-next';
import type { HTMLAttributes } from 'vue';
import type { RouteLocationRaw } from 'vue-router';
import type { WorkspaceType } from '~/types/workspaces';
import type { RapidEditor } from '~/util/osm';

interface Props {
  workspaceType: WorkspaceType;

  /** Where each choice goes, making it a link. Without it, choosing emits `open`. */
  route?: (editor: RapidEditor) => RouteLocationRaw;

  /** The buttons' Bootstrap variant; null leaves their look to buttonClass and toggleClass. */
  variant?: ButtonVariant | null;
  size?: Size;
  disabled?: boolean;

  /** Sits in a line of text, as a link would. */
  inline?: boolean;

  /** Classes for the button that opens the default editor. */
  buttonClass?: HTMLAttributes['class'];

  /** Classes for the button that opens the menu, when there is one. */
  toggleClass?: HTMLAttributes['class'];
}

const props = withDefaults(defineProps<Props>(), {
  route: undefined,
  variant: 'outline-secondary',
  size: undefined,
  disabled: false,
  inline: false,
  buttonClass: undefined,
  toggleClass: undefined
});

const emit = defineEmits<{
  open: [editor: RapidEditor];
}>();

// OSW offers Rapid 2 as the legacy choice; pathways and flex have no choice.
const offersChoice = computed(() => props.workspaceType === 'osw' && Boolean(rapid3Manager));

function open(editor: RapidEditor) {
  if (!props.route) {
    emit('open', editor);
  }
}
</script>

<style lang="scss" scoped>
.rapid-editor-dropdown-inline,
.rapid-editor-dropdown-inline :deep(.btn) {
  padding-top: 0;
  padding-bottom: 0;
  vertical-align: baseline;
}

.rapid-editor-dropdown-inline:is(.btn),
.rapid-editor-dropdown-inline :deep(.btn:first-child) {
  padding-left: 0;
}
</style>
