import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Linking, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { BackButton, headerStyle } from '../components/BackButton';
import { CopyButton } from '../components/CopyButton';
import { useAccounts } from '../core/accounts';
import { useAgentsConfig } from '../core/agents';
import { connection } from '../core/connection';
import { modelStore, useDiscovery, useModelCatalog } from '../core/model';
import { PROVIDER_SERVICES, serviceOf } from '../core/providerServices';
import {
  encodeAccounts, encodeAgentsConfigGet, encodeAgentsModelSet, encodeModelList, encodeProvidersEnvList,
  encodeProvidersEnvSet, encodeProvidersUpsert, type AccountView, type ServerFrame,
} from '../core/protocol';
import { modelReady } from '../core/setup';
import { frenchProfile as fr } from '../core/setupProfile';
import { font, lineHeightFor, radius, space, type Palette, useThemedStyles } from '../theme';

const go = PROVIDER_SERVICES.find(service => service.id === 'opencode-go')!;
type Choice = 'chatgpt' | 'go';
type Reply = 'accounts.result' | 'agents.config.result' | 'providers.env.result' | 'model.list.result';
type Answer<T extends Reply> = Extract<ServerFrame, {type: T}>;

// Ask for the current state before creating anything. A queued write is not a
// confirmation, and unrelated pushes can arrive while a request is in flight.
async function exchange<T extends Reply>(
  signal: AbortSignal, request: string, type: T, matches?: (reply: Answer<T>) => boolean,
): Promise<Answer<T>> {
  if (signal.aborted || await connection.getState() !== 'connected' || signal.aborted) throw new Error();
  return new Promise((resolve, reject) => {
    const stop = () => {
      clearTimeout(timer);
      offFrame();
      offState();
      signal.removeEventListener('abort', fail);
    };
    const fail = () => { stop(); reject(new Error()); };
    const timer = setTimeout(fail, 15000);
    const offState = connection.onState(status => { if (status.state !== 'connected') fail(); });
    const offFrame = connection.onFrame(frame => {
      if (frame.type === 'error' && frame.scope === type.split('.')[0]) return fail();
      if (frame.type !== type) return;
      if (frame.type === 'accounts.result' && frame.error) return fail();
      const reply = frame as Answer<T>;
      if (matches && !matches(reply)) return;
      stop();
      resolve(reply);
    });
    signal.addEventListener('abort', fail);
    connection.send(request).then(sent => { if (!sent) fail(); }, fail);
  });
}

async function startChatGPT(signal: AbortSignal): Promise<string> {
  const {accounts} = await exchange(signal, encodeAccounts({type: 'accounts.get'}), 'accounts.result');
  if (!accounts) throw new Error();
  const plans = accounts.filter(a => a.kind === 'codex');
  let account: AccountView | undefined = plans.find(a => a.connected) ?? plans.find(a => a.login) ?? plans[0];
  if (!account) {
    const added = await exchange(signal, encodeAccounts({type: 'accounts.add', name: 'ChatGPT', kind: 'codex'}),
      'accounts.result', frame => !!frame.added);
    account = added.accounts?.find(a => a.kind === 'codex' && a.provider === added.added);
  }
  if (!account) throw new Error();
  const {provider, connected, login} = account;
  if (!connected && !(login && login.expiresAt > Date.now())) {
    await exchange(signal, encodeAccounts({type: 'accounts.login', provider}), 'accounts.result',
      reply => !!reply.accounts?.some(a => a.provider === provider && (a.connected || a.login)));
  }
  return provider;
}

class CustomProvider extends Error {}

// A partially completed attempt may have saved the key but not the provider.
// Never reuse the key for another endpoint or overwrite a shared variable.
async function openCode(signal: AbortSignal, secret?: string) {
  const config = await exchange(signal, encodeAgentsConfigGet(), 'agents.config.result');
  const providers = config.providers;
  const provider = providers.find(p => serviceOf(p)?.id === go.id);
  if (provider ? provider.disabled || !provider.discover || !provider.keyEnv
    : providers.some(p => p.key === go.key || p.group?.toLowerCase() === go.name.toLowerCase())) {
    throw new CustomProvider();
  }
  const key = provider?.key ?? go.key;
  const env = provider?.keyEnv ?? go.env;
  const names = await exchange(signal, encodeProvidersEnvList(), 'providers.env.result');
  if (Object.entries(names.usedBy).some(([p, name]) => p !== key && name === env)) throw new CustomProvider();
  if (secret) {
    await exchange(signal, encodeProvidersEnvSet(env, secret), 'providers.env.result', reply => reply.present.includes(env));
  }
  const saved = !!secret || names.present.includes(env);
  if (saved && !provider && secret !== undefined) {
    await exchange(signal, encodeProvidersUpsert(key, {
      providerType: go.type, group: go.name, baseUrl: go.baseUrl, apiKeyEnv: env,
      pricingProvider: go.pricingProvider, discover: true,
    }), 'agents.config.result', frame => frame.providers.some(p => p.key === key && serviceOf(p)?.id === go.id));
  }
  return {key, saved, configured: saved && (!!provider || secret !== undefined)};
}

