/**
 * Utility functions for generating URLs with specific parameters
 */

const getDefaultStructurePath = (sermonId: string): string => {
  if (sermonId) {
    return `/sermons/${encodeURIComponent(sermonId)}/structure`;
  }
  return '/structure';
};

/** The shared sermon mode address, retaining every unrelated query parameter. */
export function getSermonModeUrl(
  pathname: string,
  mode: 'prep' | 'classic' | 'raw',
  currentQuery = '',
): string {
  const params = new URLSearchParams(currentQuery);
  params.set('mode', mode);
  return `${pathname}?${params.toString()}`;
}

type SermonMode = Parameters<typeof getSermonModeUrl>[1];

/**
 * Opens another mode of the sermon on screen as a step of history, without asking the server: all three modes are already in the page.
 * Through the router every press waited for the server's answer and for the whole route drawn anew
 * (BUG-20261227-sermon-mode-press-answers-late). The App Router reads the new address from the browser's history by itself.
 *
 * An address that does not name its mode is given the one on screen first (`from`): the mode kept on the device is the last one chosen,
 * and Back to such an address would open that one, not the one the person left there.
 */
export function openSermonMode(pathname: string, { from, to }: { from: SermonMode; to: SermonMode }, currentQuery = ''): void {
  if (!new URLSearchParams(currentQuery).has('mode')) window.history.replaceState(null, '', getSermonModeUrl(pathname, from, currentQuery));
  window.history.pushState(null, '', getSermonModeUrl(pathname, to, currentQuery));
}

/**
 * Generates a Focus mode URL for the structure page
 * @param section - The section to focus on ('introduction', 'main', 'conclusion')
 * @param sermonId - The sermon ID to focus on
 * @param basePath - Optional override for the base path (defaults to /sermons/{id}/structure)
 * @returns The complete URL for Focus mode
 */
export function getFocusModeUrl(section: string, sermonId: string, basePath?: string): string {
  const searchParams = new URLSearchParams();
  searchParams.set('mode', 'focus');
  searchParams.set('section', section);
  
  const path = basePath ?? getDefaultStructurePath(sermonId);
  return `${path}?${searchParams.toString()}`;
}

/**
 * Generates a normal structure page URL
 * @param sermonId - The sermon ID
 * @param basePath - Optional override for the base path (defaults to /sermons/{id}/structure)
 * @returns The complete URL for normal structure view
 */
export function getStructureUrl(sermonId: string, basePath?: string): string {
  return basePath ?? getDefaultStructurePath(sermonId);
}

/**
 * Checks if a URL represents a Focus mode
 * @param url - The URL to check
 * @returns Object with mode and section information
 */
export function parseFocusModeFromUrl(url: string): { mode: string | null; section: string | null; sermonId: string | null } {
  try {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost';
    const urlObj = new URL(url, origin);
    const searchParams = urlObj.searchParams;
    let sermonId = searchParams.get('sermonId');

    if (!sermonId) {
      const segments = urlObj.pathname.split('/').filter(Boolean);
      const structureIndex = segments.lastIndexOf('structure');
      if (structureIndex >= 2 && segments[structureIndex - 2] === 'sermons') {
        const rawId = segments[structureIndex - 1];
        try {
          sermonId = decodeURIComponent(rawId);
        } catch {
          sermonId = rawId;
        }
      }
    }
    
    return {
      mode: searchParams.get('mode'),
      section: searchParams.get('section'),
      sermonId
    };
  } catch {
    return { mode: null, section: null, sermonId: null };
  }
}

/** The address without one of its parameters, as a path — null when it has none such: «…/plan?section=main» → «…/plan». */
export function addressWithout(href: string, name: string): string | null {
  const url = new URL(href, 'http://localhost');
  if (!url.searchParams.has(name)) return null;
  url.searchParams.delete(name);
  return `${url.pathname}${url.search}${url.hash}`;
}
