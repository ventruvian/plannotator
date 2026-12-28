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
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { DraftView } from '../api';
import type { InboxToastModel } from '../components/Toast';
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

/** The only way back from what it says: an Undo, a held Send's Cancel. */
const holdsPlace = (toast: InboxToastModel | null): boolean => !!toast && !toast.hidden && !!(toast.onUndo || toast.wayBack);

/**
 * Who has the window's one toast, among the Sends whose dialog closed: one look (the layout effect) at what is out now,
 * taken again whenever that changes. Nothing else here shows a toast. In this order:
 *
 * 1. Covered (`covered`), nothing is said: its button could not be pressed, and its time would run out unseen.
 * 2. A way back (`holdsPlace`) keeps its place. A held Send's, covered or replaced all the same, waits for its time again.
 * 3. An answer. One that had to wait also waits for any other toast to go.
 * 4. A refusal, with no time limit, once no other toast is up: only Reopen or its × end it (the message was not sent,
 *    and nothing else says so). Replaced, it is still out, so it comes back.
 * 5. "On its way", once per Send, over any toast but these.
 * 6. A toast whose Send moved on since (answered, opened again, its draft deleted) goes.
 *
 * A toast names what it speaks for (`about`). A Send's entry in `gone` is another object once it is refused, so a toast
 * from before is never taken for one that still holds.
 */
export function useAwayToasts({ gone, covered, toast, show, dismiss, onReopen }: {
  gone: readonly AwayCompose[];
  /** Something is over the window and its toast: New message, Search, decision mode, the tour. */
  covered: boolean;
  toast: InboxToastModel | null;
  /** `Infinity`: until it is closed. */
  show: (toast: Toast, ms: number) => void;
  dismiss: () => void;
  onReopen: (key: number) => void;
}) {
  const [looked, look] = useReducer((n: number) => n + 1, 0);
  const answers = useRef<{ toast: Toast; ms: number; waited: boolean }[]>([]);
  /** The answer on screen that is a way back. */
  const held = useRef<(typeof answers.current)[number] | null>(null);
  /** Sends out long enough to say so, and the entries said (on its way) or closed by the person (a refusal). */
  const due = useRef(new WeakSet<AwayCompose>());
  const done = useRef(new WeakSet<object>());

  useLayoutEffect(() => {
    const cancel = held.current;
    if (cancel && (covered || toast?.about !== cancel)) {
      held.current = null;
      if (toast) answers.current.unshift(cancel);
      if (toast?.about === cancel) return void dismiss();
    }
    const mine = gone.find((one) => one === toast?.about);
    const movedOn = !!toast?.about && !mine && !held.current;
    const free = !toast || !!mine || movedOn;
    const quiet = covered || holdsPlace(toast);

    const answer = quiet ? undefined : answers.current.find((one) => free || !one.waited);
    for (const one of answers.current) one.waited = true;
    if (answer) {
      answers.current = answers.current.filter((one) => one !== answer);
      if (answer.toast.wayBack) held.current = answer;
      return void show(answer.toast.wayBack ? { ...answer.toast, about: answer } : answer.toast, answer.ms);
    }
    if (mine && mine.refused !== null) return;
    const refusal = gone.find((one) => one.refused !== null && !done.current.has(one));
    if (refusal && free && !quiet) {
      return void show({ icon: 'warn', lead: refusedWords(refusal.refused!), wrap: true, action: { label: 'Reopen', onPress: () => onReopen(refusal.key) }, about: refusal }, Infinity);
    }
    const going = gone.findLast((one) => one.refused === null && due.current.has(one) && !done.current.has(one));
    if (going && !refusal && !quiet) {
      for (const one of gone) if (due.current.has(one)) done.current.add(one);
      return void show({ ...sendingToast(going.sending), about: going }, SENDING_TOAST_MS);
    }
    if (movedOn) dismiss();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gone, covered, toast, looked]);

  const newest = gone.findLast((one) => one.refused === null && !one.sending.later);
  useEffect(() => {
    if (!newest) return;
    const timer = setTimeout(() => {
      due.current.add(newest);
      look();
    }, SENDING_TOAST_AFTER_MS);
    return () => clearTimeout(timer);
  }, [newest]);

  return {
    /** What a closed dialog's Send came to. */
    answered: (model: Toast, ms: number) => {
      answers.current.push({ toast: model, ms, waited: false });
      look();
    },
    /** The person closed the toast on screen (its ×, a swipe): a refusal's is not said again. */
    closed: () => {
      if (toast?.about) done.current.add(toast.about);
    },
  };
}
