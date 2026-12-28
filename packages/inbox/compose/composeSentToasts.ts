/** What the window says and ties once a New message went, or its close kept it as a draft (App.tsx). */
import { inboxApi } from '../api';
import type { InboxToastModel } from '../components/Toast';
import type { ComposeSent } from './composeResults';
import { hostLabel } from './model';

type Toast = Omit<InboxToastModel, 'id'>;

export function sentToast(sent: ComposeSent, onOpen: (() => void) | null): Toast {
  const agent = hostLabel(sent.host, sent.runtime);
  return {
    icon: 'check',
    // A launch (New <agent> session) starts the agent; its thread's run line says the rest.
    lead: sent.launched ? `Starting ${agent}` : `Sent to ${agent}`,
    // The thread's own line says Queued / Sending / Delivered. A long project name is cut on screen (Toast.tsx), never in speech.
    name: `in ${sent.projectName}`,
    speech: sent.launched
      ? `Starting ${agent} in ${sent.projectName}. Your message is its first turn.`
      : `Sent to ${agent} in ${sent.projectName}. It takes it as its next turn.`,
    ...(onOpen ? { action: { label: 'Open', onPress: onOpen } } : {}),
  };
}

/** Closing compose keeps what was written (approval "inbox-compose-escape-keeps"): Reopen brings it back as it was. */
export const draftSavedToast = (onReopen: () => void): Toast => ({
  icon: 'check',
  lead: 'Draft saved',
  // One line on a phone too (design record "inbox-toasts-break-fixes").
  detail: 'It never sends itself',
  speech: 'Draft saved. It waits under Drafts and never sends itself.',
  action: { label: 'Reopen', onPress: onReopen },
});

/** The new thread is tied to what it was started for: a Board card, the pull requests it answers for. */
export function tieSentThread(sent: ComposeSent, after: { cards: () => unknown; pulls: () => unknown; show: (toast: Toast, ms: number) => void }): void {
  const failed = (lead: string, phoneLead: string) => () => after.show({ icon: 'warn', lead, phoneLead, detail: 'Open the thread from the Inbox.' }, 7000);
  // Create thread from a Board card: the new thread is linked to the card, so its Open thread goes there.
  if (sent.cardId) void inboxApi.editCard(sent.cardId, { op: 'link', thread_id: sent.threadId }).then(after.cards).catch(failed('Sent, but not linked to the card', 'Not linked to the card'));
  // Launch an agent from Pull requests: the new thread is the PRs' agent's, so verdicts and Reply go there.
  if (sent.pullKeys && sent.pullKeys.length > 0) void inboxApi.pullOwner(sent.pullKeys, sent.threadId, sent.pullAsk ?? undefined).then(after.pulls).catch(failed('Sent, but not tied to the pull request', 'Not tied to the pull request'));
}
