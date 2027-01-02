import { frenchGuided as fr, installFailure } from './guidedInstall';

function isCheck(value?: string) {
  return value === 'ok' || value === 'failed' || value === 'unknown';
}

// Neither cached nor live output is display text. A partial reply is not a
// successful check, even if its first fields happen to look healthy.
export function parseCare(value: unknown) {
  if (typeof value !== 'string' || value.length > 64) return;
  const [version, services, https, updates, disk, reboot, linux, last, ...extra] = value.split(' ');
  if (version !== 'CARE1' || extra.length || !isCheck(services) || !isCheck(https) ||
      !isCheck(updates) || !isCheck(disk) || !isCheck(last) ||
      (reboot !== 'yes' && reboot !== 'no' && reboot !== 'unknown') ||
      (linux !== 'on' && linux !== 'off' && linux !== 'busy' && linux !== 'custom' && linux !== 'failed' && linux !== 'unknown')) return;
  return { services, https, updates, disk, reboot, linux, last } as const;
}

export function careFailure(reason: unknown) {
  switch ((reason as { code?: string } | null)?.code) {
    case 'E_EASY_EXIT_45':
    case 'E_EASY_EXIT_46':
      return installFailure(reason, 'apply', 'native');
    case 'E_EASY_KEY':
      return fr ? 'L’empreinte SSH a changé. Arrête-toi et vérifie l’identité du VPS avec ton hébergeur.'
        : 'The SSH fingerprint changed. Stop and verify the VPS identity with your provider.';
    case 'E_EASY_PROFILE':
    case 'E_EASY_UNSUPPORTED':
      return fr ? 'Rouvre les réglages du profil utilisé pour installer ce VPS en natif.'
        : 'Reopen settings for the profile used for native setup on this VPS.';
    case 'E_EASY_OFFLINE':
      return fr ? 'Reconnecte MyClaw à ce VPS et relance la vérification.' : 'Reconnect MyClaw to this VPS and check again.';
    case 'E_EASY_SSH':
    case 'E_EASY_PRIVILEGE':
      return fr ? 'Vérifie la connexion SSH et tes accès administrateur. Si une clé est obligatoire, conserve ce réglage.'
        : 'Check your SSH connection and administrator access. If the server requires a key, keep that policy.';
    default:
      return fr ? 'Résultat non confirmé. Vérifie à nouveau le VPS avant de relancer l’activation.'
        : 'Result unconfirmed. Check the VPS again before retrying setup.';
  }
}
