import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { BackButton, headerStyle } from '../components/BackButton';
import { CloseButton } from '../components/CloseButton';
import {
  frenchProfile as fr, previewProfile, ProfileConflict, profileNotes, profileQuestions, saveProfile,
  type ProfileDraft, type ProfileFile, type ProfileTemplate,
} from '../core/setupProfile';
import { font, lineHeightFor, radius, space, type Palette, useThemedStyles } from '../theme';

const questions = profileQuestions(fr);
const headings: Record<ProfileFile, string> = {
  'USER.md': fr ? 'À propos de toi' : 'About you',
  'SOUL.md': fr ? 'Ton assistant' : 'Your assistant',
  'AGENTS.md': fr ? 'Ta façon de travailler' : 'How you work',
};
const optional = new Set(['region', 'zone', 'interests', 'persona', 'ideas', 'approval', 'recap']);
const personas = [
  { title: fr ? 'Simple et direct' : 'Straight to the point', tone: 0, detail: 0, ideas: 1,
    description: fr ? 'Va droit au but et utilise des mots simples.' : 'Lead with the answer and use plain language.' },
  { title: fr ? 'Coach bienveillant' : 'Friendly coach', tone: 0, detail: 1, ideas: 0,
    description: fr ? 'Encourage-moi et aide-moi à avancer une étape à la fois.' : 'Encourage me and guide me one step at a time.' },
  { title: fr ? 'Pro et précis' : 'Professional and precise', tone: 1, detail: 2, ideas: 1,
    description: fr ? 'Sois rigoureux, distingue les faits des hypothèses.' : 'Be precise and distinguish facts from assumptions.' },
];

