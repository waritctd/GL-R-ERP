import { expect, it } from 'vitest';
import { cn } from './cn.js';

it('lets a caller max-width replace the page cap', () => {
  expect(cn('max-w-page', 'max-w-[720px]')).toBe('max-w-[720px]');
});
