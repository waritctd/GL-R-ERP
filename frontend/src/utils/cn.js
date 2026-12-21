import { clsx } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// `page` is the `--container-page` token: without it a caller's `max-w-*` would not replace `max-w-page`.
const twMerge = extendTailwindMerge({ extend: { theme: { container: ['page'] } } });

export function cn(...inputs) {
  return twMerge(clsx(inputs));
}
