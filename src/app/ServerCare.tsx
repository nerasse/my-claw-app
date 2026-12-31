import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { guidedInstaller } from '../core/guidedInstall';
import { font, radius, space, useThemedStyles, type Palette } from '../theme';

export async function finishServerCare(url: string) {
  const installer = guidedInstaller();
  if (!installer?.management) return;
  try {
    const installed = await installer.afterPair?.(url);
    if (installed === true) {
      Alert.alert('Server protection enabled', 'Manage your server in Settings. Copy backups off the VPS regularly.');
    } else if (installed === false) {
      Alert.alert('Protection cancelled', 'MyClaw is paired. Verify your original SSH access in the provider console.');
    }
  } catch {
    Alert.alert('Check your server', 'MyClaw is paired. Protection could not be confirmed. Keep the recovery kit. Check access from your provider console after ten minutes.');
  }
}

const actions = { status: 'Check server', backup: 'Back up now', restart: 'Restart MyClaw', renew: 'Check certificate renewal' };
type Action = keyof typeof actions;

export function describeStatus(value: unknown): string {
  const match = typeof value === 'string' && /^STATUS1 ([01]) (\d+) (\d+) (\d+) (\d+\.\d+\.\d+)$/.exec(value);
  if (!match) throw new Error('Invalid status');
  const [, ok, free, total, last, version] = match;
  const when = Number(last) ? new Date(Number(last) * 1000).toLocaleString() : 'No backup yet';
  return `MyClaw ${version} · ${ok === '1' ? 'Healthy' : 'Needs attention'}\n${free} of ${total} MiB free\nLast local backup · ${when}`;
}

export function ServerCare({ url }: { url: string }) {
  const styles = useThemedStyles(createStyles);
  const installer = guidedInstaller();
  const [available, setAvailable] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef(false);

  useEffect(() => {
    let open = true;
    if (installer?.management) {
      installer.manage?.(url, 'available').then(result => {
        if (open && (result === true || result === 'pending')) {
          setUnconfirmed(result === 'pending');
          setAvailable(true);
        }
      }).catch(() => {});
    }
    return () => { open = false; };
  }, [installer, url]);

  if (!available) return null;
  async function run(action: Action) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      setMessage(describeStatus(await installer?.manage?.(url, action)));
      setUnconfirmed(false);
    } catch {
      setMessage('Could not confirm the result. Check the VPS and your connection before retrying.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function choose(action: Action) {
    if (action === 'backup' || action === 'restart') {
      Alert.alert(actions[action], 'This briefly interrupts MyClaw and its browser. Continue?', [
        { text: 'Cancel', style: 'cancel' }, { text: 'Continue', onPress: () => run(action) },
      ]);
    } else {
      run(action);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>My VPS</Text>
      <Text style={styles.hint}>{url.slice(6).split('/')[0]}</Text>
      {busy || message ? <Text style={styles.hint} accessibilityLiveRegion="polite">
        {busy ? 'Contacting server…' : message}
      </Text> : null}
      {unconfirmed && <Text style={styles.hint}>Protection unconfirmed. Verify access from the provider console.</Text>}
      {(Object.keys(actions) as Action[]).filter(key => !unconfirmed || key === 'status').map(action => (
        <Pressable key={action} accessibilityRole="button" disabled={busy} onPress={() => choose(action)} style={styles.row}>
          <Text style={styles.link}>{actions[action]}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const createStyles = (palette: Palette) => ({
  card: { padding: space.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface },
  title: { color: palette.text, fontSize: font.title, fontWeight: '600' as const },
  hint: { color: palette.textMuted, fontSize: font.body, marginVertical: space.sm },
  row: { minHeight: 46, justifyContent: 'center' as const },
  link: { color: palette.accent, fontSize: font.body, fontWeight: '600' as const },
});
