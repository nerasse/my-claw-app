import { useSyncExternalStore } from 'react';
import type { UpdateChannelResultFrame } from './protocol';

type Listener = () => void;

export interface UpdateChannelState {
  /** The server's answer; null until it has spoken (an old server has no channel concept). */
  channel: 'stable' | 'nightly' | null;
  /** The last refusal (an old server, a write that failed), cleared by the next answer. */
  error: string | null;
  /** A set is on its way: the picker asks nothing twice. */
  busy: boolean;
}

/**
 * The install's update channel (docs/auto-update.md, "Channels"), outside the shell: the server
 * broadcasts a change to every window of the owner, and the switch flips the whole install, so
 * the state must survive the page closing and reopening.
 */
class UpdateChannelStoreImpl {
  private state: UpdateChannelState = { channel: null, error: null, busy: false };
  private listeners = new Set<Listener>();

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  get(): UpdateChannelState {
    return this.state;
  }

  private set(next: Partial<UpdateChannelState>): void {
    this.state = { ...this.state, ...next };
    for (const listener of this.listeners) listener();
  }

  replace(frame: UpdateChannelResultFrame): void {
    this.set({ channel: frame.channel, error: null, busy: false });
  }

  fail(message: string): void {
    this.set({ error: message, busy: false });
  }

  sending(): void {
    this.set({ busy: true, error: null });
  }
}

export const updateChannelStore = new UpdateChannelStoreImpl();

const subscribe = (listener: Listener): (() => void) => updateChannelStore.subscribe(listener);

export function useUpdateChannel(): UpdateChannelState {
  return useSyncExternalStore(subscribe, () => updateChannelStore.get());
}