export function SetupProfileScreen({ templates, onEdit, onClose, onContinue, backHandle }: {
  templates: ProfileTemplate[];
  onEdit?: (file: ProfileFile) => void;
  onClose: () => void;
  /** In the first-run guide, saving or skipping continues directly to the chat invitation. */
  onContinue?: (profile: { name?: string; assistant?: string }) => void;
  backHandle: React.Ref<() => void>;
}): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  const [page, setPage] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [more, setMore] = useState<Partial<Record<ProfileFile, boolean>>>({});
  const [drafts, setDrafts] = useState<ProfileDraft[]>([]);
  const [expanded, setExpanded] = useState<ProfileFile>();
  const [saved, setSaved] = useState<ProfileFile[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const current = templates[page]?.file;
  const last = page === templates.length - 1;
  const hasAnswers = templates.some(({file}) => profileNotes(questions[file], answers) !== '');
  const finished = !!error || (drafts.length > 0 && saved.length === drafts.length);
  const disabled = busy || (!finished && last && !hasAnswers);
  const back = () => {
    if (active.current) return;
    if (page === 0 || finished) return onClose();
    setPage(page - 1);
    setExpanded(undefined);
    setDrafts([]);
  };
  useImperativeHandle(backHandle, () => back);
  useEffect(() => () => active.current?.abort(), []);

  const next = async () => {
    if (active.current || disabled) return;
    if (finished) return onClose();
    if (current && !last) return setPage(page + 1);
    const controller = new AbortController();
    const {signal} = controller;
    active.current = controller;
    setBusy(true);
    try {
      if (current) {
        const changes = await previewProfile(templates, answers, signal);
        if (signal.aborted) return;
        setDrafts(changes);
        setPage(templates.length);
      } else {
        await saveProfile(drafts, signal, file => setSaved(previous => [...previous, file]));
        if (!signal.aborted) onContinue?.({ name: answers.name?.trim(), assistant: answers.assistant?.trim() });
      }
    } catch (reason) {
      if (signal.aborted) return;
      setError(reason instanceof ProfileConflict
        ? fr ? 'Le profil a changé. Reviens à la configuration pour le vérifier.' : 'The profile changed. Return to setup to check the latest version.'
        : fr ? 'Confirmation impossible. Vérifie le profil avant de réessayer.' : 'Could not confirm the changes. Check the profile before trying again.');
    } finally {
      active.current = null;
      if (!signal.aborted) setBusy(false);
    }
  };

  const title = current ? headings[current] : fr ? 'Vérifie ton profil' : 'Review your profile';
  const action = finished ? (fr ? 'Retour à la configuration' : 'Return to setup')
    : !current && onContinue ? (fr ? 'Enregistrer et discuter' : 'Save and chat')
    : !current ? (fr ? 'Enregistrer mon profil' : 'Save my profile')
    : last ? (fr ? 'Voir le résultat' : 'Preview profile') : (fr ? 'Continuer' : 'Continue');

  return (
    <>
      <View style={styles.header}>
        {!busy && <BackButton onPress={back} label={fr ? 'Retour' : 'Back'} />}
        <View style={styles.heading}>
          <Text style={styles.hint}>{onContinue
            ? current ? fr ? '2 sur 3 · Ton profil' : '2 of 3 · Your profile'
              : fr ? '3 sur 3 · Dernière étape' : '3 of 3 · Last step'
            : `${fr ? 'Configuration guidée' : 'Guided setup'} · ${page + 1}/${templates.length + 1}`}</Text>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
        </View>
        <CloseButton />
      </View>
      <ScrollView key={page} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {current ? (
          <>
            <Text style={styles.hint}>{fr
              ? 'Chaque réponse est facultative. Ton assistant pourra lire les réponses enregistrées. Ne donne aucun secret.'
              : 'All answers are optional. Your assistant can read your saved preferences. Leave out passwords and secrets.'}</Text>
            {templates.length === 1 && <Text style={styles.hint}>{fr
              ? 'Le reste du profil sera conservé.'
              : 'The rest of your profile will stay unchanged.'}</Text>}
            {onContinue && current === 'SOUL.md' && (
              <View style={styles.field}>
                <Text style={styles.label}>{fr ? 'Choisis un style, puis ajuste-le' : 'Pick a style and adjust it'}</Text>
                <View style={styles.choices}>
                  {personas.map(persona => {
                    const preset = Object.fromEntries(questions['SOUL.md'].flatMap(({key, options}) =>
                      options && (key === 'tone' || key === 'detail' || key === 'ideas')
                        ? [[key, options[persona[key]]!]] : []));
                    const selected = answers.persona === persona.description;
                    return (
                      <Pressable key={persona.title} accessibilityRole="button" accessibilityLabel={persona.title}
                        accessibilityState={{selected, disabled: busy || finished}} disabled={busy || finished}
                        onPress={() => setAnswers(previous => ({...previous, ...preset, persona: persona.description}))}
                        style={[styles.choice, selected && styles.selected]}>
                        <Text style={styles.text}>{persona.title}</Text>
                      </Pressable>
                    );
                  })}
                </View>
                {!!answers.persona && <Text style={styles.hint}>{answers.persona}</Text>}
              </View>
            )}
            {questions[current].map(({ key, prompt, options, suggestions, placeholder }) => {
              if (onContinue && optional.has(key) && !more[current]) return null;
              const value = answers[key] ?? '';
              const change = (text: string) => setAnswers(previous => ({...previous, [key]: text}));
              return (
                <View key={key} style={styles.field}>
                  <Text style={styles.label}>{prompt}</Text>
                  {(options || suggestions) && (
                    <View style={styles.choices}>
                      {(options ?? suggestions ?? []).map(option => {
                        const selected = value === option;
                        return (
                          <Pressable key={option} accessibilityRole="button" accessibilityLabel={option}
                            accessibilityState={{selected, disabled: busy || finished}} disabled={busy || finished}
                            style={[styles.choice, selected && styles.selected]}
                            onPress={() => change(selected ? '' : option)}>
                            <Text style={styles.text}>{option}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                  {!options && (
                    <TextInput value={value} onChangeText={change} accessibilityLabel={prompt} editable={!busy && !finished}
                      style={styles.input} maxLength={320} autoComplete="off" placeholder={placeholder}
                      placeholderTextColor={styles.hint.color} />
                  )}
                </View>
              );
            })}
            {onContinue && !more[current] && (
              <Pressable accessibilityRole="button" accessibilityLabel={fr ? 'Plus de choix' : 'More choices'}
                style={styles.linkButton} onPress={() => setMore(previous => ({ ...previous, [current]: true }))}>
                <Text style={styles.link}>{fr ? 'Plus de choix' : 'More choices'}</Text>
              </Pressable>
            )}
            {current === 'SOUL.md' && <Text style={styles.hint}>{fr
              ? 'Ces préférences guident les réponses. Pour exiger une confirmation, va dans Settings → Tools.'
              : 'These are preferences. To require approval for a tool, use Settings → Tools.'}</Text>}
          </>
        ) : (
          <>
            <Text style={styles.hint}>{fr
              ? 'Tes réponses seront enregistrées dans l’espace par défaut du serveur. D’autres espaces peuvent en hériter.'
              : 'These preferences go to the default workspace on your server. Other workspaces may inherit them.'}</Text>
            {drafts.map(draft => (
              <View key={draft.file} style={styles.card}>
                <Text style={styles.label}>{onContinue ? headings[draft.file] : draft.file}</Text>
                <Text style={styles.text} selectable>{expanded === draft.file ? draft.content
                  : draft.notes.replace(/^- \*\*(.+?)\*\*/gm, '$1')}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`${fr ? 'Aperçu de' : 'Preview'} ${draft.file}`}
                  accessibilityState={{expanded: expanded === draft.file}}
                  onPress={() => setExpanded(expanded === draft.file ? undefined : draft.file)} style={styles.linkButton}>
                  <Text style={styles.link}>{expanded === draft.file
                    ? fr ? 'Voir mes réponses' : 'Show my answers'
                    : fr ? 'Voir le fichier complet' : 'Show full file'}</Text>
                </Pressable>
                {saved.includes(draft.file) && (
                  <Text accessibilityLiveRegion="polite" style={styles.saved}>{fr ? 'Enregistré' : 'Saved'} · {draft.file}</Text>
                )}
              </View>
            ))}
          </>
        )}
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <Pressable onPress={next} accessibilityRole="button" accessibilityLabel={action}
          accessibilityState={{disabled, busy}} disabled={disabled} style={[styles.primary, disabled && styles.disabled]}>
          <Text style={styles.primaryText}>{busy ? (fr ? 'En attente du serveur…' : 'Waiting for server…') : action}</Text>
        </Pressable>
        {!finished && !busy && (
          <Pressable accessibilityRole="button" accessibilityLabel={fr ? 'Plus tard' : 'Not now'}
            onPress={onContinue ? () => onContinue({}) : onClose} style={styles.linkButton}>
            <Text style={styles.link}>{fr ? 'Plus tard' : 'Not now'}</Text>
          </Pressable>
        )}
        {onEdit && current && !busy && !finished && !hasAnswers && (
          <Pressable accessibilityRole="button" accessibilityLabel={`${fr ? 'Modifier' : 'Edit'} ${current}`}
            onPress={() => onEdit(current)} style={styles.linkButton}>
            <Text style={styles.link}>{fr ? 'Configuration avancée' : 'Advanced setup'} · {current}</Text>
          </Pressable>
        )}
      </ScrollView>
    </>
  );
}

const createStyles = (palette: Palette) => ({
  header: headerStyle(palette),
  heading: {flex: 1},
  title: {fontSize: font.screen, fontWeight: '600' as const, color: palette.text},
  hint: {fontSize: font.meta, lineHeight: lineHeightFor(font.meta), color: palette.textMuted},
  content: {gap: space.md, paddingVertical: space.lg},
  field: {gap: space.sm},
  label: {fontSize: font.body, fontWeight: '600' as const, color: palette.text},
  text: {fontSize: font.body, lineHeight: lineHeightFor(font.body), color: palette.text},
  input: {color: palette.text, backgroundColor: palette.surfaceAlt, minHeight: 46, paddingHorizontal: space.md, fontSize: font.screen, borderRadius: radius.md},
  choices: {flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: space.sm},
  choice: {borderWidth: 1, borderColor: palette.border, paddingHorizontal: space.lg, borderRadius: radius.pill, minHeight: 44, justifyContent: 'center' as const},
  selected: {backgroundColor: palette.accentSoft, borderColor: palette.accent},
  card: {backgroundColor: palette.surface, gap: space.sm, padding: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: palette.border},
  primary: {backgroundColor: palette.accent, paddingHorizontal: space.md, minHeight: 48, borderRadius: radius.md, alignItems: 'center' as const, justifyContent: 'center' as const},
  primaryText: {color: palette.accentText, fontWeight: '600' as const, fontSize: font.body},
  disabled: {opacity: 0.5},
  linkButton: {minHeight: 44, justifyContent: 'center' as const, alignItems: 'center' as const},
  link: {color: palette.link, fontSize: font.body},
  saved: {color: palette.ok, fontSize: font.body},
  error: {color: palette.danger, fontSize: font.body},
});
