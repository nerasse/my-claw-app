import React from 'react';
import { ActivityIndicator, DeviceEventEmitter, Text, View } from 'react-native';
import { useElapsed } from '../components/CommandElapsed';
import { frenchGuided as fr } from '../core/guidedInstall';
import { font, radius, space, useThemedStyles, type Palette } from '../theme';

const steps = [
  { id: 'upload', title: fr ? 'Envoi au VPS' : 'Sending the installer',
    detail: fr ? 'C’est parti ! Ton téléphone envoie le programme d’installation au VPS.'
      : 'Here we go! Your phone is sending the installer to your VPS.' },
  { id: 'verify', title: fr ? 'Vérification du VPS' : 'Checking the VPS',
    detail: fr ? 'MyClaw vérifie les fichiers reçus et la configuration du serveur.'
      : 'MyClaw is checking the uploaded files and the server configuration.' },
  { id: 'initialize', title: fr ? 'Initialisation du VPS' : 'Waiting for first boot',
    detail: fr ? 'Ton hébergeur prépare le système. MyClaw attend que le VPS soit prêt.'
      : 'Your provider is preparing the system. MyClaw is waiting for the VPS to be ready.' },
  { id: 'packages', title: fr ? 'Installation des paquets Linux' : 'Installing Linux packages',
    detail: fr ? 'Le VPS installe les outils dont MyClaw a besoin pour fonctionner.'
      : 'The VPS is installing the tools MyClaw needs to run.' },
  { id: 'download', title: fr ? 'Installation de MyClaw' : 'Installing MyClaw',
    detail: fr ? 'Ton VPS installe MyClaw et télécharge les outils de ton assistant, dont le navigateur Chromium. Ça peut prendre quelques minutes.'
      : 'Your VPS is installing MyClaw and downloading tools for your assistant, including the Chromium browser. This can take a few minutes.' },
  { id: 'start', title: fr ? 'Démarrage des services' : 'Starting services',
    detail: fr ? 'On réveille ton assistant ! MyClaw vérifie que ses services et le navigateur sont lancés.'
      : 'Waking up your assistant! MyClaw is checking that its services and browser are running.' },
  { id: 'https', title: fr ? 'Connexion sécurisée' : 'Securing the connection',
    detail: fr ? 'MyClaw prépare et vérifie le certificat HTTPS de ton VPS.'
      : 'MyClaw is setting up and checking the HTTPS certificate for your VPS.' },
  { id: 'updates', title: fr ? 'Correctifs de sécurité' : 'Security updates',
    detail: fr ? 'MyClaw vérifie les mises à jour automatiques de Linux. Tu retrouveras le résultat dans Mon VPS.'
      : 'MyClaw is checking automatic Linux updates. You can see the result in My VPS.' },
  { id: 'pair', title: fr ? 'Préparation de la connexion' : 'Preparing to pair',
    detail: fr ? 'Dernière étape sur le VPS ! MyClaw prépare l’invitation pour ce téléphone.'
      : 'Last step on the VPS! MyClaw is preparing the invitation for this phone.' },
];

export type InstallProgress = { started: number; reached: number[] };

// Listen before apply, including when a native event beats the next React render.
// The timer never advances a step. A resume can skip most of the fresh install.
export function watchNativeInstall(session: string, care: boolean, signal: AbortSignal, show: (p: InstallProgress) => void) {
  const started = Date.now();
  let reached = [0];
  show({ started, reached });
  const subscription = DeviceEventEmitter.addListener('MyClawGuidedProgress', event => {
    if (signal.aborted || event?.session !== session || (event.phase === 'updates' && !care)) return;
    const index = steps.findIndex(step => step.id === event.phase);
    if (index <= reached[reached.length - 1]!) return;
    reached = [...reached, index];
    show({ started, reached });
  });
  const stop = () => {
    signal.removeEventListener('abort', stop);
    subscription.remove();
  };
  signal.addEventListener('abort', stop);
  return stop;
}

export function NativeInstallProgress({ progress }: { progress: InstallProgress }) {
  const styles = useThemedStyles(createStyles);
  const { started, reached } = progress;
  const seconds = Math.floor((useElapsed(started) ?? 0) / 1000);
  const time = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
  const current = steps[reached[reached.length - 1]!]!;
  const waiting = current.id === 'upload' && seconds >= 10;
  return (
    <>
      <View style={styles.row}>
        <ActivityIndicator color={styles.spinner.color} />
        <Text style={styles.clock}>{fr ? 'Temps écoulé' : 'Time elapsed'} · {time}</Text>
      </View>
      <Text style={styles.title} accessibilityLiveRegion="polite">
        {waiting ? fr ? 'En attente du VPS' : 'Waiting for the VPS' : current.title}
      </Text>
      <Text style={styles.detail}>{waiting
        ? fr ? 'Le VPS n’a pas encore indiqué son avancement. Certaines étapes prennent plusieurs minutes.'
          : 'The VPS has not reported its progress yet. Some steps take several minutes.'
        : current.detail}</Text>
      {reached.length > 1 && (
        <View style={styles.history}>
          <Text style={styles.caption}>{fr ? 'Étapes précédentes' : 'Previous steps'}</Text>
          {reached.slice(0, -1).map(index => (
            <View style={styles.row} key={index}>
              <View style={styles.dot} />
              <Text style={styles.item}>{steps[index]!.title}</Text>
            </View>
          ))}
        </View>
      )}
    </>
  );
}

const createStyles = (palette: Palette) => ({
  row: { flexDirection: 'row' as const, gap: space.md, alignItems: 'center' as const },
  spinner: { color: palette.accent },
  clock: { flexShrink: 1, fontSize: font.body, color: palette.textMeta, fontVariant: ['tabular-nums' as const] },
  title: { color: palette.text, fontSize: 21, fontWeight: '600' as const },
  detail: { color: palette.text, fontSize: font.body, lineHeight: 21 },
  history: { gap: space.sm, marginVertical: space.xs, paddingVertical: space.md, borderColor: palette.border, borderTopWidth: 1, borderBottomWidth: 1 },
  caption: { color: palette.text, fontSize: font.body, fontWeight: '600' as const },
  dot: { width: 6, height: 6, backgroundColor: palette.accent, borderRadius: radius.pill },
  item: { flexShrink: 1, color: palette.textMuted, fontSize: font.body },
});
