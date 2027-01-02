import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import {
  frenchGuided as fr, installTarget, nativeCareLimits, nativeCarePlan, nativeCareWait,
  type HostIdentity, type Installer, type NativeAction, type NativeReport,
} from '../core/guidedInstall';
import { careFailure, parseCare } from '../core/nativeCare';
import { font, space, useThemedStyles, type Palette } from '../theme';
import { Action, Field } from './GuidedInstallScreen';

type Props = { installer: Installer; url: string; host: string };
const fingerprintPattern = /^SHA256:[a-zA-Z0-9+/]{43}$/;
const status = fr
  ? { ok: 'OK', failed: 'Échec', unknown: 'Inconnu' }
  : { ok: 'OK', failed: 'Failed', unknown: 'Unknown' };
const linuxState = fr ? {
  on: 'Activés', off: 'Désactivés', unknown: 'État inconnu', failed: 'Échec',
  busy: 'Le VPS est occupé. Termine les tâches et la navigation en cours, puis vérifie à nouveau.',
  custom: 'Réglages personnalisés conservés. Fais vérifier leur fonctionnement.',
} : {
  on: 'On', off: 'Off', unknown: 'Unknown', failed: 'Failed',
  busy: 'Server busy. Finish active tasks and browsing, then check again.',
  custom: 'Custom settings preserved. Have them reviewed.',
};

/** Reading the installation phone's last report never opens SSH. */
export function NativeCare({ installer, url, host }: Props) {
  const styles = useThemedStyles(createStyles);
  const [cache, setCache] = useState<NativeReport>();
  const [expanded, setExpanded] = useState(false);
  const [action, setAction] = useState<NativeAction>();
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    installer.nativeReport?.(url).then(saved => {
      if (!active) return;
      // A damaged record must never look like an older install without a pin.
      if (!saved || typeof saved !== 'object' || Array.isArray(saved) ||
          (saved.fingerprint !== undefined && (typeof saved.fingerprint !== 'string' || !fingerprintPattern.test(saved.fingerprint))) ||
          (saved.port !== undefined && (!Number.isInteger(saved.port) || saved.port < 1 || saved.port > 65535))) {
        throw Object.assign(new Error(), { code: 'E_EASY_PROFILE' });
      }
      setCache(saved);
    }).catch(reason => { if (active) setError(careFailure(reason)); });
    return () => { active = false; };
  }, [installer, url]);

  if (!cache) return error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : <ActivityIndicator />;
  if (action) return (
    <NativeAccess {...{installer, url, host, action, cache}}
      cancel={() => setAction(undefined)}
      finish={(result, warning) => {
        setCache(result);
        setError(warning);
        setAction(undefined);
      }} />
  );

  const { checkedAt } = cache;
  const report = checkedAt && Number.isSafeInteger(checkedAt) && checkedAt > 0 && checkedAt <= Date.now()
    ? parseCare(cache.report) : undefined;
  const canEnable = !error && (report
    ? report.linux === 'off' || report.linux === 'failed' || report.linux === 'unknown'
    : cache.report === undefined && cache.fingerprint === undefined);
  const checks = report && [
    [fr ? 'Services privés et accès' : 'Private services and access', report.services],
    [fr ? 'Certificat HTTPS et renouvellement' : 'HTTPS certificate and renewal', report.https],
    [fr ? 'Mises à jour MyClaw' : 'MyClaw updates', report.updates],
    [fr ? 'Espace disque' : 'Disk space', report.disk],
  ] as const;
  const details = expanded ? fr ? 'Réduire' : 'Show less'
    : fr ? 'Détails et entretien du VPS' : 'VPS details and maintenance';
  return (
    <View style={styles.body}>
      {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text>
        : report && checkedAt ? (
          <>
            <Text style={styles.hint}>{fr ? 'Dernier contrôle' : 'Last check'} · {new Date(checkedAt).toLocaleString()}</Text>
            <Text style={styles.label}>{fr ? 'Correctifs Linux automatiques' : 'Automatic Linux security updates'} · {linuxState[report.linux]}</Text>
            <Text style={styles.hint}>{fr ? 'Dernier passage connu' : 'Last known update run'} · {status[report.last]}</Text>
            <Text style={report.reboot === 'yes' ? styles.label : styles.hint}>
              {fr ? 'Redémarrage requis' : 'Reboot required'} · {report.reboot === 'yes' ? fr ? 'Oui' : 'Yes'
                : report.reboot === 'no' ? fr ? 'Non' : 'No' : status.unknown}
            </Text>
            {checks?.map(([label, state]) => (expanded || state !== 'ok') &&
              <Text key={label} style={styles.hint}>{label} · {status[state]}</Text>)}
          </>
        ) : <Text style={styles.hint}>{fr ? 'Aucun contrôle confirmé sur ce téléphone.' : 'No confirmed check on this phone.'}</Text>}
      <Pressable accessibilityRole="button" accessibilityLabel={details} accessibilityState={{ expanded }} onPress={() => setExpanded(!expanded)} style={styles.toggle}>
        <Text style={styles.link}>{details}</Text>
      </Pressable>
      {expanded && (
        <>
          <Text style={styles.hint}>{nativeCareLimits}</Text>
          <Action label={fr ? 'Vérifier mon VPS' : 'Check my VPS'} onPress={() => setAction('health')} />
          {canEnable && <Action label={fr ? 'Configurer les correctifs Linux' : 'Set up Linux updates'} secondary onPress={() => setAction('enable')} />}
        </>
      )}
    </View>
  );
}

