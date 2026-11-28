import React from 'react';
import { Pressable, Text, View } from 'react-native';
import type { AccountView, ProviderInfo } from '../core/protocol';
import { accountKindLabel, accountSummary } from '../core/accountView';
import { discoveryLine } from '../core/providerServices';
import { ChevronIcon } from '../components/icons';
import { QuotaLine } from '../components/QuotaCard';
import { font, radius, space, type Palette, useThemedStyles } from '../theme';

/**
 * The one row every provider wears, plan or key: name, engine (or plan kind), discovery, on/off,
 * then the config key, its state and the model count. A plan row used to have its own shape, its
 * own wording and its own summary, which is why the list read as two lists stacked on each other.
 */
export function providerRowHint(
  provider: ProviderInfo,
  account: AccountView | undefined,
  unavailable: number = 0,
): { text: string; failed: boolean } {
  const models = unavailable > 0
    ? `${provider.models} runnable · ${unavailable} not runnable`
    : `${provider.models} model${provider.models === 1 ? '' : 's'}`;
  if (provider.discovery?.state === 'failed') {
    return { text: `${provider.key} · ${discoveryLine(provider).text}`, failed: true };
  }
  const state = provider.account
    ? accountSummary(provider.account, account).replace(/^./, first => first.toLowerCase())
    : provider.keyEnv
      ? `key ${provider.keyPresent ? 'set' : 'missing'} (${provider.keyEnv})`
      : 'no key needed';
  return { text: `${provider.key} · ${state} · ${models}`, failed: false };
}

export const ProviderRow = React.memo(function ProviderRowView({
  provider,
  account,
  unavailable = 0,
  onPress,
}: {
  provider: ProviderInfo;
  account?: AccountView;
  /** Models the catalogue knows but cannot run: shown here so a plan's row and its page agree. */
  unavailable?: number;
  onPress: () => void;
}): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  const name = provider.group || provider.key;
  const hint = providerRowHint(provider, account, unavailable);
  const badge = provider.account
    ? accountKindLabel(provider.account)
    : provider.type === 'mistral-vibe'
      ? 'vibe'
      : provider.type;
  return (
    <Pressable
      style={[styles.row, styles.link]}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Open provider ${name}`}>
      <View style={styles.linkMain}>
        <View style={styles.linkTitleLine}>
          <Text style={styles.linkTitle}>{name}</Text>
          {badge ? <Text style={styles.badge}>{badge}</Text> : null}
          {provider.discover ? <Text style={styles.badge}>discovery</Text> : null}
          {provider.disabled ? <Text style={styles.badgeOff}>off</Text> : null}
        </View>
        <Text style={[styles.hint, hint.failed && styles.hintFailed]} numberOfLines={1}>
          {hint.text}
        </Text>
        {provider.quota ? <QuotaLine provider={provider.key} /> : null}
      </View>
      <ChevronIcon direction="right" size={16} tone="faint" />
    </Pressable>
  );
});

const createStyles = (palette: Palette) => ({
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
  },
  link: { flexDirection: 'row' as const, alignItems: 'center' as const },
  linkMain: { flex: 1, gap: 2 },
  linkTitleLine: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.sm, flexWrap: 'wrap' as const },
  linkTitle: { fontSize: font.body, fontWeight: '600' as const, color: palette.text },
  hint: { fontSize: font.small, color: palette.textMuted },
  hintFailed: { color: palette.danger },
  badge: {
    fontSize: font.micro,
    color: palette.textFaint,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: radius.sm,
    paddingHorizontal: 4,
    paddingVertical: 1,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.3,
  },
  badgeOff: {
    fontSize: font.micro,
    color: palette.textFaint,
    borderWidth: 1,
    borderColor: palette.textFaint,
    borderRadius: radius.sm,
    paddingHorizontal: 4,
    paddingVertical: 1,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.3,
  },
});
