import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Platform, Pressable, Switch, Text, TextInput, View } from 'react-native';
import type { ModelOption, ProviderInfo, UnavailableModel } from '../core/protocol';
import { font, radius, space, useTheme, useThemedStyles, type Palette } from '../theme';
import { useDismissKeyboard } from '../core/keyboard';
import { connection } from '../core/connection';
import { encodeAccounts, encodeQuotaGet, encodeQuotaUnwatch, encodeQuotaWatch } from '../core/protocol';
import { QuotaCard } from '../components/QuotaCard';
import { CheckIcon, ChevronIcon, GearIcon } from '../components/icons';
import { BackButton, headerStyle } from '../components/BackButton';
import { accountKindLabel, accountSummary } from '../core/accountView';
import { useAccounts } from '../core/accounts';
import { DiscoveryButton, DiscoveryNote } from '../components/DiscoveryRefresh';
import { CloseButton } from '../components/CloseButton';
import { discoveryLine } from '../core/providerServices';

/** A component of its own, not a closure in render: FlatList keeps it across renders. */
function Separator(): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  return <View style={styles.separator} />;
}

/**
 * Below this the whole list fits on one screen: a search row would be one more thing to read
 * before the handful of models under it. Same threshold as the model picker.
 */
const SEARCH_MIN_MODELS = 12;

const keyOfModel = (model: ModelOption): string => model.id;

/**
 * How the hardware back key reaches the search box. The query stays local to this screen — lifted
 * into the shell it re-rendered the entire app on every keystroke, over the longest list in it —
 * so the one caller that needs it from the outside gets a handle rather than a prop.
 */
export type ProviderSearch = { query: string; clear: () => void };

/**
 * What a declared entry is called on screen. `override` and `custom` are not decoration: deleting
 * one resets the model to what the provider says, deleting the other removes it outright.
 */
function originBadge(model: { declared?: boolean; discovered?: boolean }): string | null {
  if (!model.declared) return null;
  return model.discovered ? 'override' : 'custom';
}

/** One model. Memoized, and handed the id: a provider page can hold hundreds of these. */
const ModelRow = React.memo(function ModelRowView({
  model,
  isDefault,
  onEdit,
}: {
  model: ModelOption;
  isDefault: boolean;
  onEdit: (model: ModelOption) => void;
}): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  const badge = originBadge(model);
  return (
    <Pressable
      style={styles.row}
      onPress={() => onEdit(model)}
      accessibilityRole="button"
      accessibilityState={{ selected: isDefault }}
      accessibilityLabel={isDefault ? `${model.label}, already the default` : `Edit ${model.label}`}>
      <View style={styles.linkMain}>
        <View style={styles.linkTitleLine}>
          <Text style={styles.linkTitle}>{model.label}</Text>
          {isDefault ? <Text style={styles.badge}>default</Text> : null}
          {badge ? <Text style={styles.badgeAlt}>{badge}</Text> : null}
        </View>
        {model.id !== model.label ? (
          <Text style={styles.hint} numberOfLines={1}>
            {model.id}
          </Text>
        ) : null}
      </View>
      {isDefault ? <CheckIcon size={16} tone="accent" /> : null}
    </Pressable>
  );
});

/**
 * A model that exists and cannot run, with the reason the server gave.
 *
 * Shown, never offered. A picker that hides an unavailable model is right; a management page that
 * hides it leaves a declaration nobody can find and nobody can delete, which is exactly how three
 * dead entries survived a gateway renaming its whole catalogue.
 */
const UnavailableRow = React.memo(function UnavailableRowView({
  model,
  onEdit,
}: {
  model: UnavailableModel;
  onEdit: (model: UnavailableModel) => void;
}): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  const badge = originBadge(model);
  return (
    <Pressable
      style={styles.row}
      onPress={() => onEdit(model)}
      accessibilityRole="button"
      accessibilityLabel={`${model.label}, unavailable: ${model.reason}`}>
      <View style={styles.linkMain}>
        <View style={styles.linkTitleLine}>
          <Text style={styles.linkTitleOff}>{model.label}</Text>
          <Text style={styles.badgeWarn}>{model.state}</Text>
          {badge ? <Text style={styles.badgeAlt}>{badge}</Text> : null}
        </View>
        <Text style={styles.hint} numberOfLines={1}>
          {model.reason}
        </Text>
      </View>
    </Pressable>
  );
});

