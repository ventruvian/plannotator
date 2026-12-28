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
import { useEffect, useMemo, useRef, useState } from 'react';
import type { DraftView } from '../api';
import type { InboxToastModel } from '../components/Toast';
import type { ComposeRequest } from './dialogProps';

/** What a dialog says as it closes with its Send on its way. */
export interface ComposeSending {
  /** The draft that holds its words (null: nothing was written, a New coordinator sent empty). */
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
/** Long enough to read and reach Reopen, as a held Send's Cancel (heldLaunch.ts). */
const REFUSED_TOAST_MS = 12_000;

export function sendingToast({ agent, projectName, launched }: ComposeSending): Toast {
  const lead = `${launched ? 'Starting' : 'Sending to'} ${agent}…`;
  return { icon: 'clock', lead, detail: `in ${projectName}`, speech: `${lead.slice(0, -1)} in ${projectName}…` };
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
    refuse: (key: number, refused: string) => {
      const { open, gone } = now.current;
      set({ open, gone: gone.map((one) => (one.key === key ? { ...one, refused } : one)) });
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

/**
 * The window has one toast, and an open New message covers it. So a refusal waits for the dialog open now to close, and
 * one whose toast another took the place of (the next Send's) is said again once that one leaves, until it had its time
 * or was closed. The "on its way" toast gives way to anything and is not said again.
 */
export function useAwayToasts(input: {
  gone: readonly AwayCompose[];
  /** A New message is open. */
  composing: boolean;
  toast: InboxToastModel | null;
  show: (toast: Toast, ms: number) => void;
  dismiss: () => void;
  onReopen: (key: number) => void;
}) {
  const { gone, composing, toast } = input;
  /** The one of ours on screen, known by its words, and the Sends each kind was said for. */
  const up = useRef<{ key: number; lead: string; refusal: boolean } | null>(null);
  const said = useRef({ going: new Set<number>(), refused: new Set<number>() });
  const latest = useRef(input);
  latest.current = input;
  const put = (one: AwayCompose, model: Toast, ms: number) => {
    up.current = { key: one.key, lead: model.lead, refusal: one.refused !== null };
    latest.current.show(model, ms);
  };

  useEffect(() => {
    for (const set of Object.values(said.current)) for (const key of set) if (!gone.some((one) => one.key === key)) set.delete(key);
    const mine = up.current;
    if (mine && toast?.lead !== mine.lead) {
      up.current = null;
      // Left by itself or closed, in sight: it had its turn. Replaced, or left under an open dialog: it comes again.
      if (!toast && mine.refusal && !composing) said.current.refused.add(mine.key);
    }
    const onItsWay = up.current && !up.current.refusal ? up.current : null;
    const next = composing ? undefined : gone.find((one) => one.refused !== null && !said.current.refused.has(one.key));
    // Nothing, or only an "on its way", is on screen: said now. Another toast (an Undo) has its time first.
    if (next && (!toast || onItsWay)) {
      put(next, { icon: 'warn', lead: refusedWords(next.refused!), wrap: true, action: { label: 'Reopen', onPress: () => latest.current.onReopen(next.key) } }, REFUSED_TOAST_MS);
    } else if (onItsWay && !gone.some((one) => one.key === onItsWay.key && one.refused === null)) {
      // Answered with no toast of its own (a new coordinator's chat opened, or a refusal that waits): it is not on its way.
      up.current = null;
      latest.current.dismiss();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone, composing, toast]);

  // On its way, said unless the answer beat it.
  const going = gone.findLast((one) => one.refused === null && !one.sending.later && !said.current.going.has(one.key));
  useEffect(() => {
    if (!going) return;
    const timer = setTimeout(() => {
      for (const one of latest.current.gone) if (one.refused === null) said.current.going.add(one.key);
      if (!(up.current?.refusal && latest.current.toast)) put(going, sendingToast(going.sending), SENDING_TOAST_MS);
    }, SENDING_TOAST_AFTER_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [going?.key]);
}
