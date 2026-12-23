import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ImageryInput from '~/components/project/ImageryInput.vue';

import type { ImagerySource } from '~/types/imagery';

const getImagerySettings = vi.hoisted(() => vi.fn());

vi.mock('~/services/index', () => ({
  workspacesClient: { getImagerySettings }
}));

const sources: ImagerySource[] = [
  {
    id: 'county-2024',
    name: 'County 2024',
    description: 'Leaf-off county aerials',
    url: 'https://county.example/{z}/{x}/{y}.png',
    type: 'xyz',
    icon: '',
    attribution: { required: true, text: 'County', url: 'https://county.example' },
    extent: { max_zoom: 20, polygon: [] }
  },
  {
    id: 'state-2025',
    name: 'State 2025',
    description: 'Statewide aerials',
    url: 'https://state.example/{z}/{x}/{y}.png',
    type: 'xyz',
    icon: '',
    attribution: { required: true, text: 'State', url: 'https://state.example' },
    extent: { max_zoom: 21, polygon: [] }
  }
];

function mountInput(modelValue = '') {
  return mount(ImageryInput, {
    props: {
      error: null,
      id: 'project-imagery',
      modelValue,
      validating: false,
      workspaceId: 1726
    },
    global: {
      stubs: { AppSpinner: true }
    }
  });
}

beforeEach(() => {
  getImagerySettings.mockReset();
  getImagerySettings.mockResolvedValue({ definition: sources });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('project imagery workspace options', () => {
  it('loads and displays the current workspace imagery sources', async () => {
    const wrapper = mountInput();
    await flushPromises();

    expect(getImagerySettings).toHaveBeenCalledExactlyOnceWith(1726);
    expect(wrapper.text()).toContain('County 2024');
    expect(wrapper.text()).toContain('Leaf-off county aerials');
    expect(wrapper.text()).toContain('State 2025');
  });

  it('emits the selected source as one JSON object', async () => {
    const wrapper = mountInput();
    await flushPromises();

    await wrapper.findAll('input[type="radio"]')[1]!.setValue(true);

    const emitted = wrapper.emitted('update:modelValue')!;
    expect(JSON.parse(emitted[0]![0] as string)).toEqual(sources[1]);
  });

  it('selects an equivalent definition regardless of property order', async () => {
    const reordered = {
      url: sources[0]!.url,
      type: sources[0]!.type,
      name: sources[0]!.name,
      id: sources[0]!.id,
      icon: sources[0]!.icon,
      extent: {
        polygon: sources[0]!.extent.polygon,
        max_zoom: sources[0]!.extent.max_zoom
      },
      description: sources[0]!.description,
      attribution: {
        url: sources[0]!.attribution.url,
        text: sources[0]!.attribution.text,
        required: sources[0]!.attribution.required
      }
    };
    const wrapper = mountInput(JSON.stringify([reordered]));
    await flushPromises();

    expect((wrapper.findAll('input[type="radio"]')[0]!.element as HTMLInputElement).checked).toBe(true);
  });

  it('clears the selection when any nested field differs', async () => {
    const changed = {
      ...sources[0]!,
      attribution: { ...sources[0]!.attribution, required: false }
    };
    const wrapper = mountInput(JSON.stringify(changed));
    await flushPromises();

    expect(wrapper.findAll('input[type="radio"]')
      .every(radio => !(radio.element as HTMLInputElement).checked)).toBe(true);
  });

  it('keeps manual entry available when workspace imagery cannot be loaded', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    getImagerySettings.mockRejectedValue(new Error('Unavailable'));
    const wrapper = mountInput();
    await flushPromises();

    expect(wrapper.text()).toContain('Workspace imagery could not be loaded.');
    await wrapper.get('textarea').setValue('{"id":"manual"}');
    expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['{"id":"manual"}']);
  });
});
