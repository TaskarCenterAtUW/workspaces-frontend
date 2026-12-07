// @vitest-environment node

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'vue/compiler-sfc';

// Checks every template for a link in running text that ends in a space.
//
// Vue keeps a line break inside an element as one space, so a link written as
//
//   <a :href="url">
//     example
//   </a>.
//
// renders as " example ", and the trailing space is drawn as part of the link:
// underlined, and set apart from the text after it ("example ."). Writing the
// text on the tags' lines (`>example</a>.`) avoids it; lint allows that for
// links. A link followed by an element, or by nothing (e.g. a button), is left
// alone: the browser drops the space at the end of the line there.

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const SOURCES = ['app.vue', 'error.vue', 'components', 'layouts', 'pages'];
const LINKS = new Set(['a', 'nuxtlink', 'nuxt-link', 'routerlink', 'router-link', 'blink', 'b-link']);

// Node types in Vue's template AST.
const ELEMENT = 1;
const TEXT = 2;
const INTERPOLATION = 5;

interface TemplateNode {
  type: number;
  tag?: string;
  content?: unknown;
  children?: TemplateNode[];
  branches?: TemplateNode[];
  loc: { start: { line: number } };
}

function vueFiles(): string[] {
  return SOURCES.flatMap((source) => {
    if (source.endsWith('.vue')) {
      return [source];
    }

    const files = readdirSync(join(ROOT, source), { recursive: true }) as string[];
    return files.filter(file => file.endsWith('.vue')).map(file => join(source, file));
  });
}

// "<file>:<line> <text>" for each link in running text whose text ends in a space.
function linksEndingInSpace(file: string, source = readFileSync(join(ROOT, file), 'utf8')): string[] {
  const { descriptor } = parse(source, { filename: file });
  const found: string[] = [];

  const visit = (node: TemplateNode) => {
    const children = node.children ?? [];
    children.forEach((child, i) => {
      const last = child.children?.at(-1);
      const next = children[i + 1];
      if (
        child.type === ELEMENT
        && LINKS.has(child.tag!.toLowerCase())
        && last?.type === TEXT
        && /\s$/.test(last.content as string)
        && (next?.type === TEXT || next?.type === INTERPOLATION)
      ) {
        found.push(`${file}:${child.loc.start.line} ${JSON.stringify(last.content)}`);
      }
      visit(child);
    });
    node.branches?.forEach(visit);
  };

  if (descriptor.template?.ast) {
    visit(descriptor.template.ast as unknown as TemplateNode);
  }
  return found;
}

describe('links in running text', () => {
  it('are found when their text ends in a space, but buttons are not', () => {
    const source = [
      '<template>',
      '  <p>',
      '    See the',
      '    <a href="/schema">',
      '      JSON Schema',
      '    </a>',
      '    and an <a href="/example">example</a>.',
      '  </p>',
      '  <nuxt-link',
      '    class="btn"',
      '    to="/"',
      '  >',
      '    Back',
      '  </nuxt-link>',
      '  <b-button />',
      '</template>'
    ].join('\n');

    expect(linksEndingInSpace('Sample.vue', source)).toEqual(['Sample.vue:4 " JSON Schema "']);
  });

  it('have no space at the end of their text', () => {
    const files = vueFiles();

    expect(files).toContain(join('components', 'settings', 'panel', 'Imagery.vue'));
    expect(files.flatMap(file => linksEndingInSpace(file))).toEqual([]);
  });
});
