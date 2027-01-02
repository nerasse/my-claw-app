import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { BackButton, headerStyle } from '../components/BackButton';
import {
  emptyProfile, frenchGuided as fr, installClaim, installFailure, installTarget, nativeCareLimits, nativeCarePlan, nativeCareWait,
  type HostIdentity, type Inspection, type Installer, type ServerForm,
} from '../core/guidedInstall';
import { cancelPairing, pairingStatus, startGuidedPairing, type PairingStatus, type ProtectionChoice } from '../core/pairingClient';
import { font, radius, space, useThemedStyles, type Palette } from '../theme';
import { NativeInstallProgress, watchNativeInstall, type InstallProgress } from './NativeInstallProgress';

type Page = 'welcome' | 'buy' | 'server' | 'verify' | 'password' | 'review' | 'defer' | 'pair';
type Operation = 'probe' | 'inspect' | 'apply';
type Runtime = 'native' | 'docker';
const progress = {
  probe: 'Reading the server key…',
  inspect: 'Checking the server…',
  apply: 'Installing MyClaw…',
};
const nativeProgress = fr ? {
  probe: 'Lecture de l’empreinte du VPS…',
  inspect: 'Vérification de la configuration du VPS…',
  apply: 'Préparation de l’installation…',
} : progress;
const nativeSetupHint = fr
  ? 'Garde MyClaw ouvert. MyClaw peut attendre jusqu’à 15 minutes que le VPS soit prêt. L’installation des logiciels et la vérification HTTPS peuvent ensuite prendre jusqu’à 40 minutes. En cas de coupure, reprends avec le même VPS et ce profil.'
  : 'Keep MyClaw open. It can wait up to 15 minutes for the server to be ready. Installing packages and checking HTTPS can then take up to 40 minutes. If interrupted, resume with the same server and this profile.';

export function Action({ label, onPress, secondary }: { label: string; onPress: () => void; secondary?: boolean }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.button, secondary && styles.outline]}>
      <Text style={[styles.buttonText, secondary && styles.outlineText]}>{label}</Text>
    </Pressable>
  );
}

export function Field({ label, value, onChange, secret, port, placeholder }: {
  label: string; value?: string; onChange: (text: string) => void; secret?: boolean; port?: boolean; placeholder?: string;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        style={styles.input}
        autoCapitalize="none"
        autoComplete="off"
        importantForAutofill="no"
        autoCorrect={false}
        keyboardType={port ? 'number-pad' : 'default'}
        secureTextEntry={secret}
        placeholder={placeholder}
        placeholderTextColor={styles.placeholder.color}
        maxLength={secret ? 1024 : port ? 5 : 253}
        value={value}
        onChangeText={onChange}
      />
    </View>
  );
}

