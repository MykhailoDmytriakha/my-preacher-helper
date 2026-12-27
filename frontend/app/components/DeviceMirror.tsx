'use client';

import { startLocalMirror } from '@/utils/localMirror.client';

// As the page's code loads, before anything of it runs: every record written from here on has its second copy.
if (typeof window !== 'undefined') startLocalMirror();

/** Brings `localMirror.client.ts` into the page. */
export const DeviceMirror = () => null;
