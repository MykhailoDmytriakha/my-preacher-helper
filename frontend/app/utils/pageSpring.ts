/**
 * THE SPRING PAST THE PAGE'S EDGE. Safari on the iPad says where the page is while it is pulled past its top or its bottom: `scrollY` leaves
 * its range, and every rectangle moves with the page, the ones fixed to the window too. What a script measures then is the spring, not the
 * layout; written back as a style, it moves the page once more, and the page trembles under the finger (the owner, 2026-12-26).
 * So a measure taken on scroll waits: the spring ends with a scroll event at the edge itself.
 */
export function inPageSpring(): boolean {
  const furthest = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
  return window.scrollY < 0 || window.scrollY > furthest + 0.5;
}
