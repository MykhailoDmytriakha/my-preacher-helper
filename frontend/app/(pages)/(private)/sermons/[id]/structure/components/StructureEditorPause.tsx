import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const ACTIVE = '[data-active-recorder]';

/** Keep the controls of each live take reachable, including pause, finish and discard. */
function isolateRecorders(root: HTMLElement) {
  const blocked: HTMLElement[] = [];
  const visit = (parent: HTMLElement) => {
    for (const child of Array.from(parent.children)) {
      if (!(child instanceof HTMLElement) || child.matches(ACTIVE)) continue;
      if (child.querySelector(ACTIVE)) visit(child);
      else if (!child.hasAttribute('inert')) {
        child.setAttribute('inert', '');
        blocked.push(child);
      }
    }
  };
  visit(root);
  return () => blocked.forEach(element => element.removeAttribute('inert'));
}

/**
 * A comparison can arrive in the middle of a sentence. Keep the actual editors
 * mounted, without turning a forced blur into Save. A live microphone must
 * stay visible until the person finishes the take.
 */
export function StructureEditorPause({ paused, reading, children }: {
  paused: boolean; reading: ReactNode; children: ReactNode;
}) {
  const board = useRef<HTMLDivElement>(null);
  const [recording, setRecording] = useState(false);
  useLayoutEffect(() => {
    const root = board.current;
    if (!root || !paused) return;
    let release: (() => void) | undefined;
    const update = () => {
      release?.();
      const live = Boolean(root.querySelector(ACTIVE));
      release = live ? isolateRecorders(root) : undefined;
      setRecording(live);
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { subtree: true, attributeFilter: ['data-active-recorder'], childList: true });
    return () => { observer.disconnect(); release?.(); };
  }, [paused]);
  const showCopy = paused && !recording;
  return <>
    {showCopy && reading}
    <div ref={board} hidden={showCopy} inert={showCopy} className={paused && recording ? '[&_[inert]]:opacity-50' : undefined}
      onBlurCapture={paused ? event => event.stopPropagation() : undefined}>
      {children}
    </div>
  </>;
}
