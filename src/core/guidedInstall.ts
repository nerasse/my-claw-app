import { NativeModules, Platform } from 'react-native';
import { deviceBridge } from './nativeBridge';

export const frenchGuided = Intl.DateTimeFormat().resolvedOptions().locale.toLowerCase().startsWith('fr');

export type ServerForm = { host: string; user: string; port: string; domain: string };
export type SshTarget = { host: string; user: string; port: number };
export type InstallTarget = SshTarget & { domain: string };
export type HostIdentity = { fingerprint: string; algorithm: string };
export type NativeReport = { report?: string; checkedAt?: number; fingerprint?: string; port?: number };
export type NativeAction = 'health' | 'enable';
export type Inspection = {
  session: string;
  distro: 'ubuntu' | 'debian';
  driver: 'install' | 'existing' | 'native';
  mode: 'fresh' | 'resume';
  memory: number;
  disk: number;
};

export interface Installer {
  available: boolean;
  nativeInstall?: boolean;
  nativeCare?: boolean;
  nativeReport?(url: string): Promise<NativeReport>;
  nativeMaintain?(options: InstallTarget & {
    url: string; fingerprint: string; password: string; action: NativeAction;
  }): Promise<string>;
  management?: boolean;
  afterPair?(url: string): Promise<boolean | null>;
  manage?(url: string, action: 'available' | 'status' | 'backup' | 'renew' | 'restart'): Promise<boolean | string>;
  probe(target: SshTarget): Promise<HostIdentity>;
  inspect(options: InstallTarget & { fingerprint: string; password: string; protectionUrl?: string; runtime?: 'native' }): Promise<Inspection>;
  protectExisting?(options: { session: string; url: string }): Promise<boolean>;
  apply(options: { session: string; protect?: boolean; nativeCare?: boolean }): Promise<{ url: string; diskFreeMiB?: number; care?: string }>;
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

const alreadyPaired = 'MyClaw is already paired. On a connected device, open Settings, Devices, Add a device. Join with that invitation.';
const incompatibleNative = frenchGuided
  ? 'Ce VPS est incompatible avec l’installation native. Utilise un VPS Linux vierge dédié à MyClaw. Aucune migration n’est possible ici.'
  : 'This VPS is incompatible with native installation. Use a clean Linux VPS dedicated to MyClaw. This setup cannot migrate an existing installation.';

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
  EXIT_37: alreadyPaired,
  EXIT_38: frenchGuided
    ? 'MyClaw est déjà associé à un appareil. Depuis cet appareil, ouvre Réglages → Appareils → Ajouter un appareil et utilise l’invitation.'
    : alreadyPaired,
  KEY: 'The server key changed. Verify its identity with your provider before trying again.',
  NATIVE: incompatibleNative,
  OUTPUT: 'The server returned more output than expected. Check its state before trying again.',
  PLATFORM: 'Use a new Debian 13 or Ubuntu 24.04 x86-64 server with systemd and Python 3.',
  PRIVILEGE: 'Use root or an administrator with passwordless sudo.',
  PROBE: 'No SSH host key was received. Check the address, port and host key type.',
  PROFILE: 'Your active server changed. Return to your server settings before continuing.',
  RUNNING: 'Installation is still running. Check the server again in a few minutes.',
  SESSION: 'This review expired. Verify the server again.',
  TIMEOUT: 'The connection timed out. Check the server again before restarting.',
};

const resumeNative = frenchGuided
  ? 'Vérifie à nouveau ce même VPS pour reprendre.'
  : 'Check the same server again to resume.';
const retryNativeLater = frenchGuided
  ? 'Attends quelques minutes, puis vérifie à nouveau le même VPS depuis ce profil.'
  : 'Wait a few minutes, then check the same server again from this profile.';
const stopNative = frenchGuided
  ? 'Ne réinitialise pas le VPS. Demande à ton hébergeur de vérifier le problème avant de reprendre.'
  : 'Do not reset the VPS. Ask your provider to check the issue before resuming.';

export const nativeCarePlan = frenchGuided
  ? 'MyClaw vérifiera le VPS et activera les correctifs de sécurité Linux automatiques si possible. Certains services pourront redémarrer. MyClaw ne programme aucun redémarrage du VPS.'
  : 'MyClaw will check the VPS and enable automatic Linux security updates when possible. Some services may restart. MyClaw will not schedule a VPS reboot.';
export const nativeCareWait = frenchGuided
  ? 'La configuration des correctifs Linux peut prendre jusqu’à 10 minutes.'
  : 'Setting up Linux security updates can take up to 10 minutes.';
