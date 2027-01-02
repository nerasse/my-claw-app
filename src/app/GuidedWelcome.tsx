import React from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { CalendarIcon, CheckIcon, PencilIcon, SearchIcon } from '../components/icons';
import { frenchProfile as fr } from '../core/setupProfile';
import { font, lineHeightFor, radius, space, type Palette, useThemedStyles } from '../theme';

export type GuidedWelcomeInfo = { name?: string; assistant?: string; diskFreeMiB?: number };

const ideas = [
  {
    icon: PencilIcon,
    title: fr ? 'Dire « salut »' : 'Say hello',
    draft: fr ? 'Salut !' : 'Hello!',
  },
  {
    icon: CalendarIcon,
    title: fr ? 'Organiser ma semaine' : 'Plan my week',
    draft: fr ? 'Aide-moi à organiser ma semaine. Demande-moi d’abord quelles sont mes priorités.'
      : 'Help me plan my week. Start by asking about my priorities.',
  },
  {
    icon: SearchIcon,
    title: fr ? 'Suivre un sujet' : 'Follow a topic',
    draft: fr ? 'J’aimerais recevoir un résumé des nouveautés sur un sujet. Aide-moi à choisir les sources et la fréquence.'
      : 'I’d like regular updates on a topic. Help me choose the sources and how often to check.',
  },
];

/** A local introduction, never a message in conversation history. */
export function GuidedWelcome({ info, onSuggest }: {
  info: GuidedWelcomeInfo;
  onSuggest?: (draft: string) => void;
}) {
  const styles = useThemedStyles(createStyles);
  const name = info.name?.trim();
  const assistant = info.assistant?.trim() || 'MyClaw';
  const free = info.diskFreeMiB;
  const gb = free !== undefined && Number.isFinite(free) && free >= 0
    ? (free * 1024 ** 2 / 1e9).toLocaleString(fr ? 'fr-FR' : 'en-US', { maximumFractionDigits: 1 })
    : null;

  return (
    <ScrollView testID="guided-welcome" style={styles.scroll} contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled">
      <View style={styles.status}>
        <CheckIcon size={16} tone="accent" />
        <Text style={styles.caption}>{fr ? 'Assistant configuré' : 'Assistant configured'}</Text>
      </View>
      <Text style={styles.title} accessibilityRole="header">
        {fr ? name ? `Bonjour ${name} !` : 'Bonjour !' : name ? `Hello, ${name}!` : 'Hello!'}
      </Text>
      <Text style={styles.prompt}>
        {fr ? `Bienvenue dans ton espace. Je suis ${assistant}. Que souhaites-tu faire aujourd’hui ?`
          : `Welcome to your workspace. I’m ${assistant}. What would you like to do today?`}
      </Text>
      {gb !== null && <Text style={styles.caption}>
        {fr ? `${gb} Go libres sur le serveur à l’installation` : `${gb} GB free on the server at setup`}
      </Text>}
      {onSuggest && (
        <View style={styles.ideas}>
          {ideas.map(({ icon: Icon, title, draft }) => (
            <Pressable key={title} accessibilityLabel={title} accessibilityRole="button"
              accessibilityHint={fr ? 'Préremplit ton message sans l’envoyer' : 'Fills the message without sending it'}
              onPress={() => onSuggest(draft)}
              style={({ pressed }) => [styles.idea, pressed && styles.pressed]}>
              <Icon size={16} tone="muted" />
              <Text style={styles.label}>{title}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const createStyles = (palette: Palette) => ({
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { gap: space.sm, paddingHorizontal: space.xs, paddingVertical: space.lg },
  status: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.xs },
  caption: { color: palette.textMuted, fontSize: font.meta },
  title: { color: palette.text, fontSize: 26, fontWeight: '700' as const },
  prompt: { color: palette.text, fontSize: font.screen, lineHeight: lineHeightFor(font.screen) },
  ideas: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: space.sm, marginTop: space.sm },
  idea: {
    flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.sm, minHeight: 44,
    maxWidth: '100%' as const, paddingHorizontal: space.md, borderRadius: radius.pill,
    backgroundColor: palette.surfaceAlt,
  },
  label: { flexShrink: 1, color: palette.text, fontSize: font.body },
  pressed: { backgroundColor: palette.accentSoft },
});
