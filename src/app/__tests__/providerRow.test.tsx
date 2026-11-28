import { describe, expect, it } from '@jest/globals';
import type { ProviderInfo } from '../../core/protocol';
import { providerRowHint } from '../ProviderRow';

function provider(over: Partial<ProviderInfo> = {}): ProviderInfo {
  return {
    key: 'provider',
    type: 'openai',
    discover: true,
    models: 4,
    keyPresent: true,
    ...over,
  };
}

describe('the one provider row', () => {
  it('reads a keyed provider as key, state, models', () => {
    expect(providerRowHint(provider({ key: 'mistral_vibe', type: 'mistral-vibe', keyEnv: 'MISTRAL_VIBE_API_KEY' }), undefined))
      .toEqual({ text: 'mistral_vibe · key set (MISTRAL_VIBE_API_KEY) · 4 models', failed: false });
  });

  it('reads a plan with the same shape: key first, then who is signed in, then models', () => {
    const hint = providerRowHint(
      provider({ key: 'chatgpt', type: 'codex', account: 'codex', models: 12 }),
      { provider: 'chatgpt', kind: 'codex', name: 'ChatGPT', connected: true, email: 'owner@example.com', plan: 'plus' },
    );
    expect(hint).toEqual({ text: 'chatgpt · connected · owner@example.com · Plus · 12 models', failed: false });
  });

  it('a plan that is not signed in says so instead of showing an empty state', () => {
    const hint = providerRowHint(
      provider({ key: 'claude', type: 'anthropic', account: 'claude', models: 3, keyPresent: false }),
      undefined,
    );
    expect(hint.text).toBe('claude · not signed in · 3 models');
  });

  it('counts the models the page shows as not runnable, so both surfaces agree', () => {
    const hint = providerRowHint(provider({ key: 'chatgpt', type: 'codex', account: 'codex', models: 0 }), undefined, 1);
    expect(hint.text).toBe('chatgpt · not signed in · 0 runnable · 1 not runnable');
  });

  it('a refused discovery is the line, in the danger tone, for plans and keys alike', () => {
    const hint = providerRowHint(
      provider({ key: 'openrouter', discovery: { state: 'failed', error: 'HTTP 401' } }),
      undefined,
    );
    expect(hint.failed).toBe(true);
    expect(hint.text).toBe('openrouter · the key was refused: paste it again (HTTP 401)');
  });
});