export const nativeCareLimits = frenchGuided
  ? 'SSH et le pare-feu restent inchangés. Un mot de passe exposé reste un risque. Conserve tes accès et configure tes sauvegardes séparément.'
  : 'SSH and the firewall stay unchanged. An exposed password remains a risk. Keep your login details and set up backups separately.';

// Exit codes are scoped to the installer. In particular, 37 means already paired only for Docker.
const nativeHints: Record<string, string> = {
  DOCKER: incompatibleNative,
  UNSUPPORTED: frenchGuided
    ? 'Cette version de MyClaw ne permet pas cette installation native. Vérifie ta version de l’application.'
    : 'This version of MyClaw cannot run the requested native setup. Check your app version.',
  CHECK: frenchGuided
    ? 'Le plan reçu ne correspond pas à l’installation native attendue. Vérifie le serveur et ta version de MyClaw.'
    : 'The server did not return the expected native installation plan. Check the server and your version of MyClaw.',
  EXIT_33: (frenchGuided ? 'Impossible d’installer les paquets système. Vérifie les dépôts et la connexion. '
    : 'System packages could not be installed. Check the package repositories and network access. ') + resumeNative,
  EXIT_34: (frenchGuided ? 'L’installation native a été interrompue. Vérifie la connexion et l’espace disque. '
    : 'Native installation was interrupted. Check network access and free disk space. ') + resumeNative,
  EXIT_35: (frenchGuided ? 'MyClaw ne répond pas après le démarrage. ' : 'MyClaw is unavailable after startup. ') + resumeNative,
  EXIT_36: (frenchGuided ? 'La vérification HTTPS a échoué. Vérifie l’adresse et l’accès public aux ports TCP 80 et 443. '
    : 'The HTTPS check failed. Verify the address and public access to TCP ports 80 and 443. ') + resumeNative,
  EXIT_37: frenchGuided
    ? 'MyClaw n’a pas pu vérifier les fichiers d’installation ou le compte Linux du service. Conserve tes données et vérifie le serveur.'
    : 'MyClaw could not verify the installation files or Linux service account. Keep your data and check the server.',
  EXIT_39: frenchGuided
    ? 'La vérification HTTPS a échoué avant l’installation. Vérifie la configuration de Nginx et des services du serveur. Aucun changement appliqué.'
    : 'HTTPS preflight failed before setup. Check nginx and the server services. No installation changes were made.',
  EXIT_40: (frenchGuided ? 'Impossible de confirmer la fin de la préparation du VPS (cloud-init). '
    : 'MyClaw could not confirm that server initialization (cloud-init) finished. ') + retryNativeLater,
  EXIT_41: (frenchGuided ? 'Une autre installation occupe encore le gestionnaire de paquets (APT). '
    : 'Another installation is still using the package manager (APT). ') + retryNativeLater,
  EXIT_42: (frenchGuided ? 'Les paquets système ont besoin d’une réparation (dpkg). '
    : 'The system packages need repair (dpkg). ') + stopNative,
  EXIT_43: (frenchGuided ? 'La préparation du VPS a échoué (cloud-init). '
    : 'Server initialization failed (cloud-init). ') + stopNative,
  EXIT_44: frenchGuided
    ? 'L’état de l’installation ne permet pas une reprise sûre. Ne réinitialise pas le VPS. Vérifie le profil et l’adresse du serveur, puis demande de l’aide.'
    : 'Setup cannot safely resume from the current installation state. Do not reset the VPS. Check the profile and server address, then ask for help.',
  EXIT_45: frenchGuided
    ? 'Impossible de confirmer cette installation native de MyClaw. Vérifie l’identité du serveur et l’installation avant de continuer.'
    : 'Could not verify this native MyClaw installation. Check the server identity and installation before continuing.',
  EXIT_46: frenchGuided
    ? 'Un service privé ou son contrôle d’accès présente un risque. Arrête-toi ici et fais vérifier le serveur avant de continuer.'
    : 'A private service or its access controls may be unsafe. Stop here and have the server checked before continuing.',
};

export function installFailure(error: unknown, operation: 'probe' | 'inspect' | 'apply', runtime: 'native' | 'docker' = 'docker'): string {
  const code = (error as { code?: unknown } | null)?.code;
  const key = typeof code === 'string' ? /^E_EASY_([A-Z_0-9]+)$/.exec(code)?.[1] : undefined;
  if (key && runtime === 'native' && nativeHints[key]) return nativeHints[key];
  if (key && hints[key]) return hints[key];
  if (operation === 'inspect') return 'Check the SSH password and administrator privileges. Non-root accounts need passwordless sudo.';
  if (operation === 'apply') return 'Installation interrupted. Check the server again. If MyClaw is already paired, request an invitation from a connected device.';
  return 'Could not reach the server. Check your connection, the SSH address and port.';
}
