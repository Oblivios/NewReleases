import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const src = fs.readFileSync(path.resolve(import.meta.dirname, '..', 'public', 'app.js'), 'utf8');

function loadSafeUrl(): (u: unknown) => string {
  const m = /function safeUrl\([^)]*\) \{[\s\S]*?\n\}/.exec(src);
  assert.ok(m, 'public/app.js has no safeUrl()');
  return new Function(`${m[0]}; return safeUrl;`)() as (u: unknown) => string;
}

test('item 3: safeUrl keeps http(s) and drops every other scheme', () => {
  const safeUrl = loadSafeUrl();
  assert.equal(safeUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
  assert.equal(safeUrl('http://example.com/'), 'http://example.com/');
  for (const bad of ['javascript:alert(1)', ' JaVaScRiPt:alert(1)', 'java\tscript:alert(1)', 'data:text/html,<b>x', 'vbscript:x', 'file:///etc/passwd', '//evil.example/x', '', null, undefined, 42]) {
    assert.equal(safeUrl(bad), '', `kept ${JSON.stringify(bad)}`);
  }
});

test('item 3: every interpolated href/src in app.js goes through safeUrl', () => {
  const unsafe = [...src.matchAll(/(href|src)="\$\{(?!safeUrl\()[^}]*\}/g)].map((m) => m[0]);
  // escapeHtml(safeUrl(x)) is the expected form; anything else is a raw sink.
  const raw = unsafe.filter((s) => !/escapeHtml\(safeUrl\(/.test(s));
  assert.deepEqual(raw, []);
  const assigns = [...src.matchAll(/\.(href|src) = ([^;]+);/g)]
    .map((m) => m[0])
    .filter((s) => !/safeUrl\(|letterArtUrl\(|= url;|URL\.createObjectURL/.test(s));
  assert.deepEqual(assigns, []);
});
