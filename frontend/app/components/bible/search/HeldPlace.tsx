import { Component, type ReactNode, type RefObject } from 'react';

import { holdSeen, seenIn, type Seen } from './openInPlace';

/**
 * THE PLACE A PERSON READS AT, HELD WHILE THE RESULTS CHANGE BY THEMSELVES. The verses are read for the thought for some seconds, and the rows
 * above change meanwhile; Safari, unlike Chrome, does not keep its place then (measured in WebKit 26: the first verse in sight went 43 px;
 * the owner's iPad, 2026-12-28: «иногда что-то прыгает»). A class: only it is told before the page changes.
 */
export class HeldPlace extends Component<{ list: RefObject<HTMLDivElement | null>; children: ReactNode }> {
  getSnapshotBeforeUpdate(): Seen | null {
    return seenIn(this.props.list.current);
  }

  componentDidUpdate(_props: unknown, _state: unknown, seen: Seen | null) {
    holdSeen(this.props.list.current, seen);
  }

  render() {
    return this.props.children;
  }
}
