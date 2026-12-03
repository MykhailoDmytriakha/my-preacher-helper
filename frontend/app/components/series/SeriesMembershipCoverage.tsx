'use client';

import { createContext, useContext, useLayoutEffect, useState, type ReactNode } from 'react';

type CoveredRequests = ReadonlySet<string> | undefined;
const Coverage = createContext<CoveredRequests>(undefined);
const PublishCoverage = createContext<((requests: CoveredRequests) => void) | undefined>(undefined);

/** The notice publishes only the requests it can represent in this workspace. */
export function SeriesMembershipCoverage({ visible, children }: { visible: boolean; children: ReactNode }) {
  const [requests, publish] = useState<CoveredRequests>();
  return <PublishCoverage.Provider value={publish}>
    <Coverage.Provider value={visible ? requests : undefined}>{children}</Coverage.Provider>
  </PublishCoverage.Provider>;
}

export function usePublishSeriesMembershipCoverage(requests: ReadonlySet<string>): void {
  const publish = useContext(PublishCoverage);
  useLayoutEffect(() => {
    if (!publish) return;
    publish(requests);
    return () => publish(undefined);
  }, [publish, requests]);
}

export function useSeriesMembershipCoverage(): CoveredRequests {
  return useContext(Coverage);
}
