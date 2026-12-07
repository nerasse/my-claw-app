import {
  appUpdateAsks,
  appUpdateDecision,
  appUpdateHint,
  appUpdateLabel,
  comparableVersion,
  compareVersions,
  reduceAppUpdate,
  type AppUpdateEvent,
  type AppUpdatePhase,
} from '../appUpdate';

/**
 * The app updater card's memory. Written as a reducer so the state transitions are testable
 * without a device, exactly like serverUpdate.test.ts.
 */

function run(events: AppUpdateEvent[], from: AppUpdatePhase = { kind: 'idle' }): AppUpdatePhase {
  return events.reduce(reduceAppUpdate, from);
}

describe('compareVersions', () => {
  it('compares major, minor and patch', () => {
    expect(compareVersions('0.5.10', '0.5.9')).toBeGreaterThan(0);
    expect(compareVersions('0.5.9', '0.5.10')).toBeLessThan(0);
    expect(compareVersions('1.0.0', '0.9.9')).toBeGreaterThan(0);
  });

  it('treats equal versions and v-prefixed ones as equal', () => {
    expect(compareVersions('0.5.52', '0.5.52')).toBe(0);
    expect(compareVersions('v0.5.52', '0.5.52')).toBe(0);
  });

  it('handles missing parts as zero', () => {
    expect(compareVersions('0.5', '0.5.0')).toBe(0);
    expect(compareVersions('0.5', '0.5.1')).toBeLessThan(0);
    expect(compareVersions('0.6', '0.5.9')).toBeGreaterThan(0);
  });

  it('orders a nightly against its base, the next stable, and another nightly', () => {
    // A nightly is `<base>-nightly.<commit count>`: newer than its own base, older than the
    // next stable, and ordered by count against another nightly of the same base.
    expect(compareVersions('0.6.253-nightly.1094', '0.6.253')).toBeGreaterThan(0);
    expect(compareVersions('0.6.253-nightly.1094', '0.6.254')).toBeLessThan(0);
    expect(compareVersions('0.6.253-nightly.1094', '0.6.253-nightly.1100')).toBeLessThan(0);
    expect(compareVersions('0.6.253-nightly.1100', '0.6.253-nightly.1094')).toBeGreaterThan(0);
  });
});

describe('comparableVersion', () => {
  it('gives a stable the count of the commit it was cut from', () => {
    expect(comparableVersion('0.6.260', 1128)).toBe('0.6.260-nightly.1128');
  });

  it('leaves a nightly, an unknown code and an empty name as they are', () => {
    expect(comparableVersion('0.6.260-nightly.1128', 1128)).toBe('0.6.260-nightly.1128');
    expect(comparableVersion('0.6.260', 0)).toBe('0.6.260');
    expect(comparableVersion('0.6.260', undefined)).toBe('0.6.260');
    expect(comparableVersion('', 1128)).toBe('');
  });
});

describe('a stable against the nightly of its own commit', () => {
  // Measured 2026-12-07: 0.6.260 (versionCode 1128) on a server whose channel is nightly was
  // offered 0.6.260-nightly.1128, downloaded 48 MB, and Android refused it (same versionCode).
  const nightly = (version: string) => ({ ok: true, version, apkSize: 48_644_493 });

  it('is up to date against the nightly of the same commit', () => {
    const phase = run([
      { type: 'checked', result: nightly('0.6.260-nightly.1128'), current: '0.6.260', currentCode: 1128 },
    ]);
    expect(phase).toEqual({ kind: 'uptodate', version: '0.6.260' });
  });

  it('still takes the next nightly and the next stable', () => {
    expect(run([
      { type: 'checked', result: nightly('0.6.260-nightly.1129'), current: '0.6.260', currentCode: 1128 },
    ])).toEqual({ kind: 'available', version: '0.6.260-nightly.1129', apkSize: 48_644_493 });
    expect(run([
      { type: 'checked', result: nightly('0.6.261'), current: '0.6.260', currentCode: 1128 },
    ])).toEqual({ kind: 'available', version: '0.6.261', apkSize: 48_644_493 });
  });

  it('keeps the old reading when the build cannot say its code', () => {
    expect(run([
      { type: 'checked', result: nightly('0.6.260-nightly.1128'), current: '0.6.260' },
    ]).kind).toBe('available');
  });
});

