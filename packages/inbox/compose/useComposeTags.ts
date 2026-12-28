/**
 * `@` in New message: it lists the agents running now, and a pick names one in the words and puts it in To, beside the
 * agent there (swarm/useSwarmPicks.tsx). With nobody in To the first pick is To. The name taken out of the words takes
 * the agent out of To again. Offered while Swarm is on in Settings, as Add an agent is: the server refuses several
 * agents else. A pick never turns the Swarm badge on.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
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
          ...(s.label ? { label: s.label } : {}),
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
  /** Nobody is in To: the next pick is To. */
  toEmpty: boolean;
  pickTo: (target: ComposeTarget) => void;
}) {
  const { on, machines, selfId } = input;
  const names = useAgentNames();
  const options = useMemo(() => (on ? namedTagOptions(composeTagOptions(machines, selfId), names) : []), [on, machines, selfId, names]);
  const [ids, setIds] = useState<readonly string[]>([]);
  const restore = useRef(input.kept?.map((tag) => tag.session)).current;
  const live = useRef({ ...input, ids });
  live.current = { ...input, ids };
  const onChange = useCallback((next: readonly string[]) => {
    const { ids: had, toEmpty, pickTo, machines: now } = live.current;
    setIds(next);
    if (!toEmpty) return;
    // Only an agent picked now: a reopened draft whose agent ended leaves To for the person to fill.
    const picked = next.find((id) => !had.includes(id) && !restore?.includes(id));
    const found = picked ? findToSession(now, picked) : null;
    if (found) pickTo(found.target);
  }, []);
  const field = useMemo<FieldTags | undefined>(() => (on ? { options, onChange, note: NO_NOTE, ...(restore?.length ? { restore } : {}) } : undefined), [on, options, onChange]);
  /** The tags a draft of `body` keeps: those standing in the words, less the agents `leftOut` of To. */
  const save = (body: string, leftOut: ReadonlySet<string>): InboxReplyDraftTag[] => {
    const now = ids.flatMap((id) => options.filter((o) => o.id === id).map((o) => ({ session: id, label: o.label })));
    // A reopened draft's own stay while their names stand, though the agent is not running now.
    return standingReplyDraftTags(body, [...now, ...(input.kept ?? [])].filter((tag) => !leftOut.has(tag.session)));
  };
  return { field, ids: on ? ids : NO_IDS, save };
}

const NO_IDS: readonly string[] = [];