/**
 * The models one provider contributes, filtered from the shared catalog with the same rule the
 * server uses to count them (a model with no provider of its own follows the global default).
 * Tapping a model opens its settings; the one in force carries a checkmark.
 */
export function ProviderScreen({
  provider,
  models,
  unavailable,
  defaultModel,
  searchHandle,
  error,
  onEditProvider,
  onEditModel,
  onAddModel,
  onToggleDisabled,
  onOpenAccount,
  onBack,
}: {
  provider: ProviderInfo;
  models: ModelOption[];
  /** This provider's models that cannot run, with the reason. Shown above the list, never in it. */
  unavailable: UnavailableModel[];
  /** The global default id, so the row in force is marked. */
  defaultModel: string;
  /** Where the hardware back key reads and clears the search from. */
  searchHandle?: React.MutableRefObject<ProviderSearch>;
  /** Server refused the last write: shown here, where the user asked for it. */
  error: string | null;
  onEditProvider: () => void;
  onEditModel: (model: ModelOption | UnavailableModel) => void;
  onAddModel: () => void;
  /** The Active switch: false switches the provider off (server 0.7.118+). */
  onToggleDisabled: (disabled: boolean) => void;
  /** A plan provider's sign-in page, reached from the account row every provider page carries. */
  onOpenAccount: () => void;
  onBack: () => void;
}): React.JSX.Element {
  const styles = useThemedStyles(createStyles);
  const { palette } = useTheme();
  const accountFrame = useAccounts().frame;
  const account = provider.account
    ? accountFrame?.accounts?.find(entry => entry.provider === provider.key)
    : undefined;
  const kindLabel = provider.account
    ? accountKindLabel(provider.account)
    : provider.keyEnv
      ? 'API key'
      : 'No key';
  const runnable = `${models.length} model${models.length === 1 ? '' : 's'}`;
  const counts = unavailable.length > 0
    ? `${models.length} runnable · ${unavailable.length} not runnable`
    : runnable;
  useDismissKeyboard();

  useEffect(() => {
    if (provider.account && !accountFrame) connection.send(encodeAccounts({ type: 'accounts.get' })).catch(() => {});
  }, [provider.account, accountFrame]);

  // The provider page is what watches its usage endpoint: the server reads it while this page
  // is open and stops as soon as it closes -- one watch per socket, replaced on navigation.
  useEffect(() => {
    if (!provider.quota) return;
    const key = provider.key;
    connection.send(encodeQuotaWatch(key)).catch(() => {});
    return () => {
      connection.send(encodeQuotaUnwatch()).catch(() => {});
    };
  }, [provider.key, provider.quota]);

  const refreshQuota = useCallback(() => {
    connection.send(encodeQuotaGet(provider.key, true)).catch(() => {});
  }, [provider.key]);

  const [query, setQuery] = useState('');
  const needle = useMemo(() => query.trim().toLowerCase(), [query]);
  const shown = useMemo(
    () =>
      needle
        ? models.filter(
            model => model.label.toLowerCase().includes(needle) || model.id.toLowerCase().includes(needle),
          )
        : models,
    [models, needle],
  );

  useEffect(() => {
    if (!searchHandle) return;
    const handle = searchHandle;
    handle.current = { query, clear: () => setQuery('') };
    return () => {
      handle.current = { query: '', clear: () => {} };
    };
  }, [query, searchHandle]);

  const renderModel = useCallback(
    ({ item }: { item: ModelOption }) => (
      <ModelRow
        model={item}
        isDefault={item.id === defaultModel}
        onEdit={onEditModel}
      />
    ),
    [defaultModel, onEditModel],
  );

  const shownUnavailable = useMemo(
    () =>
      needle
        ? unavailable.filter(
            model => model.label.toLowerCase().includes(needle) || model.id.toLowerCase().includes(needle),
          )
        : unavailable,
    [needle, unavailable],
  );

  // Above the list rather than inside it: these rows are not choices, and a FlatList header keeps
  // the virtualization for the hundreds of models a discovering provider brings.
  const listHeader = useMemo(
    () => (
      <View style={styles.headerBlock}>
        <Pressable
          onPress={onAddModel}
          style={styles.addRow}
          accessibilityRole="button"
          accessibilityLabel="Add a model">
          <Text style={styles.addText}>+ declare a model</Text>
        </Pressable>
        {shownUnavailable.length > 0 ? (
          <View style={styles.unavailableBlock}>
            <Text style={styles.sectionLabel}>{`not runnable (${shownUnavailable.length})`}</Text>
            {shownUnavailable.map(model => (
              <UnavailableRow key={model.id} model={model} onEdit={onEditModel} />
            ))}
          </View>
        ) : null}
      </View>
    ),
    [onAddModel, onEditModel, shownUnavailable, styles],
  );

  return (
    <View style={styles.screen}>
      <View style={styles.header}>
        <BackButton onPress={onBack} label="Back to models" />
        <View style={styles.headerText}>
          <Text style={styles.title}>{provider.group || provider.key}</Text>
          <Text style={styles.subtitle}>{`${kindLabel} · ${counts}`}</Text>
        </View>
        {/* The models on this page come from discovery: the button that re-runs it belongs where
            they are read, not on a settings page three taps away. */}
        <DiscoveryButton />
        <Pressable
          onPress={onEditProvider}
          style={styles.headerAction}
          accessibilityRole="button"
          accessibilityLabel="Edit provider">
          <GearIcon size={20} tone="text" />
        </Pressable>
        <CloseButton />
      </View>

      {error ? (
        <Text style={styles.error} accessibilityLabel={`Agents error ${error}`}>
          {error}
        </Text>
      ) : null}
      {/* One status card for every provider: a plan says who signed in, a key says whether it is
          there, then the Active switch. Same card grammar as the usage and model blocks. */}
      <View style={[styles.card, styles.statusCard]}>
        {provider.account ? (
          <Pressable
            style={styles.statusRow}
            onPress={onOpenAccount}
            accessibilityRole="button"
            accessibilityLabel="Open account and sign-in">
            <View style={styles.statusText}>
              <Text style={styles.statusLabel}>Account</Text>
              <Text style={styles.statusHint} numberOfLines={1}>
                {accountSummary(provider.account, account)}
              </Text>
            </View>
            <ChevronIcon direction="right" size={16} tone="faint" />
          </Pressable>
        ) : (
          <View style={styles.statusRow}>
            <View style={styles.statusText}>
              <Text style={styles.statusLabel}>API key</Text>
              <Text style={styles.statusHint} numberOfLines={1}>
                {provider.keyEnv
                  ? `${provider.keyPresent ? 'set' : 'missing'} · ${provider.keyEnv}`
                  : 'not needed for this endpoint'}
              </Text>
            </View>
          </View>
        )}
        <View style={styles.separator} />
        <View style={styles.activeRow}>
          <View style={styles.activeText}>
            <Text style={styles.activeLabel}>{provider.disabled ? 'Switched off' : 'Active'}</Text>
            <Text style={styles.activeHint} numberOfLines={2}>
              {provider.disabled
                ? 'hidden from the picker; tags and sessions route past its models'
                : 'off keeps everything, and stops every route until it is back on'}
            </Text>
          </View>
          <Switch
            value={provider.disabled !== true}
            onValueChange={value => onToggleDisabled(!value)}
            accessibilityLabel={provider.disabled ? 'Switch this provider on' : 'Switch this provider off'}
          />
        </View>
      </View>
      <DiscoveryNote />
      {/* This provider's own last pass: what a provider just added reads while it is asked, and
          the reason it lists nothing when its key was refused. A pass that went well says
          nothing more than the count in the header. */}
      {provider.discovery && provider.discovery.state !== 'ok' ? (
        <Text
          style={provider.discovery.state === 'failed' ? styles.error : styles.discovery}
          accessibilityLabel={`Provider discovery ${discoveryLine(provider).text}`}>
          {discoveryLine(provider).text}
        </Text>
      ) : null}

      {/* Its own block above the list, not a card inside the list's card: the model list is one
          surface, and a bordered card drawn inside another reads as two borders and no margin. */}
      {provider.quota ? (
        <View style={styles.quotaBlock}>
          <QuotaCard provider={provider.key} onRefresh={refreshQuota} title="Usage" />
        </View>
      ) : null}

      {models.length >= SEARCH_MIN_MODELS ? (
        <TextInput
          style={styles.search}
          value={query}
          onChangeText={setQuery}
          placeholder="Search models"
          placeholderTextColor={palette.textFaint}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          accessibilityLabel="Search models"
        />
      ) : null}

      {/* A discovering provider floods its page with hundreds of models: the list virtualizes,
          the header, the error and the card look stay put above it. */}
      <FlatList
        style={styles.list}
        data={shown}
        keyExtractor={keyOfModel}
        renderItem={renderModel}
        ListHeaderComponent={listHeader}
        ItemSeparatorComponent={Separator}
        initialNumToRender={14}
        maxToRenderPerBatch={12}
        updateCellsBatchingPeriod={50}
        windowSize={9}
        removeClippedSubviews={Platform.OS === 'android'}
        ListEmptyComponent={
          !needle && shownUnavailable.length > 0 ? null : (
            <View style={styles.emptyArea}>
              <Text style={styles.empty}>
                {needle ? 'no model matches the search' : 'no models known for this provider yet'}
              </Text>
            </View>
          )
        }
        contentContainerStyle={[styles.card, styles.listContent]}
        keyboardShouldPersistTaps="handled"
      />
    </View>
  );
}

