import { DOCUMENT_PROOF_CEILING } from '@/data-engine/commandSize';
import { isFirestoreFieldName, own } from '@/data-engine/fieldValues';

import { getUtf8ByteLength } from './feedbackPayload';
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

/**
 * Older generated plans keep the route and the sub-points' words in one cell.
 * Split the whole parent together so its remaining sub-points and Undo keep their
 * reading order. Authored cells, unmatched headings and repeated titles make the
 * ownership uncertain, so leave that document's original text together.
 */
function splitParent(point: SermonPoint, promoted: ReadonlySet<string>, live: ReadonlyMap<string, typeof PLAN_TEXT_SECTIONS[number]>, text: PlanTextMap,
  content: string): PlanTextMap | undefined {
  const subPoints = sortSubPointsByPosition(point.subPoints);
  const headings = markdownHeadingRanges(content).filter(heading => heading.level <= 3);
  const entries: [string, string][] = [];
  let previous = -1;
  for (const [index, heading] of headings.entries()) {
    if (heading.level !== 3 || heading.historical) return;
    const matching = subPoints.flatMap((sub, position) => heading.source.trim() === `### ${sub.text.trim()}` ? [position] : []);
    if (matching.length !== 1 || matching[0] <= previous) return;
    previous = matching[0];
    const { id } = subPoints[previous];
    if (!live.has(id) || own(text, id) || !isFirestoreFieldName(id)) return;
    const next = headings[index + 1];
    const body = next ? markdownBeforeHeading(content, heading.bodyStart, next.start) : content.slice(heading.bodyStart);
    // The plan renderer hides blank cells and trims the leading indentation of filled cells.
    if (!body.trim() || /^(?:[ \t]*[\r\n])*[ \t]/.test(body)) return;
    entries.push([id, body]);
  }
  if (!entries.some(([id]) => promoted.has(id))) return;
  return Object.fromEntries([[point.id, content.slice(0, headings[0].start)], ...entries]);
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
    if (!own(text, point.id) || !content.includes('### ')) continue;
    // Reference definitions and local anchor targets may belong to a different group in the same cell.
    if (/\]:|(?:\]\(\s*<?|\bhref\s*=\s*["']?)#/i.test(content)) continue;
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
