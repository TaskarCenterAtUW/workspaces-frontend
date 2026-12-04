<!--
  Test outline → generated in test/unit/components/RichTextEditor.test.ts, test/e2e/project-create.spec.ts and test/e2e/project-edit.spec.ts
  @test unit: renders a toolbar named "Instruction formatting" with type="button" buttons labelled Bold, Italic, Link, Bullet list, Numbered list, Image, Table and Quote, in that order, above an editable text area holding the v-model HTML (an empty paragraph for ''); mounting emits no update:modelValue
  @test unit: assistive technology sees the text area as a multi-line text box (role="textbox", aria-multiline="true") named by the aria-label its parent passes, e.g. aria-label="Instructions"
  @test e2e: the instructions text box is named for its heading: "Instructions" on the wizard's Settings step, "Detailed Task Instructions" on the project edit page
  @test unit: typing emits update:modelValue with the editor's HTML (e.g. "<p>Check curb ramps</p>"); deleting all the text emits '' rather than "<p></p>", unless a table is left: a table counts as content even while its cells are empty, so one added to an empty editor is emitted as the editor's HTML
  @test e2e: on the project edit page, a table added to empty instructions enables Save, and Save sends the table as the instructions
  @test unit: a parent that echoes each emitted value back doesn't reset the editor, so consecutive edits are kept; a different v-model value from the parent replaces the content without emitting, and '' empties it
  @test unit: an address typed into the text becomes a link once a space follows it, with https:// added when it has no scheme: www.example.com links to https://www.example.com, example.com/page to https://example.com/page, and example.com:8080/page, whose host and port aren't a scheme, to https://example.com:8080/page
  @test unit: a link in the v-model HTML to another scheme, such as javascript:alert(1), javascript:1/alert(1) (not a host and port) or one behind a space, keeps its text but not the link
  @test unit: Bold, Italic, Bullet list, Numbered list and Quote toggle <strong>, <em>, <ul>, <ol> and <blockquote> on the selection and emit the new HTML; pressing a toolbar button doesn't take the selection away from the text (its mousedown is cancelled), and after a button's action focus is back in the text
  @test unit: Table inserts a 3×3 table whose first row is header cells; with the cursor in a table it does nothing, so no table goes inside a cell, while a second table can still go on the line the editor keeps below a table
  @test unit: Image prompts "Enter image URL" pre-filled with "https://" and inserts an <img> with the trimmed address; Cancel or a blank entry inserts nothing
  @test unit: Link prompts "Enter a URL", pre-filled with the address of the link at the cursor or else "https://"; a valid http(s) address, trimmed, links the selection (the whole link when editing one); Cancel changes nothing and a blank entry removes the link
  @test unit: Link and Image accept only http(s) addresses: another scheme (javascript:, mailto:, ftp:) gets the alert "Only HTTP and HTTPS URLs are allowed." and an entry that can't be parsed, such as the untouched "https://", gets "Please enter a valid URL.", changing nothing; an address entered without a scheme, like www.example.com, or example.com:8080/page whose host and port aren't a scheme, is saved with https:// added (https://www.example.com, https://example.com:8080/page), as typed links are, not as a path inside this app
  @test unit: the buttons for what is at the cursor (bold, italic, link, either list, image, table, quote) are highlighted, and the highlight follows the selection as it moves
  @test unit: each toolbar button reports that state to assistive technology with aria-pressed: "true" while highlighted, "false" otherwise
-->
<template>
  <div class="project-wizard-rich-text-editor">
    <div
      class="project-wizard-rich-text-editor-toolbar"
      role="toolbar"
      aria-label="Instruction formatting"
    >
      <button
        v-for="tool in tools"
        :key="tool.id"
        class="btn btn-link project-wizard-rich-text-editor-tool"
        :class="{ 'project-wizard-rich-text-editor-tool-active': tool.active }"
        type="button"
        :aria-label="tool.label"
        :aria-pressed="tool.active"
        @mousedown.prevent
        @click="applyTool(tool.id)"
      >
        <app-icon
          :variant="tool.icon"
          size="18"
          no-margin
        />
      </button>
    </div>

    <editor-content
      :editor="editor"
      class="project-wizard-rich-text-editor-content"
    />
  </div>
</template>

