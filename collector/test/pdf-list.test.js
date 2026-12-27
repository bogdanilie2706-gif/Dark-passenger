import test from 'node:test';
import assert from 'node:assert';
import { courseId, coursePages } from '../pdf-check.js';

test('course PDFs get short, stable ids', () => {
  assert.equal(courseId('[ABC] Curs 3 - Organizare Lecții (2026).pdf'), 'course-abc-curs-3-organizare');
  assert.equal(courseId('Un nume foarte lung de fisier care nu se mai termina.pdf'), 'course-un-nume-foarte-lung');
});
test('shows the first and a middle page, or the ones named as hard', () => {
  assert.deepEqual(coursePages(1), [1]);
  assert.deepEqual(coursePages(2), [1, 2]);
  assert.deepEqual(coursePages(20), [1, 11]);
  assert.deepEqual(coursePages(20, [7, 12, 99]), [1, 7, 12]);
});
