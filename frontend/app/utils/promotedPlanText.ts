import { getUtf8ByteLength } from './feedbackPayload';
import { DOCUMENT_PROOF_CEILING, isFirestoreFieldName } from './firestoreDocumentConstraints';
import { markdownBeforeHeading, markdownHeadingRanges } from './markdownHeadings';
import { formatLegacyPlanHeadings } from './planHierarchy';
import { legacySectionText, PLAN_TEXT_SECTIONS, planNodeIdsInSection, readPlanText, type PlanTextMap } from './planTextStorage';
import { sortSubPointsByPosition } from './subPoints';

import type { Sermon, SermonOutline, SermonPoint } from '@/models/models';

const points = (outline: SermonOutline | undefined) => PLAN_TEXT_SECTIONS.flatMap(section =>
  Array.isArray(outline?.[section]) ? outline[section].filter(point => typeof point?.id === 'string') : []);

function sectionsById(outline: SermonOutline | undefined) {
  const sections = new Map<string, typeof PLAN_TEXT_SECTIONS[number]>();
  for (const section of PLAN_TEXT_SECTIONS) {
    for (const id of planNodeIdsInSection(outline, section)) {
      if (sections.has(id)) return;
      sections.set(id, section);
    }
  }
  return sections;
}

const REFERENCE_OR_ANCHOR = /\]:|(?:\]\(\s*<?|\bhref\s*=\s*["']?)#/i;

/** The route and the `###` groups written inside one cell. Any other heading makes their bounds uncertain. */
function embeddedGroups(content: string) {
  const headings = markdownHeadingRanges(content).filter(heading => heading.level <= 3);
  if (!headings.length || headings.some(heading => heading.level !== 3 || heading.historical)) return;
  return {
    route: content.slice(0, headings[0].start),
    groups: headings.map((heading, index) => {
      const next = headings[index + 1];
      return { heading: heading.source.trim(),
        body: next ? markdownBeforeHeading(content, heading.bodyStart, next.start) : content.slice(heading.bodyStart) };
    }),
  };
}

/**
 * Older generated plans keep the route and the sub-points' words in one cell.
 * Split the whole parent together so its remaining sub-points and Undo keep their
 * reading order. Authored cells, unmatched headings and repeated titles make the
 * ownership uncertain, so leave that document's original text together.
 */
function splitParent(point: SermonPoint, promoted: ReadonlySet<string>, live: ReadonlyMap<string, typeof PLAN_TEXT_SECTIONS[number]>, text: PlanTextMap,
  content: string): PlanTextMap | undefined {
  const subPoints = sortSubPointsByPosition(point.subPoints);
  const embedded = embeddedGroups(content);
  if (!embedded) return;
  const entries: [string, string][] = [];
  let previous = -1;
  for (const { heading, body } of embedded.groups) {
    const matching = subPoints.flatMap((sub, position) => heading === `### ${sub.text.trim()}` ? [position] : []);
    if (matching.length !== 1 || matching[0] <= previous) return;
    previous = matching[0];
    const { id } = subPoints[previous];
    if (!live.has(id) || Object.hasOwn(text, id) || !isFirestoreFieldName(id)) return;
    // The plan renderer hides blank cells and trims the leading indentation of filled cells.
    if (!body.trim() || /^(?:[ \t]*[\r\n])*[ \t]/.test(body)) return;
    entries.push([id, body]);
  }
  if (!entries.some(([id]) => promoted.has(id))) return;
  return Object.fromEntries([[point.id, embedded.route], ...entries]);
}

/** Work from the accepted outline transition and the words present in that same transaction. */
function planCellsForPromotedSubpoints(previous: SermonOutline | undefined, candidate: Sermon): PlanTextMap | undefined {
  const roots = new Set(points(candidate.outline).map(point => point.id));
  if (!roots.size) return;
  const parents = points(previous);
  const previousRoots = new Set(parents.map(point => point.id));
  if (!parents.some(point => Array.isArray(point.subPoints) && point.subPoints.some(sub => roots.has(sub?.id) && !previousRoots.has(sub.id)))) return;
  const live = sectionsById(candidate.outline);
  if (!live || !sectionsById(previous)) return;
  const text = readPlanText(candidate);
  const fallback = new Set(PLAN_TEXT_SECTIONS.filter(section => legacySectionText(candidate, section, text)));
  let changes: PlanTextMap | undefined;
  for (const point of parents) {
    if (!roots.has(point.id) || !isFirestoreFieldName(point.id) || !Array.isArray(point.subPoints)
      || !point.subPoints.every(sub => typeof sub?.id === 'string' && typeof sub.text === 'string')) continue;
    const promoted = new Set(point.subPoints.filter(sub => roots.has(sub.id) && !previousRoots.has(sub.id)).map(sub => sub.id));
    if (!promoted.size) continue;
    const content = text[point.id];
    if (!Object.hasOwn(text, point.id) || !content.includes('### ')) continue;
    // Reference definitions and local anchor targets may belong to a different group in the same cell.
    if (REFERENCE_OR_ANCHOR.test(content)) continue;
    // The older storage layer also infers pseudo-headings that have no literal boundary.
    if (typeof candidate.planText?.[point.id] !== 'string' && formatLegacyPlanHeadings(content) !== content.trim()) continue;
    const cells = splitParent(point, promoted, live, text, content);
    // Writing the first modern cell must not hide a section's older assembled document.
    if (cells && !Object.keys(cells).some(id => fallback.has(live.get(id)!))) changes = { ...changes, ...cells };
  }
  return changes;
}

export function applyPromotedPlanText(previous: Sermon, candidate: Sermon): Sermon {
  const cells = planCellsForPromotedSubpoints(previous.outline, candidate);
  if (!cells) return candidate;
  const stored = candidate.planText;
  const normalized = { ...candidate, planText: { ...(stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}), ...cells } };
  // Old section maps stay readable. Their additional copy must still fit in the document.
  return getUtf8ByteLength(JSON.stringify(normalized)) <= DOCUMENT_PROOF_CEILING ? normalized : candidate;
}

type PlanNode = { id: string; text: string; parent?: string };
const planNodes = (outline: SermonOutline | undefined): PlanNode[] => points(outline).flatMap(point => [
  { id: point.id, text: point.text },
  ...(Array.isArray(point.subPoints) ? point.subPoints.map(sub => ({ id: sub?.id, text: sub?.text, parent: point.id })) : []),
].filter(node => typeof node.id === 'string' && typeof node.text === 'string'));

const wordsAt = (text: PlanTextMap, id: string) => Object.hasOwn(text, id) ? text[id] : undefined;
const followedBy = (words: string, own = '') => {
  if (!own.trim()) return words;
  return words.trim() ? `${words.trimEnd()}\n\n${own}` : own;
};

/**
 * The edited parent must keep every group as it was. The stored plan does not prove which sub-point a heading named when the
 * person saw it: another one can stand there now under the same title. So new words inside a group have no certain cell.
 */
function sameGroups(content: string, was: NonNullable<ReturnType<typeof embeddedGroups>>) {
  const now = REFERENCE_OR_ANCHOR.test(content) ? undefined : embeddedGroups(content);
  return now && JSON.stringify(now.groups) === JSON.stringify(was.groups) ? now : undefined;
}

/** The cells that hold the parent's former groups, once the parent itself holds none of them. */
function dividedCells(parent: string, groups: { heading: string; body: string }[], nodes: PlanNode[], opening: PlanTextMap, current: PlanTextMap) {
  const headings = new Set(groups.map(({ heading }) => heading));
  if (markdownHeadingRanges(wordsAt(current, parent) ?? '').some(({ source }) => headings.has(source.trim()))) return;
  const cells: string[] = [];
  for (const { heading, body } of groups) {
    // The division fills only missing cells. A cell the edit already had holds an earlier edit joined below.
    const matching = nodes.filter(({ id, text }) => `### ${text.trim()}` === heading && wordsAt(current, id) !== undefined
      && (wordsAt(opening, id) === undefined || current[id] === followedBy(body, opening[id])));
    const siblings = matching.filter(node => node.parent === parent);
    const [found, ...others] = siblings.length ? siblings : matching;
    if (!found || others.length || cells.includes(found.id)) return;
    cells.push(found.id);
  }
  return cells;
}

/**
 * A promotion divides its parent's cell between the sub-points (`splitParent`), and an edit made over the undivided
 * cell can still arrive: another device was offline, or an older version saved it in its queue. That edit saw the
 * neighbour's own cell empty, so a plain merge would offer to replace the words the division put there. Restate it
 * over the divided cells. A sub-point's own cell was read after its words in the parent and stays after them.
 * Without a certain cell for every group, the edit keeps its original meaning.
 */
export function planEditOverDividedCells(stored: Sermon, before: PlanTextMap, after: PlanTextMap) {
  const current = readPlanText(stored);
  const opening = readPlanText({ ...stored, planText: before }), proposed = readPlanText({ ...stored, planText: after });
  const nodes = planNodes(stored.outline);
  const restated = { before: { ...before }, after: { ...after } };
  const joined = new Set<string>();
  for (const { id: parent } of points(stored.outline)) {
    const seen = wordsAt(opening, parent), edited = wordsAt(proposed, parent);
    if (!seen?.includes('### ') || edited === undefined || wordsAt(current, parent) === undefined) continue;
    const was = embeddedGroups(seen), now = was && (edited === seen ? was : sameGroups(edited, was));
    const cells = now && dividedCells(parent, was.groups, nodes, opening, current);
    if (!cells) continue;

    restated.before[parent] = was.route;
    restated.after[parent] = now.route;
    for (const [index, id] of cells.entries()) {
      joined.add(id);
      const body = was.groups[index].body, own = wordsAt(proposed, id);
      // Words typed into an empty cell replace nothing: they follow whatever stands there now.
      const added = wordsAt(opening, id) === undefined;
      restated.before[id] = added ? current[id] : followedBy(body, wordsAt(opening, id));
      // The same addition may already stand there: it came from another device, or this one sent it twice. Or the cell is the part itself, as an earlier
      // answer brought it to this device, and nobody typed there.
      const arrived = added && [followedBy(body, own), own].includes(current[id]);
      restated.after[id] = arrived ? current[id] : followedBy(added ? current[id] : body, own);
    }
  }
  return joined.size ? { ...restated, joined } : undefined;
}
