import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Linking, Pressable, Text, View } from 'react-native';
import type * as ExpoCamera from 'expo-camera';
import { font, radius, space, useThemedStyles, type Palette } from '../theme';
import { cameraPermissionGranted, ensureCameraPermission } from '../core/mediaPicker';
import { serverFromClaimUrl } from '../core/serverUrl';

/**
 * The camera is a store-build casualty: its scanner is the one piece of the app that drags in
 * proprietary code, so those builds ship without the native module and this require throws there
 * (requireNativeComponent fires at import, not at render). The scanner is never mounted on those
 * builds (PairingScreen and DevicesScreen gate on canScan), but the module itself is imported
 * unconditionally, so the require has to tolerate the absence instead of crashing the app at boot.
 */
let CameraView: typeof ExpoCamera.CameraView | null = null;
try {
  ({ CameraView } = require('expo-camera') as typeof ExpoCamera);
} catch {
  // absent on store builds; PairScanner is never mounted there
}

/**
 * The pairing QR scanner.
 *
 * The QR the server shows encodes the claim URL (`https://host/pair#CODE`), not the credential, so
 * what this reads is a code the server still has to recognise, and the address it lives at. Anything else scanned here is ignored
 * rather than sent: the approval path is the one place where a wrong value costs an account.
 */

/** `https://host/pair#K7QW3M2P` or the bare code, which is what a human might type into a QR. */
export function codeFromScan(raw: string): string | null {
  const value = raw.trim();
  const fragment = value.includes('#') ? value.slice(value.lastIndexOf('#') + 1) : value;
  const cleaned = fragment.trim().toUpperCase().replace(/[\s-]/g, '');
  return /^[0-9A-Z]{8}$/.test(cleaned) ? cleaned : null;
}

type CameraAccess = 'asking' | 'granted' | 'denied' | 'blocked' | 'unavailable';

function accessMessage(access: CameraAccess): string {
  switch (access) {
    case 'asking':
      return 'Asking for the camera permission…';
    case 'denied':
      return 'The scanner needs the camera. Nothing is recorded: the frame is read for a code and dropped.';
    case 'blocked':
      return 'Camera access is off for this app. Enable it in the system settings, or type the code instead.';
    case 'granted':
    case 'unavailable':
      return 'The camera is not available. Type the code instead.';
  }
}

export function PairScanner({
  onCode,
  onClose,
}: {
  /** `server` is the socket address the claim URL names, or null for a bare code. */
  onCode: (code: string, server: string | null) => void;
  onClose: () => void;
}): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  const [rejected, setRejected] = useState(false);
  const [access, setAccess] = useState<CameraAccess>(CameraView ? 'asking' : 'unavailable');
  // A camera fires the same barcode many times a second; the first one wins and the rest are
  // dropped, or the owner gets a dozen lookups for one scan.
  const handled = useRef(false);

  const ask = useCallback(() => {
    if (!CameraView) {
      setAccess('unavailable');
      return;
    }
    setAccess('asking');
    ensureCameraPermission()
      .then(setAccess)
      .catch(() => setAccess('unavailable'));
  }, []);

  // Opening the scanner is the gesture that needs the camera: ask on mount instead of waiting
  // for a second tap on an Allow button (the photo action asks the same way, at its own tap).
  useEffect(() => {
    ask();
  }, [ask]);

  // Returning from the system settings after enabling the camera shows the scanner without
  // closing and reopening it. Read the grant, never ask again here.
  const denied = access === 'denied' || access === 'blocked';
  useEffect(() => {
    if (!denied) return;
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      cameraPermissionGranted()
        .then(granted => {
          if (granted) setAccess('granted');
        })
        .catch(() => {});
    });
    return () => subscription.remove();
  }, [denied]);

  const onScan = useCallback(
    ({ data }: { data: string }) => {
      if (handled.current) return;
      const code = codeFromScan(data);
      if (!code) {
        setRejected(true);
        return;
      }
      handled.current = true;
      onCode(code, serverFromClaimUrl(data));
    },
    [onCode],
  );

  if (access === 'granted' && CameraView) {
    return (
      <View style={styles.root}>
        <View style={styles.frame}>
          <CameraView
            style={styles.camera}
            facing="back"
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={onScan}
          />
        </View>
        <Text style={styles.hint}>
          {rejected ? 'that code is not a pairing code' : 'point the camera at the code on the browser'}
        </Text>
        <Pressable style={styles.button} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close the scanner">
          <Text style={styles.buttonText}>Cancel</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <Text style={styles.message}>{accessMessage(access)}</Text>
      <View style={styles.actions}>
        <Pressable style={styles.button} onPress={onClose} accessibilityRole="button" accessibilityLabel="Type the code instead">
          <Text style={styles.buttonText}>Type the code</Text>
        </Pressable>
        {access === 'denied' ? (
          <Pressable
            style={[styles.button, styles.primary]}
            onPress={ask}
            accessibilityRole="button"
            accessibilityLabel="Allow the camera">
            <Text style={styles.buttonText}>Allow</Text>
          </Pressable>
        ) : null}
        {access === 'blocked' ? (
          <Pressable
            style={[styles.button, styles.primary]}
            onPress={() => {
              Linking.openSettings().catch(() => {});
            }}
            accessibilityRole="button"
            accessibilityLabel="Open the system settings">
            <Text style={styles.buttonText}>Open settings</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const createStyles = (palette: Palette) => ({
  root: { gap: space.sm },
  frame: {
    height: 260,
    borderRadius: radius.md,
    overflow: 'hidden' as const,
    backgroundColor: palette.surfaceAlt,
  },
  camera: { flex: 1 },
  hint: { fontSize: font.small, color: palette.textMuted, textAlign: 'center' as const },
  message: { fontSize: font.small, color: palette.textMuted },
  actions: { flexDirection: 'row' as const, gap: space.sm },
  button: {
    flex: 1,
    alignItems: 'center' as const,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: palette.border,
  },
  primary: { backgroundColor: palette.accentSoft, borderColor: palette.accent },
  buttonText: { fontSize: font.small, color: palette.text, fontWeight: '600' as const },
});