export function GuidedInstallScreen({ installer, pairing, onAdvanced, onClose }: {
  installer: Installer;
  pairing: PairingStatus;
  onAdvanced: () => void;
  onClose: () => void;
}) {
  const styles = useThemedStyles(createStyles);
  const [page, setPage] = useState<Page>('welcome');
  const [form, setForm] = useState<ServerForm>({ host: '', port: '22', user: 'root', domain: '' });
  const [identity, setIdentity] = useState<HostIdentity>();
  const [review, setReview] = useState<Inspection>();
  const supportsNative = Platform.OS === 'android' && installer.nativeInstall === true;
  const [runtime, setRuntime] = useState<Runtime>(supportsNative ? 'native' : 'docker');
  const native = runtime === 'native';
  const nativeCare = native && installer.nativeCare === true;
  const canProtect = !native && Platform.OS === 'android' && installer.management === true;
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<Operation>();
  const [installProgress, setInstallProgress] = useState<InstallProgress>();
  const password = useRef('');
  const profile = useRef<string | undefined>(undefined);
  const pending = useRef<Inspection | undefined>(undefined);
  const pairingTarget = useRef('');
  const active = useRef<AbortController | null>(null);
  const target = installTarget(form);

  const release = React.useCallback(() => {
    const session = pending.current?.session;
    pending.current = undefined;
    const expected = pairingTarget.current;
    pairingTarget.current = '';
    // A grant for another profile or an ordinary invitation cannot inherit
    // the administrator connection waiting for this protection handoff.
    const status = expected ? pairingStatus() : undefined;
    const handedOff = status?.phase === 'granted' && status.url === expected && status.protection === 'protect';
    if (session && !handedOff) installer.close({ session }).catch(() => {});
    if (expected && status?.phase !== 'granted') cancelPairing();
  }, [installer]);

  useEffect(() => () => {
    active.current?.abort();
    password.current = '';
    release();
  }, [release]);

  function clearReview() {
    release();
    password.current = '';
    profile.current = undefined;
    setIdentity(undefined);
    setReview(undefined);
    setError('');
  }

  function back() {
    if (active.current) return;
    if (page === 'welcome') return onClose();
    if (page === 'defer') return setPage('review');
    clearReview();
    setPage(page === 'server' || page === 'buy' || page === 'pair' ? 'welcome' : 'server');
  }

  function chooseRuntime(choice: Runtime) {
    if (active.current || (choice === 'native' && !supportsNative)) return;
    clearReview();
    setRuntime(choice);
    setPage('server');
  }

  const installActions = supportsNative ? (
    <>
      <Text style={styles.hint}>{fr
        ? 'En natif, MyClaw fonctionne directement sur Linux. Docker Guided utilise des conteneurs.'
        : 'Native setup runs MyClaw directly on Linux. Docker Guided uses containers.'}</Text>
      <Action label={fr ? 'Installer en natif sur mon VPS' : 'Install natively on my VPS'} onPress={() => chooseRuntime('native')} />
      <Action label={fr ? 'Installer avec Docker Guided' : 'Install with Docker Guided'} onPress={() => chooseRuntime('docker')} secondary />
    </>
  ) : (
    <Action label={page === 'buy' ? 'I have my server' : 'Install on my VPS'} onPress={() => chooseRuntime('docker')} />
  );

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => sub.remove();
  });

  useEffect(() => {
    if (page !== 'pair' || pairing.phase === 'granted') return;
    if (pairing.phase === 'error') {
      release();
      setPage('server');
      setError(`The server returned an invitation, but ${pairing.reason}. Check the same server again to resume, or join with a new invitation.`);
      return;
    }
    const timer = setTimeout(() => {
      release();
      setPage('server');
      setError('Pairing timed out. Check the server again or join with a new invitation.');
    }, 45000);
    return () => clearTimeout(timer);
  }, [page, pairing, release]);

  async function run(operation: Operation, protection?: ProtectionChoice) {
    if (active.current) return;
    // A saved press from a cancelled review must not consume a later session.
    if (operation === 'apply' && (!review || pending.current !== review)) return;
    if (!target) return setError('Enter an IPv4 address or full host name, a valid port and a user name. Leave out https:// and paths.');
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    let stopProgress: (() => void) | undefined;
    setError('');
    setBusy(operation);
    try {
      if (native && !supportsNative) throw Object.assign(new Error(), { code: 'E_EASY_NATIVE' });
      profile.current = await emptyProfile(operation === 'probe' ? undefined : profile.current);
      if (signal.aborted) return;
      if (operation === 'probe') {
        const { host, user, port } = target;
        const key = await installer.probe({ host, user, port });
        if (signal.aborted) return;
        if (!/^SHA256:[a-zA-Z0-9+/]{43}$/.test(key.fingerprint)) throw new Error();
        setIdentity(key);
        setPage('verify');
      } else if (operation === 'inspect') {
        if (!identity || !password.current) throw new Error();
        const result = installer.inspect({
          ...target, fingerprint: identity.fingerprint, password: password.current,
          ...(native ? { runtime } : {}),
        });
        password.current = '';
        const plan = await result;
        pending.current = plan;
        if (signal.aborted) return release();
        const correctDriver = native ? plan.driver === 'native' : plan.driver === 'install' || plan.driver === 'existing';
        if (!plan.session || !correctDriver || (plan.mode !== 'fresh' && plan.mode !== 'resume')) {
          throw Object.assign(new Error(), { code: 'E_EASY_CHECK' });
        }
        setReview(plan);
        setPage('review');
      } else {
        const session = pending.current?.session;
        if (!session || review?.session !== session) throw new Error();
        // Only Docker with host management accepts a protection choice.
        if (canProtect !== !!protection || (protection === 'defer' && page !== 'defer')) throw new Error();
        // Native maintenance uses this reviewed connection. Its optional report
        // stays in My VPS, separate from the invitation and AI onboarding.
        if (native) stopProgress = watchNativeInstall(session, nativeCare, signal, setInstallProgress);
        const result = await installer.apply({
          session,
          ...(nativeCare ? { nativeCare: true } : {}),
          ...(protection === 'protect' ? { protect: true } : {}),
        });
        if (protection !== 'protect') pending.current = undefined;
        if (signal.aborted) return;
        const code = installClaim(result.url, target.domain);
        if (!code) throw new Error();
        await emptyProfile(profile.current);
        if (signal.aborted) return;
        // Only a successful claim hands the reviewed SSH session to the shell.
        pairingTarget.current = 'wss://' + target.domain + '/my-claw-app';
        setPage('pair');
        startGuidedPairing('https://' + target.domain, code, protection, result.diskFreeMiB);
      }
    } catch (reason) {
      if (signal.aborted) return;
      clearReview();
      setError(installFailure(reason, operation, runtime));
      setPage('server');
    } finally {
      password.current = '';
      active.current = null;
      if (!signal.aborted) {
        stopProgress?.();
        setInstallProgress(undefined);
        setBusy(undefined);
      }
    }
  }

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        {!busy && <BackButton onPress={back} label={page === 'welcome' ? 'Back to settings' : 'Back'} />}
        <Text style={styles.title} accessibilityRole="header">{page === 'welcome' ? 'Welcome to MyClaw' : 'Guided setup'}</Text>
      </View>
      <ScrollView key={busy ?? page} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        {busy || page === 'pair' ? (
          <View style={styles.card}>
            {installProgress ? <NativeInstallProgress progress={installProgress} /> : (
              <>
                <ActivityIndicator />
                <Text style={styles.heading} accessibilityLiveRegion="polite">
                  {busy ? (native ? nativeProgress : progress)[busy] :
                    native && fr ? 'Connexion de ton téléphone…' : 'Pairing your phone…'}
                </Text>
              </>
            )}
            {busy === 'apply' && <Text style={styles.hint}>
              {native ? nativeSetupHint : 'Keep MyClaw open. Setup can take several minutes. If interrupted, check the same server again to resume.'}
            </Text>}
            {busy === 'apply' && nativeCare && <Text style={styles.hint}>{nativeCareWait}</Text>}
            {page === 'pair' && <Action label="Cancel pairing" onPress={back} secondary />}
          </View>
        ) : page === 'welcome' ? (
          <>
            <Text style={styles.heading}>Set up your personal assistant</Text>
            <Text style={styles.hint}>Your assistant runs on your server, even when your phone is offline.</Text>
            <View style={styles.card}>
              <Text style={styles.title}>Guided setup</Text>
              <Text style={styles.hint}>Use a new private server (VPS) dedicated to MyClaw. Your phone connects directly to it.</Text>
              {installActions}
              <Action label="Help me choose a VPS" onPress={() => setPage('buy')} secondary />
            </View>
            <View style={styles.card}>
              <Text style={styles.title}>Advanced setup</Text>
              <Text style={styles.hint}>Already have a server, an invitation or a QR code?</Text>
              <Action label="Join an existing server" onPress={onAdvanced} secondary />
            </View>
          </>
        ) : page === 'buy' ? (
          <>
            <Text style={styles.heading}>Choose a new Linux VPS</Text>
            <Text style={styles.hint}>Rent a server from a provider you trust. You pay them directly. AI usage may cost extra.</Text>
            <View style={styles.card}>
              <Text style={styles.title}>Choose these options</Text>
              <Text style={styles.hint}>Ubuntu 24.04 or Debian 13, x86-64, 4 GB RAM or more (8 GB recommended), 30 GB disk.</Text>
              <Text style={styles.hint}>One public IPv4 address with ports 80 and 443 open. No control panel, web server or other apps.</Text>
              <Text style={styles.hint}>Administrator access by SSH. Keep access to the provider’s recovery console.</Text>
            </View>
            <Text style={styles.hint}>This wizard needs an SSH password. If you already use key-only access, keep it and use the command-line installer.</Text>
            {installActions}
          </>
        ) : page === 'server' ? (
          <>
            <Text style={styles.heading}>Find your server</Text>
            {supportsNative && <Text style={styles.title}>
              {native ? fr ? 'Installation native sans Docker' : 'Native installation without Docker' : 'Docker Guided'}
            </Text>}
            <Text style={styles.hint}>Use a new VPS or resume a previous setup. Enter the SSH details from your provider.</Text>
            <Field label="Server address" placeholder="IPv4 or host name" value={form.host} onChange={host => setForm({ ...form, host })} />
            <Field label="SSH user" value={form.user} onChange={user => setForm({ ...form, user })} />
            <Text style={styles.hint}>Use root or a user allowed to run sudo without a password.</Text>
            <Field label="SSH port" port value={form.port} onChange={port => setForm({ ...form, port })} />
            <Field label="HTTPS domain (optional)" placeholder={form.host || 'Uses the server address'} value={form.domain}
              onChange={domain => setForm({ ...form, domain })} />
            <Action label="Read server fingerprint" onPress={() => run('probe')} />
            <Action label="Join an existing server" onPress={onAdvanced} secondary />
          </>
        ) : page === 'verify' && identity ? (
          <>
            <Text style={styles.heading}>Check the server’s identity</Text>
            <Text style={styles.hint}>Compare this SHA-256 fingerprint with the same host key shown by your provider’s console. Stop if it differs or you cannot verify it.</Text>
            <View style={styles.card}>
              <Text style={styles.title}>{target?.host} · port {target?.port}</Text>
              <Text style={styles.hint}>{identity.algorithm === 'ssh-rsa' ? 'RSA' : identity.algorithm === 'ssh-ed25519' ? 'Ed25519' : 'ECDSA'} host key</Text>
              <Text selectable style={styles.key}>{identity.fingerprint}</Text>
            </View>
            <Action label="The fingerprints match" onPress={() => setPage('password')} />
            <Action label="Go back" onPress={back} secondary />
          </>
        ) : page === 'password' ? (
          <>
            <Text style={styles.heading}>Check compatibility</Text>
            <Text style={styles.hint}>{target?.user}@{target?.host} · port {target?.port}</Text>
            <Text style={styles.hint}>Your phone uses the password for this SSH session only. The first check makes no installation changes.</Text>
            <Field label="SSH password" secret onChange={text => { password.current = text; }} />
            <Action label="Check server" onPress={() => password.current ? run('inspect') : setError('Enter the SSH password.')} />
          </>
        ) : page === 'defer' && canProtect && review && target ? (
          <>
            <Text style={styles.heading} accessibilityRole="header">
              {fr ? 'Continuer sans protéger le VPS ?' : 'Continue without protecting your VPS?'}
            </Text>
            <Text style={styles.title}>{target.domain}</Text>
            <Text style={styles.error} accessibilityRole="alert">
              {fr ? 'La connexion SSH par mot de passe, y compris pour root, peut rester ouverte sur Internet.'
                : 'SSH password access, including root, may remain open to the internet.'}
            </Text>
            <Text style={styles.hint}>
              {fr ? 'MyClaw ne configurera ni pare-feu, ni mises à jour de sécurité, ni sauvegardes. Tu pourras reprendre dans Réglages → Mon VPS avec tes accès SSH.'
                : 'MyClaw will not set up a firewall, security updates or backups. You can return with your SSH credentials in Settings → My VPS.'}
            </Text>
            <Action label={fr ? 'Revenir à la protection' : 'Back to protection'} onPress={back} />
            <Action label={fr ? 'Je comprends, continuer sans protection' : 'I understand, continue without protection'}
              onPress={() => run('apply', 'defer')} secondary />
          </>
        ) : page === 'review' && review && target ? (
          <>
            <Text style={styles.heading}>{native && fr
              ? review.mode === 'fresh' ? 'Vérifie l’installation native' : 'Reprends l’installation native'
              : review.mode === 'fresh' ? 'Review installation' : 'Resume installation'}</Text>
            <View style={styles.card}>
              <Text style={styles.title}>{target.user}@{target.host} · port {target.port}</Text>
              <Text style={styles.hint}>{review.distro === 'ubuntu' ? 'Ubuntu 24.04' : 'Debian 13'}</Text>
              <Text style={styles.hint}>{native && fr
                ? `${review.memory} Mio de mémoire et ${review.disk} Mio d’espace disque disponibles`
                : `${review.memory} MiB memory and ${review.disk} MiB disk space available`}</Text>
            </View>
            {native ? (
              <>
                <Text style={styles.hint}>{fr
                  ? 'Utilise un VPS Linux vierge dédié à MyClaw ou reprends son installation native. Aucune migration depuis une autre installation.'
                  : 'Use a clean Linux VPS dedicated to MyClaw or resume its native setup. This will not migrate an existing installation.'}</Text>
                <Text style={styles.hint}>{fr
                  ? 'Le service systemd MyClaw fonctionnera sans Docker avec un compte non root. MyClaw se mettra à jour automatiquement.'
                  : 'MyClaw runs without Docker as a non-root systemd service. MyClaw updates automatically.'}</Text>
                <Text style={styles.hint}>{fr
                  ? `Le serveur sera accessible sur https://${target.domain} (port 443). La validation utilise le port 80. Le certificat rendra cette adresse publique.`
                  : `Expose https://${target.domain} on port 443 and validate the certificate on port 80. The certificate will publicly identify this address.`}</Text>
                <Text style={styles.hint}>{fr
                  ? 'Ce téléphone se connectera automatiquement. Tu pourras ensuite configurer ton IA. Le VPS et les éventuels frais d’IA restent à ta charge.'
                  : 'This phone pairs automatically. Next, choose and set up your AI. You pay for the VPS and any AI services you choose.'}</Text>
                {nativeCare ? (
                  <View style={styles.card}>
                    <Text style={styles.title}>{fr ? 'Mises à jour de sécurité Linux' : 'Linux security updates'}</Text>
                    <Text style={styles.hint}>{nativeCarePlan}</Text>
                    <Text style={styles.hint}>{nativeCareLimits}</Text>
                    <Text style={styles.hint}>{fr
                      ? 'Consulte le résultat dans Réglages → Mon VPS. Tu pourras y reprendre les vérifications.'
                      : 'See the result in Settings → My VPS. You can run the checks again there.'}</Text>
                  </View>
                ) : (
                  <View style={styles.card}>
                    <Text style={styles.title}>{fr ? 'Sécurité du VPS à ta charge' : 'You manage VPS security'}</Text>
                    <Text style={styles.hint}>{fr
                      ? 'L’installation ne modifie ni SSH ni le pare-feu et ne configure aucune sauvegarde. Conserve tes accès SSH et à la console de l’hébergeur. Sécurise le VPS et configure tes sauvegardes séparément.'
                      : 'Setup leaves SSH and the firewall unchanged and creates no backups. Keep access to SSH and your provider’s console. Secure the VPS and set up backups separately.'}</Text>
                  </View>
                )}
              </>
            ) : (
              <>
                <Text style={styles.hint}>{review.driver === 'install'
                  ? 'Install Docker and its dependencies. Docker changes server networking.'
                  : 'Use the existing Docker and Compose installation.'}</Text>
                <Text style={styles.hint}>Build and start MyClaw and Chromium in separate containers with persistent storage.</Text>
                <Text style={styles.hint}>Expose https://{target.domain} on port 443 and certificate validation on port 80. The certificate will publicly identify this address.</Text>
                <Text style={styles.hint}>Pair this phone automatically. You pay for the VPS and any AI services you choose.</Text>
              </>
            )}
            {canProtect ? (
              <View style={styles.card}>
                <Text style={styles.title}>{fr ? 'Protège ton VPS · Recommandé' : 'Protect your VPS · Recommended'}</Text>
                <Text style={styles.hint}>
                  {fr ? 'Ouvre la console de ton hébergeur (écran virtuel ou console série). Après la connexion du téléphone, garde tes codes de secours hors du VPS et teste le compte administrateur dans cette console. Un terminal SSH ne suffit pas.'
                    : 'Open your provider’s virtual screen or serial console. After pairing, save your recovery kit off the VPS and test the new administrator account in that console. An SSH terminal cannot verify recovery.'}
                </Text>
                <Text style={styles.hint}>
                  {fr ? 'Après vérification, MyClaw désactivera les connexions SSH par mot de passe et en root. Le pare-feu autorisera SSH, HTTP et HTTPS. Ce téléphone recevra une clé de maintenance limitée.'
                    : 'After verification, MyClaw disables root and password SSH access. The firewall allows SSH, HTTP and HTTPS. This phone gets a restricted maintenance key.'}
                </Text>
                <Text style={styles.hint}>
                  {fr ? 'Les mises à jour de sécurité seront automatiques. Une sauvegarde chiffrée sur le VPS interrompra brièvement MyClaw chaque nuit. En cas d’interruption de la configuration, vérifie tes accès depuis la console.'
                    : 'Security updates run automatically. Nightly encrypted backups on the VPS briefly interrupt MyClaw. If setup is interrupted, verify access from the console.'}
                </Text>
              </View>
            ) : Platform.OS === 'ios' ? (
              <Text style={styles.hint}>
                {fr ? 'Sur iPhone, la protection du VPS reste à configurer séparément.'
                  : 'On iOS, configure VPS protection separately. This installer does not change SSH access or set up backups.'}
              </Text>
            ) : null}
            <Text style={styles.hint}>
              {native && fr ? 'En continuant, tu acceptes les ' : 'By continuing you agree to the '}
              <Text accessibilityRole="link" style={styles.link}
                onPress={() => Linking.openURL('https://letsencrypt.org/repository/').catch(() => setError(native && fr
                  ? 'Consulte les conditions sur https://letsencrypt.org/repository/'
                  : 'Review the terms at https://letsencrypt.org/repository/'))}>
                {native && fr ? 'conditions de Let’s Encrypt' : 'Let’s Encrypt terms'}
              </Text>{native && fr ? '. Cette vérification expire dans cinq minutes.' : '. The review expires in five minutes.'}
            </Text>
            {native ? (
              <Action label={review.mode === 'resume'
                ? fr ? 'Reprendre en natif et connecter' : 'Resume native setup and pair'
                : fr ? 'Installer en natif et connecter' : 'Install natively and pair'} onPress={() => run('apply')} />
            ) : canProtect ? (
              <>
                <Action label={review.mode === 'resume'
                  ? fr ? 'Reprendre et protéger' : 'Resume and protect'
                  : fr ? 'Installer et protéger' : 'Install and protect'} onPress={() => run('apply', 'protect')} />
                <Action label={fr ? 'Protéger plus tard' : 'Protect later'} onPress={() => setPage('defer')} secondary />
              </>
            ) : (
              <Action label={review.mode === 'resume' ? 'Resume and pair' : 'Install and pair'} onPress={() => run('apply')} />
            )}
            <Action label={native && fr ? 'Annuler l’installation' : 'Cancel installation'} onPress={back} secondary />
          </>
        ) : null}
      </ScrollView>
    </View>
  );
}

