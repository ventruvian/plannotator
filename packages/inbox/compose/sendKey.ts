/**
 * The idempotency key of New message's Send: new whenever what would be sent changes (a suggested thread name is the
 * words' own, and settles after them: no change), and kept with the draft (`InboxDraft.send`). A draft's words as it
 * holds them, to the same agent, are the Send it was saved with, so sent again after a lost answer and a reload they
 * are the same message.
 */
import { useMemo, useState } from 'react';
import type { InboxDraft } from '@plannotator/core/inbox-types';
import { newUuid } from '../uuid';

/** `to`: who To names, and whom the message adds beside it (`who` in swarm/useSwarmPicks.tsx). `parts`: what else is sent. `changed`: the draft does not hold what is written. */
export function useSendKey(draft: Pick<InboxDraft, 'send'> | null, to: string, parts: readonly unknown[], changed: boolean) {
  const [refused, setRefused] = useState<readonly string[]>([]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const own = useMemo(newUuid, [to, refused, ...parts]);
  const key = !changed && draft?.send?.to === to && !refused.includes(draft.send.key) ? draft.send.key : own;
  const [lost, setLost] = useState<string | null>(null);
  return {
    key,
    /** The Send as its draft keeps it. */
    send: { key, to },
    /** Its answer never came: it may have gone. */
    noAnswer: () => setLost(key),
    /** Nothing was sent, for a reason that can pass: the next Send is another one. A linked computer's outbox answers this one with the refusal for good. */
    refused: () => setRefused((had) => [...had, key]),
    /** It may have gone, or one before it was refused, and the draft does not hold it yet. */
    unkept: (lost === key || refused.length > 0) && draft?.send?.key !== key,
  };
}
