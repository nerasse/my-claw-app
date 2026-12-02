import React, { useEffect, useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { updateBusy, updateHint, updateLabel, type UpdatePhase } from '../core/serverUpdate';
import { appUpdateHint, appUpdateLabel, type AppUpdatePhase } from '../core/appUpdate';
import { appUpdateSupported } from '../core/appUpdateRuntime';
import { ActionSheet } from '../components/ActionSheet';
import { Section, SettingsPageFrame, useSettingsStyles } from './settingsParts';
import { UPDATE_CHANNEL_CHOICES, type UpdateChannelChoice } from '../core/prefs';
import { connection } from '../core/connection';
import { encodeUpdateChannelGet, encodeUpdateChannelSet } from '../core/protocol';
import { updateChannelStore, useUpdateChannel } from '../core/updateChannel';
import { font, radius, space, useThemedStyles, type Palette } from '../theme';

/**
 * The server and the app brought up to date, on one page: they were on General, and the mobile
 * data switch on Other (owner, 2026-10-04).
 */
export function UpdatesScreen({
  connected,
  serverVersion,
  appVersion,
  updatePhase,
  appUpdatePhase,
  /** An fdroid build: the store owns the install, this page only checks and tells. */
  storeManaged,
  now,
  updateOnMobileData,
  onUpdateOnMobileDataChange,
  updateChannel,
  onUpdateChannelChange,
  onUpdateServer,
  onAppUpdate,
  /** Abandons a stuck download and starts over: cancel, drop the partial file, download again. */
  onAppUpdateRestart,
  onAppUpdateInstallSettings,
  onBack,
}: {
  connected: boolean;
  serverVersion: string | null;
  appVersion: string | null;
  /** Everything the update button knows, decided in core/serverUpdate.ts. */
  updatePhase: UpdatePhase;
  /** Everything the app update card knows, decided in core/appUpdate.ts. */
  appUpdatePhase: AppUpdatePhase;
  /** An fdroid build: the store owns the install, this page only checks and tells. */
  storeManaged: boolean;
  /** Ticks once a second while an update runs, and only then: the clock has one owner. */
  now: number;
  /** Auto-download the app update on mobile data (off = wifi only). */
  updateOnMobileData: boolean;
  onUpdateOnMobileDataChange: (value: boolean) => void;
  /** The channel this device checks: `default` follows the server's (docs/auto-update.md). */
  updateChannel: UpdateChannelChoice;
  onUpdateChannelChange: (value: UpdateChannelChoice) => void;
  onUpdateServer: () => void;
  /** Starts the app update: download if needed, then install. */
  onAppUpdate: () => void;
  onAppUpdateRestart: () => void;
  /** Opens Android's "install unknown apps" settings screen. */
  onAppUpdateInstallSettings: () => void;
  onBack: () => void;
}): React.JSX.Element {
  const styles = useSettingsStyles();
  const own = useThemedStyles(localStyles);
  /** The server's channel, read once the page opens; an old server answers nothing. */
  const serverChannel = useUpdateChannel();
  useEffect(() => {
    connection.send(encodeUpdateChannelGet()).catch(() => {});
  }, []);
  const [channelSheet, setChannelSheet] = useState(false);
  const [confirmingChannel, setConfirmingChannel] = useState<'stable' | 'nightly' | null>(null);
  const busyUpdating = updateBusy(updatePhase);
  const appUpdating =
    appUpdatePhase.kind === 'downloading' || appUpdatePhase.kind === 'installing' || appUpdatePhase.kind === 'checking';
  return (
    <SettingsPageFrame title="Updates" onBack={onBack}>
      <Section title={serverVersion ? `server · my-claw ${serverVersion}` : 'server'}>
        <Pressable
          style={[styles.button, (!connected || busyUpdating) && styles.buttonOff]}
          disabled={!connected || busyUpdating}
          onPress={onUpdateServer}
          accessibilityRole="button"
          accessibilityState={{ disabled: !connected || busyUpdating, busy: busyUpdating }}
          accessibilityLabel="Update the server now">
          {/* The label carries the running clock: a swap plus a health check is a minute of nothing
              on the wire, and a button frozen on one word reads as an app that ignored the press. */}
          <Text style={styles.buttonText}>{updateLabel(updatePhase, now)}</Text>
        </Pressable>
        <Text style={styles.hint}>{updateHint(updatePhase, connected)}</Text>
        {updatePhase.kind === 'refused' && updatePhase.detail ? (
          <Text style={styles.hint} numberOfLines={3}>
            {updatePhase.detail}
          </Text>
        ) : null}
        {serverChannel.channel !== null ? (
          <>
            <Pressable
              style={[styles.button, styles.buttonGhost, serverChannel.busy && styles.buttonOff]}
              disabled={serverChannel.busy}
              onPress={() => setChannelSheet(true)}
              accessibilityRole="button"
              accessibilityLabel="Server update channel"
              accessibilityHint={`the server follows ${serverChannel.channel}`}
            >
              <Text style={[styles.buttonText, styles.buttonGhostText]}>
                {serverChannel.busy
                  ? 'switching…'
                  : `channel · ${serverChannel.channel === 'nightly' ? 'nightly' : 'stable'}`}
              </Text>
            </Pressable>
            {serverChannel.error ? (
              <Text style={styles.hint} numberOfLines={3}>
                {serverChannel.error}
              </Text>
            ) : (
              <Text style={styles.hint} numberOfLines={3}>
                {serverChannel.channel === 'nightly'
                  ? 'builds of main · the timer applies the newest one when no run is active, or tap Update server now'
                  : 'tagged releases only'}
              </Text>
            )}
          </>
        ) : null}
      </Section>

      {/* A browser cannot install an APK over itself: the web updates with the server. An fdroid
          build cannot either: the store owns every install, so the page keeps the check (it says
          what the relay sees) and hides the self-update controls. */}
      {appUpdateSupported ? (
        <Section title={appVersion ? `app · ${appVersion}` : 'app'}>
          <Pressable
            style={[styles.button, (!connected || appUpdating) && styles.buttonOff]}
            disabled={!connected || appUpdating}
            onPress={onAppUpdate}
            accessibilityRole="button"
            accessibilityState={{ disabled: !connected || appUpdating, busy: appUpdating }}
            accessibilityLabel="Update the app">
            <Text style={styles.buttonText}>
              {storeManaged && appUpdatePhase.kind === 'available'
                ? 'Check again'
                : appUpdateLabel(appUpdatePhase)}
            </Text>
          </Pressable>
          <Text style={styles.hint} numberOfLines={3}>
            {storeManaged
              ? 'your F-Droid client delivers the update · this check says what the server sees, the store may lag a few days'
              : appUpdateHint(appUpdatePhase, connected)}
          </Text>
          {storeManaged ? null : (
            <>
          {/* A stalled transfer holds for the native read timeout, ten minutes of a frozen
              progress: the restart is the way out, and it is the owner's (2026-10-15). */}
          {appUpdatePhase.kind === 'downloading' ? (
            <>
              <Pressable
                style={[styles.button, styles.buttonGhost]}
                onPress={onAppUpdateRestart}
                accessibilityRole="button"
                accessibilityLabel="Restart the app download">
                <Text style={[styles.buttonText, styles.buttonGhostText]}>Restart the download</Text>
              </Pressable>
              <Text style={styles.hint}>stuck? restarting drops the partial file and starts over</Text>
            </>
          ) : null}
          {appUpdatePhase.kind === 'error' ? (
            <Text style={styles.hint} numberOfLines={3}>
              {appUpdatePhase.message}
            </Text>
          ) : null}
          {appUpdatePhase.kind === 'available' ? (
            <Text style={styles.hint} numberOfLines={3}>
              tap Install, the system asks for confirmation
            </Text>
          ) : null}
          {appUpdatePhase.kind === 'error' && appUpdatePhase.staged ? (
            <Text style={styles.hint} numberOfLines={3}>
              {appUpdatePhase.staged} is downloaded · tap Install to try again
            </Text>
          ) : null}
          {appUpdatePhase.kind === 'error' && (appUpdatePhase.staged || appUpdatePhase.message.includes('install')) ? (
            <Pressable
              style={[styles.button, styles.buttonGhost]}
              onPress={onAppUpdateInstallSettings}
              accessibilityRole="button"
              accessibilityLabel="Allow unknown apps">
              <Text style={[styles.buttonText, styles.buttonGhostText]}>Allow installs from this app</Text>
            </Pressable>
          ) : null}
          <View style={styles.switchRow}>
            <View style={styles.switchLabel}>
              <Text style={styles.switchTitle}>Download on mobile data</Text>
              <Text style={styles.hint}>off: wifi only · a newer app downloads on its own</Text>
            </View>
            <Switch
              value={updateOnMobileData}
              onValueChange={onUpdateOnMobileDataChange}
              accessibilityLabel="Download app update on mobile data"
              accessibilityRole="switch"
            />
          </View>
          <View style={own.grid}>
            {UPDATE_CHANNEL_CHOICES.map(option => {
              const selected = option === updateChannel;
              const label =
                option === 'default' ? 'Follow server' : option === 'stable' ? 'Stable' : 'Nightly';
              return (
                <Pressable
                  key={option}
                  style={[own.gridItem, selected && own.gridItemActive]}
                  onPress={() => onUpdateChannelChange(option)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                  accessibilityLabel={`Update channel ${label}`}>
                  <Text style={[own.gridText, selected && own.gridTextActive]}>{label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={styles.hint}>
            {updateChannel === 'default'
              ? 'the server picks the channel for every device (docs/auto-update.md)'
              : updateChannel === 'nightly'
                ? 'builds of main, for testing ahead of the releases'
                : 'tagged releases only'}
          </Text>
          </>
          )}
        </Section>
      ) : null}
      {channelSheet && serverChannel.channel !== null ? (
        <ActionSheet
          preview="What the whole install follows: the server, the web bundle, the APK offered to every device that follows the server."
          onClose={() => setChannelSheet(false)}
          options={[
            {
              key: 'stable',
              label: 'Stable',
              hint: 'tagged releases only',
              selected: serverChannel.channel === 'stable',
              onPress: () => {
                setChannelSheet(false);
                if (serverChannel.channel !== 'stable') setConfirmingChannel('stable');
              },
            },
            {
              key: 'nightly',
              label: 'Nightly',
              hint: 'every push to main, prereleases',
              selected: serverChannel.channel === 'nightly',
              onPress: () => {
                setChannelSheet(false);
                if (serverChannel.channel !== 'nightly') setConfirmingChannel('nightly');
              },
            },
          ]}
        />
      ) : null}
      {confirmingChannel ? (
        <ActionSheet
          preview={
            confirmingChannel === 'nightly'
              ? 'Switch the server to nightly? The timer installs prerelease builds of main within its window, the web bundle follows, and every device that follows the server is offered the matching APK.'
              : 'Back to stable? Only tagged releases again; the next one takes over from whatever nightly is running.'
          }
          onClose={() => setConfirmingChannel(null)}
          options={[
            {
              label:
                confirmingChannel === 'nightly' ? 'Switch to nightly' : 'Switch to stable',
              danger: confirmingChannel === 'nightly',
              onPress: () => {
                updateChannelStore.sending();
                connection.send(encodeUpdateChannelSet(confirmingChannel)).catch(() => {});
                setConfirmingChannel(null);
              },
            },
          ]}
        />
      ) : null}
    </SettingsPageFrame>
  );
}

const localStyles = (palette: Palette) => ({
  grid: { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: space.sm },
  gridItem: {
    width: '32%' as const,
    alignItems: 'center' as const,
    paddingVertical: 10,
    borderRadius: radius.sm,
    backgroundColor: palette.surfaceAlt,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  gridItemActive: { backgroundColor: palette.surface, borderColor: palette.accent },
  gridText: { fontSize: font.meta, color: palette.textMuted },
  gridTextActive: { color: palette.text, fontWeight: '600' as const },
});