function Action({label, onPress, hint, primary, disabled}: {
  label: string; onPress: () => void; hint?: string; primary?: boolean; disabled?: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint}
      disabled={disabled} accessibilityState={{disabled: !!disabled}}
      style={[primary ? styles.primary : hint ? styles.card : styles.linkButton, disabled && styles.disabled]}>
      <Text style={primary ? styles.primaryText : hint ? styles.label : styles.link}>{label}</Text>
      {!!hint && <Text style={styles.hint}>{hint}</Text>}
    </Pressable>
  );
}

export function GuidedProvider({onAdvanced, onBack, backHandle}: {
  onAdvanced: () => void;
  onBack?: () => void;
  backHandle?: React.Ref<() => void>;
}): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  const [choice, setChoice] = useState<Choice>();
  const [provider, setProvider] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [custom, setCustom] = useState(false);
  const [alternative, setAlternative] = useState('');
  const [showAll, setShowAll] = useState(false);
  const active = useRef<AbortController | null>(null);
  const accounts = useAccounts();
  const {config} = useAgentsConfig();
  const catalog = useModelCatalog();
  const discovery = useDiscovery();
  const account = choice === 'chatgpt' ? accounts.frame?.accounts?.find(a => a.provider === provider) : undefined;
  const login = account?.login;
  const connected = !!provider && (choice === 'go' || !!account?.connected);
  const info = config?.providers.find(p => p.key === provider);
  const models = catalog.models.filter(m => m.provider === provider && !m.id.startsWith('tag:') &&
    modelReady(m.id, catalog.unavailable));
  const suggested = models.find(m => choice === 'go' ? /flash/i.test(m.id) : /mini/i.test(m.id)) ?? models[0];
  const selected = models.find(m => m.id === alternative) ?? suggested;
  const failed = choice === 'go' && info?.discovery?.state === 'failed';
  const advancedOnly = custom || !!info?.disabled;
  const unavailable = fr ? 'Vérifie ta connexion au serveur, puis réessaie.' : 'Check your server connection and try again.';

  function back() {
    active.current?.abort();
    active.current = null;
    setSecret('');
    setSaved(false);
    setError('');
    setCustom(false);
    setProvider(undefined);
    setBusy(false);
    setShowAll(false);
    setAlternative('');
    if (!choice) return onBack?.();
    setChoice(undefined);
  }
  useImperativeHandle(backHandle, () => back);
  useEffect(() => () => active.current?.abort(), []);

  // The phone may have slept in the browser while the owner approved the request.
  useEffect(() => {
    if (!choice) return;
    function refresh() {
      if (active.current) return;
      if (choice === 'chatgpt') connection.send(encodeAccounts({type: 'accounts.get'})).catch(() => {});
      connection.send(encodeAgentsConfigGet()).catch(() => {});
      connection.send(encodeModelList()).catch(() => {});
    }
    const sub = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    const off = connection.onState(status => { if (status.state === 'connected') refresh(); });
    return () => { sub.remove(); off(); };
  }, [choice]);

  async function perform(task: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      await task(controller.signal);
    } catch (reason) {
      if (controller.signal.aborted) return;
      if (reason instanceof CustomProvider) setCustom(true);
      else setError(unavailable);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  }

  function choose(kind: Choice, key?: string) {
    if (active.current) return;
    setChoice(kind);
    setSecret('');
    perform(async signal => {
      if (kind === 'chatgpt') {
        const id = await startChatGPT(signal);
        if (!signal.aborted) setProvider(id);
      } else {
        const result = await openCode(signal, key);
        if (signal.aborted) return;
        setSaved(result.saved);
        setProvider(result.configured ? result.key : undefined);
      }
    });
  }

  function saveModel() {
    if (!selected || modelReady(catalog.defaultModel, catalog.unavailable)) return;
    perform(async signal => {
      await exchange(signal, encodeAgentsModelSet('global', selected.id), 'agents.config.result',
        reply => reply.defaultModel === selected.id);
      await exchange(signal, encodeModelList(), 'model.list.result', reply => modelReady(reply.defaultModel, reply.unavailable));
    });
  }

  function open(url: string) {
    Linking.openURL(url).catch(() => setError(fr ? 'Impossible d’ouvrir le navigateur.' : 'Could not open your browser.'));
  }

  const title = !choice ? fr ? 'Quelle IA veux-tu utiliser ?' : 'Which AI do you want to use?'
    : connected && selected && !failed ? fr ? 'Choisis ton modèle' : 'Choose your model'
    : choice === 'go' ? go.label : 'ChatGPT';
  return (
    <View style={styles.root}>
      <View style={styles.header}>
        {!!choice && <BackButton onPress={back} label={fr ? 'Retour' : 'Back'} />}
        <Text style={styles.step}>{fr ? '1 sur 3 · Ton IA' : '1 of 3 · Your AI'}</Text>
      </View>
      <ScrollView key={choice ?? 'start'} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        {!choice ? (
          <>
            <Text style={styles.text}>{fr ? 'Ton serveur est connecté. Choisis le service qui répondra à tes messages.'
              : 'Your server is connected. Choose the service that will answer your messages.'}</Text>
            <Action label="ChatGPT" onPress={() => choose('chatgpt')}
              hint={fr ? 'Utilise ton abonnement ChatGPT. Tu vas te connecter chez OpenAI.'
                : 'Use your ChatGPT plan. You’ll sign in with OpenAI.'} />
            <Action label={go.label} onPress={() => choose('go')}
              hint={fr ? 'Utilise ta clé OpenCode Go. On te montre où la trouver.'
                : 'Use your OpenCode Go key. We’ll show you where to find it.'} />
          </>
        ) : busy ? (
          <View style={styles.card}>
            <ActivityIndicator />
            <Text style={styles.text} accessibilityLiveRegion="polite">{fr ? 'Vérification en cours…' : 'Checking with your server…'}</Text>
          </View>
        ) : advancedOnly ? (
          <Text style={styles.text}>{fr ? 'Ce service a déjà des réglages personnalisés. Ouvre les autres fournisseurs pour les vérifier.'
            : 'This service has custom settings. Open other providers to review them.'}</Text>
        ) : connected && selected && !failed ? (
          <>
            <Text style={styles.text}>{fr ? 'Voici un modèle disponible avec ton compte. Tu pourras en changer plus tard.'
              : 'This model is available for your account. You can change it later.'}</Text>
            <View style={styles.card}>
              <Text style={styles.hint}>{choice === 'go' ? go.label : account?.name}</Text>
              <Text style={styles.label}>{selected.label || selected.id}</Text>
            </View>
            <Action primary label={fr ? 'Utiliser ce modèle' : 'Use this model'} onPress={saveModel} />
            {models.length > 1 && <Action label={showAll ? fr ? 'Masquer la liste' : 'Hide list'
              : fr ? 'Changer de modèle' : 'Change model'} onPress={() => setShowAll(!showAll)} />}
            {showAll && models.map(m => <Action key={m.id} label={m.label || m.id}
              onPress={() => { setAlternative(m.id); setShowAll(false); }} />)}
          </>
        ) : choice === 'chatgpt' && !connected ? (
          login?.code && login.expiresAt > Date.now() && /^https:\/\/auth\.openai\.com\//.test(login.url) ? (
            <>
              <Text style={styles.text}>{fr ? '1. Copie ce code temporaire. Garde-le pour toi.'
                : '1. Copy your temporary code. Keep it private.'}</Text>
              <View style={styles.row}>
                <Text selectable style={styles.label}>{login.code}</Text>
                <CopyButton value={login.code} label={fr ? 'Copier' : 'Copy'} accessibilityLabel={fr ? 'Copier le code' : 'Copy code'} />
              </View>
              <Text style={styles.text}>{fr ? '2. Connecte-toi sur la page OpenAI et saisis le code. Autorise la connexion, puis reviens ici.'
                : '2. Sign in on the OpenAI page and enter the code. Approve access, then come back here.'}</Text>
              <Action primary label={fr ? 'Ouvrir ChatGPT' : 'Open ChatGPT'} onPress={() => open(login.url)} />
              <Text style={styles.hint}>{fr ? 'Si le code est refusé, vérifie la connexion par code dans les paramètres de sécurité de ChatGPT.'
                : 'If the code is refused, check device code sign-in in ChatGPT security settings.'}</Text>
              <Text style={styles.text} accessibilityLiveRegion="polite">{fr ? 'En attente de la confirmation d’OpenAI…' : 'Waiting for OpenAI to confirm…'}</Text>
              <Action label={fr ? 'J’ai validé' : 'I approved'} onPress={() => choose('chatgpt')} />
            </>
          ) : (
            <>
              {!error && <Text style={styles.text}>{fr ? 'La connexion à ChatGPT n’a pas abouti. Vérifie ton compte et réessaie.'
                : 'ChatGPT sign-in did not finish. Check your account and try again.'}</Text>}
              <Action primary label={fr ? 'Réessayer' : 'Try again'} onPress={() => choose('chatgpt')} />
            </>
          )
        ) : choice === 'go' && (!connected || failed) ? (
          <>
            {failed && <Text style={styles.error} accessibilityRole="alert">{fr ? 'OpenCode Go n’a pas confirmé les modèles. Vérifie ta clé et ton abonnement.'
              : 'OpenCode Go did not confirm any models. Check your key and plan.'}</Text>}
            {failed && <Action disabled={discovery.running} label={fr ? 'Réessayer avec la clé enregistrée' : 'Retry with saved key'}
              onPress={() => modelStore.refreshDiscovery()} />}
            {saved && !connected && <Action primary label={fr ? 'Utiliser ma clé enregistrée' : 'Use my saved key'}
              onPress={() => choose('go', '')} />}
            <Text style={styles.text}>{fr ? 'Connecte-toi à OpenCode, ouvre ton espace Go et copie une clé API. Reviens ici pour la coller.'
              : 'Sign in to OpenCode, open your Go workspace and copy an API key. Come back here to paste it.'}</Text>
            <Action label={fr ? 'Ouvrir OpenCode' : 'Open OpenCode'} onPress={() => open(go.keyUrl)} />
            <TextInput style={styles.input} autoCapitalize="none" autoCorrect={false} autoComplete="off" importantForAutofill="no"
              secureTextEntry value={secret} onChangeText={setSecret} accessibilityLabel={fr ? 'Clé API OpenCode Go' : 'OpenCode Go API key'}
              placeholder={fr ? 'Clé API OpenCode Go' : 'OpenCode Go API key'} placeholderTextColor={styles.hint.color} />
            <Text style={styles.hint}>{fr ? 'La clé sera enregistrée sur ton serveur MyClaw.' : 'Your key will be saved on your MyClaw server.'}</Text>
            <Action primary disabled={!secret.trim()} label={fr ? 'Connecter OpenCode Go' : 'Connect OpenCode Go'}
              onPress={() => { if (secret.trim()) choose('go', secret.trim()); }} />
          </>
        ) : (
          <>
            <Text style={styles.text} accessibilityLiveRegion="polite">{fr ? 'Ton serveur recherche les modèles disponibles. Cela peut prendre un moment.'
              : 'Your server is looking for available models. This can take a moment.'}</Text>
            <Action disabled={discovery.running} label={fr ? 'Actualiser les modèles' : 'Refresh models'}
              onPress={() => modelStore.refreshDiscovery()} />
          </>
        )}
        {!!error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
        {!busy && <Action primary={advancedOnly} label={fr ? 'Autres fournisseurs' : 'Other providers'} onPress={onAdvanced} />}
        {!choice && onBack && <Action label={fr ? 'Plus tard' : 'Not now'} onPress={back} />}
      </ScrollView>
    </View>
  );
}

