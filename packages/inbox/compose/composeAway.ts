/**
 * New message closes as Send is pressed (docs/agent-guides/inbox-compose.md, "Send closes the dialog"): checking that
 * an agent can start takes seconds, and a modal dialog would block the whole window meanwhile. The dialog is not thrown
 * away: it stays mounted and draws nothing (`ComposeDialogProps.away`) until the Inbox answers. Sent, it goes. Refused,
 * a toast says why with Reopen, which draws that same dialog again: the words, files, To, name, extra agents and time
 * as they were, on the step the refusal asks for (Trust and start's details, "Send to that thread"). Its words are on
 * the Inbox as a draft before it closes, so a reload or a toast nobody saw loses nothing.
 *
 * Each dialog has its own key, so a New message opened meanwhile is another one, with its own state. This is the
 * window's side; the dialog's is composeLeaves.ts.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DraftView } from '../api';
import { isProblem, type WindowToast } from '../app/useWindowToast';
import type { InboxToastModel, ToastShown } from '../components/Toast';
import type { ComposeRequest } from './dialogProps';

/** What a dialog says as it closes with its Send on its way. */
export interface ComposeSending {
  /** The draft that holds its words (null: the Inbox holds none). */
  draft: Pick<DraftView, 'id' | 'updated_at'> | null;
  /** Who it goes to, as the toast names it ("Claude Code"), and where. */
  agent: string;
  projectName: string;
  /** To is a new session: the agent is being started. */
  launched: boolean;
  /** Send later: it waits for its time, so nothing is on its way to say. */
  later: boolean;
}

export interface AwayCompose {
  key: number;
  request: ComposeRequest;
  sending: ComposeSending;
  /** What opened the dialog: focus goes back to it once a reopened one closes. */
  opener: HTMLElement | null;
  /** Why the Send did not go (null: still on its way). */
  refused: string | null;
}

type Toast = Omit<InboxToastModel, 'id'>;

/** A quick answer (a running agent takes a message in a moment) is said once, by its own toast. */
export const SENDING_TOAST_AFTER_MS = 300;
/** Until the answer replaces it: longer than any start's checks take. */
const SENDING_TOAST_MS = 120_000;

export function sendingToast({ agent, projectName, launched }: ComposeSending): Toast {
  const lead = `${launched ? 'Starting' : 'Sending to'} ${agent}…`;
  return { icon: 'clock', lead, name: `in ${projectName}`, speech: `${lead.slice(0, -1)} in ${projectName}…` };
}

/** The dialog's own words for the refusal; away from it, one that does not say so starts with what happened. */
export const refusedWords = (reason: string): string => (/\b(not|nothing) (was )?sent\b/i.test(reason) ? reason : `Not sent. ${reason}`);

/** The dialogs closed with their Send, and the key of the one that is open (or opens next). */
export function useComposeAway() {
  const [state, setState] = useState<{ open: number; gone: readonly AwayCompose[] }>({ open: 0, gone: [] });
  // An answer comes back to the render its Send was pressed in: it reads this.
  const now = useRef(state);
  const last = useRef(0);
  const set = (next: typeof state) => {
    now.current = next;
    setState(next);
  };
  return {
    open: state.open,
    gone: state.gone,
    /** Still closed, as it was: neither answered nor opened again. */
    isOut: (one: AwayCompose): boolean => now.current.gone.includes(one),
    /** The open dialog closed with its Send on its way. */
    leave: (request: ComposeRequest, sending: ComposeSending, opener: HTMLElement | null) => {
      const { open, gone } = now.current;
      last.current += 1;
      set({ open: last.current, gone: [...gone, { key: open, request, sending, opener, refused: null }] });
    },
    /** Its Send went, or its draft was deleted: the dialog goes for good. Null: it never closed (or is open again). */
    take: (which: (one: AwayCompose) => boolean): AwayCompose | null => {
      const { open, gone } = now.current;
      const one = gone.find(which) ?? null;
      if (one) set({ open, gone: gone.filter((other) => other !== one) });
      return one;
    },
    /** `saved`: its draft as the dialog last saved it (words added after Send are kept once more). */
    refuse: (key: number, refused: string, saved?: string | null) => {
      const { open, gone } = now.current;
      const kept = ({ draft, ...sending }: ComposeSending) => ({ ...sending, draft: draft && { ...draft, updated_at: saved ?? draft.updated_at } });
      set({ open, gone: gone.map((one) => (one.key === key ? { ...one, refused, sending: kept(one.sending) } : one)) });
    },
    /** Drawn again: it is the open dialog now. */
    reopen: (key: number): AwayCompose | null => {
      const one = now.current.gone.find((other) => other.key === key) ?? null;
      if (one) set({ open: key, gone: now.current.gone.filter((other) => other !== one) });
      return one;
    },
    /** The refused Send's dialog that wrote this draft: it holds more than the draft does. One whose draft changed since goes. */
    keptFor: (draft: DraftView): AwayCompose | null => {
      const { open, gone } = now.current;
      const one = gone.find((other) => other.refused !== null && other.sending.draft?.id === draft.id) ?? null;
      if (!one || one.sending.draft!.updated_at === draft.updated_at) return one;
      set({ open, gone: gone.filter((other) => other !== one) });
      return null;
    },
  };
}

