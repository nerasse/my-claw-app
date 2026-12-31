import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { CheckIcon, SparkIcon } from '../components/icons';
import { connection } from '../core/connection';
import { instructionsStore, useInstructions } from '../core/instructions';
import { catalogAnswered, useModelCatalog } from '../core/model';
import { encodeInstructionsList, encodeModelList } from '../core/protocol';
import { modelReady } from '../core/setup';
import { frenchProfile as fr, profileTemplates, type ProfileTemplate } from '../core/setupProfile';
import { font, lineHeightFor, radius, space, type Palette, useThemedStyles } from '../theme';
import { GuidedProvider } from './GuidedProvider';
import type { GuidedWelcomeInfo } from './GuidedWelcome';
import { SetupProfileScreen } from './SetupProfileScreen';

function readProfile() {
  instructionsStore.request();
  connection.send(encodeInstructionsList()).catch(() => {});
}

/** The server confirms each step. Only the optional questions can be skipped. */
export function GuidedSetup({ backHandle, onAdvanced, onLater, onChat, hasThread }: {
  backHandle: React.Ref<() => void>;
  onAdvanced: () => void;
  onLater: () => void;
  onChat: (profile: GuidedWelcomeInfo) => void;
  hasThread: boolean;
}) {
  const styles = useThemedStyles(createStyles);
  const catalog = useModelCatalog();
  const answered = catalogAnswered(catalog);
  const ready = answered && modelReady(catalog.defaultModel, catalog.unavailable);
  const instructions = useInstructions();
  const [paused, setPaused] = useState(false);
  // Freeze the input for the whole form. A USER.md acknowledgement can update
  // the listing before the companion SOUL.md write has even started.
  const [editing, setEditing] = useState<ProfileTemplate[] | null>(null);
  const childBack = useRef<(() => void) | null>(null);
  const templates = profileTemplates(instructions.entries);
  const loading = !answered || (ready && instructions.status === 'unknown');
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!loading) return;
    const timeout = setTimeout(() => setSlow(true), 8000);
    return () => clearTimeout(timeout);
  }, [loading]);
  useEffect(() => {
    if (ready) readProfile();
    return connection.onState(state => {
      if (state.state === 'connected' && ready) readProfile();
    });
  }, [ready]);

  const done = ready && !loading && !templates.length;
  useEffect(() => {
    if (ready && !paused && !editing && instructions.status === 'ready') {
      const available = profileTemplates(instructions.entries);
      if (available.length) setEditing(available);
    }
  }, [ready, paused, editing, instructions.status, instructions.entries]);
  useImperativeHandle(backHandle, () => () => {
    if (childBack.current) return childBack.current();
    // A Back pressed while the automatic check runs is not the explicit "later": recording
    // it would skip the guide on every future launch.
    if (!loading) onLater();
  });

  if (answered && !ready) {
    return <GuidedProvider onAdvanced={onAdvanced} onBack={onLater} backHandle={childBack} />;
  }
  if (ready && editing) {
    return (
      <View style={styles.form}>
        <SetupProfileScreen templates={editing} backHandle={childBack}
          onClose={() => { setPaused(true); setEditing(null); readProfile(); }}
          onContinue={profile => { readProfile(); onChat(profile); }} />
      </View>
    );
  }

  const action = (label: string, press: () => void, secondary = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={press}
      style={({pressed}) => [styles.action, !secondary && styles.primary, pressed && styles.pressed]}>
      <Text style={secondary ? styles.secondaryText : styles.primaryText}>{label}</Text>
    </Pressable>
  );

  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.body}>
        <View style={styles.icon}>
          {loading ? <ActivityIndicator /> : done ? <CheckIcon size={28} tone="accent" /> : <SparkIcon size={28} tone="accent" />}
        </View>
        {loading ? (
          <>
            <Text accessibilityLiveRegion="polite" style={styles.title}>
              {!answered ? fr ? 'Connexion à ton assistant…' : 'Connecting to your assistant…'
                : fr ? 'Lecture de ton profil…' : 'Checking your profile…'}
            </Text>
            {slow && <>
              <Text style={styles.hint}>{fr ? 'La réponse tarde. Vérifie ta connexion et réessaie sans réinstaller le serveur.'
                : 'Still waiting. Check your connection and retry without reinstalling your server.'}</Text>
              {action(fr ? 'Réessayer' : 'Retry', () => {
                if (answered) readProfile();
                else connection.send(encodeModelList()).catch(() => {});
              })}
              {answered && action(fr ? 'Continuer sans personnaliser' : 'Continue without personalizing', () => onChat({}), true)}
              {!answered && action(fr ? 'Reprendre plus tard' : 'Continue later', onLater, true)}
            </>}
          </>
        ) : done ? (
          <>
            <Text style={styles.eyebrow}>{fr ? '3 sur 3 · Discussion' : '3 of 3 · Chat'}</Text>
            <Text accessibilityRole="header" style={styles.title}>{fr ? 'Ton assistant est prêt' : 'Your assistant is ready'}</Text>
            <Text style={styles.hint}>{fr
              ? 'Tu peux lui écrire tout de suite. Essaie par exemple « Aide-moi à organiser ma semaine ».'
              : 'You can start chatting now. Try “Help me plan my week.”'}</Text>
            {action(hasThread ? fr ? 'Reprendre la discussion' : 'Return to chat'
              : fr ? 'Commencer à discuter' : 'Start chatting', () => onChat({}))}
          </>
        ) : (
          <>
            <Text style={styles.eyebrow}>{fr ? '2 sur 3 · Ton profil' : '2 of 3 · Your profile'}</Text>
            <Text accessibilityRole="header" style={styles.title}>{fr ? 'Ton IA est configurée' : 'Your AI is set up'}</Text>
            <Text style={styles.hint}>{fr
              ? 'Comment veux-tu que ton assistant te parle ? Réponds à quelques questions et vérifie tes réponses avant de les enregistrer.'
              : 'How would you like your assistant to respond? Answer a few questions and review your answers before saving.'}</Text>
            {action(fr ? 'Personnaliser MyClaw' : 'Personalize MyClaw', () => setEditing(templates))}
            {action(fr ? 'Plus tard' : 'Not now', () => onChat({}), true)}
          </>
        )}
      </View>
    </ScrollView>
  );
}

const createStyles = (palette: Palette) => ({
  form: { flex: 1, paddingHorizontal: space.lg },
  content: { flexGrow: 1, justifyContent: 'center' as const, padding: space.xl },
  body: { alignSelf: 'center' as const, width: '100%' as const, maxWidth: 460, gap: space.lg },
  icon: { backgroundColor: palette.accentSoft, width: 56, height: 56, borderRadius: radius.pill,
    alignItems: 'center' as const, justifyContent: 'center' as const, marginBottom: space.sm },
  eyebrow: { fontSize: font.meta, fontWeight: '600' as const, color: palette.textMuted },
  title: { fontSize: 26, lineHeight: 33, color: palette.text, fontWeight: '700' as const },
  hint: { fontSize: font.body, lineHeight: lineHeightFor(font.body), color: palette.textMuted, marginBottom: space.md },
  action: { minHeight: 50, paddingHorizontal: space.md, borderRadius: radius.lg, justifyContent: 'center' as const, alignItems: 'center' as const },
  primary: { backgroundColor: palette.accent },
  pressed: { opacity: 0.75 },
  primaryText: { color: palette.accentText, fontWeight: '600' as const, fontSize: font.screen },
  secondaryText: { color: palette.link, fontSize: font.body },
});
