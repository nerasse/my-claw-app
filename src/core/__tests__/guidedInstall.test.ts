import { emptyProfile, frenchGuided as fr, installClaim, installFailure, installTarget } from '../guidedInstall';
import { deviceBridge } from '../nativeBridge';

const form = { host: 'vps.example.org', domain: '', port: '22', user: 'root' };
const bridge = jest.mocked(deviceBridge);

test('targets are canonical and the reviewed host determines the default HTTPS address', () => {
  expect(installTarget({ ...form, host: ' VPS.Example.org ' })).toEqual({ ...form, domain: form.host, port: 22 });
  expect(installTarget({ ...form, host: '192.0.2.1', domain: 'My.Server', port: '65535', user: 'owner' }))
    .toEqual({ host: '192.0.2.1', domain: 'my.server', port: 65535, user: 'owner' });
});

test('rejects shell input, ambiguous hosts, invalid ports and credentials in URLs', () => {
  for (const host of ['', '-x.io', 'a', '999.0.0.1', '127.1', '0x7f.0.0.1', '01.0.0.1', 'a..b.org',
    'me@host.net', 'a.org:22', 'https://a.org', 'host.org/path', 'a.org && whoami', 'a.org\nx']) {
    expect(installTarget({ ...form, host })).toBeNull();
    if (host) expect(installTarget({ ...form, domain: host })).toBeNull();
  }
  for (const port of ['', '0', '-1', '22.5', '022', '22e1', '65536', '22;']) expect(installTarget({ ...form, port })).toBeNull();
  for (const user of ['', '-user', 'a@b', 'u;id', 'a b', 'a'.repeat(33)]) expect(installTarget({ ...form, user })).toBeNull();
});

test('only the single-use invitation issued on the reviewed origin is accepted', () => {
  const valid = 'https://vps.example.org/pair#0123ABCD';
  expect(installClaim(valid, form.host)).toEqual('0123ABCD');
  for (const value of [
    valid.replace('https', 'http'), valid.replace('.org', '.org.other.org'),
    valid.replace('.org', '.org@other.org'), valid.replace('.org', '.org:80'),
    valid.replace('ABCD', 'ILOU'), valid.replace('ABCD', 'abc'), valid + '\nextra',
  ]) expect(installClaim(value, form.host)).toBeNull();
});

test('a configured or newly switched profile cannot be claimed', async () => {
  bridge.prefsGetAll.mockResolvedValueOnce({ activeServer: 'one' });
  await expect(emptyProfile()).resolves.toBe('one');
  bridge.prefsGetAll.mockResolvedValueOnce({ activeServer: 'two' });
  await expect(emptyProfile('one')).rejects.toMatchObject({ code: 'E_EASY_PROFILE' });
  bridge.prefsGetAll.mockResolvedValueOnce({ serverUrl: 'wss://known.example.org' });
  await expect(emptyProfile()).rejects.toMatchObject({ code: 'E_EASY_PROFILE' });
});

test('native diagnostics cannot inject server output into error text', () => {
  for (const code of ['E_EASY_KEY', 'E_EASY_UNKNOWN', 'E_EASY_SSH', 'other', 'E_EASY_constructor', 'E_EASY_SECRET']) {
    expect(installFailure({ code, message: 'SECRET' }, 'inspect')).not.toContain('SECRET');
  }
  expect(installFailure({ code: 'E_EASY_EXIT_37' }, 'apply')).toContain('already paired');
});

test('native startup diagnostics distinguish temporary waits from problems that need help', () => {
  for (const [status, detail, retry] of [
    [40, 'cloud-init', true], [41, 'APT', true], [42, 'dpkg', false],
    [43, 'cloud-init', false], [44, fr ? 'reprise' : 'resume', false],
  ] as const) {
    const error = { code: 'E_EASY_EXIT_' + status, message: 'SECRET' };
    const message = installFailure(error, 'apply', 'native');
    expect(message).toContain(detail);
    expect(message).not.toMatch(/SECRET|Docker/);
    if (retry) expect(message).toContain(fr ? 'même VPS depuis ce profil' : 'same server again from this profile');
    else expect(message).toContain(fr ? 'Ne réinitialise pas' : 'Do not reset');
    expect(installFailure(error, 'apply', 'docker')).toContain('Installation interrupted');
  }
});

test('native diagnostics use the native exit table and never suggest installing Docker', () => {
  for (const code of ['E_EASY_NATIVE', 'E_EASY_DOCKER']) {
    const message = installFailure({ code, message: 'SECRET' }, 'inspect', 'native');
    expect(message).toContain('incompatible');
    expect(message).not.toContain('SECRET');
  }
  for (const code of ['E_EASY_EXIT_33', 'E_EASY_EXIT_34', 'E_EASY_EXIT_35', 'E_EASY_EXIT_36']) {
    const message = installFailure({ code }, 'apply', 'native');
    expect(message).toContain(fr ? 'même VPS' : 'same server');
    expect(message).not.toContain('Docker');
  }
  expect(installFailure({ code: 'E_EASY_EXIT_38' }, 'apply', 'native')).toContain(fr ? 'déjà associé' : 'already paired');
  for (const [code, detail] of [['E_EASY_EXIT_37', 'Linux'], ['E_EASY_EXIT_39', 'HTTPS']] as const) {
    const message = installFailure({ code, message: 'SECRET' }, 'apply', 'native');
    expect(message).toContain(detail);
    expect(message).not.toMatch(/incompatible|SECRET/);
  }
});
