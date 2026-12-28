/**
 * The window's one toast, kept outside React: showing one draws ToastHost.tsx alone, never the window around it.
 *
 * What is up, how long it has left, what waits under it and whether its Undo is running all live here, in one stack
 * with the toast on screen on top:
 * - An Undo, or a problem not up long enough to be read, comes back after news that took its place. Something new the
 *   person did (a toast with its own Undo or button) ends both: they have gone on. An answer that comes `late` is news,
 *   whatever its button; and what `stays` comes back after anything, until its time is up or its own id is dismissed.
 *   Put aside (the tour; New message open, for a refusal), it is off the screen and its clock stands still.
 * - A problem with no Undo stays until it is closed.
 * - The clock stops while anything holds it: a pointer or focus on the toast, a swipe, a hidden tab. A toast's `until`
 *   is the server's clock: nothing stops it, and past it the toast is gone wherever it is.
 * - An Undo runs once. Its handler returns a promise that ends with what `show` answered for the problem it raised, when
 *   it did not go: that problem, and no other, then offers Try again.
 * - A toast never drawn (`hidden`) is kept beside the stack: `Z` reaches its Undo while nothing drawn has one.
 */
import { useSyncExternalStore } from 'react';
import type { InboxToastModel, ToastShown } from '../components/Toast';

export type ToastWords = Omit<InboxToastModel, 'id'>;
export interface ToastView {
  readonly toast: InboxToastModel;
  /** Its Undo (or Try again) is on its way: its buttons take no second press. */
  readonly busy: boolean;
}

/** The server tells an agent what an Undo takes back a little after this. */
const TOAST_MS = 7_000;
/** After a hold, or back from under another toast: never gone the moment it is let go. */
const LEAST_MS = 1_500;
/** Up this long, a problem has been read. */
const READ_MS = 2_500;
/** Back in the place of another, what `stays` takes no press this long: a double click was for the one before. */
const BACK_MS = 400;
/** An Undo on its way keeps its toast this long at most; its end is told either way. */
const BUSY_MS = 30_000;

interface Entry {
  toast: InboxToastModel;
  left: number;
  seen: number;
  busy: boolean;
  /** What `stays`, not on screen yet: the live region says it then. */
  unsaid?: boolean;
  /** When it came back in the place of another. */
  back?: number;
}

export function isProblem(toast: ToastWords): boolean {
  return toast.icon === 'warn' && !toast.onUndo && !toast.onReply;
}

