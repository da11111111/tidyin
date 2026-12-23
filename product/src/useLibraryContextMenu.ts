import { directoryBackgroundRefresh } from './directoryBackgroundRefresh';
import { useCallback, useEffect, useId, useRef, useState, type ElementRef } from 'react';
import { Animated, Platform, type ColorValue, type GestureResponderEvent, type HostInstance, type View } from 'react-native';

import type { DirectoryListing } from './rootFiles';
import type { LibraryMenuAction } from './libraryEntryActions';
import type { PendingLibraryPresses } from './pendingLibraryPress';
import { libraryTraceAction, traceLibraryButton, traceLibraryEvent } from './libraryInteractionTrace';
import { useLibraryContextOverlay } from './LibraryContextOverlay';
import { contextPreviewPlacement, type ContextRect } from './contextMenuLayout';
import { createContextMeasurementGuard } from './contextMenuMeasurement';
import { createLibraryPressGate } from './libraryPressGate';
import { animateContextPreview, createContextPreviewAnimation, setContextPreviewDestination } from './contextPreviewAnimation';
import { createContextPreviewTimeline } from './contextPreviewTimeline';

type ContextMenuOptions = {
  loading: boolean;
  selected: boolean;
  listingStatus: DirectoryListing['status'];
  width: number;
  windowHeight: number;
  reduceMotion: boolean;
  listViewportRef: { current: HostInstance | null };
  listGeometryRevision: { current: number };
  previewIndex: number;
  previewRadius: number;
  setPreviewLayer: (index: number, active: boolean) => void;
  setContextMenuOpen: (owner: symbol, open: boolean) => void;
  actions: LibraryMenuAction[];
  executeAction: (id: LibraryMenuAction['id'], favoritedAt?: number) => void;
  dark: boolean;
  colors: { border: ColorValue; text: ColorValue };
  cancelLabel: string;
  pendingPresses: PendingLibraryPresses;
};

