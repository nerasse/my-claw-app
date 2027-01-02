import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { frenchGuided as fr, installTarget, type HostIdentity, type Installer } from '../core/guidedInstall';
import { font, space, useThemedStyles, type Palette } from '../theme';
import { Action, Field } from './GuidedInstallScreen';

type Step = 'intro' | 'access' | 'identity' | 'password' | 'consent';
type Operation = 'probe' | 'inspect' | 'protect';

const rollback = fr
  ? 'Garde la console et le kit de secours. Attends au moins dix minutes après le début de l’activation et vérifie que ton accès initial fonctionne avant de réessayer.'
  : 'Keep the console and recovery kit. Wait at least ten minutes from enrollment and verify your original access before retrying.';

function explain(reason: unknown, operation: Operation) {
  switch ((reason as { code?: string } | null)?.code) {
    case 'E_EASY_PROTECTED':
      return fr ? 'Ce VPS est déjà protégé ou en cours de protection. Utilise le téléphone qui a commencé la procédure.'
        : 'Protection is already active or in progress. Use the phone that started enrollment.';
    case 'E_EASY_UNSUPPORTED':
    case 'E_EASY_BUSY':
      return fr ? 'Ce serveur ne correspond pas à une installation MyClaw Guided compatible. Aucun déploiement ne sera lancé.'
        : 'This server does not match a supported MyClaw Guided install. No deployment will be started.';
    case 'E_EASY_PROFILE':
      return fr ? 'Le profil actif a changé. Rouvre les réglages du bon serveur.' : 'The active profile changed. Reopen settings for the intended server.';
    case 'E_EASY_OFFLINE':
      return fr ? 'Reconnecte MyClaw à ce VPS avant de commencer la protection.' : 'Reconnect MyClaw to this VPS before starting protection.';
    case 'E_EASY_DOCKER':
      return fr ? 'Vérifie que Docker et les services MyClaw fonctionnent sur ce VPS.' : 'Check Docker and the MyClaw services on this VPS.';
    case 'E_EASY_RECOVERY':
      return rollback;
    case 'E_EASY_KEY':
      return fr ? 'La clé du serveur a changé. Vérifie-la avec ton hébergeur avant de reprendre.'
        : 'The server key changed. Verify it with your provider before continuing.';
    case 'E_EASY_SESSION':
      return fr ? 'Cette vérification a expiré. Vérifie à nouveau le serveur.' : 'This review expired. Check your server again.';
  }
  if (operation === 'protect') return (fr ? 'Protection non confirmée. ' : 'Protection could not be confirmed. ') + rollback;
  if (operation === 'probe') return fr ? 'Vérifie le port SSH et la connexion au VPS.' : 'Check your SSH port and VPS connection.';
  return fr ? 'Vérifie le mot de passe SSH et les droits administrateur. Si le serveur utilise seulement une clé, conserve ce réglage.'
    : 'Check your SSH password and administrator access. If the server requires a key, keep that policy.';
}

