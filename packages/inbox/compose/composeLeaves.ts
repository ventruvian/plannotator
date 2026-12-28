/** New message's own side of closing as its Send goes (composeAway.ts says why, and holds the dialog meanwhile). */
import { useEffect, useRef } from 'react';
import { readRoute, type Route } from '../app/route';
import type { ComposeSending } from './composeAway';
import { putBackComposeLater, takeComposeLater } from './composeLater';
import type { ComposeDialogProps } from './dialogProps';

/** `said`: what the Send's refusal put in the dialog, for the window's toast. */
export function useLeavesWithSend(props: Pick<ComposeDialogProps, 'away' | 'onSending' | 'onRefused'>, busy: boolean, said: string | null) {
  /** Set once it closed: the time its Send was to go at, and that the Send is not answered yet. */
  const left = useRef<{ at: string | null; waits: boolean } | null>(null);
  const away = props.away === true;
  useEffect(() => {
    if (!away || busy || !left.current?.waits) return;
    left.current.waits = false;
    props.onRefused?.(said ?? 'The message was not sent. Send again to retry.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [away, busy]);
  return {
    /** Everything is in place and the words are safe: the window closes the dialog. The time picked goes with it. */
    leave: (sending: Omit<ComposeSending, 'later'>): { at: string | null; from: Route } => {
      const at = takeComposeLater();
      left.current = { at, waits: true };
      props.onSending?.({ ...sending, later: at !== null });
      return { at, from: readRoute() };
    },
    /** As the dialog is drawn: whether it was closed before, with its time picked again. */
    reopened: (): boolean => {
      if (left.current?.at) putBackComposeLater(left.current.at);
      return left.current !== null;
    },
  };
}