<script setup lang="ts">
import type { Editor } from '@tiptap/core';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import { Image } from '@tiptap/extension-image';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { StarterKit } from '@tiptap/starter-kit';

type RichTextToolId
  = | 'bold'
    | 'italic'
    | 'link'
    | 'bullet-list'
    | 'numbered-list'
    | 'image'
    | 'table'
    | 'quote';

const props = defineProps<{
  /** Names the text area for assistive technology, e.g. "Instructions". */
  ariaLabel?: string;
}>();
const model = defineModel<string>({ default: '' });

const TOOL_DEFINITIONS: Array<{ icon: string; id: RichTextToolId; label: string }> = [
  { id: 'bold', icon: 'format_bold', label: 'Bold' },
  { id: 'italic', icon: 'format_italic', label: 'Italic' },
  { id: 'link', icon: 'link', label: 'Link' },
  { id: 'bullet-list', icon: 'format_list_bulleted', label: 'Bullet list' },
  { id: 'numbered-list', icon: 'format_list_numbered', label: 'Numbered list' },
  { id: 'image', icon: 'image', label: 'Image' },
  { id: 'table', icon: 'table_rows', label: 'Table' },
  { id: 'quote', icon: 'format_quote', label: 'Quote' }
];
const ACTIVE_TOOL_NAMES: Partial<Record<RichTextToolId, string>> = {
  'bold': 'bold',
  'italic': 'italic',
  'link': 'link',
  'bullet-list': 'bulletList',
  'numbered-list': 'orderedList',
  'image': 'image',
  'table': 'table',
  'quote': 'blockquote'
};
// The scheme an address starts with, such as "https:" or "javascript:".
const URL_SCHEME_PATTERN = /^[a-z][a-z\d+.-]*:/i;
// A host and port, such as "example.com:8080", which looks like a scheme but starts an address
// without one. The schemes in use have no dots, so "tel:5551234" keeps its scheme.
const HOST_AND_PORT_PATTERN = /^[a-z\d-]+(?:\.[a-z\d-]+)+:\d+(?:[/?#]|$)/i;
// An address without a scheme, such as example.com/page or example.com:8080/page, which a
// browser can't read as a javascript: or other harmful scheme.
const BARE_ADDRESS_PATTERN = /^[a-z\d-]+(?:\.[a-z\d-]+)+(?::\d+)?(?:[/?#]\S*)?$/i;
const activeToolIds = ref<Set<RichTextToolId>>(new Set());
const lastEditorModelValue = ref(model.value);
const tools = computed(() =>
  TOOL_DEFINITIONS.map(tool => ({
    ...tool,
    active: activeToolIds.value.has(tool.id)
  }))
);

const editor = useEditor({
  content: model.value || '<p></p>',
  editable: true,
  extensions: [
    StarterKit.configure({
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        // TipTap's own check refuses a typed address with a path or port but no scheme (it reads
        // the "example.com:" of example.com:8080 as a scheme), so it wouldn't become a link.
        isAllowedUri: (url, { defaultValidate }) => defaultValidate(url) || BARE_ADDRESS_PATTERN.test(url)
      }
    }),
    Image,
    Table.configure({
      resizable: false
    }),
    TableRow,
    TableHeader,
    TableCell
  ],
  editorProps: {
    attributes: {
      'class': 'project-wizard-rich-text-editor-surface project-wizard-rich-text-content',
      // A named, multi-line text box. TipTap's own role="textbox" is lost once EditorContent
      // mounts the editor, as that replaces these attributes, so it is set here as well.
      'role': 'textbox',
      'aria-multiline': 'true',
      ...(props.ariaLabel ? { 'aria-label': props.ariaLabel } : {})
    }
  },
  onUpdate({ editor: currentEditor }) {
    // TipTap's isEmpty sees no content in a table whose cells are empty, but the user added it.
    const isEmpty = currentEditor.isEmpty && !currentEditor.$node('table');
    const nextValue = isEmpty ? '' : currentEditor.getHTML();
    lastEditorModelValue.value = nextValue;
    model.value = nextValue;
  },
  onCreate({ editor: currentEditor }) {
    updateActiveTools(currentEditor);
  },
  onTransaction({ editor: currentEditor }) {
    updateActiveTools(currentEditor);
  }
});

watch(
  model,
  (value) => {
    const currentEditor = editor.value;

    if (!currentEditor) {
      return;
    }

    const nextValue = value || '<p></p>';

    if (
      value === lastEditorModelValue.value
      || currentEditor.getHTML() === nextValue
    ) {
      return;
    }

    currentEditor.commands.setContent(nextValue, { emitUpdate: false });
    lastEditorModelValue.value = value;
  }
);

/**
 * The http(s) address to link to or show, or null once the user has been told why there is none.
 * An address entered without a scheme, like www.example.com or example.com:8080, gets https:// as
 * typed links do, rather than being read as a path inside this app.
 */
function toHttpAddress(input: string): string | null {
  const hasScheme = URL_SCHEME_PATTERN.test(input) && !HOST_AND_PORT_PATTERN.test(input);
  const address = hasScheme ? input : `https://${input}`;
  let url: URL;

  try {
    url = new URL(address);
  }
  catch {
    alert('Please enter a valid URL.');
    return null;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    alert('Only HTTP and HTTPS URLs are allowed.');
    return null;
  }

  return address;
}

function updateActiveTools(currentEditor: Editor) {
  activeToolIds.value = new Set(
    TOOL_DEFINITIONS
      .filter(({ id }) => {
        const activeToolName = ACTIVE_TOOL_NAMES[id];
        return activeToolName ? currentEditor.isActive(activeToolName) : false;
      })
      .map(({ id }) => id)
  );
}

function applyTool(toolId: RichTextToolId) {
  const currentEditor = editor.value;

  if (!currentEditor) {
    return;
  }

  switch (toolId) {
    case 'bold':
      currentEditor.chain().focus().toggleBold().run();
      return;
    case 'italic':
      currentEditor.chain().focus().toggleItalic().run();
      return;
    case 'link': {
      const existingHref = currentEditor.getAttributes('link').href as string | undefined;
      const href = window.prompt('Enter a URL', existingHref ?? 'https://');

      if (href === null) {
        return;
      }

      if (!href.trim()) {
        currentEditor.chain().focus().unsetLink().run();
        return;
      }

      const address = toHttpAddress(href.trim());

      if (!address) {
        return;
      }

      currentEditor.chain().focus().extendMarkRange('link').setLink({ href: address }).run();
      return;
    }
    case 'bullet-list':
      currentEditor.chain().focus().toggleBulletList().run();
      return;
    case 'numbered-list':
      currentEditor.chain().focus().toggleOrderedList().run();
      return;
    case 'image': {
      const src = window.prompt('Enter image URL', 'https://');

      if (!src?.trim()) {
        return;
      }

      const address = toHttpAddress(src.trim());

      if (!address) {
        return;
      }

      currentEditor.chain().focus().setImage({ src: address }).run();
      return;
    }
    case 'table':
      // Not inside a table, where the button shows lit: a table in a cell is cramped in the narrow
      // panel mappers read instructions in. Another can still go on the line kept below a table.
      if (currentEditor.isActive('table')) {
        return;
      }

      currentEditor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
      return;
    case 'quote':
      currentEditor.chain().focus().toggleBlockquote().run();
  }
}

onBeforeUnmount(() => {
  editor.value?.destroy();
});
</script>

<style lang="scss" scoped>
@import "~/assets/scss/theme.scss";

.project-wizard-rich-text-editor {
  border: 1px solid rgba($text-navy, 0.12);
  border-radius: 0.45rem;
  overflow: hidden;
}

.project-wizard-rich-text-editor-toolbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.1rem;
  padding: 0.35rem 0.45rem;
  background-color: rgba($text-navy, 0.04);
  border-bottom: 1px solid rgba($text-navy, 0.12);
}

.project-wizard-rich-text-editor-tool {
  width: 2rem;
  height: 2rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: rgba($secondary, 0.96);
  text-decoration: none;
  border-radius: 0.35rem;
}

.project-wizard-rich-text-editor-tool:hover,
.project-wizard-rich-text-editor-tool:focus-visible,
.project-wizard-rich-text-editor-tool-active {
  color: $text-navy;
  background-color: rgba($text-navy, 0.08);
  text-decoration: none;
}

.project-wizard-rich-text-editor-content :deep(.project-wizard-rich-text-editor-surface) {
  min-height: 9rem;
  padding: 0.85rem 0.9rem;
  color: $text-navy;
  font-size: 0.95rem;
  line-height: 1.55;
  outline: 0;
}
</style>
