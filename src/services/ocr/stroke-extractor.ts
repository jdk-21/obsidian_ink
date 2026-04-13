import { TLEditorSnapshot } from '@tldraw/tldraw';

export type ExtractedStroke = {
  x: number[]; // absolute x coordinates
  y: number[]; // absolute y coordinates
  p: number[]; // pressure values (z)
};

/**
 * Extracts all draw-type shapes from a tldraw snapshot and converts
 * their points to absolute canvas coordinates.
 */
export function extractStrokes(snapshot: TLEditorSnapshot): ExtractedStroke[] {
  const strokes: ExtractedStroke[] = [];

  for (const record of Object.values(snapshot.document.store)) {
    const shape = record as any;

    if (shape.typeName !== 'shape' || shape.type !== 'draw') continue;

    const x: number[] = [];
    const y: number[] = [];
    const p: number[] = [];

    // Flatten all segments across the shape into a single stroke
    for (const segment of shape.props?.segments ?? []) {
      for (const point of segment.points ?? []) {
        x.push(shape.x + point.x);
        y.push(shape.y + point.y);
        p.push(point.z);
      }
    }

    if (x.length === 0) continue;

    strokes.push({ x, y, p });
  }

  return strokes;
}

/**
 * Computes a simple hash of the strokes for change detection.
 * Uses a fast string hash of the stroke data.
 */
export function computeStrokesHash(snapshot: TLEditorSnapshot): string {
  const strokes = extractStrokes(snapshot);
  if (strokes.length === 0) return '';

  // Create a string representation of all strokes
  const strokesStr = strokes.map(s =>
    `${s.x.join(',')};${s.y.join(',')};${s.p.join(',')}`
  ).join('|');

  // Simple hash function (djb2)
  let hash = 5381;
  for (let i = 0; i < strokesStr.length; i++) {
    hash = ((hash << 5) + hash) + strokesStr.charCodeAt(i);
    hash = hash & hash; // Convert to 32bit integer
  }

  return hash.toString(16);
}
