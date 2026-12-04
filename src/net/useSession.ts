// =====================================================================
// React hook over the PeerClient singleton.
// Keeps components re-rendered in sync with session state transitions
// without pulling in any state-management library.
// =====================================================================
import { useSyncExternalStore } from 'react';
import { peerClient, SessionState } from './peerClient';

export function useSession(): SessionState {
  return useSyncExternalStore(
    (cb) => peerClient.subscribe(() => cb()),
    () => peerClient.getState(),
    () => peerClient.getState()
  );
}
