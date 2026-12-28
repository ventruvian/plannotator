import { inboxId } from '@plannotator/core/inbox-types';
import type { OutboxView } from '@plannotator/core/inbox-wire-models';
import { get, inboxApi } from '../api';
import type { WindowToast } from '../app/useWindowToast';
import type { InboxToastModel } from '../components/Toast';
import { inboxUrl } from '../inboxUrl';
import { waitForPinReceipt } from '../outboxReceipt';
import { errorToast } from '../toastError';
import type { ComposeHeld } from './ComposeDialog';

type Toast = Omit<InboxToastModel, 'id'>;

/**
 * Remote launch: the toast for a new session held for a linked machine (`ComposeHeld`). Asleep, it says the agent
 * starts there when that machine is back; otherwise it is on its way ("Sending to Mac mini…"). While the write has not
 * left, Cancel takes it back (`POST /api/inbox/outbox/:key/cancel`) and the next toast says nothing was sent, or why
 * not (it already went). Cancelled, its words and files go back in Drafts (the draft it was sent from is gone here), and `kept`
 * runs. `show` replaces the window's one toast; `dismiss` closes it.
 */
export function heldLaunchToast(held: ComposeHeld, show: (toast: Toast, ms: number) => void, dismiss: () => void, kept?: () => void): { toast: Toast; ms: number } {
  const lead = !held.asleep
    ? `Sending to ${held.machineName}…`
    : held.first
      ? `Waiting for ${held.machineName}. It ${held.first} and starts ${held.agentName} when it's back.`
      : `${held.agentName} starts on ${held.machineName} when it's back`;
  if (!held.queued) return { toast: { icon: 'clock', lead }, ms: 7000 };
  return {
    toast: {
      icon: 'clock',
      lead,
      stays: true,
      action: {
        label: 'Cancel',
        onPress: () => {
          dismiss();
          void inboxApi
            .cancelOutbox(held.key)
            .then(async () => {
              const saved = await inboxApi
                .saveDraft(inboxId('drf'), { ...held.words, to: null, project: null, files: held.files ?? [], base: null })
                .then(() => true, () => false);
              if (saved) kept?.();
              show({ icon: 'check', lead: saved ? 'Cancelled. Nothing was sent; your words are in Drafts.' : 'Cancelled. Nothing was sent.' }, 7000);
            })
            .catch((cause) => show(errorToast(cause, 'It was not cancelled.'), 7000));
        },
      },
    },
    // Long enough to read and change one's mind.
    ms: 12_000,
  };
}

/** Shows it (`late`: its dialog had closed), until its time is up, Cancel, or the message is no longer held: there is nothing to cancel then. */
export function showHeldLaunch(held: ComposeHeld, late: boolean, toasts: Pick<WindowToast, 'show' | 'dismiss'>, kept: () => void): void {
  const { toast, ms } = heldLaunchToast(held, toasts.show, () => goes(), kept);
  const id = toasts.show({ ...toast, late }, ms);
  const goes = () => void (id && toasts.dismiss(id));
  if (held.queued) void waitForPinReceipt(held.key, () => get<{ entry: OutboxView }>(inboxUrl(`/outbox/${encodeURIComponent(held.key)}`))).then(goes, () => {});
}
