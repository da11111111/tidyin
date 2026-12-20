export const contextTargetScale = 1.7;
export const contextLongPressDelay = 300;
export const contextPreviewStartDelay = 200;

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
  const menuWidth = Math.max(0, Math.min(240, overlay.width - 24));
  // ScrollView needs a bounded height, including when the menu exceeds the viewport.
  const menuHeight = Math.min(Math.max(0, overlay.height - 32), Math.max(0, actionCount) * 46 + 14);
  const menuTop = Math.max(12, Math.min(top + placement.translateY + target.height + extraY + 8, overlay.height - menuHeight - 12));
  return {
    target: { left, top, width: target.width, height: target.height },
    menu: { left: Math.max(12, Math.min(visualLeft, overlay.width - menuWidth - 12)), top: menuTop, width: menuWidth, height: menuHeight },
  };
}