describe('the app update phase', () => {
  it('moves from idle to checking then available on a newer version', () => {
    const phase = run([
      { type: 'checked', result: { ok: true, version: '0.5.53', apkSize: 45_000_000 }, current: '0.5.52' },
    ]);
    expect(phase).toEqual({ kind: 'available', version: '0.5.53', apkSize: 45_000_000 });
    expect(appUpdateHint(phase, true)).toContain('0.5.53 is available');
  });

  it('reports uptodate when the current version is the latest', () => {
    const phase = run([
      { type: 'checked', result: { ok: true, version: '0.5.52', apkSize: 45_000_000 }, current: '0.5.52' },
    ]);
    expect(phase).toEqual({ kind: 'uptodate', version: '0.5.52' });
  });

  it('becomes an error when the check fails', () => {
    const phase = run([
      { type: 'checked', result: { ok: false, error: 'FORGEJO_TOKEN is not set' }, current: '0.5.52' },
    ]);
    expect(phase).toEqual({ kind: 'error', message: 'FORGEJO_TOKEN is not set' });
  });

  it('tracks progress, then ready, then installing', () => {
    const phase = run(
      [
        { type: 'downloadStarted', version: '0.5.53', apkSize: 45_000_000 },
        { type: 'progress', version: '0.5.53', progress: 0.5 },
        { type: 'downloadDone', version: '0.5.53' },
        { type: 'installStarted', version: '0.5.53' },
      ],
      { kind: 'available', version: '0.5.53', apkSize: 45_000_000 },
    );
    expect(phase).toEqual({ kind: 'installing', version: '0.5.53' });
    expect(appUpdateLabel(phase)).toBe('Installing…');
  });

  it('ignores progress for a stale version', () => {
    const phase = run(
      [{ type: 'progress', version: '0.5.52', progress: 0.5 }],
      { kind: 'downloading', version: '0.5.53', apkSize: 45_000_000, progress: 0 },
    );
    expect(phase).toEqual({ kind: 'downloading', version: '0.5.53', apkSize: 45_000_000, progress: 0 });
  });

  it('does not let a periodic check reset an in-flight download', () => {
    const phase = run(
      [{ type: 'checked', result: { ok: true, version: '0.5.53', apkSize: 45_000_000 }, current: '0.5.52' }],
      { kind: 'downloading', version: '0.5.53', apkSize: 45_000_000, progress: 0.4 },
    );
    expect(phase).toEqual({ kind: 'downloading', version: '0.5.53', apkSize: 45_000_000, progress: 0.4 });
  });

  it('keeps a staged APK on ready when a failed install is followed by a check', () => {
    const phase = run(
      [{ type: 'checked', result: { ok: true, version: '0.5.53', apkSize: 45_000_000 }, current: '0.5.52' }],
      { kind: 'error', message: 'install failed', staged: '0.5.53' },
    );
    expect(phase).toEqual({ kind: 'ready', version: '0.5.53' });
  });

  it('re-offers a download when the staged APK is for an older release than the one published', () => {
    const phase = run(
      [{ type: 'checked', result: { ok: true, version: '0.5.54', apkSize: 45_000_000 }, current: '0.5.52' }],
      { kind: 'error', message: 'install failed', staged: '0.5.53' },
    );
    expect(phase).toEqual({ kind: 'available', version: '0.5.54', apkSize: 45_000_000 });
  });

  it('marks a failure after install as staged so the next tap installs again', () => {
    const phase = run(
      [{ type: 'failed', message: 'install failed', staged: true }],
      { kind: 'installing', version: '0.5.53' },
    );
    expect(phase).toEqual({ kind: 'error', message: 'install failed', staged: '0.5.53' });
  });

  it('leaves a failure unstaged when the device says the file is gone', () => {
    const phase = run(
      [{ type: 'failed', message: 'the downloaded file is gone, download it again', staged: false }],
      { kind: 'installing', version: '0.5.53' },
    );
    expect(phase).toEqual({
      kind: 'error',
      message: 'the downloaded file is gone, download it again',
      staged: undefined,
    });
  });

  it('does not mark a failed download as staged', () => {
    const phase = run(
      [{ type: 'failed', message: 'download failed', staged: false }],
      { kind: 'downloading', version: '0.5.53', apkSize: 45_000_000, progress: 0.5 },
    );
    expect(phase).toEqual({ kind: 'error', message: 'download failed', staged: undefined });
  });

  it('offers the install for an APK found on disk at launch', () => {
    const phase = run([{ type: 'stagedFound', version: '0.5.53' }]);
    expect(phase).toEqual({ kind: 'ready', version: '0.5.53' });
  });

  it('does not let a staged file interrupt a download in flight', () => {
    const phase = run([{ type: 'stagedFound', version: '0.5.53' }], {
      kind: 'downloading',
      version: '0.5.53',
      apkSize: 45_000_000,
      progress: 0.3,
    });
    expect(phase).toEqual({ kind: 'downloading', version: '0.5.53', apkSize: 45_000_000, progress: 0.3 });
  });
});

