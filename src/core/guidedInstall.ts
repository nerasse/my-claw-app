import { NativeModules, Platform } from 'react-native';
import { deviceBridge } from './nativeBridge';

export const frenchGuided = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('fr');

export type ServerForm = { host: string; user: string; port: string; domain: string };
export type SshTarget = { host: string; user: string; port: number };
export type InstallTarget = SshTarget & { domain: string };
export type HostIdentity = { fingerprint: string; algorithm: string };
export type Inspection = {
  session: string;
  distro: 'ubuntu' | 'debian';
  driver: 'install' | 'existing';
  mode: 'fresh' | 'resume';
  memory: number;
  disk: number;
};

export interface Installer {
  available: boolean;
  management?: boolean;
  afterPair?(url: string): Promise<boolean | null>;
  manage?(url: string, action: 'available' | 'status' | 'backup' | 'renew' | 'restart'): Promise<boolean | string>;
  probe(target: SshTarget): Promise<HostIdentity>;
  inspect(options: InstallTarget & { fingerprint: string; password: string; protectionUrl?: string }): Promise<Inspection>;
  protectExisting?(options: { session: string; url: string }): Promise<boolean>;
  apply(options: { session: string; protect?: boolean }): Promise<{ url: string; diskFreeMiB?: number }>;
  close(options: { session: string }): Promise<void>;
}

export function guidedInstaller(): Installer | undefined {
  if (Platform.OS !== 'android' && Platform.OS !== 'ios') return undefined;
  const installer: Installer | undefined = NativeModules.EasySsh;
  return installer?.available ? installer : undefined;
}

function validHost(value: string) {
  if (value.length > 253 || !/^[a-z0-9.-]+$/.test(value)) return false;
  const labels = value.split('.');
  if (labels.length === 4 && labels.every(label => /^(0|[1-9]\d{0,2})$/.test(label) && Number(label) <= 255)) {
    return true;
  }
  return labels.length >= 2 && /^[a-z]{2,63}$/.test(labels[labels.length - 1]!) &&
    labels.every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
}

export function installTarget(form: ServerForm): InstallTarget | null {
  const host = form.host.trim().toLowerCase();
  const domain = form.domain.trim().toLowerCase() || host;
  const user = form.user.trim();
  const port = form.port.trim();
  if (!validHost(host) || !validHost(domain) || !/^[a-z_][a-z0-9_-]{0,31}$/.test(user) ||
      !/^[1-9]\d{0,4}$/.test(port) || Number(port) > 65535) return null;
  return { host, user, port: Number(port), domain };
}

export function installClaim(url: string, domain: string): string | null {
  const prefix = 'https://' + domain + '/pair#';
  if (!validHost(domain) || !url.startsWith(prefix)) return null;
  const code = url.slice(prefix.length);
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(code) ? code : null;
}

// A fresh profile is allowed, including an empty server added to an already paired phone.
export async function emptyProfile(expected?: string): Promise<string> {
  const profile = await deviceBridge.prefsGetAll();
  const active = profile.activeServer || 'default';
  if (profile.serverUrl || profile.lastThreadId || (expected && expected !== active)) {
    throw Object.assign(new Error('Profile in use'), { code: 'E_EASY_PROFILE' });
  }
  return active;
}

const hints: Record<string, string> = {
  ADDRESS: 'Use a public IPv4 address. A domain must point directly to that one IPv4 address on the server and this phone.',
  BUSY: 'This server is already in use. Choose a new VPS dedicated to MyClaw, with ports 80 and 443 free.',
  CAPACITY: 'The server needs at least 2,900 MiB of available memory and 10 GiB of free disk space.',
  CHECK: 'The server returned an unexpected response. Check its image and administrator access.',
  CLAIM: 'The server did not return a valid invitation. Verify it again or join from an existing device.',
  DOCKER: 'The existing Docker installation is incompatible. Use a fresh server with no containers.',
  EXIT_31: 'The plan changed or an installation is running. Check the server again in a few minutes.',
  EXIT_32: 'The installer could not be verified. Install a trusted version of the app.',
  EXIT_33: 'Docker prerequisites are missing. Check the server image and package repositories.',
  EXIT_34: 'The images could not be built. Check network access and free disk space.',
  EXIT_35: 'MyClaw or its browser failed to start. Check the server again.',
  EXIT_36: 'The HTTPS check failed. Verify the address and public access to TCP ports 80 and 443.',
  EXIT_37: 'MyClaw is already paired. On a connected device, open Settings, Devices, Add a device. Join with that invitation.',
  KEY: 'The server key changed. Verify its identity with your provider before trying again.',
  OUTPUT: 'The server returned more output than expected. Check its state before trying again.',
  PLATFORM: 'Use a new Debian 13 or Ubuntu 24.04 x86-64 server with systemd and Python 3.',
  PRIVILEGE: 'Use root or an administrator with passwordless sudo.',
  PROBE: 'No SSH host key was received. Check the address, port and host key type.',
  PROFILE: 'Your active server changed. Return to your server settings before continuing.',
  RUNNING: 'Installation is still running. Check the server again in a few minutes.',
  SESSION: 'This review expired. Verify the server again.',
  TIMEOUT: 'The connection timed out. Check the server again before restarting.',
};

export function installFailure(error: unknown, operation: 'probe' | 'inspect' | 'apply'): string {
  const code = (error as { code?: unknown } | null)?.code;
  const key = typeof code === 'string' ? /^E_EASY_([A-Z_0-9]+)$/.exec(code)?.[1] : undefined;
  if (key && hints[key]) return hints[key];
  if (operation === 'inspect') return 'Check the SSH password and administrator privileges. Non-root accounts need passwordless sudo.';
  if (operation === 'apply') return 'Installation interrupted. Check the server again. If MyClaw is already paired, request an invitation from a connected device.';
  return 'Could not reach the server. Check your connection, the SSH address and port.';
}
