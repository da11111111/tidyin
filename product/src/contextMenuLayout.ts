export const contextTargetScale = 1.7;
export const contextLongPressDelay = 400;
// The preview starts to grow before the press is recognized, so that the wait is not dead.
// It reaches full size, and the menu with it, at the moment of recognition.
export const contextPreviewStartDelay = 200;
export const contextMenuWidth = 250;
// The corner radii of the previews in LibraryPreview, for the shade around a lifted one.
export const gridPreviewRadius = 2;
export const listPreviewRadius = 12;

export function contextPressStartDelay(start: number, now: number) {
  return Math.max(0, Math.min(contextPreviewStartDelay, contextPreviewStartDelay - (now - start)));
}

// Measurement may finish after the finger goes down. Keep the preview's end
// time aligned with long-press recognition even when measurement takes time.
export function contextPressRemainingDuration(start: number, now: number) {
  return Math.max(0, Math.min(contextLongPressDelay, contextLongPressDelay - (now - start)));
}

export type ContextRect = { x: number; y: number; width: number; height: number };
export type ContextPreviewPlacement = { scale: number; translateX: number; translateY: number };

function fitAxis(origin: number, size: number, scale: number, viewportOrigin: number, viewportSize: number) {
  const extra = size * (scale - 1) / 2;
  const start = origin - extra;
  const end = origin + size + extra;
  const viewportEnd = viewportOrigin + viewportSize;
  return start < viewportOrigin ? viewportOrigin - start : end > viewportEnd ? viewportEnd - end : 0;
}

export function contextPreviewPlacement(target: ContextRect, viewport: ContextRect): ContextPreviewPlacement {
  if (target.width <= 0 || target.height <= 0 || viewport.width <= 0 || viewport.height <= 0) {
    return { scale: 1, translateX: 0, translateY: 0 };
  }
  const scale = Math.min(contextTargetScale, viewport.width / target.width, viewport.height / target.height);
  return {
    scale,
    translateX: fitAxis(target.x, target.width, scale, viewport.x, viewport.width),
    translateY: fitAxis(target.y, target.height, scale, viewport.y, viewport.height),
  };
}

export function contextMenuLayout(target: ContextRect, overlay: ContextRect, actionCount: number,
  placement: ContextPreviewPlacement = contextPreviewPlacement(target, overlay)) {
  // The target remains at its measured origin. Its transform is shared by the
  // pressed preview and the overlay, including both translations.
  const left = target.x - overlay.x;
  const top = target.y - overlay.y;
  const extraY = target.height * (placement.scale - 1) / 2;
  const visualLeft = left + placement.translateX - target.width * (placement.scale - 1) / 2;
  // As wide as the lifted picture. The floor keeps labels readable under a small list thumbnail.
  const menuWidth = Math.max(0, Math.min(contextMenuWidth, overlay.width - 24));
  // ScrollView needs a bounded height, including when the menu exceeds the viewport.
  const desiredHeight = Math.min(Math.max(0, overlay.height - 32), Math.max(0, actionCount) * 46 + 14);
  const visualTop = top + placement.translateY - extraY;
  const visualBottom = top + placement.translateY + target.height + extraY;
  const below = Math.max(0, overlay.height - 12 - (visualBottom + 8));
  const above = Math.max(0, visualTop - 8 - 12);
  const useAbove = below < desiredHeight && above > below;
  const available = useAbove ? above : below;
  // Keep the preview visible. For tall menus, scroll the menu in the space
  // available on its side of the preview.
  const menuHeight = available >= 92 ? Math.min(desiredHeight, available) : desiredHeight;
  const preferredTop = useAbove ? visualTop - 8 - menuHeight : visualBottom + 8;
  const menuTop = Math.max(12, Math.min(preferredTop, overlay.height - menuHeight - 12));
  return {
    target: { left, top, width: target.width, height: target.height },
    menu: { left: Math.max(12, Math.min(visualLeft, overlay.width - menuWidth - 12)), top: menuTop, width: menuWidth, height: menuHeight },
  };
}
