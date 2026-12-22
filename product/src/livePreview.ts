import { requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ComponentType } from 'react';
import type { ViewProps } from 'react-native';

type PreviewModule = { livePreviewSupported?: () => boolean };
type Source = { rootId: string; path: string; identity: string; kind: string; background: string };

/** Builds made before this view keep showing the thumbnail. */
export const livePreviewSupported = !!requireOptionalNativeModule<PreviewModule>('TidyinFiles')
  ?.livePreviewSupported?.();
export const LivePreview: ComponentType<ViewProps & { source: Source }> | null = livePreviewSupported
  ? requireNativeView('TidyinFiles') : null;
