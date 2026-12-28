/**
 * `@` in New message, with the same choices as in a reply: it lists the agents running now, and a pick names one in the
 * words. With nobody in To the first pick is To, and leaves it with its name. Any other named agent is asked, added, or
 * sent to in To's place, as the line under the words says (swarm/useSwarmPicks.tsx, which also says who is in To). It
 * needs no Swarm, and a pick never turns the badge on.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { InboxReplyDraftTag } from '@plannotator/core/inbox-types';
import { standingReplyDraftTags } from '@plannotator/core/inbox-reply-draft';
import type { FieldTags } from '@plannotator/ui/components/inbox-thread/reply';
import type { TaggableModel } from '../api';
import { useAgentNames } from '../agents/agentNames';
import { INBOX_FIELD_PARTS, type InboxFieldParts } from '../components/composerFieldParts';
import { whenTime } from '../format';
import { hasMachineMark } from '../inboxUrl';
import { tagOptions, type TagOption } from '../tags';
import { draftTagsOf, NO_NAMES, useDraftTagsBack, useNamesInWords, type NamesInWords } from '../thread/namesInWords';
import { namedTagOptions } from '../thread/useThreadSessions';
import type { ComposeTarget } from './model';
import { agentsPickable, findToSession, type ToMachine } from './toMachines';

/** The agents running now that a tag reaches, in To's order, as `@` offers them. */
export function composeTagOptions(machines: readonly ToMachine[], selfId: string | null): TagOption[] {
  // As in a reply, none of a computer whose older Plannotator takes no tag from another one.
  const ready = machines.filter((m) => agentsPickable(m) && hasMachineMark(m.machine, 'tag-across'));
  const sessions = ready.flatMap((m) =>
    m.groups.flatMap((group) =>
      group.sessions
        // A coordinator's workers are found by typing their name in To, never offered.
        .filter((s) => !s.coordinator_started)
        .map((s) => ({
          session: s.session,
          host: s.host,
          kind: 'live' as const,
          name: null,
          // Its own name: the one the person gave it is never sent to an agent (`namedTagOptions` shows it in the list).
          ...labelOf(s),
          project: group.project,
          started_at: s.started_at,
          last_at: s.last_seen_at,
          busy: s.busy,
          idle_since: s.idle_since,
          taggable: true,
          owner: false,
          wrote_thread: false,
          ...(m.machine ? { machine: m.machine, machine_name: m.name } : {}),
        })),
    ),
  );
  const self = ready.find((m) => m.self);
  // Each row names its computer only once agents of more than one are listed.
  const spans = self && sessions.some((s) => 'machine' in s);
  const model: TaggableModel & { machine?: { id: string; name: string } } = { serverSession: '', owner: null, sessions, ...(spans ? { machine: { id: selfId ?? '', name: self.name } } : {}) };
  return tagOptions(model, null, self?.groups.find((group) => group.current)?.project.id ?? null, whenTime);
}

const labelOf = (s: { label?: string; own_label?: string | null }): { label?: string } => {
  const label = s.own_label === undefined ? s.label : s.own_label;
  return label ? { label } : {};
};

/** What a pick says in New message: there is no thread the agent could own yet. */
export const COMPOSE_FIELD_PARTS: InboxFieldParts = {
  ...INBOX_FIELD_PARTS,
  tags: { ...INBOX_FIELD_PARTS.tags!, pickedWords: (option) => `Tagged ${option.label}. It gets your message.` },
};

/**
 * A linked computer on an older Plannotator takes no other agent in a New message while Swarm is off there; its own
 * words are for an agent (packages/server/inbox-compose.ts of that version). Null: another refusal, or this computer's.
 */
export const olderTakesOneAgent = (refusal: string, computer: string | null): string | null =>
  computer && refusal === 'tags: not taken in a New message.' ? `${computer} runs an older Plannotator: update it to send a new message there to more than one agent. Nothing was sent.` : null;