const createStyles = (palette: Palette) => ({
  screen: { flex: 1 },
  discovery: { fontSize: font.small, color: palette.textMuted, paddingHorizontal: space.xs, paddingTop: space.xs },
  header: headerStyle(palette),
  statusCard: { marginTop: space.md },
  statusRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  statusText: { flex: 1, gap: 1 },
  statusLabel: { fontSize: font.body, color: palette.text },
  statusHint: { fontSize: font.small, color: palette.textFaint },
  headerAction: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  activeRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  activeText: { flex: 1, gap: 1 },
  activeLabel: { fontSize: font.body, color: palette.text },
  activeHint: { fontSize: font.small, color: palette.textFaint },
  headerText: { flex: 1, gap: 1 },
  title: { fontSize: font.title, fontWeight: '600' as const, color: palette.text },
  subtitle: { fontSize: font.small, color: palette.textFaint },
  card: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.surface,
    overflow: 'hidden' as const,
  },
  row: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
  },
  linkMain: { flex: 1, gap: 2 },
  linkTitleLine: { flexDirection: 'row' as const, alignItems: 'center' as const, gap: space.sm, flexWrap: 'wrap' as const },
  linkTitle: { fontSize: font.body, fontWeight: '600' as const, color: palette.text },
  hint: { fontSize: font.small, color: palette.textMuted },
  separator: { height: 1, backgroundColor: palette.border, marginLeft: space.md },
  badge: {
    fontSize: font.micro,
    color: palette.accent,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: radius.sm,
    paddingHorizontal: 4,
    paddingVertical: 1,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.3,
  },
  linkTitleOff: { fontSize: font.body, fontWeight: '600' as const, color: palette.textMuted },
  badgeAlt: {
    fontSize: font.micro,
    color: palette.textMuted,
    borderWidth: 1,
    borderColor: palette.border,
    borderRadius: radius.sm,
    paddingHorizontal: 4,
    paddingVertical: 1,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.3,
  },
  badgeWarn: {
    fontSize: font.micro,
    color: palette.danger,
    borderWidth: 1,
    borderColor: palette.danger,
    borderRadius: radius.sm,
    paddingHorizontal: 4,
    paddingVertical: 1,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.3,
  },
  list: { flex: 1, marginTop: space.md },
  listContent: { paddingBottom: space.xl },
  quotaBlock: { marginTop: space.md },
  headerBlock: { gap: space.sm, paddingBottom: space.sm },
  addRow: {
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    borderBottomWidth: 1,
    borderBottomColor: palette.border,
  },
  addText: { fontSize: font.body, color: palette.accent, fontWeight: '600' as const },
  unavailableBlock: { borderBottomWidth: 1, borderBottomColor: palette.border },
  sectionLabel: {
    fontSize: font.micro,
    color: palette.textFaint,
    textTransform: 'uppercase' as const,
    letterSpacing: 0.5,
    paddingHorizontal: space.md,
    paddingTop: space.sm,
  },
  search: {
    marginHorizontal: space.md,
    marginTop: space.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: palette.border,
    backgroundColor: palette.surfaceAlt,
    color: palette.text,
    fontSize: font.body,
    paddingHorizontal: space.md,
    paddingVertical: 10,
  },
  emptyArea: { marginTop: space.lg, alignItems: 'center' as const },
  empty: { fontSize: font.meta, color: palette.textFaint },
  error: {
    textAlign: 'center' as const,
    fontSize: font.meta,
    color: palette.danger,
    padding: space.md,
  },
});