export function useLibraryContextMenu(options: ContextMenuOptions) {
  const { loading, selected, listingStatus, width, windowHeight, reduceMotion, listViewportRef,
    listGeometryRevision, previewIndex, setPreviewLayer, setContextMenuOpen, actions, executeAction,
    dark, colors, cancelLabel, pendingPresses, previewRadius } = options;
  const [measurementGuard] = useState(() => createContextMeasurementGuard<ElementRef<typeof View> | null>());
  const [menuOwner] = useState(() => Symbol('library-context-menu'));
  const overlayId = useId();
  const overlay = useLibraryContextOverlay();
  const pressedGeometry = useRef<{ target: ElementRef<typeof View>; rect: ContextRect; viewport: ContextRect;
    revision: number; width: number; height: number } | null>(null);
  const pressStartedAt = useRef<number | null>(null);
  const [previewTimeline] = useState(() => createContextPreviewTimeline({
    now: () => performance.now(),
    set: (callback, delay) => setTimeout(callback, delay),
    clear: (handle: ReturnType<typeof setTimeout>) => clearTimeout(handle),
  }));
  const previewStarted = useRef(false);
  const overlayPrepared = useRef(false);
  const overlayReady = useRef(false);
  const animationVersion = useRef(0);
  const cancelPreviewTimer = useCallback(() => previewTimeline.cancel(), [previewTimeline]);
  const menuVersion = useRef(0);
  const longPressActivated = useRef(false);
  const measurementAttempt = useRef(0);
  const [pressGate] = useState(createLibraryPressGate);
  const activePressToken = useRef<number | null>(null);
  const unregisterPendingPress = useRef<(() => void) | null>(null);
  const [previewValues] = useState(createContextPreviewAnimation);
  const entryRef = useRef<ElementRef<typeof View>>(null);
  const menuLocked = useRef(false);
  // While the menu is open the lifted thumbnail shows what the item holds.
  const [expanded, setExpanded] = useState(false);
  // True from the moment the thumbnail starts to grow, not from the touch.
  const [lifted, setLifted] = useState(false);
  // Its own value: a view that comes and goes must not share the one that lifts the thumbnail.
  const [contentsFade] = useState(() => new Animated.Value(0));
  // Started after the contents are on screen, so the whole fade is seen.
  useEffect(() => {
    if (!expanded) return;
    Animated.timing(contentsFade, { toValue: 1, duration: reduceMotion ? 0 : 220, useNativeDriver: true }).start();
  }, [contentsFade, expanded, reduceMotion]);
  const releasePendingPress = useCallback(() => {
    unregisterPendingPress.current?.();
    unregisterPendingPress.current = null;
  }, []);
  const setOwnMenuLock = useCallback((open: boolean) => {
    if (menuLocked.current === open) return;
    menuLocked.current = open;
    if (open) contentsFade.setValue(0);
    setExpanded(open);
    traceLibraryEvent('listLock', { locked: open, active: open });
    setContextMenuOpen(menuOwner, open);
  }, [contentsFade, menuOwner, setContextMenuOpen]);
  const resetOverlay = useCallback(() => {
    const cancelled = pressGate.cancel(activePressToken.current);
    if (cancelled) traceLibraryEvent('pressCancel', { token: activePressToken.current ?? undefined,
      active: true, interactive: false, locked: menuLocked.current, index: previewIndex });
    traceLibraryEvent('previewReset', { token: activePressToken.current ?? undefined, active: overlayPrepared.current,
      interactive: longPressActivated.current, locked: menuLocked.current, index: previewIndex });
    releasePendingPress();
    cancelPreviewTimer();
    measurementGuard.invalidate();
    ++menuVersion.current;
    ++animationVersion.current;
    pressedGeometry.current = null;
    pressStartedAt.current = null;
    previewStarted.current = false;
    overlayPrepared.current = false;
    overlayReady.current = false;
    longPressActivated.current = false;
    pressGate.complete(activePressToken.current);
    previewValues.progress.stopAnimation();
    previewValues.progress.setValue(0);
    setLifted(false);
    overlay.dismiss(overlayId);
    setOwnMenuLock(false);
    setPreviewLayer(previewIndex, false);
  }, [cancelPreviewTimer, measurementGuard, overlay, overlayId, previewValues, previewIndex,
    pressGate, releasePendingPress, setOwnMenuLock, setPreviewLayer]);
  useEffect(() => () => {
    // The entry went away while its thumbnail was lifted: the menu would be left with nothing in it.
    if (previewStarted.current) traceLibraryEvent('previewReset', { active: false, ready: false, locked: menuLocked.current, index: previewIndex });
    cancelPreviewTimer();
    releasePendingPress();
    measurementGuard.invalidate();
    ++menuVersion.current;
    ++animationVersion.current;
    previewValues.progress.stopAnimation();
    pressGate.cancel(activePressToken.current, true);
    overlay.dismiss(overlayId);
    setOwnMenuLock(false);
    setPreviewLayer(previewIndex, false);
  }, [cancelPreviewTimer, measurementGuard, overlay, overlayId, previewValues, previewIndex, pressGate,
    releasePendingPress, setOwnMenuLock, setPreviewLayer]);
  useEffect(() => {
    if (overlayPrepared.current && (listingStatus !== 'complete' || selected || loading)) resetOverlay();
  }, [listingStatus, selected, loading, resetOverlay]);
  const previousWindow = useRef({ width, height: windowHeight });
  useEffect(() => {
    if (previousWindow.current.width === width && previousWindow.current.height === windowHeight) return;
    previousWindow.current = { width, height: windowHeight };
    resetOverlay();
  }, [width, windowHeight, resetOverlay]);
  const startPrepared = (token: number) => {
    if (token !== menuVersion.current || !overlayPrepared.current || !overlayReady.current || previewStarted.current) return;
    // Reduced motion must not reveal the menu before the long press is recognized.
    if (reduceMotion && pressStartedAt.current !== null && !menuLocked.current) return;
    previewTimeline.schedule(pressStartedAt.current, menuLocked.current, (duration) => {
      if (token !== menuVersion.current || !overlayPrepared.current) return;
      previewStarted.current = true;
      setLifted(true);
      traceLibraryEvent('previewStart', { token: activePressToken.current ?? undefined,
        duration, active: true, interactive: menuLocked.current, value: 1, index: previewIndex });
      animateContextPreview(previewValues, 1, duration, reduceMotion);
    });
  };
  const closeContextMenu = (token = menuVersion.current) => {
    if (token !== menuVersion.current) return;
    traceLibraryEvent('menuClose', { token: activePressToken.current ?? undefined, active: false,
      interactive: false, locked: menuLocked.current, index: previewIndex });
    traceLibraryEvent('previewClose', { token: activePressToken.current ?? undefined,
      active: overlayPrepared.current, interactive: false, locked: menuLocked.current, duration: 100, index: previewIndex });
    cancelPreviewTimer();
    measurementGuard.invalidate();
    ++menuVersion.current;
    const closing = ++animationVersion.current;
    longPressActivated.current = false;
    overlay.update(overlayId, { interactive: false });
    if (!previewStarted.current) { resetOverlay(); return; }
    Animated.timing(contentsFade, { toValue: 0, duration: reduceMotion ? 0 : 100, useNativeDriver: true }).start();
    animateContextPreview(previewValues, 0, 100, reduceMotion, () => {
      if (closing === animationVersion.current) resetOverlay();
    });
  };
  const onMenuAction = (token: number, id: string) => {
    if (token !== menuVersion.current) return;
    const action = actions.find((candidate) => candidate.id === id);
    if (!action || action.disabled) return;
    traceLibraryEvent('menuAction', { token: activePressToken.current ?? undefined, active: true,
      interactive: true, index: previewIndex, value: libraryTraceAction[action.id] });
    closeContextMenu(token);
    executeAction(action.id, Date.now());
  };
  const prepareOverlay = (rect: ContextRect, viewport: ContextRect, token: number, interactive: boolean) => {
    if (token !== menuVersion.current) return;
    const placement = contextPreviewPlacement(rect, viewport);
    setContextPreviewDestination(previewValues, placement);
    setPreviewLayer(previewIndex, true);
    overlayPrepared.current = true;
    overlayReady.current = false;
    traceLibraryEvent('previewPrepared', { token: activePressToken.current ?? undefined,
      x: rect.x, y: rect.y, targetY: rect.y, viewportY: viewport.y, width: rect.width, height: rect.height, active: true, interactive,
      ready: false, index: previewIndex, revision: listGeometryRevision.current });
    overlay.present({
      id: overlayId, target: rect, radius: previewRadius, placement, values: previewValues, interactive, actions,
      dismissLabel: cancelLabel, background: dark ? '#252529' : '#F4F4F6', border: colors.border, text: colors.text,
      onReady: () => {
        if (token !== menuVersion.current || !overlayPrepared.current) return;
        overlayReady.current = true;
        traceLibraryEvent('previewPrepared', { token: activePressToken.current ?? undefined,
          x: rect.x, y: rect.y, targetY: rect.y, viewportY: viewport.y, width: rect.width, height: rect.height, active: true,
          interactive: menuLocked.current, ready: true, index: previewIndex, revision: listGeometryRevision.current });
        startPrepared(token);
      },
      onCancel: () => closeContextMenu(token),
      onAction: (id) => onMenuAction(token, id),
    });
  };
  const measurePreview = (target: ElementRef<typeof View>, callback: (target: ContextRect, viewport: ContextRect) => void,
    unavailable?: () => void, cached = false) => {
    const attempt = ++measurementAttempt.current;
    const traceToken = activePressToken.current ?? undefined;
    const traceRevision = listGeometryRevision.current;
    traceLibraryEvent('previewMeasureStart', { token: traceToken, attempt, revision: traceRevision,
      active: true, cached, index: previewIndex });
    // Request both measurements together. The preview wrapper itself is not transformed.
    if (!listViewportRef.current) {
      traceLibraryEvent('previewMeasureResult', { token: traceToken, attempt, revision: traceRevision, active: false, ready: false });
      unavailable?.();
      return;
    }
    let viewport: ContextRect | null = null;
    let item: ContextRect | null = null;
    let failed = false;
    const finish = () => {
      if (!failed && item && viewport) {
        traceLibraryEvent('previewMeasureResult', { token: traceToken, attempt, revision: traceRevision,
          x: item.x, y: item.y, targetY: item.y, viewportY: viewport.y, width: item.width, height: item.height,
          active: true, ready: true, cached });
        callback(item, viewport);
      }
    };
    const fail = () => {
      if (!failed) {
        failed = true;
        traceLibraryEvent('previewMeasureResult', { token: traceToken, attempt, revision: traceRevision, active: false, ready: false });
        unavailable?.();
      }
    };
    listViewportRef.current.measureInWindow((vx, vy, vw, vh) => {
      if (vw <= 0 || vh <= 0) { fail(); return; }
      viewport = { x: vx, y: vy, width: vw, height: vh };
      finish();
    });
    target.measureInWindow((x, y, width, height) => {
      if (width <= 0 || height <= 0) { fail(); return; }
      item = { x, y, width, height };
      finish();
    });
  };
  const openContextMenu = (target: ElementRef<typeof View> | null, reusePress = false) => {
    directoryBackgroundRefresh.cancel();
    if (!target || loading || selected || listingStatus !== 'complete') {
      if (reusePress) closeContextMenu();
      return;
    }
    if (!reusePress) traceLibraryButton('buttonMenu', resetOverlay)();
    const token = reusePress ? menuVersion.current : ++menuVersion.current;
    measurementGuard.invalidate();
    let revision = listGeometryRevision.current;
    let retries = 0;
    const show = (rect: ContextRect, viewport: ContextRect) => {
      if (token !== menuVersion.current) return;
      if (revision !== listGeometryRevision.current) {
        // Native momentum may finish after the lock is requested. Measure the
        // settled position before presenting either kind of menu.
        if (retries++ < 3) {
          traceLibraryEvent('menuMeasureRetry', { token: activePressToken.current ?? undefined,
            attempt: retries, revision: listGeometryRevision.current, active: true, cached: reusePress });
          if (reusePress) {
            overlay.dismiss(overlayId);
            overlayPrepared.current = false;
            overlayReady.current = false;
            previewStarted.current = false;
            previewValues.progress.stopAnimation();
            previewValues.progress.setValue(0);
          }
          requestAnimationFrame(() => {
            if (token !== menuVersion.current || target !== entryRef.current) return;
            revision = listGeometryRevision.current;
            measurePreview(target, show, () => { if (token === menuVersion.current) resetOverlay(); }, false);
          });
        } else {
          traceLibraryEvent('menuMeasureRetry', { token: activePressToken.current ?? undefined,
            attempt: retries, revision: listGeometryRevision.current, active: false, cached: reusePress });
          resetOverlay();
        }
        return;
      }
      cancelPreviewTimer();
      setOwnMenuLock(true);
      if (overlayPrepared.current) {
        // Once recognized, the preview stays at its final size while the menu is open.
        if (overlayReady.current && previewStarted.current && pressStartedAt.current !== null) {
          previewValues.progress.stopAnimation();
          previewValues.progress.setValue(1);
        }
        overlay.update(overlayId, { interactive: true, actions, onAction: (id) => onMenuAction(token, id) });
        traceLibraryEvent('menuOpen', { token: activePressToken.current ?? undefined, active: true,
          interactive: true, locked: menuLocked.current, ready: overlayReady.current,
          cached: reusePress, index: previewIndex, revision: listGeometryRevision.current });
        startPrepared(token);
      } else {
        prepareOverlay(rect, viewport, token, true);
        traceLibraryEvent('menuOpen', { token: activePressToken.current ?? undefined, active: true,
          interactive: true, locked: menuLocked.current, ready: overlayReady.current,
          cached: false, index: previewIndex, revision: listGeometryRevision.current });
      }
    };
    const cached = pressedGeometry.current;
    if (reusePress && cached?.target === target && cached.revision === revision && cached.width === width && cached.height === windowHeight) {
      traceLibraryEvent('previewMeasureStart', { token: activePressToken.current ?? undefined,
        attempt: ++measurementAttempt.current, revision, active: true, cached: true, index: previewIndex });
      traceLibraryEvent('previewMeasureResult', { token: activePressToken.current ?? undefined,
        attempt: measurementAttempt.current, revision, x: cached.rect.x, y: cached.rect.y,
        targetY: cached.rect.y, viewportY: cached.viewport.y, width: cached.rect.width, height: cached.rect.height,
        active: true, ready: true, cached: true });
      show(cached.rect, cached.viewport);
      return;
    }
    measurePreview(target, show, () => { if (token === menuVersion.current) resetOverlay(); }, false);
  };
  const handleLongPress = (event: GestureResponderEvent) => {
    const token = activePressToken.current ?? -1;
    const recognized = pressGate.recognize(token, event.nativeEvent);
    traceLibraryEvent('longPress', { token: token >= 0 ? token : undefined, active: recognized,
      interactive: true, locked: menuLocked.current, index: previewIndex });
    if (!recognized) return;
    releasePendingPress();
    longPressActivated.current = true;
    // Freeze the list as soon as the gesture is recognized, before asynchronous
    // window measurements or the menu animation finish.
    setOwnMenuLock(true);
    openContextMenu(entryRef.current, true);
  };
  const onContextLongPress = Platform.OS === 'ios' && !selected && listingStatus === 'complete'
    ? handleLongPress : undefined;
  const onPressIn = (event: GestureResponderEvent) => {
    directoryBackgroundRefresh.cancel();
    resetOverlay();
    // Pressability passes the original grant event to both press-in and long-press.
    const pressToken = pressGate.begin(event.nativeEvent, { x: event.nativeEvent.pageX, y: event.nativeEvent.pageY });
    activePressToken.current = pressToken;
    const token = ++menuVersion.current;
    pressStartedAt.current = performance.now();
    const revision = listGeometryRevision.current;
    const target = entryRef.current;
    const version = measurementGuard.capture(target, revision);
    traceLibraryEvent('pressIn', { token: pressToken, revision, active: true, index: previewIndex });
    if (onContextLongPress && target) {
      unregisterPendingPress.current = pendingPresses.register(() => {
        if (!pressGate.cancel(pressToken, true)) return;
        traceLibraryEvent('pressCancel', { token: pressToken, revision: listGeometryRevision.current,
          active: true, interactive: false, locked: menuLocked.current, index: previewIndex });
        resetOverlay();
      });
      measurePreview(target, (rect, viewport) => {
        if (token !== menuVersion.current || !measurementGuard.accepts(version, entryRef.current, listGeometryRevision.current)) {
          traceLibraryEvent('previewMeasureStale', { token: pressToken, revision: listGeometryRevision.current,
            active: false, ready: false, index: previewIndex });
          return;
        }
        pressedGeometry.current = { target, rect, viewport, revision, width, height: windowHeight };
        prepareOverlay(rect, viewport, token, false);
      }, undefined, false);
    }
  };
  const onPressMove = (event: GestureResponderEvent) => {
    const token = activePressToken.current;
    if (!onContextLongPress || token === null || !pressGate.move(token, event.nativeEvent.pageX, event.nativeEvent.pageY)) return;
    traceLibraryEvent('pressCancel', { token, index: previewIndex, dragging: true, active: false });
    resetOverlay();
  };
  const onPressOut = () => {
    traceLibraryEvent('pressOut', { token: activePressToken.current ?? undefined,
      revision: listGeometryRevision.current, active: false, interactive: longPressActivated.current,
      locked: menuLocked.current, index: previewIndex });
    cancelPreviewTimer();
    if (!longPressActivated.current) {
      pressGate.release(activePressToken.current ?? -1);
      closeContextMenu();
    }
  };
  const shouldSkipPress = () => pressGate.shouldSkip(activePressToken.current);
  const runPressAction = (action: () => void) => {
    if (shouldSkipPress()) return;
    releasePendingPress();
    pressGate.complete(activePressToken.current);
    traceLibraryEvent('itemPress', { index: previewIndex, token: activePressToken.current ?? undefined });
    action();
  };
  return { expanded, lifted, contentsFade, entryRef, previewValues, onContextLongPress, onPressIn, onPressMove, onPressOut, runPressAction, openContextMenu };
}