const createStyles = (palette: Palette) => ({
  screen: { flex: 1 },
  header: headerStyle(palette),
  title: { color: palette.text, fontSize: font.title, fontWeight: '600' as const },
  heading: { color: palette.text, fontSize: 21, fontWeight: '600' as const },
  body: { paddingVertical: space.xl, gap: space.lg },
  field: { gap: space.sm },
  label: { color: palette.text, fontSize: font.body, fontWeight: '600' as const },
  hint: { color: palette.textMuted, fontSize: font.body, lineHeight: 21 },
  key: { color: palette.text, fontFamily: 'monospace', fontSize: font.body, lineHeight: 21 },
  link: { color: palette.accent, textDecorationLine: 'underline' as const },
  error: { color: palette.danger, fontSize: font.body },
  placeholder: { color: palette.textFaint },
  input: { minHeight: 48, borderWidth: 1, borderColor: palette.border, borderRadius: radius.md, paddingHorizontal: space.md, color: palette.text },
  card: { gap: space.md, padding: space.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: palette.border, backgroundColor: palette.surface },
  button: { minHeight: 48, justifyContent: 'center' as const, backgroundColor: palette.accent, padding: space.md, borderRadius: radius.md, alignItems: 'center' as const },
  buttonText: { color: palette.accentText, fontSize: font.body, fontWeight: '600' as const },
  outline: { backgroundColor: palette.surfaceAlt, borderWidth: 1, borderColor: palette.border },
  outlineText: { color: palette.text },
});
