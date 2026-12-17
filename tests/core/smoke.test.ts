import { expect, test } from 'vitest';
import { CORE_VERSION } from '../../src/core/version';
test('core loads', () => { expect(CORE_VERSION).toBe(1); });
