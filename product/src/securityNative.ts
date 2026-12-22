import { requireOptionalNativeModule } from 'expo';

export type SecurityState = { enabled: boolean; locked: boolean; biometric: boolean; biometricAvailable: boolean; recoveryRequired: boolean; idleSeconds: number };
export type SecurityResult = 'ok' | 'invalid' | 'cooldown' | 'unavailable' | 'cancelled';
export type SecurityNative = NativeSecurity;
type NativeSecurity = {
  startSecurity: () => Promise<SecurityState>;
  securityScreenReady: () => Promise<boolean>;
  unlockPin: (pin: string) => Promise<SecurityResult>;
  unlockBiometric: (reason: string) => Promise<SecurityResult>;
  recoverSecurity: (reason: string) => Promise<SecurityResult>;
  createPin: (pin: string) => Promise<SecurityResult>;
  changePin: (current: string, next: string) => Promise<SecurityResult>;
  disablePin: (pin: string) => Promise<SecurityResult>;
  setBiometric: (enabled: boolean, pin: string) => Promise<SecurityResult>;
  setIdle: (seconds: number, pin: string) => Promise<SecurityResult>;
  securityActivity: () => Promise<boolean>;
  addListener: (event: 'onSecurityLock', listener: () => void) => { remove: () => void };
};
export const securityNative = requireOptionalNativeModule<NativeSecurity>('TidyinFiles');
