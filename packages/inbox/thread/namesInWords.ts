/**
 * The agents the words being written name with `@`, the same in a reply (components/Thread.tsx) and in a New message
 * (compose/useComposeTags.ts): each by the name it has in the words, though its session is called something else by now.
 * What a draft keeps of them, how a reopened one gives them back to the field, and how a Send names them. Who gets the
 * message is each one's own: a reply has a thread with an owner, a New message has To.
 */
import type { InboxReplyDraftTag } from '@plannotator/core/inbox-types';
import type { FieldTags } from '@plannotator/ui/components/inbox-thread/reply';
import { useMemo, useState } from 'react';

/** Session to name. */
export type NamesInWords = ReadonlyMap<string, string>;
export const NO_NAMES: NamesInWords = new Map();

/** The agents the field says the words name now (`FieldTags.onChange`), and their ids alone. */
export function useNamesInWords(): { names: NamesInWords; ids: readonly string[]; setNames: (names: NamesInWords) => void } {
  const [names, setNames] = useState(NO_NAMES);
  return { names, ids: useMemo(() => [...names.keys()], [names]), setNames };
}

/** As a draft keeps them (`InboxUnsentWords.tags`). */
export const draftTagsOf = (names: NamesInWords): InboxReplyDraftTag[] => [...names].map(([session, label]) => ({ session, label }));

/**
 * Of a draft's `tags`, those that have a place of their own in `words` beside the agents `names` has there. One
 * `@label` names one agent: the longest name that starts there, and of two that read alike one `names` has.
 */
export function placedTags(words: string, tags: readonly InboxReplyDraftTag[], names: NamesInWords): InboxReplyDraftTag[] {
  const taken = new Set<number>();
  const placed = [...draftTagsOf(names), ...tags]
    .sort((a, b) => b.label.length - a.label.length)
    .filter(({ label }) => {
      let at = words.indexOf(`@${label}`);
      while (taken.has(at)) at = words.indexOf(`@${label}`, at + 1);
      return at !== -1 && !!taken.add(at);
    });
  return tags.filter((tag) => placed.includes(tag));
}

/** A kept draft's tags as the field takes them back. The same object while the draft names the same ones. */
export function useDraftTagsBack(tags: readonly InboxReplyDraftTag[] | undefined): Required<Pick<FieldTags, 'restore' | 'restoreLabels'>> | undefined {
  const key = JSON.stringify(tags?.map(({ session, label }) => [session, label]) ?? []);
  return useMemo(() => {
    const labels = new Map(JSON.parse(key) as [string, string][]);
    return labels.size > 0 ? { restore: [...labels.keys()], restoreLabels: labels } : undefined;
  }, [key]);
}

/** A tag as a Send names it: sent words are painted, and a message taken back is read, by the name in the words. */
export const asInWords = <T extends { session: string }>(tag: T, names: NamesInWords): T => (names.has(tag.session) ? { ...tag, label: names.get(tag.session)! } : tag);
