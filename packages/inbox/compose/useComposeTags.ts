/**
 * `@` in New message: it lists the agents running now, and a pick names one in the words and puts it in To, beside the
 * agent there (swarm/useSwarmPicks.tsx). With nobody in To the first pick is To. The name taken out of the words takes
 * the agent out of To again. Offered while Swarm is on in Settings, as Add an agent is: the server refuses several
 * agents else. A pick never turns the Swarm badge on.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { InboxReplyDraftTag } from '@plannotator/core/inbox-types';
import { standingReplyDraftTags } from '@plannotator/core/inbox-reply-draft';
import type { FieldTags } from '@plannotator/ui/components/inbox-thread/reply';
import type { TaggableModel } from '../api';
import { useAgentNames } from '../agents/agentNames';
import { INBOX_FIELD_PARTS, type InboxFieldParts } from '../components/composerFieldParts';
import { whenTime } from '../format';
import { tagOptions, type TagOption } from '../tags';
import { namedTagOptions } from '../thread/useThreadSessions';
import type { ComposeTarget } from './model';
import { agentsPickable, findToSession, type ToMachine } from './toMachines';

/** The agents running now that To can take, in To's order, as `@` offers them. */
export function composeTagOptions(machines: readonly ToMachine[], selfId: string | null): TagOption[] {
  const ready = machines.filter(agentsPickable);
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

/** `@`'s words in New message: an agent joins To; there is no thread it could own yet. */
export const COMPOSE_FIELD_PARTS: InboxFieldParts = {
  ...INBOX_FIELD_PARTS,
  tags: { ...INBOX_FIELD_PARTS.tags!, pickedWords: (option) => `Added ${option.label} to To.` },
};

/** To shows who gets the words: nothing under the field repeats them. */
const NO_NOTE = () => null;

export function useComposeTags(input: {
  /** `@` offers agents now. Off, it is plain text and a draft's tags wait. */
  on: boolean;
  /** The agents a reopened draft's words name. */
  kept: readonly InboxReplyDraftTag[] | undefined;
  machines: readonly ToMachine[];
  selfId: string | null;
  /** The running agent in To, and whether nobody is there, so an `@` pick is To. */
  to: string | null;
  toOpen: boolean;
  /** Null: nobody. */
  pickTo: (target: ComposeTarget | null) => void;
  /** The agents beside it in To now (swarm/useSwarmPicks.tsx `picks`). */
  beside: () => readonly ComposeTarget[];
}) {
  const { on, machines, selfId } = input;
  const names = useAgentNames();
  const options = useMemo(() => (on ? namedTagOptions(composeTagOptions(machines, selfId), names) : []), [on, machines, selfId, names]);
  const [kept, setKept] = useState(input.kept ?? NO_TAGS);
  const [ids, setIds] = useState<readonly string[]>(NO_IDS);
  // Each name as it was picked: the session's own can change, or the session end, and the words still say this one.
  const labels = useRef(new Map<string, string>());
  // The agent an `@` pick put in an empty To: it leaves To with its name.
  const filled = useRef<string | null>(null);
  // Another one chosen in To by hand: no name put it there.
  useEffect(() => {
    if (filled.current !== input.to) filled.current = null;
  }, [input.to]);
  const [drawn, setDrawn] = useState(0);
  const restore = useMemo(() => kept.map((tag) => tag.session), [kept]);
  const live = useRef({ ...input, ids, options, restore });
  live.current = { ...input, ids, options, restore };
  const onChange = useCallback((next: readonly string[]) => {
    const { ids: had, to, toOpen, pickTo, beside, machines: now, options: offered, restore: back } = live.current;
    for (const id of next) if (!had.includes(id)) labels.current.set(id, offered.find((o) => o.id === id)?.label ?? '');
    setIds(next);
    const ours = to !== null && to === filled.current;
    if (ours ? next.includes(to) : !toOpen) return;
    // To's own left with its name: the next one in To takes its place, not one whose name went too.
    if (ours) {
      const found = beside().find((t) => next.includes(t.session) || !had.includes(t.session)) ?? null;
      filled.current = found && next.includes(found.session) ? found.session : null;
      return pickTo(found);
    }
    // Into an empty To only an agent picked now: a reopened draft whose agent ended leaves To for the person to fill.
    const found = next.filter((id) => !had.includes(id) && !back.includes(id)).flatMap((id) => findToSession(now, id) ?? [])[0]?.target;
    filled.current = found?.session ?? null;
    if (found) pickTo(found);
  }, []);
  const field = useMemo<FieldTags | undefined>(() => (on ? { options, onChange, note: NO_NOTE, ...(restore.length ? { restore } : {}) } : undefined), [on, options, onChange, restore]);
  /** The tags a draft of `body` keeps: those standing in the words, less the agents `leftOut` of To. */
  const save = (body: string, leftOut: ReadonlySet<string>): InboxReplyDraftTag[] =>
    // A reopened draft's own stay while their names stand, though the agent is not running now.
    standingReplyDraftTags(body, [...ids.map((id) => ({ session: id, label: labels.current.get(id) ?? '' })), ...kept].filter((tag) => !leftOut.has(tag.session)));
  /** Another window's draft taken over: its agents, in a field drawn anew (`key`). */
  const adopt = (tags: readonly InboxReplyDraftTag[] | undefined) => {
    setDrawn((n) => n + 1);
    setIds(NO_IDS);
    setKept(tags ?? NO_TAGS);
  };
  return { field, key: drawn, ids: on ? ids : NO_IDS, labels: labels.current as ReadonlyMap<string, string>, save, adopt };
}

const NO_IDS: readonly string[] = [];
const NO_TAGS: readonly InboxReplyDraftTag[] = [];
