import type { Editor } from '@tiptap/core';
import { flushPromises, mount } from '@vue/test-utils';
import { EditorContent } from '@tiptap/vue-3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RichTextEditor from '~/components/project-wizard/RichTextEditor.vue';

// Written to the @test unit outline in components/project-wizard/RichTextEditor.vue.

const TOOL_LABELS = ['Bold', 'Italic', 'Link', 'Bullet list', 'Numbered list', 'Image', 'Table', 'Quote'];
const ACTIVE_CLASS = 'project-wizard-rich-text-editor-tool-active';

type EditorWrapper = ReturnType<typeof mountEditor>;

const mounted: { unmount(): void }[] = [];

/** Mounts the editor in the page, with v-model echoed back as a parent does. */
function mountEditor(modelValue = '', attrs: Record<string, unknown> = {}) {
  const wrapper = mount(RichTextEditor, {
    props: {
      modelValue,
      'onUpdate:modelValue': (value: string | undefined) => wrapper.setProps({ modelValue: value })
    },
    attrs,
    attachTo: document.body,
    global: {
      stubs: {
        AppIcon: true
      }
    }
  });
  mounted.push(wrapper);

  return wrapper;
}

async function editorOf(wrapper: EditorWrapper) {
  await flushPromises();
  return wrapper.findComponent(EditorContent).props('editor') as Editor;
}

function surface(wrapper: EditorWrapper) {
  return wrapper.get('.project-wizard-rich-text-editor-surface');
}

function button(wrapper: EditorWrapper, label: string) {
  return wrapper.get(`button[aria-label="${label}"]`);
}

function lastEmitted(wrapper: EditorWrapper) {
  return wrapper.emitted('update:modelValue')?.at(-1)?.[0];
}

function highlighted(wrapper: EditorWrapper) {
  return TOOL_LABELS.filter(label => button(wrapper, label).classes().includes(ACTIVE_CLASS));
}

function pressed(wrapper: EditorWrapper) {
  return TOOL_LABELS.filter(label => button(wrapper, label).attributes('aria-pressed') === 'true');
}

/** Answers the next prompt, recording what it asked. */
function answerPrompt(answer: string | null) {
  const prompt = vi.fn((_message?: string, _default?: string) => answer);
  vi.stubGlobal('prompt', prompt);
  return prompt;
}

function recordAlerts() {
  const alert = vi.fn();
  vi.stubGlobal('alert', alert);
  return alert;
}

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
  vi.unstubAllGlobals();
});

