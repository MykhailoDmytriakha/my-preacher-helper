import { isPreachingAddress } from '@/utils/preachingAddress';
import { preachingRoute } from '@/utils/sermonPlanAccess';

describe('isPreachingAddress', () => {
  it('is true for planView=preaching, also beside by=thoughts', () => {
    expect(isPreachingAddress(new URLSearchParams('planView=preaching'))).toBe(true);
    expect(isPreachingAddress(new URLSearchParams('planView=preaching&by=thoughts'))).toBe(true);
  });

  it('is false for other views, a missing parameter and absent params', () => {
    expect(isPreachingAddress(new URLSearchParams('planView=overlay'))).toBe(false);
    expect(isPreachingAddress(new URLSearchParams('planView=immersive'))).toBe(false);
    expect(isPreachingAddress(new URLSearchParams('by=thoughts'))).toBe(false);
    expect(isPreachingAddress(null)).toBe(false);
    expect(isPreachingAddress(undefined)).toBe(false);
  });

  it('recognises the address that preachingRoute builds', () => {
    expect(isPreachingAddress(new URL('https://x' + preachingRoute('s1')).searchParams)).toBe(true);
  });
});
