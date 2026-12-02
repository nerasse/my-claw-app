/**
 * The store flavor (core/appStore.ts): a compile-time answer from the native bridge that
 * decides who owns the install. `github` is the default until the bridge answers (an old
 * APK without the method must keep self-updating), `fdroid` stands the updater down, and
 * the web is the web.
 */

jest.mock('react-native', () => ({
  Platform: { OS: 'android', select: (spec: Record<string, unknown>) => spec.android ?? spec.default },
}));
jest.mock('../nativeBridge', () => ({
  deviceBridge: { appStore: jest.fn() },
}));

import { deviceBridge } from '../nativeBridge';
import { getAppStore, hydrateAppStore, resetAppStore } from '../appStore';

const appStore = (deviceBridge.appStore as unknown as jest.Mock);

afterEach(() => {
  resetAppStore();
  appStore.mockReset();
});

describe('appStore', () => {
  it('an android build is github until the bridge answers', () => {
    expect(getAppStore()).toBe('github');
  });

  it('the fdroid flavor stands the updater down', async () => {
    appStore.mockResolvedValue('fdroid');
    await hydrateAppStore();
    expect(getAppStore()).toBe('fdroid');
  });

  it('anything else the bridge might say stays github', async () => {
    appStore.mockResolvedValue('nonsense');
    await hydrateAppStore();
    expect(getAppStore()).toBe('github');
  });

  it('a bridge failure keeps the default: an old APK keeps self-updating', async () => {
    appStore.mockRejectedValue(new Error('no such method'));
    await hydrateAppStore();
    expect(getAppStore()).toBe('github');
  });
});
