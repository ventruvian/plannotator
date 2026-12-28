/**
 * `@` in New message, with the same choices as in a reply: it lists the agents running now, and a pick names one in the
 * words. With nobody in To the first pick is To, until its name is gone or the agent chosen by hand runs again. Any
 * other named agent is asked, added, or sent to in To's place, as the line under the words says
 * (swarm/useSwarmPicks.tsx, which also says who is in To). It needs no Swarm, and a pick never turns the badge on.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { InboxReplyDraftTag } from '@plannotator/core/inbox-types';
import { standingReplyDraftTags } from '@plannotator/core/inbox-reply-draft';
import type { FieldTags } from '@plannotator/ui/components/inbox-thread/reply';
import type { TaggableModel } from '../api';
import { useAgentNames } from '../agents/agentNames';
import { INBOX_FIELD_PARTS, type InboxFieldParts } from '../components/composerFieldParts';
import { whenTime } from '../format';
import { hasMachineMark } from '../inboxUrl';
import { tagOptions, type TagOption } from '../tags';
import { draftTagsOf, NO_NAMES, placedTags, useDraftTagsBack, useNamesInWords, type NamesInWords } from '../thread/namesInWords';
import { namedTagOptions } from '../thread/useThreadSessions';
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
  /** The running agent in To, and whether nobody is there, so a pick is To. */
  to: string | null;
  toOpen: boolean;
  /** The agents an `@` pick put in an empty To, while their names stand: the first that runs is To. */
  filled: readonly string[];
  fill: (sessions: readonly string[]) => void;
  /** To, as chosen by hand. */
  pickTo: (session: string) => void;
  /** The other agents that get the message, those in To first (swarm/useSwarmPicks.tsx `beside`). */
  beside: () => readonly string[];
  /** The agent "Send to X instead" has in To's place, and the end of it. */
  instead: string | null;
  endInstead: () => void;
}) {
  const { on, machines, selfId } = input;
  const given = useAgentNames();
  const options = useMemo(() => (on ? namedTagOptions(composeTagOptions(machines, selfId), given) : []), [on, machines, selfId, given]);
  const { names: named, ids, setNames: setNamed } = useNamesInWords();
  // The draft's own the field does not have yet: their agent ended, or its computer has not answered. One the field
  // takes, or whose name leaves the words, is gone from here for good.
  const [kept, setWaiting] = useState(input.kept ?? NO_TAGS);
  const waiting = placedTags(input.words, kept.filter((tag) => !named.has(tag.session)), named);
  if (waiting.length < kept.length) setWaiting(waiting);
  const [drawn, setDrawn] = useState(0);
  const back = useDraftTagsBack(waiting);
  const live = useRef({ ...input, ids, back });
  live.current = { ...input, ids, back };
  const onChange = useCallback((next: readonly string[], now: NamesInWords) => {
    const { ids: had, to, toOpen, filled, fill, pickTo, beside, instead, endInstead, machines, back } = live.current;
    setNamed(now);
    const picked = next.filter((id) => !had.includes(id) && !back?.restoreLabels.has(id));
    // As a reply's Hand off, "Send to X instead" is for the one agent named: its name gone or another picked, it ends.
    if (instead !== null && !(next.includes(instead) && next.every((id) => had.includes(id)))) endInstead();
    const still = filled.filter((id) => next.includes(id));
    // To's own left with its name: the next one that gets the message takes its place, not one whose name went too.
    const heir = to !== null && filled.includes(to) && !still.includes(to) ? beside().find((id) => next.includes(id) || !had.includes(id)) : undefined;
    if (heir && !next.includes(heir)) return pickTo(heir);
    // Into an empty To only an agent picked now: a reopened draft whose agent ended leaves To for the person to fill.
    const found = heir ?? (toOpen ? picked.find((id) => findToSession(machines, id)) : undefined);
    if (found || still.length < filled.length) fill(found ? [...still, found] : still);
  }, []);
  const field = useMemo<FieldTags | undefined>(() => (on ? { options, onChange, ...back } : undefined), [on, options, onChange, back]);
  const names = useMemo<NamesInWords>(() => (back ? new Map([...back.restoreLabels, ...named]) : named), [named, back]);
  /** The tags a draft of `body` keeps: those standing in the words. */
  const save = (body: string): InboxReplyDraftTag[] => standingReplyDraftTags(body, draftTagsOf(names));
  /** Another window's draft taken over: its agents, in a field drawn anew (`key`). */
  const adopt = (tags: readonly InboxReplyDraftTag[] | undefined) => {
    setDrawn((n) => n + 1);
    setNamed(NO_NAMES);
    setWaiting(tags ?? NO_TAGS);
  };
  return { field, key: drawn, names: on ? names : NO_NAMES, save, adopt };
}

const NO_TAGS: readonly InboxReplyDraftTag[] = [];
