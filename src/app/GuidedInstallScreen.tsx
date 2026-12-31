import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Linking, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { BackButton, headerStyle } from '../components/BackButton';
import {
  emptyProfile, installClaim, installFailure, installTarget,
  type HostIdentity, type Inspection, type Installer, type ServerForm,
} from '../core/guidedInstall';
import { cancelPairing, pairingStatus, startPairing, type PairingStatus } from '../core/pairingClient';
import { font, radius, space, useThemedStyles, type Palette } from '../theme';

type Page = 'welcome' | 'buy' | 'server' | 'verify' | 'password' | 'review' | 'pair';
type Operation = 'probe' | 'inspect' | 'apply';
const progress = {
  probe: 'Reading the server key…',
  inspect: 'Checking the server…',
  apply: 'Installing MyClaw…',
};

function Action({ label, onPress, secondary }: { label: string; onPress: () => void; secondary?: boolean }) {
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

function Field({ label, value, onChange, secret, port, placeholder }: {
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
  const [protect, setProtect] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<Operation>();
  const password = useRef('');
  const profile = useRef<string | undefined>(undefined);
  const pending = useRef('');
  const pairingStarted = useRef(false);
  const active = useRef<AbortController | null>(null);
  const target = installTarget(form);

  const release = React.useCallback(() => {
    const session = pending.current;
    pending.current = '';
    const started = pairingStarted.current;
    pairingStarted.current = false;
    // On success AppShell owns the pending protection handoff. Otherwise close
    // the administrator session even if the install itself already completed.
    if (started && pairingStatus().phase === 'granted') return;
    if (session) installer.close({ session }).catch(() => {});
    if (started) cancelPairing();
  }, [installer]);

  useEffect(() => () => {
    active.current?.abort();
    password.current = '';
    release();
  }, [release]);

  function back() {
    if (active.current) return;
    if (page === 'welcome') return onClose();
    release();
    password.current = '';
    setReview(undefined);
    setError('');
    setPage(page === 'server' || page === 'buy' || page === 'pair' ? 'welcome' : 'server');
  }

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

  async function run(operation: Operation) {
    if (active.current) return;
    if (!target) return setError('Enter an IPv4 address or full host name, a valid port and a user name. Leave out https:// and paths.');
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setError('');
    setBusy(operation);
    try {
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
        const result = installer.inspect({ ...target, fingerprint: identity.fingerprint, password: password.current });
        password.current = '';
        const plan = await result;
        pending.current = plan.session;
        if (signal.aborted) return release();
        if (!plan.session) throw new Error();
        setProtect(false);
        setReview(plan);
        setPage('review');
      } else {
        const session = pending.current;
        if (!session || review?.session !== session) throw new Error();
        const result = await installer.apply(protect ? { session, protect: true } : { session });
        if (!protect) pending.current = '';
        if (signal.aborted) return;
        const code = installClaim(result.url, target.domain);
        if (!code) throw new Error();
        await emptyProfile(profile.current);
        if (signal.aborted) return;
        // The shell already saves the address and opens the chat on pair.granted.
        pairingStarted.current = true;
        setPage('pair');
        startPairing('https://' + target.domain, code, result.diskFreeMiB);
      }
    } catch (reason) {
      if (signal.aborted) return;
      release();
      setError(installFailure(reason, operation));
      setPage('server');
      setReview(undefined);
      setIdentity(undefined);
    } finally {
      password.current = '';
      active.current = null;
      if (!signal.aborted) setBusy(undefined);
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
            <ActivityIndicator />
            <Text style={styles.heading} accessibilityLiveRegion="polite">
              {busy ? progress[busy] : 'Pairing your phone…'}
            </Text>
            {busy === 'apply' && <Text style={styles.hint}>
              Keep MyClaw open. Setup can take several minutes. If interrupted, check the same server again to resume.
            </Text>}
            {page === 'pair' && <Action label="Cancel pairing" onPress={back} secondary />}
          </View>
        ) : page === 'welcome' ? (
          <>
            <Text style={styles.heading}>Set up your personal assistant</Text>
            <Text style={styles.hint}>Your assistant runs on your server, even when your phone is offline.</Text>
            <View style={styles.card}>
              <Text style={styles.title}>Guided setup</Text>
              <Text style={styles.hint}>Use a new private server (VPS) dedicated to MyClaw. Your phone connects directly to it.</Text>
              <Action label="Install on my VPS" onPress={() => setPage('server')} />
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
            <Action label="I have my server" onPress={() => setPage('server')} />
          </>
        ) : page === 'server' ? (
          <>
            <Text style={styles.heading}>Find your server</Text>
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
        ) : page === 'review' && review && target ? (
          <>
            <Text style={styles.heading}>{review.mode === 'fresh' ? 'Review installation' : 'Resume installation'}</Text>
            <View style={styles.card}>
              <Text style={styles.title}>{target.user}@{target.host} · port {target.port}</Text>
              <Text style={styles.hint}>{review.distro === 'ubuntu' ? 'Ubuntu 24.04' : 'Debian 13'}</Text>
              <Text style={styles.hint}>{review.memory} MiB memory and {review.disk} MiB disk space available</Text>
            </View>
            <Text style={styles.hint}>{review.driver === 'install'
              ? 'Install Docker and its dependencies. Docker changes server networking.'
              : 'Use the existing Docker and Compose installation.'}</Text>
            <Text style={styles.hint}>Build and start MyClaw and Chromium in separate containers with persistent storage.</Text>
            <Text style={styles.hint}>Expose https://{target.domain} on port 443 and certificate validation on port 80. The certificate will publicly identify this address.</Text>
            <Text style={styles.hint}>Pair this phone automatically. You pay for the VPS and any AI services you choose.</Text>
            {installer.management && review.mode === 'fresh' && (
              <View style={styles.card}>
                <Text style={styles.title}>Protect this VPS after pairing</Text>
                <Text style={styles.hint}>
                  Create a console administrator and a restricted maintenance key on this phone. Enable security
                  updates and nightly encrypted backups. Backups briefly interrupt MyClaw.
                </Text>
                <Text style={styles.hint}>
                  Have your provider’s virtual screen or serial console ready. An SSH terminal cannot verify recovery.
                  After you save and test recovery access, disable root
                  and password SSH and allow incoming SSH, HTTP and HTTPS through the host firewall.
                </Text>
                <Pressable accessibilityRole="checkbox" accessibilityLabel="Protect my VPS"
                  accessibilityState={{ checked: protect }} onPress={() => setProtect(value => !value)}
                  style={[styles.button, !protect && styles.outline]}>
                  <Text style={[styles.buttonText, !protect && styles.outlineText]}>
                    {protect ? 'Protection selected' : 'Enable optional protection'}
                  </Text>
                </Pressable>
              </View>
            )}
            <Text style={styles.hint}>
              By continuing you agree to the{' '}
              <Text accessibilityRole="link" style={styles.link}
                onPress={() => Linking.openURL('https://letsencrypt.org/repository/').catch(() => setError('Review the terms at https://letsencrypt.org/repository/'))}>
                Let’s Encrypt terms
              </Text>. The review expires in five minutes.
            </Text>
            <Action label={review.mode === 'resume' ? 'Resume and pair' : 'Install and pair'} onPress={() => run('apply')} />
            <Action label="Cancel installation" onPress={back} secondary />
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
