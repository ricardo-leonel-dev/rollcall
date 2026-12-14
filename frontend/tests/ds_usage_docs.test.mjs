// Usage documentation (R11): every ds-* class of the compiled stylesheet is
// documented in docs/design-system.md section 9, and every name documented
// there exists in that stylesheet. The segmented component is documented by
// its selector and its inputs.
//
//   node --test tests/ds_usage_docs.test.mjs

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FE_ROOT, compiledCss } from './support/ds-harness.mjs';

const DOC = resolve(FE_ROOT, 'docs/design-system.md');

// Section 9 of the document: from its "## 9." heading to the next "## ".
function section9() {
  const doc = readFileSync(DOC, 'utf8');
  const headings = [...doc.matchAll(/^## .*$/gm)];
  const start = headings.find((heading) => /^## 9\./.test(heading[0]));
  assert.ok(start, 'docs/design-system.md has a section 9');
  const next = headings.find((heading) => heading.index > start.index);
  return doc.slice(start.index, next ? next.index : doc.length);
}

// The code spans of a chunk of markdown, without its fenced snippets: the
// snippets are examples, the documented names are the ones written in
// backticks in the prose and tables.
function codeSpans(markdown) {
  const withoutFences = markdown.replace(/```[\s\S]*?```/g, '');
  return [...withoutFences.matchAll(/`([^`\n]+)`/g)].map((match) => match[1]);
}

// The ds-* names a code span mentions. A leading dot is optional, and a name
// glued to a hyphen or a word character before it (--ds-avatar-size) is not a
// class name.
function documentedNames(markdown) {
  const names = new Set();
  for (const span of codeSpans(markdown)) {
    for (const match of span.matchAll(/(?<![-\w])\.?(ds-[a-z0-9-]+)/g)) names.add(match[1]);
  }
  return names;
}

function stylesheetNames(css) {
  const names = new Set();
  for (const match of css.matchAll(/\.([a-zA-Z][\w-]*)/g)) {
    if (match[1].startsWith('ds-')) names.add(match[1]);
  }
  return names;
}

test('R11 a: every ds-* class of the compiled stylesheet is documented in section 9', async () => {
  const inStylesheet = stylesheetNames(await compiledCss());
  const documented = documentedNames(section9());
  const missing = [...inStylesheet].filter((name) => !documented.has(name)).sort();
  assert.deepEqual(missing, [], 'stylesheet classes missing from section 9');
});

test('R11 b: every ds-* name of section 9 exists in the compiled stylesheet', async () => {
  const inStylesheet = stylesheetNames(await compiledCss());
  const documented = documentedNames(section9());
  const unknown = [...documented].filter((name) => !inStylesheet.has(name)).sort();
  assert.deepEqual(unknown, [], 'documented classes missing from the stylesheet');
});

test('R11 c: the app-segmented entry names its inputs and option fields', async () => {
  const section = section9();
  const entry = section
    .split(/^### /m)
    .filter((part) => codeSpans(part).includes('app-segmented'))
    .join('\n');
  assert.notEqual(entry, '', 'section 9 has an entry for app-segmented');

  const spans = codeSpans(entry);
  for (const input of ['options', 'value', 'ariaLabel', 'variant']) {
    assert.ok(spans.includes(input), 'the app-segmented entry names ' + input);
  }
  for (const field of ['value', 'label', 'icon', 'disabled', 'controls']) {
    assert.ok(spans.includes(field), 'the app-segmented entry names SegmentedOption.' + field);
  }
});