const createStyles = (palette: Palette) => ({
  root: {flex: 1, paddingHorizontal: space.lg},
  header: headerStyle(palette),
  step: {fontSize: font.meta, fontWeight: '600' as const, color: palette.textMuted, paddingVertical: space.md},
  content: {gap: space.md, paddingVertical: space.xl},
  title: {fontSize: 24, fontWeight: '700' as const, color: palette.text},
  label: {fontSize: font.screen, fontWeight: '600' as const, color: palette.text},
  hint: {fontSize: font.body, color: palette.textMuted, lineHeight: lineHeightFor(font.body)},
  error: {fontSize: font.body, color: palette.danger, lineHeight: lineHeightFor(font.body)},
  text: {fontSize: font.screen, color: palette.text, lineHeight: lineHeightFor(font.screen)},
  card: {gap: space.sm, padding: space.lg, borderRadius: radius.lg, borderColor: palette.border, borderWidth: 1, backgroundColor: palette.surfaceAlt},
  row: {flexDirection: 'row' as const, justifyContent: 'space-between' as const, alignItems: 'center' as const, paddingHorizontal: space.lg, minHeight: 55, borderRadius: radius.md, backgroundColor: palette.surfaceAlt},
  input: {color: palette.text, fontSize: font.screen, minHeight: 48, paddingHorizontal: space.md, borderRadius: radius.md, backgroundColor: palette.surfaceAlt},
  primary: {backgroundColor: palette.accent, minHeight: 50, alignItems: 'center' as const, justifyContent: 'center' as const, borderRadius: radius.md},
  primaryText: {fontSize: font.screen, fontWeight: '600' as const, color: palette.accentText},
  disabled: {opacity: 0.5},
  link: {fontSize: font.body, fontWeight: '500' as const, color: palette.link},
  linkButton: {minHeight: 44, alignItems: 'center' as const, justifyContent: 'center' as const},
});
