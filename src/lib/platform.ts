import { Capacitor } from '@capacitor/core';

/**
 * The one Android gate for app code. Android-only behavior and layout must
 * check this instead of scattering `Capacitor.getPlatform()` calls, so web,
 * desktop and iOS keep their existing screens untouched.
 */
export const isNativeAndroid =
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