export function createWindowToast(announce: (toast: ToastWords) => void) {
  let stack: Entry[] = [];
  let quiet: Entry | null = null;
  let quietTimer: ReturnType<typeof setTimeout> | undefined;
  let view: ToastView | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let since: number | null = null;
  let ids = 0;
  const holds = new Set<string>();
  const heard = new Set<() => void>();
  let aside: ((toast: InboxToastModel) => boolean) | null = null;
  const top = () => stack.findLast(({ toast }) => !aside?.(toast));
  const live = ({ toast, busy }: Entry) => busy || toast.until === undefined || Date.now() < toast.until;

  const stop = () => {
    clearTimeout(timer);
    const entry = top();
    if (since !== null && entry) {
      const spent = Date.now() - since;
      entry.seen += spent;
      entry.left = Math.max(0, entry.left - spent);
    }
    since = null;
  };
  const start = () => {
    const entry = top();
    if (!entry || holds.size > 0) return;
    since = Date.now();
    if (entry.left !== Infinity) timer = setTimeout(() => drop(entry), entry.left);
  };
  const changed = () => {
    const entry = top();
    if (entry?.toast !== view?.toast || entry?.busy !== view?.busy) view = entry ? { toast: entry.toast, busy: entry.busy } : null;
    for (const hear of heard) hear();
  };
  const set = (asked: Entry[]) => {
    stop();
    const next = asked.filter(live);
    const gone = stack.filter((entry) => !entry.busy && !next.some(({ toast }) => toast.id === entry.toast.id));
    const old = stack;
    stack = next;
    const entry = top();
    if (entry && entry.toast !== view?.toast) {
      entry.left = Math.max(entry.left, LEAST_MS);
      if (view && old.includes(entry)) entry.back = Date.now();
      if (entry.unsaid) announce(entry.toast);
      entry.unsaid = false;
    }
    start();
    changed();
    for (const { toast } of gone) toast.onGone?.();
  };
  const drop = (entry: Entry) => {
    if (stack.includes(entry)) set(stack.filter((other) => other !== entry));
  };

  const justBack = ({ back = -Infinity }: Entry) => Date.now() - back < BACK_MS;

  const keepQuiet = (next: Entry | null) => {
    const gone = quiet;
    clearTimeout(quietTimer);
    quiet = next;
    if (next) quietTimer = setTimeout(() => keepQuiet(null), Math.min(next.left, (next.toast.until ?? Infinity) - Date.now()));
    if (gone && !gone.busy) gone.toast.onGone?.();
  };

  /** Answers the toast's id, or nothing for one it did not keep: a hidden one while the toast on screen has an Undo of its own. */
  const show = (words: ToastWords, ms = TOAST_MS): ToastShown => {
    const now = top();
    if (words.hidden && now?.toast.onUndo) return announce({ ...words, onUndo: undefined });
    if (!words.stays) announce(words);
    stop();
    const problem = isProblem(words);
    const wentOn = !problem && !words.late && !!(words.onUndo || words.action);
    const entry: Entry = { toast: { ...words, id: ++ids }, left: problem ? Infinity : ms, seen: 0, busy: false, unsaid: words.stays };
    if (words.stays && words.action) entry.toast.action = { ...words.action, onPress: () => void (justBack(entry) || words.action!.onPress()) };
    if (wentOn) keepQuiet(words.hidden ? entry : null);
    if (words.hidden) {
      set(stack.filter((other) => other === now || other.toast.stays));
      return entry.toast.id;
    }
    const waits = ({ toast, seen, busy }: Entry) =>
      !busy && (toast.stays || (!wentOn && (toast.onUndo ? true : isProblem(toast) && seen < READ_MS && !(toast.lead === words.lead && toast.detail === words.detail))));
    // A refusal has no end: what has one, and would come back after it, goes first.
    const first = words.stays && problem ? stack.filter((other) => waits(other) && other.left !== Infinity) : [];
    set([...stack.filter((other) => waits(other) && !first.includes(other)), entry, ...first]);
    if (words.until !== undefined) setTimeout(() => set(stack), words.until - Date.now());
    return entry.toast.id;
  };

  const run = (entry: Entry, go: () => unknown): void => {
    if (entry.busy) return;
    const end = (went: unknown) => {
      drop(entry);
      const why = stack.find(({ toast }) => toast.id === went);
      if (!why || !isProblem(why.toast) || why.toast.action || why.toast.final) return;
      const again: Entry = { ...why, toast: { ...why.toast, action: { label: 'Try again', onPress: () => run(again, go) } } };
      set(stack.map((other) => (other === why ? again : other)));
    };
    stop();
    entry.busy = true;
    entry.left = BUSY_MS;
    start();
    changed();
    let going: unknown;
    try {
      going = go();
    } catch (cause) {
      drop(entry);
      throw cause;
    }
    if (going instanceof Promise) void going.then(end, (cause) => (drop(entry), Promise.reject(cause)));
    else end(going);
  };

  /** Takes away every toast `which` names, on screen, waiting under another or never drawn. */
  const dismissWhere = (which: (toast: InboxToastModel) => boolean) => {
    if (quiet && which(quiet.toast)) keepQuiet(null);
    if (stack.some(({ toast }) => which(toast))) set(stack.filter(({ toast }) => !which(toast)));
  };
  /** Whose Undo `Z` runs: the one on screen's, else the one never drawn. */
  const undoable = () => [top(), quiet].find((entry) => entry?.toast.onUndo && live(entry));

  return {
    show,
    /** That toast goes, wherever it is; with no id the one on screen, never one that `stays`. What waited under it comes back. */
    dismiss: (id: number | undefined = top()?.toast.stays ? undefined : top()?.toast.id) => dismissWhere((toast) => toast.id === id),
    dismissWhere,
    /** Its ×, or a swipe. */
    close: (id: number) => {
      const entry = stack.find(({ toast }) => toast.id === id);
      if (entry && !justBack(entry)) drop(entry);
    },
    /** What `which` names is off the screen until this is called again (null: nothing is). */
    putAside: (which: typeof aside) => {
      stop();
      aside = which;
      set(stack);
    },
    /** Everything goes, what waits too (the tour starts over the window), but what `stays`. */
    clear: () => {
      keepQuiet(null);
      set(stack.filter(({ toast }) => toast.stays));
    },
    canUndo: () => undoable() !== undefined,
    /** An Undo, by its toast's button (`id`) or by `Z`. */
    undo: (id?: number) => {
      const entry = id === undefined ? undoable() : stack.find(({ toast }) => toast.id === id);
      if (!entry?.toast.onUndo) return;
      if (!live(entry)) return set(stack);
      run(entry, entry.toast.onUndo);
      if (entry === quiet) keepQuiet(null);
    },
    hold: (why: string, on: boolean) => {
      if (holds.has(why) === on) return;
      stop();
      if (on) holds.add(why);
      else holds.delete(why);
      const entry = top();
      if (!on && entry) entry.left = Math.max(entry.left, LEAST_MS);
      start();
      if (!on && !stack.every(live)) set(stack);
    },
    get: () => view,
    subscribe: (hear: () => void) => {
      heard.add(hear);
      return () => void heard.delete(hear);
    },
  };
}

export type WindowToast = ReturnType<typeof createWindowToast>;

/** Whether a toast is up, for what waits for a calm moment; a window with nothing waiting (`asked` false) is not drawn again for one. */
export function useToastUp(toasts: WindowToast, asked: boolean): boolean {
  return useSyncExternalStore(toasts.subscribe, () => asked && toasts.get() !== null, () => false);
}
