import { Platform } from 'react-native';
import { useSyncExternalStore } from 'react';
import { deviceBridge } from './nativeBridge';

export type AppStore = 'github' | 'fdroid' | 'web';

/**
 * Which store this build was made for, outside the shell. The web bundle is 'web' by definition
 * and an Android build is 'github' until the native bridge answers: the fdroid flavor is built
 * and signed by F-Droid's server, so the store owns every install and the in-app updater stands
 * down. A compile-time constant on the native side (BuildConfig.APP_STORE), not a detection:
 * the installer package name varies per client and a signature check breaks with the key.
 */

let store: AppStore = Platform.OS === 'android' ? 'github' : 'web';
const listeners = new Set<() => void>();

function set(next: AppStore): void {
  if (next === store) return;
  store = next;
  for (const listener of listeners) listener();
}

export function getAppStore(): AppStore {
  return store;
}

/** Asked once at boot; the flavor of a build cannot change under it. */
export function hydrateAppStore(): void {
  deviceBridge
    .appStore()
    .then(value => set(value === 'fdroid' ? 'fdroid' : 'github'))
    .catch(() => {});
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAppStore(): AppStore {
  return useSyncExternalStore(subscribe, getAppStore);
}

/** A test hook: place the build in a store lineage without the bridge. */
export function setAppStoreForTest(next: AppStore): void {
  set(next);
}

/** A test hook: the store holds module state and must not leak across files. */
export function resetAppStore(): void {
  store = Platform.OS === 'android' ? 'github' : 'web';
  for (const listener of listeners) listener();
}