function NativeAccess({ installer, url, host, cache, action, cancel, finish }: Props & {
  cache: NativeReport; action: NativeAction; cancel: () => void; finish: (result: NativeReport, warning: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const [user, setUser] = useState('root');
  const [port, setPort] = useState(String(cache.port ?? 22));
  const [identity, setIdentity] = useState<HostIdentity>();
  const [fingerprint, setFingerprint] = useState(cache.fingerprint);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const password = useRef('');
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => {
    active.current?.abort();
    password.current = '';
  }, []);

  async function submit() {
    if (active.current) return;
    const target = installTarget({ host, domain: host, user, port });
    if (!target) return setError(fr ? 'Vérifie l’utilisateur et le port SSH.' : 'Check the SSH user and port.');
    if (fingerprint && !password.current) return setError(fr ? 'Saisis le mot de passe SSH.' : 'Enter the SSH password.');
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      if (!fingerprint) {
        const key = await installer.probe({ host, user: target.user, port: target.port });
        if (typeof key.fingerprint !== 'string' || !fingerprintPattern.test(key.fingerprint)) throw new Error();
        if (!controller.signal.aborted) setIdentity(key);
        return;
      }
      const request = installer.nativeMaintain?.({ ...target, url, fingerprint, action, password: password.current });
      password.current = '';
      const report = await request;
      if (controller.signal.aborted) return;
      if (!parseCare(report)) throw new Error();
      finish({ report, checkedAt: Date.now(), fingerprint, port: target.port }, '');
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (!fingerprint) {
        setError(fr ? 'Vérifie le port SSH et la connexion au VPS.' : 'Check your SSH port and VPS connection.');
        return;
      }
      // A lost reply can also mean the update policy changed. Ask for a
      // read-only check before offering activation again. Older installs may
      // have saved their first pin just before the connection dropped.
      const previous = { fingerprint: cache.fingerprint, port: cache.port };
      const saved = !cache.fingerprint && await installer.nativeReport?.(url).catch(() => undefined);
      if (controller.signal.aborted) return;
      const verified = saved && saved.fingerprint === fingerprint && saved.port === target.port;
      finish(verified ? { fingerprint, port: target.port } : previous, careFailure(reason));
    } finally {
      password.current = '';
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  if (busy) return (
    <View style={styles.body}>
      <ActivityIndicator />
      <Text style={styles.hint} accessibilityLiveRegion="polite">{fr ? 'Vérification en cours. Garde MyClaw ouvert.' : 'Checking the VPS. Keep MyClaw open.'}</Text>
      {action === 'enable' && fingerprint && <Text style={styles.hint}>{nativeCareWait}</Text>}
    </View>
  );

  return (
    <View style={styles.body}>
      <Text style={styles.hint}>{action === 'enable' ? nativeCarePlan
        : fr ? 'Ce diagnostic ne modifie pas le VPS.' : 'This check makes no changes to the VPS.'}</Text>
      {!!error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
      {identity && !fingerprint ? (
        <>
          <Text style={styles.hint}>{fr ? 'Compare cette empreinte SSH avec celle fournie par ton hébergeur. En cas de doute, annule.'
            : 'Compare this SSH fingerprint with the one from your provider. Cancel if you cannot verify it.'}</Text>
          <Text style={styles.hint}>{host} · {port} · {identity.algorithm === 'ssh-rsa' ? 'RSA' : identity.algorithm === 'ssh-ed25519' ? 'Ed25519' : 'ECDSA'}</Text>
          <Text selectable style={styles.key}>{identity.fingerprint}</Text>
          <Action label={fr ? 'Les empreintes correspondent' : 'The fingerprints match'} onPress={() => setFingerprint(identity.fingerprint)} />
        </>
      ) : (
        <>
          <Text style={styles.hint}>{fr ? 'Utilise root ou un compte avec sudo sans mot de passe.' : 'Use root or an administrator with passwordless sudo.'}</Text>
          <Field label={fr ? 'Utilisateur SSH' : 'SSH user'} value={user} onChange={setUser} />
          {cache.port || fingerprint ? <Text style={styles.hint}>{fr ? 'Port SSH' : 'SSH port'} · {port}</Text>
            : <Field label={fr ? 'Port SSH' : 'SSH port'} value={port} onChange={setPort} port />}
          {fingerprint ? (
            <>
              <Text style={styles.hint}>{fr ? 'Le mot de passe sert uniquement à cette connexion. Ne l’envoie jamais dans le chat.'
                : 'The password is used for this connection only. Never send it in chat.'}</Text>
              <Field label={fr ? 'Mot de passe SSH' : 'SSH password'} secret onChange={text => { password.current = text; }} />
              <Action label={action === 'enable' ? fr ? 'Activer les correctifs automatiques' : 'Enable automatic updates'
                : fr ? 'Lancer la vérification' : 'Run check'} onPress={submit} />
            </>
          ) : <Action label={fr ? 'Lire l’empreinte du serveur' : 'Read server fingerprint'} onPress={submit} />}
        </>
      )}
      <Action label={fr ? 'Annuler' : 'Cancel'} onPress={cancel} secondary />
    </View>
  );
}

const createStyles = (palette: Palette) => ({
  body: { gap: space.sm },
  toggle: { minHeight: 46, justifyContent: 'center' as const },
  label: { color: palette.text, fontSize: font.body, fontWeight: '600' as const },
  hint: { color: palette.textMuted, fontSize: font.body, lineHeight: 21 },
  key: { color: palette.text, fontFamily: 'monospace', fontSize: font.body, lineHeight: 21 },
  link: { color: palette.accent, fontSize: font.body, fontWeight: '600' as const },
  error: { color: palette.danger, fontSize: font.body },
});
