import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { frenchGuided as fr, guidedInstaller, installTarget, type Installer } from '../core/guidedInstall';
import { font, radius, space, useThemedStyles, type Palette } from '../theme';
import { ProtectExisting } from './ProtectExisting';
import { NativeCare } from './NativeCare';
import { Action as SetupAction } from './GuidedInstallScreen';

async function finishServerCare(url: string): Promise<boolean> {
  const installer = guidedInstaller();
  try {
    return installer?.management === true && await installer.afterPair?.(url) === true;
  } catch {
    return false;
  }
}

export function ProtectionStep({ url, backHandle, onContinue }: {
  url: string; backHandle: React.Ref<() => void>; onContinue: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const [result, setResult] = useState<boolean>();
  const job = useRef<Promise<boolean> | null>(null);
  useImperativeHandle(backHandle, () => () => {}, []);
  useEffect(() => {
    let active = true;
    job.current ??= finishServerCare(url);
    job.current.then(ok => { if (active) setResult(ok); });
    return () => { active = false; };
  }, [url]);

  const busy = result === undefined;
  return (
    <ScrollView contentContainerStyle={styles.card}>
      <Text style={styles.title} accessibilityLiveRegion="polite">
        {busy ? fr ? 'Sécurisation du VPS…' : 'Protecting your VPS…'
          : result ? fr ? 'Protection activée' : 'Protection enabled'
            : fr ? 'Protection non confirmée' : 'Protection unconfirmed'}
      </Text>
      <Text style={styles.hint}>{busy
        ? fr ? 'Ton téléphone est connecté. Garde MyClaw ouvert et prépare la console de ton hébergeur.'
          : 'Your phone is paired. Keep MyClaw open and have your hosting console ready.'
        : result
          ? fr ? 'Conserve ton kit de secours. Gère ton VPS dans Réglages → Mon VPS et copie régulièrement tes sauvegardes hors du serveur.'
            : 'Keep your recovery kit. Manage your VPS in Settings → My VPS and copy backups off the server regularly.'
          : fr ? 'Ton téléphone reste connecté. Garde le kit si tu l’as reçu. Vérifie ton accès dans la console de l’hébergeur après dix minutes, puis reprends dans Réglages → Mon VPS.'
            : 'Your phone stays paired. Keep any recovery kit you received. Check access in the provider console after ten minutes, then resume in Settings → My VPS.'}</Text>
      {busy ? <ActivityIndicator /> : <SetupAction onPress={onContinue} label={result
        ? fr ? 'Continuer' : 'Continue'
        : fr ? 'Continuer sans protection confirmée' : 'Continue without confirmed protection'} />}
    </ScrollView>
  );
}

const actions = fr
  ? { status: 'Vérifier le serveur', backup: 'Sauvegarder maintenant', restart: 'Redémarrer MyClaw', renew: 'Vérifier le renouvellement du certificat' }
  : { status: 'Check server', backup: 'Back up now', restart: 'Restart MyClaw', renew: 'Check certificate renewal' };
type Action = keyof typeof actions;

export function describeStatus(value: unknown): string {
  const match = typeof value === 'string' && /^STATUS1 ([01]) (\d+) (\d+) (\d+) (\d+\.\d+\.\d+)$/.exec(value);
  if (!match) throw new Error('Invalid status');
  const [, ok, free, total, last, version] = match;
  const when = Number(last) ? new Date(Number(last) * 1000).toLocaleString() : fr ? 'Aucune sauvegarde' : 'No backup yet';
  if (fr) return `MyClaw ${version} · ${ok === '1' ? 'En service' : 'À vérifier'}\n${free} Mio libres sur ${total}\nDernière sauvegarde locale · ${when}`;
  return `MyClaw ${version} · ${ok === '1' ? 'Healthy' : 'Needs attention'}\n${free} of ${total} MiB free\nLast local backup · ${when}`;
}

export function ServerCare({ url }: { url: string }) {
  const installer = guidedInstaller();
  if (Platform.OS !== 'android' || !installer?.manage || (!installer.management && !installer.nativeCare)) return null;
  const host = /^wss:\/\/([a-z0-9.-]+)\/my-claw-app$/.exec(url)?.[1];
  if (!host || !installTarget({ host, user: 'root', port: '22', domain: host }) || url !== `wss://${host}/my-claw-app`) return null;
  return <ServerCard key={url} installer={installer} url={url} host={host} />;
}

type Availability = 'enabled' | 'pending' | 'offer' | 'native' | 'hidden';

function ServerCard({ installer, url, host }: { installer: Installer; url: string; host: string }) {
  const styles = useThemedStyles(createStyles);
  const [availability, setAvailability] = useState<Availability>('hidden');
  const [revision, setRevision] = useState(0);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef(false);

  useEffect(() => {
    let open = true;
    // This reads the phone's local key record only. Absence of a key says nothing
    // about protection on the host or enrollment by a different phone.
    installer.manage?.(url, 'available').then(result => {
      if (!open) return;
      if (result === 'native') {
        if (installer.nativeCare === true && installer.nativeReport && installer.nativeMaintain) setAvailability('native');
        return;
      }
      if (!installer.management) return;
      if (result === true) setAvailability('enabled');
      else if (result === 'pending') setAvailability('pending');
      else if (result === false && installer.protectExisting) setAvailability('offer');
    }).catch(() => {});
    return () => { open = false; };
  }, [installer, url, revision]);

  if (availability === 'hidden' && !message) return null;
  const unconfirmed = availability === 'pending';
  async function run(action: Action) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      setMessage(describeStatus(await installer?.manage?.(url, action)));
      setAvailability('enabled');
    } catch {
      setMessage(fr ? 'Résultat non confirmé. Vérifie le VPS et ta connexion avant de réessayer.'
        : 'Could not confirm the result. Check the VPS and your connection before retrying.');
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  function choose(action: Action) {
    if (action === 'backup' || action === 'restart') {
      Alert.alert(actions[action], fr ? 'MyClaw et son navigateur seront brièvement interrompus. Continuer ?'
        : 'This briefly interrupts MyClaw and its browser. Continue?', [
        { text: fr ? 'Annuler' : 'Cancel', style: 'cancel' }, { text: fr ? 'Continuer' : 'Continue', onPress: () => run(action) },
      ]);
    } else {
      run(action);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.title}>{fr ? 'Mon VPS' : 'My VPS'}</Text>
      <Text style={styles.hint}>{host}</Text>
      {availability === 'native' && <NativeCare installer={installer} host={host} url={url} />}
      {busy || message ? <Text style={styles.hint} accessibilityLiveRegion="polite">
        {busy ? fr ? 'Connexion au serveur…' : 'Contacting server…' : message}
      </Text> : null}
      {unconfirmed && <Text style={styles.hint}>{fr ? 'Protection non confirmée. Vérifie l’accès depuis la console de ton hébergeur.'
        : 'Protection unconfirmed. Verify access from the provider console.'}</Text>}
      {availability === 'enabled' && <Text style={styles.hint}>{fr ? 'Administration configurée sur ce téléphone.' : 'Management set up on this phone.'}</Text>}
      {!editing && (unconfirmed || availability === 'enabled') && (Object.keys(actions) as Action[]).filter(key => !unconfirmed || key === 'status').map(action => (
        <Pressable key={action} accessibilityRole="button" disabled={busy} onPress={() => choose(action)} style={styles.row}>
          <Text style={styles.link}>{actions[action]}</Text>
        </Pressable>
      ))}
      {!busy && installer.protectExisting && (unconfirmed || availability === 'offer') && (
        <ProtectExisting installer={installer} host={host} url={url} recovery={unconfirmed}
          onEditing={value => { setMessage(''); setEditing(value); }}
          onFinish={(enabled, notice) => {
            setEditing(false);
            setMessage(notice);
            if (enabled) setAvailability('enabled');
            else {
              // A lost confirmation may have saved a pending key. Re-read it before offering a retry.
              setAvailability('hidden');
              setRevision(v => v + 1);
            }
          }} />
      )}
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
