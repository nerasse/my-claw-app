import { PermissionsAndroid, Platform } from 'react-native';
import type { ImagePickerResponse } from 'react-native-image-picker';

export type CameraPermission = 'granted' | 'denied' | 'blocked';

/**
 * The manifest declares CAMERA for the pairing scanner, and react-native-image-picker refuses to
 * launch the system camera once that permission is declared and not granted: it answers an
 * `others` error without opening anything. Asked at the gesture that needs it, like the
 * microphone, never at boot.
 */
export async function ensureCameraPermission(): Promise<CameraPermission> {
  if (Platform.OS !== 'android') return 'granted';
  const permission = PermissionsAndroid.PERMISSIONS.CAMERA;
  if (await PermissionsAndroid.check(permission)) return 'granted';
  const result = await PermissionsAndroid.request(permission);
  if (result === PermissionsAndroid.RESULTS.GRANTED) return 'granted';
  return result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN ? 'blocked' : 'denied';
}

export function cameraPermissionError(permission: Exclude<CameraPermission, 'granted'>): string {
  return permission === 'blocked'
    ? 'Camera blocked. Enable it in system settings.'
    : 'Camera permission is needed to take a photo.';
}

/**
 * Why the picker gave nothing, or null when it answered with assets or a cancel.
 *
 * A failure comes back as `errorCode` with no `assets`. Read only as "not didCancel and has
 * assets", it looked exactly like a cancel: the sheet closed and nothing happened.
 */
export function pickerFailure(result: ImagePickerResponse, fallback: string): string | null {
  if (result.didCancel || result.assets) return null;
  if (result.errorCode === 'camera_unavailable') return 'Camera is not available on this device.';
  if (result.errorCode === 'permission') return 'Permission denied. Enable it in system settings.';
  return fallback;
}
