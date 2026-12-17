import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

test('release plan retains the release-tool heading and whole section', () => {
  const plan = read('docs/plans/PLANS.md');
  const section = plan.match(/## ChemDraft 1\.2\.5 \(branch `release\/1\.2\.5`\)\n[\s\S]*?(?=\n# )/);
  assert.ok(section);
  assert.match(section[0], /### What the moves must not change[\s\S]*manual-stress-checklist\.md/);
  const handoff = plan.indexOf('## App handoff / Crystal Builder');
  assert.ok(handoff < 0 || handoff > section.index + section[0].length);
});

test('handoff checklist covers the supported platforms and flows', () => {
  const checklist = read('docs/manual-stress-checklist.md');
  const section = checklist.match(/### Crystal Builder and app handoff[\s\S]*?(?=\n### |$)/)?.[0]?.replace(/\s+/g, ' ');
  assert.ok(section);
  for (const text of ['macOS Apple silicon', 'macOS Intel', 'Windows', 'Linux', 'Set Up', 'Remember this decision', 'App handoff consents', 'MOF-5', 'UiO-66', 'Stop', 'quit', 'warnings', 'stereo', 'sent']) assert.ok(section.includes(text), text);
});

test('author-facing consent and setup descriptions reflect remembered decisions', () => {
  for (const path of ['packages/plugin-api/README.md', 'docs/plugin-architecture/shared-assistant-tools.md', 'docs/plugin-architecture/AUTHORING.md']) {
    const doc = read(path);
    for (const text of ['Remember this decision', 'unchecked', 'refusal', 'App handoff consents', 'warnings']) assert.ok(doc.includes(text), `${path}: ${text}`);
    assert.doesNotMatch(doc, /always asks for native confirmation/);
  }
  assert.match(read('docs/plugin-architecture/AUTHORING.md'), /declined receipt[\s\S]*?Set Up/);
});

test('native dependency inventory includes handoff dialogs', () => {
  const inventory = read('docs/architecture/dependency-inventory.md');
  assert.match(inventory, /\| `objc2-app-kit` \|[^\n]*picker[^\n]*confirmation/);
  assert.match(inventory, /\| `windows-sys` \|[^\n]*`Win32_UI_Controls_Dialogs`/);
});

test('handoff status does not claim the destination opened the file', () => {
  const plan = read('docs/plans/send-to-crystal-builder.md');
  assert.doesNotMatch(plan, /status line says only that the file was opened/);
  assert.match(plan, /status line says only that the open request was sent/);
});
