/**
 * The thread name New message suggests from its words and files (`suggestThreadName`), without the threads and agents
 * the words name (`topicWords`): worked out a moment after typing stops, and at once for a Send (`suggestNow`). The
 * same name again changes nothing on screen.
 */
import { useEffect, useRef, useState } from 'react';
import type { InboxUnsentWords } from '@plannotator/core/inbox-types';
import { suggestThreadName, topicWords } from './model';

export function useSuggestedName(wordsOf: (text: string) => string, body: string, files: readonly { name: string }[], opened: Pick<InboxUnsentWords, 'mentions' | 'tags'>) {
  const names = files.map((file) => file.name).join('\n');
  /** What the words name now: the dialog keeps it current, since To's agents are read after this. */
  const picks = useRef(opened);
  const suggestNow = () => suggestThreadName(wordsOf(topicWords(body, picks.current.mentions, picks.current.tags)), names ? names.split('\n') : []);
  const [suggested, setSuggested] = useState(suggestNow);
  useEffect(() => {
    const timer = setTimeout(() => setSuggested(suggestNow()), 250);
    return () => clearTimeout(timer);
  }, [body, names]);
  return { suggested, suggestNow, picks };
}