/**
 * What the dialog asks, and what a dismissal hides (owner, 2026-09-15).
 *
 * "Si on hide lors du dl ca recouvre une modale pour proposer de l'installer": hiding a download
 * recorded the version, the transfer then landed as `ready` for that same version, and nothing
 * offered the install. The key is the decision, so the install that follows a hidden download is
 * a new decision and it opens.
 */
describe('the update decision and its dismissal', () => {
  const available = (version: string): AppUpdatePhase => ({
    kind: 'available',
    version,
    apkSize: 46_000_000,
  });

  it('brings the dialog back when a hidden download becomes an install', () => {
    const dismissed = appUpdateDecision({
      kind: 'downloading',
      version: '0.6.78',
      apkSize: 46_000_000,
      progress: 0.4,
    });
    expect(appUpdateAsks({ kind: 'ready', version: '0.6.78' }, dismissed)).toBe(true);
  });

  it('stays shut for the decision already dismissed', () => {
    const phase = available('0.6.78');
    expect(appUpdateAsks(phase, appUpdateDecision(phase))).toBe(false);
  });

  it('does not hide the next release behind the dismissed one', () => {
    expect(appUpdateAsks(available('0.6.79'), appUpdateDecision(available('0.6.78')))).toBe(true);
  });

  it('opens for a failure that says something new, stays shut for the same one repeated', () => {
    const cancelled: AppUpdatePhase = { kind: 'error', message: 'install cancelled', staged: '0.6.78' };
    const dismissed = appUpdateDecision(cancelled);
    expect(appUpdateAsks({ kind: 'error', message: 'install cancelled', staged: '0.6.78' }, dismissed)).toBe(false);
    expect(appUpdateAsks({ kind: 'error', message: 'the downloaded file is gone', staged: undefined }, dismissed)).toBe(true);
  });

  it('asks nothing of the phases that carry no decision to make', () => {
    const quiet: AppUpdatePhase[] = [
      { kind: 'idle' },
      { kind: 'checking' },
      { kind: 'uptodate', version: '0.6.78' },
      { kind: 'installing', version: '0.6.78' },
    ];
    for (const phase of quiet) {
      expect(appUpdateAsks(phase, null)).toBe(false);
      expect(appUpdateDecision(phase)).toBeNull();
    }
  });
});