export function useComposeTags(input: {
  /** `@` offers agents now. Off, it is plain text and a draft's tags wait. */
  on: boolean;
  /** The agents a reopened draft's words name. */
  kept: readonly InboxReplyDraftTag[] | undefined;
  /** The words as the field has them. */
  words: string;
  machines: readonly ToMachine[];
  selfId: string | null;
  /** The running agent the person has in To, under an `instead` too, and whether nobody is there, so a pick is To. */
  to: string | null;
  toOpen: boolean;
  /** Null: nobody. */
  pickTo: (target: ComposeTarget | null) => void;
  /** The other agents that get the message, those in To first, an `instead` left aside (swarm/useSwarmPicks.tsx `beside`). */
  beside: () => readonly ComposeTarget[];
  /** The agent "Send to X instead" has in To's place, and the end of it. */
  instead: string | null;
  endInstead: () => void;
}) {
  const { on, machines, selfId } = input;
  const given = useAgentNames();
  const options = useMemo(() => (on ? namedTagOptions(composeTagOptions(machines, selfId), given) : []), [on, machines, selfId, given]);
  const [kept, setKept] = useState(input.kept ?? NO_TAGS);
  const { names: named, ids, setNames: setNamed } = useNamesInWords();
  // The agent an `@` pick put in an empty To: it leaves To with its name.
  const filled = useRef<string | null>(null);
  // Another one chosen in To by hand: no name put it there.
  useEffect(() => {
    if (filled.current !== input.to) filled.current = null;
  }, [input.to]);
  const [drawn, setDrawn] = useState(0);
  const back = useDraftTagsBack(kept);
  /** The ones of `back` the words named again: named once more after that, one was picked. */
  const returned = useRef(new Set<string>()).current;
  const live = useRef({ ...input, ids, back });
  live.current = { ...input, ids, back };
  const onChange = useCallback((next: readonly string[], now: NamesInWords) => {
    const { ids: had, to, toOpen, pickTo, beside, instead, endInstead, machines, back } = live.current;
    setNamed(now);
    const picked = next.filter((id) => !had.includes(id) && (!back?.restoreLabels.has(id) || returned.has(id)));
    for (const id of next) returned.add(id);
    // As a reply's Hand off, "Send to X instead" is for the one agent named: its name gone or another picked, it ends.
    const stands = instead !== null && next.includes(instead) && next.every((id) => had.includes(id));
    if (instead !== null && !stands) endInstead();
    const ours = to !== null && to === filled.current;
    if (ours ? next.includes(to) : !toOpen) return;
    // To's own left with its name: the next one that gets the message takes its place, not one whose name went too.
    if (ours) {
      const found = (stands ? findToSession(machines, instead)?.target : beside().find((t) => next.includes(t.session) || !had.includes(t.session))) ?? null;
      filled.current = found && next.includes(found.session) ? found.session : null;
      return pickTo(found);
    }
    // Into an empty To only an agent picked now: a reopened draft whose agent ended leaves To for the person to fill.
    const found = picked.flatMap((id) => findToSession(machines, id) ?? [])[0]?.target;
    filled.current = found?.session ?? null;
    if (found) pickTo(found);
  }, []);
  const field = useMemo<FieldTags | undefined>(() => (on ? { options, onChange, ...back } : undefined), [on, options, onChange, back]);
  /** The draft's own the field never had: their agent ended, or its computer has not answered. After that the field says. */
  const waiting = JSON.stringify(standingReplyDraftTags(input.words, kept.filter((tag) => !returned.has(tag.session))));
  const names = useMemo<NamesInWords>(() => (waiting === '[]' ? named : new Map([...named, ...(JSON.parse(waiting) as InboxReplyDraftTag[]).map(({ session, label }) => [session, label] as const)])), [named, waiting]);
  /** The tags a draft of `body` keeps: those standing in the words, less the ones that get nothing (`plain`). */
  const save = (body: string, plain: ReadonlySet<string>): InboxReplyDraftTag[] =>
    standingReplyDraftTags(body, draftTagsOf(names).filter((tag) => !plain.has(tag.session)));
  /** Another window's draft taken over: its agents, in a field drawn anew (`key`). */
  const adopt = (tags: readonly InboxReplyDraftTag[] | undefined) => {
    setDrawn((n) => n + 1);
    setNamed(NO_NAMES);
    setKept(tags ?? NO_TAGS);
    returned.clear();
    // To is that draft's own: no name put its agent there.
    filled.current = null;
  };
  return { field, key: drawn, names: on ? names : NO_NAMES, save, adopt };
}

const NO_TAGS: readonly InboxReplyDraftTag[] = [];
