// @vitest-environment nuxt

import { mountSuspended } from '@nuxt/test-utils/runtime';
import { describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import ReviewFeatureImage from '~/components/review/FeatureImage.vue';

vi.mock('~/services/index', () => ({}));

const IMAGE_URL = 'https://images.test/quest-photo.jpg';
const NEXT_IMAGE_URL = 'https://images.test/another-photo.jpg';

async function mountImage() {
  return await mountSuspended(ReviewFeatureImage, {
    props: { imageUrl: IMAGE_URL }
  });
}

type ImageWrapper = Awaited<ReturnType<typeof mountImage>>;

const thumbButton = (wrapper: ImageWrapper) => wrapper.get('.feature-image__thumb-btn').element as HTMLButtonElement;
const image = (wrapper: ImageWrapper) => wrapper.get('img').element as HTMLImageElement;
const spinner = (wrapper: ImageWrapper) => wrapper.find('.spinner-border');
const toggle = (wrapper: ImageWrapper) => wrapper.get('.feature-image__toggle').element as HTMLButtonElement;
const shown = (element: HTMLElement) => element.style.display !== 'none';

async function fire(element: HTMLElement, type: 'load' | 'error') {
  element.dispatchEvent(new Event(type));
  await nextTick();
}

async function click(element: HTMLElement) {
  element.click();
  await nextTick();
}

describe('ReviewFeatureImage', () => {
  it('shows a spinner and disables the thumbnail until the image loads', async () => {
    const wrapper = await mountImage();

    expect(spinner(wrapper).exists()).toBe(true);
    expect(thumbButton(wrapper).disabled).toBe(true);
    expect(shown(image(wrapper))).toBe(false);
    expect(image(wrapper).getAttribute('src')).toBe(IMAGE_URL);
  });

  it('shows the loaded thumbnail titled "Click to enlarge", and clicking it emits open', async () => {
    const wrapper = await mountImage();

    await fire(image(wrapper), 'load');

    expect(spinner(wrapper).exists()).toBe(false);
    expect(shown(image(wrapper))).toBe(true);
    expect(thumbButton(wrapper).disabled).toBe(false);
    expect(thumbButton(wrapper).title).toBe('Click to enlarge');

    await click(thumbButton(wrapper));

    expect(wrapper.emitted('open')).toHaveLength(1);
  });

  it('replaces an image that fails to load with "Image unavailable", and clicking emits nothing', async () => {
    const wrapper = await mountImage();

    await fire(image(wrapper), 'error');

    expect(wrapper.get('.feature-image__error').text()).toContain('Image unavailable');
    expect(shown(image(wrapper))).toBe(false);
    expect(spinner(wrapper).exists()).toBe(false);

    await click(thumbButton(wrapper));

    expect(wrapper.emitted('open')).toBeUndefined();
  });

  it('hides the thumbnail with "Minimize", which becomes "Expand" and shows it again', async () => {
    const wrapper = await mountImage();
    await fire(image(wrapper), 'load');

    expect(toggle(wrapper).title).toBe('Minimize');

    await click(toggle(wrapper));

    expect(shown(thumbButton(wrapper))).toBe(false);
    expect(toggle(wrapper).title).toBe('Expand');

    await click(toggle(wrapper));

    expect(shown(thumbButton(wrapper))).toBe(true);
    expect(toggle(wrapper).title).toBe('Minimize');
  });

  it('links "Street Image" to the image in a new tab', async () => {
    const wrapper = await mountImage();
    const link = wrapper.get('a.feature-image__link');

    expect(link.text()).toContain('Street Image');
    expect(link.attributes('href')).toBe(IMAGE_URL);
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toBe('noopener noreferrer');
  });

  it('starts over for a new imageUrl: loading again, the error cleared, and expanded again', async () => {
    const wrapper = await mountImage();
    await fire(image(wrapper), 'error');
    await click(toggle(wrapper));
    expect(shown(thumbButton(wrapper))).toBe(false);

    await wrapper.setProps({ imageUrl: NEXT_IMAGE_URL });

    expect(wrapper.find('.feature-image__error').exists()).toBe(false);
    expect(spinner(wrapper).exists()).toBe(true);
    expect(thumbButton(wrapper).disabled).toBe(true);
    expect(shown(thumbButton(wrapper))).toBe(true);
    expect(toggle(wrapper).title).toBe('Minimize');
    expect(image(wrapper).getAttribute('src')).toBe(NEXT_IMAGE_URL);
    expect(wrapper.get('a.feature-image__link').attributes('href')).toBe(NEXT_IMAGE_URL);
  });

  it('shows a spinner again for a new imageUrl after the previous one loaded', async () => {
    const wrapper = await mountImage();
    await fire(image(wrapper), 'load');

    await wrapper.setProps({ imageUrl: NEXT_IMAGE_URL });

    expect(spinner(wrapper).exists()).toBe(true);
    expect(shown(image(wrapper))).toBe(false);
    expect(thumbButton(wrapper).disabled).toBe(true);
  });
});
