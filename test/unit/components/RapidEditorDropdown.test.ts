// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RapidEditorDropdown from '~/components/RapidEditorDropdown.vue';
import { editorRoute } from '~/util/osm';

import type { WorkspaceType } from '~/types/workspaces';
import type { RapidEditor } from '~/util/osm';

// Whether Rapid 3 is deployed: services/index exports its manager only then.
const services = vi.hoisted(() => ({ rapid3Manager: {} as object | undefined }));
vi.mock('~/services/index', () => services);

const mounted: { unmount: () => void }[] = [];

async function mount(workspaceType: WorkspaceType, props: Record<string, unknown> = {}) {
  const wrapper = await mountSuspended(RapidEditorDropdown, {
    props: { workspaceType, ...props },
    slots: { default: () => 'Open Editor' }
  });
  mounted.push(wrapper);
  return wrapper;
}

/** The menu's choices, which the dropdown teleports to the body. */
function choices(): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('.dropdown-item'));
}

afterEach(() => {
  mounted.splice(0).forEach(wrapper => wrapper.unmount());
  services.rapid3Manager = {};
});

describe('RapidEditorDropdown', () => {
  it('for OSW, opens Rapid 3 from the button and offers Rapid 3 (default), then Rapid 2 (legacy)', async () => {
    const wrapper = await mount('osw');

    expect(choices().map(item => item.textContent?.trim())).toEqual(['Rapid 3 (default)', 'Rapid 2 (legacy)']);

    await wrapper.findAll('button').find(button => button.text().includes('Open Editor'))!.trigger('click');
    choices()[0]!.click();
    choices()[1]!.click();
    await nextTick();

    expect(wrapper.emitted('open')).toEqual([['rapid3'], ['rapid3'], ['rapid']]);
  });

  it.each<[string, WorkspaceType, object | undefined]>([
    ['a pathways workspace', 'pathways', {}],
    ['a flex workspace', 'flex', {}],
    ['OSW where no Rapid 3 is deployed', 'osw', undefined]
  ])('for %s, is a plain button that opens the editor', async (_, workspaceType, rapid3Manager) => {
    services.rapid3Manager = rapid3Manager;
    const wrapper = await mount(workspaceType);

    expect(choices()).toEqual([]);
    expect(wrapper.findAll('button')).toHaveLength(1);

    await wrapper.find('button').trigger('click');

    expect(wrapper.emitted('open')).toEqual([['rapid3']]);
  });

  // Where each link goes. Its href would do, but happy-dom garbles a second query
  // parameter in one ("?datatype=osw=editor=rapid3"), which a browser doesn't.
  const linkTargets = (wrapper: Awaited<ReturnType<typeof mount>>) =>
    wrapper.findAllComponents({ name: 'BLink' }).filter(link => link.props('to')).map(link => [link.text(), link.props('to')]);

  it('given a route, links the button and each choice to it, emitting nothing', async () => {
    const route = (editor: RapidEditor) => editorRoute(99, 'osw', undefined, editor);
    const wrapper = await mount('osw', { route });

    expect(linkTargets(wrapper)).toEqual([
      ['Open Editor', route('rapid3')],
      ['Rapid 3 (default)', route('rapid3')],
      ['Rapid 2 (legacy)', route('rapid')]
    ]);
    choices().forEach(item => item.click());
    expect(wrapper.emitted('open')).toBeUndefined();
  });

  it('given a route without a choice, links the plain button to the default editor', async () => {
    const route = (editor: RapidEditor) => editorRoute(99, 'pathways', undefined, editor);
    const wrapper = await mount('pathways', { route });

    expect(linkTargets(wrapper)).toEqual([['Open Editor', route('rapid3')]]);
  });

  it('disabled disables the button and its menu', async () => {
    const wrapper = await mount('osw', { disabled: true });

    const buttons = wrapper.findAll('button');
    expect(buttons.length).toBeGreaterThan(1);
    expect(buttons.every(button => button.attributes('disabled') !== undefined)).toBe(true);
  });

  it('puts buttonClass on the button that opens the default editor and toggleClass on the menu\'s, without a variant when it\'s null', async () => {
    const props = { buttonClass: 'task-action', toggleClass: 'task-action-toggle', variant: null };
    const split = await mount('osw', props);
    const [button, toggle] = split.findAll('button');

    expect(button!.text()).toBe('Open Editor');
    expect(button!.classes()).toContain('task-action');
    expect(toggle!.classes()).toContain('task-action-toggle');
    expect(split.findAll('button').flatMap(b => b.classes()).filter(c => c.startsWith('btn-'))).not.toContain('btn-outline-secondary');

    const plain = await mount('pathways', props);
    expect(plain.find('button').classes()).toContain('task-action');
    expect(plain.find('button').classes()).not.toContain('btn-outline-secondary');
  });
});
