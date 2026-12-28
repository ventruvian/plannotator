/**
 * The threads New message's words mention, kept under the draft's id as a reply's are under its thread's
 * (threadMentions.ts): a reopened draft brings its own, they move with the words, every save carries them, and a Send
 * writes them into the words the agent reads. A New message answers no thread, so who reads the words comes from To.
 */
import { useCallback, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import type { InboxDraft, InboxReplyMention } from '@plannotator/core/inbox-types';
import { mentionsKey } from './model';
import { clearReplyMentions, mentionsFor, noteDraftMentions, replyMentionsVersion, replyWordsWithMentions, subscribeReplyMentions, type MentionReader } from '../threadMentions';

export interface ComposeMentions {
  /** Where the field and the row menu find this message's mentions: its draft's id. */
  id: string;
  /** The mentions standing in the words now, as a draft keeps them. */
  standing: readonly InboxReplyMention[];
  key: string;
  /** The words the agent reads: each mention its reference, then the list of the threads. */
  words(body: string, reader?: MentionReader): string;
}

export function useComposeMentions(id: string, draft: Pick<InboxDraft, 'body' | 'mentions'> | null, body: string, reader: MentionReader): ComposeMentions {
  // Before paint: a reopened draft's mentions stand from its first frame.
  useLayoutEffect(() => noteDraftMentions(id, draft), [id, draft]);
  // The dialog gone, nothing of it stays here: the draft has its mentions.
  useLayoutEffect(() => () => clearReplyMentions(id, { draft: true }), [id]);
  const version = useSyncExternalStore(subscribeReplyMentions, replyMentionsVersion, replyMentionsVersion);
  // `version`: read again when the store changes.
  const standing = useMemo(() => mentionsFor(id, body), [id, body, version]);
  const { machine } = reader;
  const words = useCallback((text: string, other?: MentionReader) => replyWordsWithMentions(id, text, other ?? { machine }), [id, machine]);
  return { id, standing, key: mentionsKey(standing), words };
}
