/**
 * New coordinator's Send (coordinatorCompose.tsx) returns the saved coordinator. Older servers need a separate
 * "Make this a coordinator" request. Then the chat opens. Refused or failed: the thread stays an ordinary one and opens, and the toast says why.
 * A person who went elsewhere while the make was out stays there (the toast still says a failure). Opened, focus goes
 * to the chat as a link's open puts it (`focusAfterOpen`): the sidebar's New coordinator that opened compose is gone.
 * The dialog closes with its Send (compose/composeAway.ts), so "elsewhere" counts from there (`from`).
 */
import type { CoordinatorLinkedProject, InboxCoordinator } from '../../shared/inbox/coordinator-types';
import { focusAfterOpen } from '../app/focus';
import { readRoute, type Route } from '../app/route';
import { writeRoute } from '../app/writeRoute';
import type { InboxToastModel } from '../components/Toast';
import { errorToast } from '../toastError';
import { coordinatorWrites } from './coordinatorStore';

/** New coordinator's picker: every project, or the ticked ones only. Absent: nothing was ticked. */
export type CoordinatorScope = 'all' | 'ticked';

export type CoordinatorSentToast = (toast: Omit<InboxToastModel, 'id'>, ms?: number) => void;

/** The person is still where they were at `at`, with no dialog opened since (another New message): the chat may open. */
export function stillAt(at: Route): boolean {
  const now = readRoute();
  return now.page === at.page && now.project === at.project && now.thread === at.thread && document.querySelector('dialog[data-compose]') === null;
}

/** Whether the thread is a coordinator's chat now. `from`: where the person was as compose closed (absent: it is still open). */
export async function makeSentCoordinator(threadId: string, toast: CoordinatorSentToast, scope?: CoordinatorScope, linked?: readonly CoordinatorLinkedProject[], made?: InboxCoordinator | string, from?: Route): Promise<boolean> {
  const at = readRoute();
  const open = () => {
    const now = readRoute();
    if (from ? !stillAt(from) : now.page !== at.page || now.project !== at.project || now.thread !== at.thread) return;
    writeRoute({ page: 'inbox', project: null, thread: threadId });
    focusAfterOpen();
  };
  try {
    if (typeof made === 'string') throw new Error(made);
    if (made) coordinatorWrites.created(made);
    else await coordinatorWrites.make(threadId, scope, linked); // A window on an older Inbox.
    open();
    return true;
  } catch (cause) {
    open();
    toast(errorToast(cause, 'That did not work; try again.'), 7000);
    return false;
  }
}
