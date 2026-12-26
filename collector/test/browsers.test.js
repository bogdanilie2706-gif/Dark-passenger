import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { cleanLeftovers, findFirefox, FIREFOX_SCHEME_PREF, openPage } from '../browsers.js';

test('cleanLeftovers deletes only our folders older than a day', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'dp-test-'));
  try {
    const make = (name, hours) => {
      mkdirSync(path.join(dir, name));
      writeFileSync(path.join(dir, name, 'prefs.js'), '');
      const t = new Date(Date.now() - hours * 3600 * 1000);
      utimesSync(path.join(dir, name), t, t);
    };
    make('puppeteer_dev_firefox_profile-old', 25);
    make('dp-sweep-old', 25);
    make('dp-phases-old', 25);
    make('dp-other', 25);
    make('puppeteer_dev_firefox_profile-new', 1);
    make('someone-else', 500);
    assert.equal(cleanLeftovers(dir), 3);
    assert.deepEqual(['puppeteer_dev_firefox_profile-old', 'dp-sweep-old', 'puppeteer_dev_firefox_profile-new', 'someone-else']
      .map((n) => existsSync(path.join(dir, n))), [false, false, true, true]);
    assert.equal(cleanLeftovers(path.join(dir, 'missing')), 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('findFirefox prefers FIREFOX_PATH', () => {
  assert.equal(findFirefox({ FIREFOX_PATH: 'X:/ff.exe' }, () => false), 'X:/ff.exe');
});

test('findFirefox returns first existing candidate', () => {
  const p = findFirefox({}, (c) => c.includes('(x86)'));
  assert.match(p, /\(x86\)/);
});

test('findFirefox throws when nothing found', () => {
  assert.throws(() => findFirefox({}, () => false), /Firefox not found/);
});

test('scheme pref: 0 = dark, 1 = light', () => {
  assert.deepEqual(FIREFOX_SCHEME_PREF, { dark: 0, light: 1 });
});

test('openPage rejects unknown browser and scheme', async () => {
  await assert.rejects(openPage('safari', 'dark'), /Unknown browser/);
  await assert.rejects(openPage('firefox', 'sepia'), /Unknown scheme/);
});
