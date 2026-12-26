import { useSyncExternalStore } from 'react';

import { deviceChoice, type DeviceChoice } from '@/utils/deviceChoice';
import { forgetBetweenVisits, isGuestVisit, subscribeGuestVisit } from '@/utils/guestVisit';

/** A device choice that is the person's own, not the device's (`deviceChoice.ts`): a guest's lives for the visit alone. */
export function personalDeviceChoice<T extends object>(options: Parameters<typeof deviceChoice<T>>[0]): DeviceChoice<T> {
  const kept = deviceChoice<T>(options);
  let visit = options.fallback;
  forgetBetweenVisits(() => { visit = options.fallback; });
  const visitListeners = new Set<() => void>();
  const read = () => (isGuestVisit() ? visit : kept.read());
  const subscribeVisit = (listener: () => void) => {
    const stop = subscribeGuestVisit(listener);
    visitListeners.add(listener);
    return () => { stop(); visitListeners.delete(listener); };
  };
  return {
    read,
    readFresh: () => (isGuestVisit() ? visit : kept.readFresh()),
    save: (change) => {
      if (!isGuestVisit()) return kept.save(change);
      visit = { ...visit, ...change };
      visitListeners.forEach((listener) => listener());
      return 'memory-only';
    },
    useChoice: () => {
      const own = kept.useChoice();
      const guest = useSyncExternalStore(subscribeVisit, () => (isGuestVisit() ? visit : null), () => null);
      return guest ?? own;
    },
    resetForTests: () => { visit = options.fallback; kept.resetForTests(); },
  };
}
