import { expect, test } from 'vitest';
import { schemaVersion } from './version.js';

test('initial bundle format is version 1.0.0', () => {
  expect(schemaVersion).toBe('1.0.0');
});
