// Where to crop a pedal's photo for its catalogue card, so every pedal sits in the same place at the
// same size however the shot was framed. It expects the usual shot: the pedal standing upright in the
// middle, against a plain backdrop that reaches both sides of the picture. When it can't find the
// pedal that way it says so (null), and the card takes the middle of the picture as before.
import sharp from 'sharp';

/** The card's shape (width : height), how much of its width the pedal takes, and how far down its top edge sits. */
export const CARD = { ratio: 4 / 5, pedal: 0.56, top: 0.11 };
/** The picture is looked at this wide: plenty to find an enclosure's edges. */
const LOOK = 240;
/** How far a pixel is from the backdrop (0-255, on its most different channel) before it counts as pedal. */
const DIFFERENT = 30;

/**
 * What in a row differs from that row's backdrop: [first, last, how many pixels], or null. The backdrop
 * is what the row shows at the picture's two sides. Specks (under three pixels together) don't count.
 */
function rowOf(px, w, ch, y) {
  const strip = Math.max(2, Math.round(w * 0.08)), side = [[0, 0, 0], [0, 0, 0]];
  for (let x = 0; x < strip; x++) for (let c = 0; c < 3; c++) {
    side[0][c] += px[(y * w + x) * ch + c] / strip;
    side[1][c] += px[(y * w + w - 1 - x) * ch + c] / strip;
  }
  const far = x => Math.min(...side.map(s => Math.max(...s.map((v, c) => Math.abs(px[(y * w + x) * ch + c] - v)))));
  let first = -1, last = -1, count = 0, from = -1;
  for (let x = strip; x <= w - strip; x++) {
    if (x < w - strip && far(x) > DIFFERENT) { if (from < 0) from = x; continue; }
    if (from >= 0 && x - from >= 3) { if (first < 0) first = from; last = x - 1; count += x - from; }
    from = -1;
  }
  return first < 0 ? null : [first, last, count];
}
const median = v => [...v].sort((a, b) => a - b)[v.length >> 1];

/**
 * The crop for this picture's card: { left, top, width, height } in the picture's own pixels (after it
 * is turned upright), or null when the pedal wasn't found.
 * @param {Buffer} upright the picture, already turned the way the camera held it
 */
export async function frameOf(upright) {
  const meta = await sharp(upright).metadata();
  const { data: px, info } = await sharp(upright).resize({ width: LOOK }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h, channels: ch } = info, wide = w * 0.22;
  const runs = Array.from({ length: h }, (_, y) => rowOf(px, w, ch, y));
  const isBody = y => !!runs[y] && runs[y][2] >= wide;
  // The enclosure's top edge: the first row from which the pedal stays wide (jacks and their nuts are narrow).
  let top = -1;
  for (let y = 0; y + 5 < h && top < 0; y++) if ([0, 1, 2, 3, 4, 5].every(d => isBody(y + d))) top = y;
  if (top < 0) return null;
  // Its sides, from the stretch just below the top: still in front of the backdrop, where they are clearest.
  const rows = [];
  for (let y = top + Math.round(h * 0.02); y < Math.min(h, top + Math.round(h * 0.16)); y++) if (isBody(y)) rows.push(runs[y]);
  if (rows.length < 5) return null;
  const left = median(rows.map(r => r[0])), right = median(rows.map(r => r[1])) + 1, pedal = right - left;
  if (pedal < w * 0.25 || pedal > w * 0.85) return null;
  // The card around it; no bigger than the picture, and moved inside it if it would hang over an edge.
  let cw = pedal / CARD.pedal, chh = cw / CARD.ratio;
  const fit = Math.min(1, w / cw, h / chh);
  cw *= fit; chh *= fit;
  const x = Math.min(Math.max(0, (left + right) / 2 - cw / 2), w - cw), y = Math.min(Math.max(0, top - chh * CARD.top), h - chh);
  const k = meta.width / w, width = Math.min(meta.width, Math.round(cw * k)), height = Math.min(meta.height, Math.round(chh * k));
  return { left: Math.min(Math.round(x * k), meta.width - width), top: Math.min(Math.round(y * k), meta.height - height), width, height };
}