/** The drafts without those of Sends on their way: a message that is going is not one to finish. */
export function useDraftsNotSending(drafts: DraftView[] | null, gone: readonly AwayCompose[]): DraftView[] | null {
  return useMemo(() => {
    const going = new Set(gone.flatMap((one) => (one.refused === null && one.sending.draft ? [one.sending.draft.id] : [])));
    return drafts && going.size > 0 ? drafts.filter((draft) => !going.has(draft.id)) : drafts;
  }, [drafts, gone]);
}

const isRefusal = (toast: Toast) => toast.stays === true && isProblem(toast);

/**
 * What the window says of the Sends whose dialog closed: "Sending to …" while one is on its way, and a refusal with
 * Reopen, once, until it is closed or no longer true. The answers are App.tsx's (composeSentToasts.ts); who is on
 * screen, and what comes back, is the window's toast's own rule (app/useWindowToast.ts).
 */
export function useAwayToasts({ away, composing, tour, toasts, onReopen }: {
  away: ReturnType<typeof useComposeAway>;
  /** New message is open: a refusal waits, as its Reopen would take that one's place. */
  composing: boolean;
  /** The tour is on: every notice of a Send waits, as its button acts on the Inbox underneath. */
  tour: boolean;
  toasts: Pick<WindowToast, 'show' | 'dismiss' | 'get' | 'putAside'>;
  onReopen: (key: number) => void;
}): void {
  const { gone } = away;
  /** The refusals said, by their toast's id. */
  const said = useRef(new Map<AwayCompose, ToastShown>()).current;
  const spoken = useRef(new WeakSet<AwayCompose>()).current;

  useLayoutEffect(() => {
    toasts.putAside(tour ? (toast) => toast.stays === true : composing ? isRefusal : null);
  }, [toasts, tour, composing]);

  useLayoutEffect(() => {
    for (const [one, id] of [...said]) {
      if (gone.includes(one)) continue;
      said.delete(one);
      if (id) toasts.dismiss(id);
    }
    for (const one of gone) {
      if (one.refused === null || said.has(one)) continue;
      said.set(one, toasts.show({ icon: 'warn', lead: refusedWords(one.refused), wrap: true, stays: true, action: { label: 'Reopen', onPress: () => onReopen(one.key) } }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone]);

  const newest = gone.findLast((one) => one.refused === null && !one.sending.later);
  useEffect(() => {
    if (!newest || spoken.has(newest)) return;
    let id: ToastShown;
    const timer = setTimeout(() => {
      // Answered since, and not drawn yet: the answer's toast is up. A refusal of another one says more than this.
      const up = toasts.get()?.toast;
      if (!away.isOut(newest) || (up && isRefusal(up))) return;
      spoken.add(newest);
      id = toasts.show(sendingToast(newest.sending), SENDING_TOAST_MS);
    }, SENDING_TOAST_AFTER_MS);
    return () => {
      clearTimeout(timer);
      if (id) toasts.dismiss(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newest]);
}