describe('RichTextEditor', () => {
  // @test unit: renders a toolbar named "Instruction formatting" with type="button" buttons labelled Bold, Italic, Link, Bullet list, Numbered list, Image, Table and Quote, in that order, above an editable text area holding the v-model HTML (an empty paragraph for ''); mounting emits no update:modelValue
  it('renders the toolbar above a text area holding the v-model HTML, without emitting', async () => {
    const wrapper = mountEditor('<p>Check <strong>curb</strong> ramps</p>');
    const editor = await editorOf(wrapper);
    const toolbar = wrapper.get('[role="toolbar"]');

    expect(toolbar.attributes('aria-label')).toBe('Instruction formatting');
    expect(toolbar.findAll('button').map(tool => [tool.attributes('aria-label'), tool.attributes('type')]))
      .toEqual(TOOL_LABELS.map(label => [label, 'button']));
    expect(toolbar.element.compareDocumentPosition(surface(wrapper).element) & Node.DOCUMENT_POSITION_FOLLOWING)
      .toBeTruthy();
    expect(surface(wrapper).attributes('contenteditable')).toBe('true');
    expect(editor.getHTML()).toBe('<p>Check <strong>curb</strong> ramps</p>');
    expect(surface(wrapper).find('strong').text()).toBe('curb');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  it('holds an empty paragraph for an empty v-model', async () => {
    const wrapper = mountEditor('');
    const editor = await editorOf(wrapper);

    expect(editor.getHTML()).toBe('<p></p>');
    expect(surface(wrapper).findAll('p')).toHaveLength(1);
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  // @test unit: assistive technology sees the text area as a multi-line text box (role="textbox", aria-multiline="true") named by the aria-label its parent passes, e.g. aria-label="Instructions"
  it('is a multi-line text box named by the aria-label its parent passes', async () => {
    const wrapper = mountEditor('', { 'aria-label': 'Instructions' });
    await editorOf(wrapper);

    expect(surface(wrapper).attributes()).toMatchObject({
      'role': 'textbox',
      'aria-multiline': 'true',
      'aria-label': 'Instructions'
    });
    // The name is the text box's, not the whole editor's.
    expect(wrapper.attributes('aria-label')).toBeUndefined();
  });

  it('is an unnamed multi-line text box when the parent passes no name', async () => {
    const wrapper = mountEditor('');
    await editorOf(wrapper);

    expect(surface(wrapper).attributes('role')).toBe('textbox');
    expect(surface(wrapper).attributes('aria-multiline')).toBe('true');
    expect(surface(wrapper).attributes('aria-label')).toBeUndefined();
  });

  // @test unit: typing emits update:modelValue with the editor's HTML (e.g. "<p>Check curb ramps</p>"); deleting all the text emits '' rather than "<p></p>"
  it('creates an editable surface and emits typed content', async () => {
    const wrapper = mount(RichTextEditor, {
      props: {
        'modelValue': '',
        'onUpdate:modelValue': value => wrapper.setProps({ modelValue: value }),
      },
      global: {
        stubs: {
          AppIcon: true,
        },
      },
    });

    await flushPromises();

    const editor = wrapper.findComponent(EditorContent).props('editor') as Editor;

    expect(editor.isEditable).toBe(true);
    expect(wrapper.get('[contenteditable="true"]').attributes('contenteditable')).toBe('true');

    editor.commands.focus();
    editor.commands.insertContent('Editable instructions');
    await flushPromises();

    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([
      '<p>Editable instructions</p>',
    ]);
    expect(wrapper.get('[contenteditable="true"]').text()).toBe('Editable instructions');
    wrapper.unmount();
  });

  it('emits \'\' once all the text is deleted', async () => {
    const wrapper = mountEditor('<p>Check curb ramps</p>');
    const editor = await editorOf(wrapper);

    editor.chain().focus().selectAll().deleteSelection().run();
    await flushPromises();

    expect(lastEmitted(wrapper)).toBe('');
  });

  it('emits a table added to an empty editor, though its cells are empty', async () => {
    const wrapper = mountEditor('');
    const editor = await editorOf(wrapper);

    await button(wrapper, 'Table').trigger('click');
    await flushPromises();

    expect(lastEmitted(wrapper)).toBe(editor.getHTML());
    expect(lastEmitted(wrapper)).toContain('<table');
    expect(editor.getText().trim()).toBe('');
    // Echoed back by the parent, it leaves the table in place.
    expect(surface(wrapper).findAll('table tr')).toHaveLength(3);
  });

  it('emits the table left once the text in its cells is deleted', async () => {
    const wrapper = mountEditor(
      '<table><tbody><tr><th><p>Ramp</p></th></tr><tr><td><p>North</p></td></tr></tbody></table>'
    );
    const editor = await editorOf(wrapper);

    for (const text of ['Ramp', 'North']) {
      let from = -1;
      editor.state.doc.descendants((node, pos) => {
        if (from < 0 && node.isText && node.text === text) {
          from = pos;
        }
      });
      editor.chain().focus().deleteRange({ from, to: from + text.length }).run();
    }
    await flushPromises();

    expect(lastEmitted(wrapper)).toBe(editor.getHTML());
    expect(lastEmitted(wrapper)).toContain('<table');
  });

  it('emits \'\' once everything, a table included, is deleted', async () => {
    const wrapper = mountEditor('');
    const editor = await editorOf(wrapper);
    await button(wrapper, 'Table').trigger('click');
    await flushPromises();

    editor.chain().focus().selectAll().deleteSelection().run();
    await flushPromises();

    expect(surface(wrapper).find('table').exists()).toBe(false);
    expect(lastEmitted(wrapper)).toBe('');
  });

  // @test unit: a parent that echoes each emitted value back doesn't reset the editor, so consecutive edits are kept; a different v-model value from the parent replaces the content without emitting, and '' empties it
  it('preserves consecutive edits when the controlled parent echoes each update', async () => {
    const wrapper = mount(RichTextEditor, {
      props: {
        'modelValue': '<p>Initial</p>',
        'onUpdate:modelValue': value => wrapper.setProps({ modelValue: value }),
      },
      global: {
        stubs: {
          AppIcon: true,
        },
      },
    });

    await flushPromises();

    const editor = wrapper.findComponent(EditorContent).props('editor') as Editor;
    editor.commands.focus('end');
    editor.commands.insertContent(' first');
    await flushPromises();
    editor.commands.insertContent(' second');
    await flushPromises();

    expect(editor.getText()).toBe('Initial first second');

    await wrapper.setProps({ modelValue: '<p>Replacement</p>' });
    await flushPromises();

    expect(editor.getText()).toBe('Replacement');
    wrapper.unmount();
  });

  it('replaces the content from the parent without emitting, and empties it for \'\'', async () => {
    const wrapper = mountEditor('<p>Initial</p>');
    const editor = await editorOf(wrapper);

    await wrapper.setProps({ modelValue: '<p>From the <em>server</em></p>' });
    await flushPromises();
    expect(editor.getHTML()).toBe('<p>From the <em>server</em></p>');

    await wrapper.setProps({ modelValue: '' });
    await flushPromises();
    expect(editor.getHTML()).toBe('<p></p>');
    expect(editor.isEmpty).toBe(true);

    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
  });

  // @test unit: an address typed into the text becomes a link once a space follows it, with https:// added when it has no scheme: www.example.com links to https://www.example.com, example.com/page to https://example.com/page, and example.com:8080/page, whose host and port aren't a scheme, to https://example.com:8080/page
  it.each([
    ['www.example.com', 'https://www.example.com'],
    ['example.com/page', 'https://example.com/page'],
    ['example.com:8080/page', 'https://example.com:8080/page']
  ])('links %s typed into the text to %s once a space follows it', async (address, href) => {
    const wrapper = mountEditor('');
    const editor = await editorOf(wrapper);

    editor.commands.focus('end');
    for (const character of `See ${address}`) {
      editor.commands.insertContent(character);
    }
    await flushPromises();
    expect(surface(wrapper).find('a').exists()).toBe(false);

    editor.commands.insertContent(' ');
    await flushPromises();

    const link = surface(wrapper).get('a');
    expect(link.text()).toBe(address);
    expect(link.attributes('href')).toBe(href);
    expect(lastEmitted(wrapper)).toContain(`href="${href}"`);
  });

  // @test unit: a link in the v-model HTML to another scheme, such as javascript:alert(1), javascript:1/alert(1) (not a host and port) or one behind a space, keeps its text but not the link
  it.each([
    'javascript:alert(1)',
    'javascript:1/alert(1)',
    ' javascript:alert(1)'
  ])('keeps the text but not the link of a link to "%s" in the v-model HTML', async (href) => {
    const wrapper = mountEditor(`<p><a href="${href}">Curb ramps</a> here</p>`);
    const editor = await editorOf(wrapper);

    expect(editor.getHTML()).toBe('<p>Curb ramps here</p>');
    expect(surface(wrapper).find('a').exists()).toBe(false);
  });

  // @test unit: Bold, Italic, Bullet list, Numbered list and Quote toggle <strong>, <em>, <ul>, <ol> and <blockquote> on the selection and emit the new HTML; pressing a toolbar button doesn't take the selection away from the text (its mousedown is cancelled), and after a button's action focus is back in the text
  describe('formatting buttons', () => {
    // The editor keeps an empty line below a list or quote, so there is somewhere to type after it.
    it.each([
      ['Bold', 'strong', '<p><strong>Curb ramps</strong></p>'],
      ['Italic', 'em', '<p><em>Curb ramps</em></p>'],
      ['Bullet list', 'ul', '<ul><li><p>Curb ramps</p></li></ul><p></p>'],
      ['Numbered list', 'ol', '<ol><li><p>Curb ramps</p></li></ol><p></p>'],
      ['Quote', 'blockquote', '<blockquote><p>Curb ramps</p></blockquote><p></p>']
    ])('%s toggles <%s> on the selection and emits the new HTML', async (label, tag, formatted) => {
      const wrapper = mountEditor('<p>Curb ramps</p>');
      const editor = await editorOf(wrapper);
      editor.commands.setTextSelection({ from: 1, to: 11 });

      await button(wrapper, label).trigger('click');
      await flushPromises();
      expect(lastEmitted(wrapper)).toBe(formatted);
      expect(editor.isFocused).toBe(true);

      await button(wrapper, label).trigger('click');
      await flushPromises();
      expect(lastEmitted(wrapper)).not.toContain(`<${tag}>`);
      expect(lastEmitted(wrapper)).toContain('<p>Curb ramps</p>');
      expect(editor.isFocused).toBe(true);
    });

    it('cancels a button\'s mousedown, so the selection stays in the text', async () => {
      const wrapper = mountEditor('<p>Curb ramps</p>');
      await editorOf(wrapper);

      for (const label of TOOL_LABELS) {
        const mousedown = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
        button(wrapper, label).element.dispatchEvent(mousedown);

        expect(mousedown.defaultPrevented).toBe(true);
      }
    });
  });

  // @test unit: Table inserts a 3×3 table whose first row is header cells; with the cursor in a table it does nothing, so no table goes inside a cell, while a second table can still go on the line the editor keeps below a table
  describe('Table', () => {
    it('inserts a 3×3 table whose first row is header cells', async () => {
      const wrapper = mountEditor('<p>Curb ramps</p>');
      const editor = await editorOf(wrapper);
      editor.commands.focus('end');

      await button(wrapper, 'Table').trigger('click');
      await flushPromises();

      const rows = surface(wrapper).findAll('table tr');
      expect(rows.map(row => row.findAll('th').length)).toEqual([3, 0, 0]);
      expect(rows.map(row => row.findAll('td').length)).toEqual([0, 3, 3]);
      expect(lastEmitted(wrapper)).toContain('<table');
    });

    it('does nothing with the cursor in a table, but adds one on the line below it', async () => {
      const wrapper = mountEditor('<p>Curb ramps</p>');
      const editor = await editorOf(wrapper);
      editor.commands.focus('end');
      await button(wrapper, 'Table').trigger('click');
      await flushPromises();
      const emittedCount = wrapper.emitted('update:modelValue')!.length;

      // Inserting leaves the cursor in the first cell.
      expect(editor.isActive('table')).toBe(true);
      await button(wrapper, 'Table').trigger('click');
      await flushPromises();

      expect(surface(wrapper).findAll('table')).toHaveLength(1);
      expect(wrapper.emitted('update:modelValue')).toHaveLength(emittedCount);
      expect(highlighted(wrapper)).toContain('Table');

      editor.commands.focus('end');
      expect(editor.isActive('table')).toBe(false);
      await button(wrapper, 'Table').trigger('click');
      await flushPromises();

      expect(surface(wrapper).findAll('table')).toHaveLength(2);
      expect(surface(wrapper).findAll('table table')).toHaveLength(0);
    });
  });

  // @test unit: Image prompts "Enter image URL" pre-filled with "https://" and inserts an <img> with the trimmed address; Cancel or a blank entry inserts nothing
  describe('Image', () => {
    it('inserts an image with the trimmed address entered', async () => {
      const prompt = answerPrompt('  https://example.com/ramp.png  ');
      const wrapper = mountEditor('<p>Curb ramps</p>');
      await editorOf(wrapper);

      await button(wrapper, 'Image').trigger('click');
      await flushPromises();

      expect(prompt).toHaveBeenCalledWith('Enter image URL', 'https://');
      expect(surface(wrapper).get('img').attributes('src')).toBe('https://example.com/ramp.png');
      expect(lastEmitted(wrapper)).toContain('<img src="https://example.com/ramp.png">');
    });

    it.each([['Cancel', null], ['a blank entry', '   ']])('inserts nothing on %s', async (_case, answer) => {
      answerPrompt(answer);
      const alert = recordAlerts();
      const wrapper = mountEditor('<p>Curb ramps</p>');
      await editorOf(wrapper);

      await button(wrapper, 'Image').trigger('click');
      await flushPromises();

      expect(surface(wrapper).find('img').exists()).toBe(false);
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
      expect(alert).not.toHaveBeenCalled();
    });
  });

  // @test unit: Link prompts "Enter a URL", pre-filled with the address of the link at the cursor or else "https://"; a valid http(s) address, trimmed, links the selection (the whole link when editing one); Cancel changes nothing and a blank entry removes the link
  describe('Link', () => {
    it('links the selection to the trimmed address entered', async () => {
      const prompt = answerPrompt('  https://example.com/ramps  ');
      const wrapper = mountEditor('<p>Curb ramps</p>');
      const editor = await editorOf(wrapper);
      editor.commands.setTextSelection({ from: 1, to: 5 });

      await button(wrapper, 'Link').trigger('click');
      await flushPromises();

      expect(prompt).toHaveBeenCalledWith('Enter a URL', 'https://');
      const link = surface(wrapper).get('a');
      expect(link.text()).toBe('Curb');
      expect(link.attributes('href')).toBe('https://example.com/ramps');
      expect(lastEmitted(wrapper)).toContain('href="https://example.com/ramps"');
    });

    it('offers the address of the link at the cursor, and changes the whole link', async () => {
      const prompt = answerPrompt('https://new.example.com');
      const wrapper = mountEditor('<p><a href="https://old.example.com">Curb ramps</a> here</p>');
      const editor = await editorOf(wrapper);
      editor.commands.setTextSelection(3);

      await button(wrapper, 'Link').trigger('click');
      await flushPromises();

      expect(prompt).toHaveBeenCalledWith('Enter a URL', 'https://old.example.com');
      const links = surface(wrapper).findAll('a');
      expect(links.map(link => [link.text(), link.attributes('href')])).toEqual([
        ['Curb ramps', 'https://new.example.com']
      ]);
    });

    it('changes nothing on Cancel', async () => {
      answerPrompt(null);
      const wrapper = mountEditor('<p><a href="https://old.example.com">Curb ramps</a> here</p>');
      const editor = await editorOf(wrapper);
      editor.commands.setTextSelection(3);

      await button(wrapper, 'Link').trigger('click');
      await flushPromises();

      expect(surface(wrapper).get('a').attributes('href')).toBe('https://old.example.com');
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it('removes the link on a blank entry', async () => {
      answerPrompt('  ');
      const wrapper = mountEditor('<p><a href="https://old.example.com">Curb ramps</a> here</p>');
      const editor = await editorOf(wrapper);
      editor.commands.setTextSelection(3);

      await button(wrapper, 'Link').trigger('click');
      await flushPromises();

      expect(surface(wrapper).find('a').exists()).toBe(false);
      expect(lastEmitted(wrapper)).toBe('<p>Curb ramps here</p>');
    });
  });

  // @test unit: Link and Image accept only http(s) addresses: another scheme (javascript:, mailto:, ftp:) gets the alert "Only HTTP and HTTPS URLs are allowed." and an entry that can't be parsed, such as the untouched "https://", gets "Please enter a valid URL.", changing nothing; an address entered without a scheme, like www.example.com, or example.com:8080/page whose host and port aren't a scheme, is saved with https:// added (https://www.example.com, https://example.com:8080/page), as typed links are, not as a path inside this app
  describe('the addresses Link and Image accept', () => {
    const refused = [
      ['javascript:alert(1)', 'Only HTTP and HTTPS URLs are allowed.'],
      ['mailto:mapper@example.com', 'Only HTTP and HTTPS URLs are allowed.'],
      ['ftp://example.com/ramp.png', 'Only HTTP and HTTPS URLs are allowed.'],
      // Digits after a scheme are no port: "tel" isn't a host name.
      ['tel:5551234', 'Only HTTP and HTTPS URLs are allowed.'],
      ['https://', 'Please enter a valid URL.']
    ];

    it.each(refused)('Link refuses %s with "%s", changing nothing', async (address, message) => {
      answerPrompt(address);
      const alert = recordAlerts();
      const wrapper = mountEditor('<p>Curb ramps</p>');
      const editor = await editorOf(wrapper);
      editor.commands.setTextSelection({ from: 1, to: 5 });

      await button(wrapper, 'Link').trigger('click');
      await flushPromises();

      expect(alert).toHaveBeenCalledWith(message);
      expect(surface(wrapper).find('a').exists()).toBe(false);
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it.each(refused)('Image refuses %s with "%s", changing nothing', async (address, message) => {
      answerPrompt(address);
      const alert = recordAlerts();
      const wrapper = mountEditor('<p>Curb ramps</p>');
      await editorOf(wrapper);

      await button(wrapper, 'Image').trigger('click');
      await flushPromises();

      expect(alert).toHaveBeenCalledWith(message);
      expect(surface(wrapper).find('img').exists()).toBe(false);
      expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    });

    it('saves a link entered without a scheme as https, not as a path in this app', async () => {
      answerPrompt('www.example.com');
      const alert = recordAlerts();
      const wrapper = mountEditor('<p>Curb ramps</p>');
      const editor = await editorOf(wrapper);
      editor.commands.setTextSelection({ from: 1, to: 5 });

      await button(wrapper, 'Link').trigger('click');
      await flushPromises();

      expect(alert).not.toHaveBeenCalled();
      expect(surface(wrapper).get('a').attributes('href')).toBe('https://www.example.com');
    });

    it('saves an image entered without a scheme as https', async () => {
      answerPrompt('example.com/ramp.png');
      const wrapper = mountEditor('<p>Curb ramps</p>');
      await editorOf(wrapper);

      await button(wrapper, 'Image').trigger('click');
      await flushPromises();

      expect(surface(wrapper).get('img').attributes('src')).toBe('https://example.com/ramp.png');
    });

    it('saves a link to a host and port, entered without a scheme, as https', async () => {
      answerPrompt('example.com:8080/page');
      const alert = recordAlerts();
      const wrapper = mountEditor('<p>Curb ramps</p>');
      const editor = await editorOf(wrapper);
      editor.commands.setTextSelection({ from: 1, to: 5 });

      await button(wrapper, 'Link').trigger('click');
      await flushPromises();

      expect(alert).not.toHaveBeenCalled();
      expect(surface(wrapper).get('a').attributes('href')).toBe('https://example.com:8080/page');
      expect(lastEmitted(wrapper)).toContain('href="https://example.com:8080/page"');
    });

    it('saves an image on a host and port, entered without a scheme, as https', async () => {
      answerPrompt('www.example.com:8080/ramp.png');
      const alert = recordAlerts();
      const wrapper = mountEditor('<p>Curb ramps</p>');
      await editorOf(wrapper);

      await button(wrapper, 'Image').trigger('click');
      await flushPromises();

      expect(alert).not.toHaveBeenCalled();
      expect(surface(wrapper).get('img').attributes('src')).toBe('https://www.example.com:8080/ramp.png');
    });

    it('accepts an http address as entered', async () => {
      answerPrompt('http://example.com/ramps');
      const wrapper = mountEditor('<p>Curb ramps</p>');
      const editor = await editorOf(wrapper);
      editor.commands.setTextSelection({ from: 1, to: 5 });

      await button(wrapper, 'Link').trigger('click');
      await flushPromises();

      expect(surface(wrapper).get('a').attributes('href')).toBe('http://example.com/ramps');
    });
  });

  // @test unit: the buttons for what is at the cursor (bold, italic, link, either list, image, table, quote) are highlighted, and the highlight follows the selection as it moves
  // @test unit: each toolbar button reports that state to assistive technology with aria-pressed: "true" while highlighted, "false" otherwise
  it('highlights the buttons for what is at the cursor, with aria-pressed, as the selection moves', async () => {
    const wrapper = mountEditor(
      '<p>Plain <strong>bold</strong> <em>italic</em> <a href="https://example.com">link</a></p>'
      + '<ul><li><p>bullet</p></li></ul><ol><li><p>numbered</p></li></ol>'
      + '<blockquote><p>quote</p></blockquote>'
    );
    const editor = await editorOf(wrapper);

    /** Puts the cursor inside the first occurrence of `text`. */
    async function cursorIn(text: string) {
      let position = -1;
      editor.state.doc.descendants((node, pos) => {
        if (position < 0 && node.isText && node.text!.includes(text)) {
          position = pos + node.text!.indexOf(text) + 1;
        }
      });
      editor.commands.setTextSelection(position);
      await flushPromises();
    }

    const expectations: [string, string[]][] = [
      ['Plain', []],
      ['bold', ['Bold']],
      ['italic', ['Italic']],
      ['link', ['Link']],
      ['bullet', ['Bullet list']],
      ['numbered', ['Numbered list']],
      ['quote', ['Quote']],
      ['Plain', []]
    ];

    for (const [text, active] of expectations) {
      await cursorIn(text);

      expect(highlighted(wrapper)).toEqual(active);
      expect(pressed(wrapper)).toEqual(active);
      expect(TOOL_LABELS.filter(label => button(wrapper, label).attributes('aria-pressed') === 'false'))
        .toEqual(TOOL_LABELS.filter(label => !active.includes(label)));
    }
  });

  it('marks image and table toolbar buttons active for their selections', async () => {
    const wrapper = mount(RichTextEditor, {
      props: {
        modelValue: ''
      },
      global: {
        stubs: {
          AppIcon: true
        }
      }
    });

    await flushPromises();

    const editor = wrapper.findComponent(EditorContent).props('editor') as Editor;
    const activeClass = 'project-wizard-rich-text-editor-tool-active';

    editor.commands.setContent('<img src="https://example.com/image.png">');
    editor.commands.setNodeSelection(0);
    await flushPromises();

    expect(wrapper.get('button[aria-label="Image"]').classes()).toContain(activeClass);
    expect(wrapper.get('button[aria-label="Image"]').attributes('aria-pressed')).toBe('true');

    editor.commands.setContent(
      '<table><tbody><tr><td><p>Cell</p></td></tr></tbody></table>'
    );
    editor.commands.setTextSelection(4);
    await flushPromises();

    expect(wrapper.get('button[aria-label="Table"]').classes()).toContain(activeClass);
    expect(wrapper.get('button[aria-label="Table"]').attributes('aria-pressed')).toBe('true');
    expect(wrapper.get('button[aria-label="Image"]').attributes('aria-pressed')).toBe('false');
    wrapper.unmount();
  });
});
