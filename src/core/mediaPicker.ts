import { PermissionsAndroid, Platform } from 'react-native';
import type * as ExpoCamera from 'expo-camera';
import type { ImagePickerResponse } from 'react-native-image-picker';

export type CameraPermission = 'granted' | 'denied' | 'blocked';

let iosCamera: typeof ExpoCamera.Camera | null | undefined;

/**
 * expo-camera owns the iOS camera grant (the scanner uses it); Android goes through
 * PermissionsAndroid below, which also works on the store builds without expo-camera.
 */
function iosCameraApi(): typeof ExpoCamera.Camera | null {
  if (iosCamera !== undefined) return iosCamera;
  try {
    iosCamera = (require('expo-camera') as typeof ExpoCamera).Camera;
  } catch {
    iosCamera = null;
  }
  return iosCamera;
}

async function iosCameraPermission(request: boolean): Promise<CameraPermission> {
  const api = iosCameraApi();
  if (!api) return 'denied';
  const response = request ? await api.requestCameraPermissionsAsync() : await api.getCameraPermissionsAsync();
  if (response.granted) return 'granted';
  return response.canAskAgain ? 'denied' : 'blocked';
}

/**
 * The one gate both camera surfaces ask through: a chat photo (react-native-image-picker) and
 * the pairing scanner (expo-camera).
 *
 * The manifest declares CAMERA for the scanner, and react-native-image-picker refuses
 * launchCamera once that permission is declared and not granted: it answers an `others` error
 * without opening anything. Asked at the gesture that needs it, like the microphone, never at
 * boot.
 */
export async function ensureCameraPermission(): Promise<CameraPermission> {
  if (Platform.OS === 'ios') return iosCameraPermission(true);
  if (Platform.OS !== 'android') return 'granted';
  const permission = PermissionsAndroid.PERMISSIONS.CAMERA;
  if (await PermissionsAndroid.check(permission)) return 'granted';
  const result = await PermissionsAndroid.request(permission);
  if (result === PermissionsAndroid.RESULTS.GRANTED) return 'granted';
  return result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN ? 'blocked' : 'denied';
}

/**
 * Reads the grant without asking. Used when the app comes back from the system settings, where
 * a request would be either pointless or a second dialog.
 */
export async function cameraPermissionGranted(): Promise<boolean> {
  if (Platform.OS === 'ios') return (await iosCameraPermission(false)) === 'granted';
  if (Platform.OS !== 'android') return true;
  return PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.CAMERA);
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
