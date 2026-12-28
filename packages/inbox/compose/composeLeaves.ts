/** New message's own side of closing as its Send goes (composeAway.ts says why, and holds the dialog meanwhile). */
import { useEffect, useRef } from 'react';
import type { ComposeSending } from './composeAway';
import { putBackComposeLater, takeComposeLater } from './composeLater';
import type { ComposeDialogProps } from './dialogProps';

/**
 * `said`: what the Send's refusal put in the dialog, for the window's toast. `draft`: whether something was `added`
 * after Send that the draft does not hold; `keep` saves it, and `base` is the draft as it was last saved.
 */
export function useLeavesWithSend(props: Pick<ComposeDialogProps, 'away' | 'onSending' | 'onRefused'>, busy: boolean, said: string | null, draft: { added: boolean; keep: (added: true) => Promise<unknown>; base: () => string | null }) {
  /** Set once it closed: the time its Send was to go at, and that the Send is not answered yet. */
  const left = useRef<{ at: string | null; waits: boolean } | null>(null);
  const away = props.away === true;
  useEffect(() => {
    if (!away || busy || !left.current?.waits) return;
    left.current.waits = false;
    const tell = () => props.onRefused?.(said ?? 'The message was not sent. Send again to retry.', draft.base());
    if (draft.added) void draft.keep(true).then(tell);
    else tell();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [away, busy]);
  return {
    /** Everything is in place and the words are safe: the window closes the dialog. Answers the time picked, which goes with it. */
    leave: (sending: Omit<ComposeSending, 'later'>): string | null => {
      const at = takeComposeLater();
      left.current = { at, waits: true };
      props.onSending?.({ ...sending, later: at !== null });
      return at;
    },
    /** As the dialog is drawn: whether it was closed before, with its time picked again. */
    reopened: (): boolean => {
      // With no time of its own, one picked in another New message meanwhile is not this one's.
      if (left.current) putBackComposeLater(left.current.at);
      return left.current !== null;
    },
  };
}
