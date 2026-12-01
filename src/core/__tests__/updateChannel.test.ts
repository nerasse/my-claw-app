/**
 * The update-channel store: the broadcast lands on every window, and a switch that changes
 * nothing visible reads as a button that did nothing (owner, 2026-11-29). The notice is the
 * part of the feedback that survives leaving the page.
 */

import { updateChannelStore } from '../updateChannel';
import { overlayStore } from '../overlay';

const notices: string[] = [];
const originalNotify = overlayStore.notify.bind(overlayStore);

beforeEach(() => {
  notices.length = 0;
  overlayStore.notify = (text: string) => {
    notices.push(text);
  };
  updateChannelStore.reset();
  // A first answer for stable, the state every test starts from.
  updateChannelStore.replace({ type: 'update.channel.result', channel: 'stable' });
});

afterEach(() => {
  overlayStore.notify = originalNotify;
});

describe('updateChannelStore', () => {
  it('a first answer is not a change: no notice, the channel lands', () => {
    expect(updateChannelStore.get().channel).toBe('stable');
    expect(notices).toEqual([]);
  });

  it('a switch to nightly raises the notice that says what the install now follows', () => {
    updateChannelStore.replace({ type: 'update.channel.result', channel: 'nightly' });
    const state = updateChannelStore.get();
    expect(state.channel).toBe('nightly');
    expect(state.busy).toBe(false);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('follows nightly');
  });

  it('switching back says so, and a refusal is an error, never a silent flip', () => {
    updateChannelStore.replace({ type: 'update.channel.result', channel: 'nightly' });
    updateChannelStore.replace({ type: 'update.channel.result', channel: 'stable' });
    expect(notices[1]).toContain('follows stable again');

    updateChannelStore.fail('update.channel failed');
    const refused = updateChannelStore.get();
    expect(refused.error).toBe('update.channel failed');
    expect(refused.channel).toBe('stable');
  });

  it('sending marks the row busy and clears the previous refusal', () => {
    updateChannelStore.fail('nope');
    updateChannelStore.sending();
    const state = updateChannelStore.get();
    expect(state.busy).toBe(true);
    expect(state.error).toBeNull();
  });
});
