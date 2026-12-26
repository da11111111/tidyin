// Shared geometry keeps the mark anchored while only the frame changes shape.
export const CARD_WIDTH = 90;
export const CARD_HEIGHT = 36;
export const RING = 24;
export const DOT = 12;
export const GAP = 6;
export const LABEL_WIDTH = 50;
export const PAD = (CARD_WIDTH - RING - GAP - LABEL_WIDTH) / 2;
export const MARK_CENTER = PAD + RING / 2;
export const HOLD = 250;
export const CLOSE_HOLD = 180;

export const EXPAND_MS = 280;
export const SHRINK_MS = 200;
export const VERTICAL_START = 0.25;
export const CORNER_START = 0.6;
// This is distance travelled by the right edge, not 70% of the duration.
export const SHRINK_FOLLOW_START = 1 - Math.cbrt(1 - 0.7);