/** A maintenance review is never an install or pairing session. Only native code may enroll the current server. */
export function ProtectExisting({ installer, host, url, recovery, onEditing, onFinish }: {
  installer: Installer;
  host: string;
  url: string;
  recovery: boolean;
  onEditing: (value: boolean) => void;
  onFinish: (enabled: boolean, message: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const [step, setStep] = useState<Step>('intro');
  const [busy, setBusy] = useState<Operation>();
  const [error, setError] = useState('');
  const [user, setUser] = useState('root');
  const [port, setPort] = useState('22');
  const [key, setKey] = useState<HostIdentity>();
  const password = useRef('');
  const session = useRef('');
  const active = useRef<AbortController | null>(null);

  const release = React.useCallback(() => {
    const handle = session.current;
    session.current = '';
    if (handle) installer.close({ session: handle }).catch(() => {});
  }, [installer]);

  useEffect(() => () => {
    active.current?.abort();
    password.current = '';
    release();
  }, [release]);

  function cancel() {
    active.current?.abort();
    password.current = '';
    release();
    setKey(undefined);
    setError('');
    setStep('intro');
    onEditing(false);
  }

  async function run(operation: Operation) {
    if (active.current) return;
    const target = installTarget({ host, domain: host, user, port });
    if (!target) return setError(fr ? 'Vérifie l’utilisateur et le port SSH.' : 'Check the SSH user and port.');
    if (operation === 'inspect' && !password.current) return setError(fr ? 'Saisis le mot de passe SSH.' : 'Enter the SSH password.');
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setBusy(operation);
    setError('');
    try {
      if (operation === 'probe') {
        const pin = await installer.probe({ host, user: target.user, port: target.port });
        if (signal.aborted) return;
        if (!/^SHA256:[a-zA-Z0-9+/]{43}$/.test(pin.fingerprint)) throw new Error();
        setKey(pin);
        setStep('identity');
      } else if (operation === 'inspect') {
        if (!key || step !== 'password') throw new Error();
        const response = installer.inspect({ ...target, fingerprint: key.fingerprint, password: password.current, protectionUrl: url });
        password.current = '';
        const plan = await response;
        session.current = plan.session;
        if (signal.aborted) return release();
        if (!plan.session || plan.mode !== 'resume' || plan.driver !== 'existing') {
          throw Object.assign(new Error(), { code: 'E_EASY_UNSUPPORTED' });
        }
        setStep('consent');
      } else {
        if (!installer.protectExisting || !session.current || step !== 'consent') throw new Error();
        const enabled = await installer.protectExisting({ session: session.current, url }) === true;
        session.current = '';
        if (signal.aborted) return;
        onFinish(enabled, enabled
          ? fr ? 'Protection activée. Copie régulièrement tes sauvegardes hors du VPS.' : 'Protection enabled. Copy backups off the VPS regularly.'
          : (fr ? 'Activation annulée. ' : 'Activation cancelled. ') + rollback);
      }
    } catch (reason) {
      release();
      if (signal.aborted) return;
      const notice = explain(reason, operation);
      if (operation === 'protect') return onFinish(false, notice);
      setError(notice);
      setKey(undefined);
      setStep('access');
    } finally {
      password.current = '';
      active.current = null;
      if (!signal.aborted) setBusy(undefined);
    }
  }

  if (busy) return (
    <View style={styles.body}>
      <ActivityIndicator />
      <Text style={styles.hint} accessibilityLiveRegion="polite">
        {busy === 'protect'
          ? fr ? 'Activation en cours. Garde MyClaw et la console ouverts.' : 'Enrolling. Keep MyClaw and the provider console open.'
          : fr ? 'Vérification du VPS…' : 'Checking the VPS…'}
      </Text>
    </View>
  );
  return (
    <View style={styles.body}>
      {!!error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
      {step === 'intro' ? (
        <>
          <Text style={styles.hint}>{recovery ? rollback
            : fr ? 'Si tu as installé ce VPS en mode Docker avec MyClaw Guided, tu peux activer la protection sans réinstaller MyClaw. Si tu as reçu une invitation, aucune action n’est nécessaire.'
            : 'If you installed this VPS with MyClaw Guided in Docker mode, you can enable protection without reinstalling MyClaw. If you joined by invitation, no action is needed.'}</Text>
          <Action label={recovery ? fr ? 'Réessayer après le retour arrière' : 'Retry after rollback'
            : fr ? 'Protéger mon VPS' : 'Protect my VPS'}
            onPress={() => { onEditing(true); setStep('access'); }} />
        </>
      ) : step === 'access' ? (
        <>
          <Text style={styles.hint}>{fr
            ? 'Utilise un VPS dédié à MyClaw. Ouvre la console virtuelle ou série de ton hébergeur pour conserver un accès de secours. Un terminal SSH ne suffit pas.'
            : 'Use a VPS dedicated to MyClaw. Open the provider’s virtual or serial console for recovery. An SSH terminal cannot verify recovery.'}</Text>
          <Field label={fr ? 'Utilisateur SSH' : 'SSH user'} value={user} onChange={setUser} />
          <Field label={fr ? 'Port SSH' : 'SSH port'} value={port} onChange={setPort} port />
          <Text style={styles.hint}>{fr ? 'Utilise root ou un compte avec sudo sans mot de passe.' : 'Use root or an administrator with passwordless sudo.'}</Text>
          <Action label={fr ? 'Lire l’empreinte du serveur' : 'Read server fingerprint'} onPress={() => run('probe')} />
        </>
      ) : step === 'identity' && key ? (
        <>
          <Text style={styles.hint}>{fr ? 'Compare cette empreinte avec celle de la même clé dans la console de ton hébergeur. En cas de doute, annule.'
            : 'Compare this fingerprint with the same host key in your provider console. Cancel if you cannot verify it.'}</Text>
          <Text style={styles.hint}>{host} · {port} · {key.algorithm === 'ssh-rsa' ? 'RSA' : 'ECDSA'}</Text>
          <Text style={styles.key} selectable>{key.fingerprint}</Text>
          <Action label={fr ? 'Les empreintes correspondent' : 'The fingerprints match'} onPress={() => setStep('password')} />
        </>
      ) : step === 'password' ? (
        <>
          <Text style={styles.hint}>{fr ? 'Ce mot de passe sert uniquement à cette connexion. La vérification ne modifie pas le VPS.'
            : 'This password is used for this connection only. Checking the server makes no changes.'}</Text>
          <Field label={fr ? 'Mot de passe SSH' : 'SSH password'} secret onChange={text => { password.current = text; }} />
          <Action label={fr ? 'Vérifier le serveur' : 'Check server'} onPress={() => run('inspect')} />
        </>
      ) : step === 'consent' ? (
        <>
          <Text style={styles.hint}>{fr
            ? 'MyClaw est déjà installé. Cette étape crée un compte de secours et une clé de maintenance sur ce téléphone. Elle conserve tes conversations et ton appairage.'
            : 'MyClaw is already installed. This creates a recovery administrator and a maintenance key on this phone. Your conversations and pairing stay in place.'}</Text>
          <Text style={styles.hint}>{fr
            ? 'Sauvegarde le kit hors du téléphone et teste la connexion de secours dans la console sous six minutes. Ensuite, le VPS bloquera les connexions SSH root et par mot de passe. Le pare-feu autorisera SSH, HTTP et HTTPS.'
            : 'Save the recovery kit off this phone and test console sign-in within six minutes. After verification, the VPS disables root and password SSH. The firewall allows SSH, HTTP and HTTPS.'}</Text>
          <Text style={styles.hint}>{fr
            ? 'Les mises à jour de sécurité et les sauvegardes chiffrées seront activées. Chaque sauvegarde nocturne interrompt brièvement MyClaw. Cette vérification expire dans cinq minutes.'
            : 'Security updates and nightly encrypted backups will be enabled. Each backup briefly interrupts MyClaw. This review expires in five minutes.'}</Text>
          <Action label={fr ? 'Activer la protection' : 'Enable protection'} onPress={() => run('protect')} />
        </>
      ) : null}
      {step !== 'intro' && <Action label={fr ? 'Annuler' : 'Cancel'} onPress={cancel} secondary />}
    </View>
  );
}

const createStyles = (palette: Palette) => ({
  body: { gap: space.md },
  hint: { color: palette.textMuted, fontSize: font.body, lineHeight: 21 },
  key: { color: palette.text, fontSize: font.body, fontFamily: 'monospace' },
  error: { color: palette.danger, fontSize: font.body },
});
