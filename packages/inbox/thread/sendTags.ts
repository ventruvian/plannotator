import { standingReplyDraftTags } from '@plannotator/core/inbox-reply-draft';
import type { InboxAnnotationRecord, InboxMessageWire, InboxRecipientTag, InboxReplyDraftTag } from '@plannotator/core/inbox-types';
import { useMemo, useRef } from 'react';
import type { TagMode } from '../api';
import { recipientTag, sendTagsByTarget, type TagOption } from '../tags';
import { commentTags } from './helpers';

interface SendPart {
  key: string;
  target: { message: InboxMessageWire };
  own: readonly InboxAnnotationRecord[];
  wordsTo?: { session: string } | null;
}

/** `typed`: the picks that stand in the open box's words, and `names` the name each has there; `draft`: the tags a closed box's draft keeps, with its words; `seen`: `useSeenTags`. */
interface PickedInWords {
  typed: readonly string[];
  names: ReadonlyMap<string, string>;
  draft: unknown;
  words: string;
  seen: ReadonlyMap<string, TagOption>;
}

/** Every agent the `@` list held while the pane is open, as last seen: one picked keeps its name when it leaves the list. */
export function useSeenTags(options: readonly TagOption[]): ReadonlyMap<string, TagOption> {
  const seen = useRef(new Map<string, TagOption>());
  for (const option of options) seen.current.set(option.id, option);
  return seen.current;
}

/**
 * A kept draft's tags as the field takes them back (`FieldTags`): each session by the name the draft's words have for it,
 * though the session is called something else by now. The same while the draft names the same ones.
 */
export function useDraftTagsBack(tags: readonly InboxReplyDraftTag[] | undefined): { restore: readonly string[]; restoreLabels: ReadonlyMap<string, string> } | undefined {
  const key = JSON.stringify(tags?.map(({ session, label }) => [session, label]) ?? []);
  return useMemo(() => {
    const labels = new Map(JSON.parse(key) as [string, string][]);
    return labels.size > 0 ? { restore: [...labels.keys()], restoreLabels: labels } : undefined;
  }, [key]);
}

/** Whom each reply of a Send tags, and `ownTag`, the last one's own agent when it was picked too. */
export function replySendTags(
  parts: readonly SendPart[],
  tags: readonly string[],
  picked: PickedInWords,
  options: readonly TagOption[] | null,
  mode: TagMode,
  added: Parameters<typeof sendTagsByTarget>[5],
): { sendTags: ReturnType<typeof sendTagsByTarget>; ownTag: { recipient_tag?: InboxRecipientTag } } {
  const targets = parts.map(({ key, target: { message }, wordsTo }) => ({ id: key, owner: wordsTo ? wordsTo.session : message.author.kind === 'agent' ? (message.author.session ?? null) : null }));
  const inComments = new Map(parts.map((p) => [p.key, p.own.flatMap((r) => commentTags(r))]));
  const drafted = options ? standingReplyDraftTags(picked.words, picked.draft) : [];
  const kept = drafted.find((tag) => tag.session === targets.at(-1)?.owner);
  const known = options && [...options, ...picked.seen.values()];
  const sendTags = sendTagsByTarget(targets, tags, inComments, known, mode, added);
  // The sent words are painted, and a draft taken back is read, by the name in the words: never the session's since.
  const inWords = <T extends { session: string }>(tag: T): T => (picked.typed.includes(tag.session) && picked.names.has(tag.session) ? { ...tag, label: picked.names.get(tag.session)! } : tag);
  for (const [target, list] of sendTags) sendTags.set(target, list.map((tag) => inWords({ ...drafted.find(({ session }) => session === tag.session), ...tag })));
  const own = recipientTag(targets, picked.typed, inComments, known);
  return {
    sendTags,
    ownTag: kept ? { recipient_tag: { host: null, ...kept } } : own.recipient_tag ? { recipient_tag: inWords(own.recipient_tag) } : own,
  };
}
