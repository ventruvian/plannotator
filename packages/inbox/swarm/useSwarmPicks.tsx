import { cloneElement, isValidElement, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type ReactElement, type ReactNode, type RefObject } from 'react';
import type { FieldTags } from '@plannotator/ui/components/inbox-thread/reply';
import { Icon } from '../icons';
import { hostLabel, type ComposeStart, type ComposeTarget } from '../compose/model';
import { toNamedWords, toSessionWords, toStartWords } from '../compose/toName';
import { AgentPill } from '../components/AgentPill';
import { TagModeNote } from '../components/TagPicker';
import { Tip } from '../components/Tip';
import { ToPicker } from '../compose/ToPicker';
import { PhoneToSheet } from '../compose/PhoneToSheet';
import { agentsPickable, type ToMachine } from '../compose/toMachines';
import type { StartThreadInput, TagMode } from '../api';
import { asInWords, NO_NAMES, type NamesInWords } from '../thread/namesInWords';
import { useSeenTags } from '../thread/sendTags';
import { tagsToSend, type TagHandOffWords, type TagToSend } from '../tags';
import { SwarmBadge } from './SwarmBadge';
import { SWARM_TO_MARKS_DESK, SwarmToButton } from './SwarmToButton';
import { carriesSwarm, swarmWordsFor } from './swarmSkillWords';
import { useSwarmTip } from './useSwarmTip';

const NOBODY: ReadonlySet<string> = new Set();
const NO_PICKS: SwarmPick[] = [];
/** A reply's Hand off in New message, which has no thread yet to hand on: the agent takes To's place. */
const SEND_INSTEAD: TagHandOffWords = { lead: 'Sends to', link: (label) => `Send to ${label} instead` };

/** One more agent a New message goes to: the session, and the computer it is on (To's machine key). */
export interface SwarmPick {
  target: ComposeTarget;
  machineKey: string;
}

/**
 * New message's other agents: those the words name with `@` (compose/useComposeTags.ts), Swarm on or off, and, while
 * Swarm is on (swarmOn.ts), those added with a `+` and the Swarm badge (docs/agent-guides/inbox-swarm.md, "Starting a
 * swarm").
 *
 * What a named agent gets is the reply box's own choice, in the reply box's own line under the words (`note`): asked,
 * To stays as it is; added, it stands in To; "Send to X instead", for one agent, puts it alone in To's place (`instead`,
 * ComposeDialog's) until Ask instead, or until To is chosen by hand (`settle`). One choice for all of them, kept in no
 * draft. While the words carry `/swarm` each one is a member, added with no choice. To's own list wins over the names:
 * an agent taken out there gets nothing, and its name is plain words (`plain`).
 *
 * With Swarm on, after the first pick a `+` (Add an agent) opens the same picker over every computer To reaches (an
 * agent on a linked computer works in the thread too), each picked row checked; a pick adds or removes an agent. The `+` stays however many are in To (the owner, 2026-12-08), disabled with
 * a Tip saying why while no other agent is running. With a second agent in To a computer's To is one button on one line
 * (`deskTo`, the owner 2026-12-07: "just stack the icons staggered like on top of each other slightly"): the agents'
 * marks stacked, "N agents", a Tip naming them; it opens the same list, where taking out To's first makes the next one
 * To. Send carries `tags`: one thread with every agent in it, each handed it with its own delivery.
 *
 * A phone (layout B, the owner's pick 2026-11-28) has none of that in its row: To's one button there says who gets
 * the words (`phoneTo`: the agent's name, or the marks and "N agents"), and it opens To's own list with every agent
 * picked checked and the badge at its head. With one agent and Swarm off a pick changes To, as To's list does, and a
 * `+` at a row's end adds it; with Swarm on or several agents a pick adds or takes out an agent and the list stays
 * open; taking out To's first makes the next one To. A start row starts a new session in To, as To's list does, in
 * the same project. Swarm on, the button wears the badge's look.
 *
 * The badge is there, quiet, once To has an agent. A second agent added, or (on a computer) a new agent being started,
 * plays its Gather once; then it rests off. Its state IS "the words carry the `/swarm` skill": a press puts `/swarm` in the words
 * or takes it out, and typing `/swarm` turns it on the same way (swarmSkillWords.ts). The Send pastes the approved
 * skill text, and the server makes the thread a swarm from it.
 */
export function useSwarmPicks(input: {
  /** A session's name as To names it (compose/sessionNames.tsx `useSessionNames`, New message's own). */
  nameOf: (target: ComposeTarget) => string | null;
  /** This message takes other agents (not New review, not the tour); off, nothing is drawn and Send adds nothing. */
  on: boolean;
  /** Swarm is on (swarmOn.ts): the `+` and the badge. Off, only the agents named in the words are added here. */
  swarm: boolean;
  /** New message's Coordinator is ticked: drawn and sent as off, the other agents kept for when it is unticked. */
  held?: boolean;
  /** The first pick in To, if it is a running session (and the linked computer's name it is on, if it is). */
  first: { session: string; machineKey: string; target: ComposeTarget; machineName: string | null } | null;
  /** A new session To starts at Send, on that computer: its agent's name, and the agent (its mark). */
  starting: { machineKey: string; name: string; host?: string } | null;
  machines: readonly ToMachine[];
  /** The computer the thread is made on (a linked computer's id; null: this one), and this computer's id. */
  threadMachine: string | null;
  selfId: string | null;
  home: string | null;
  phone: boolean;
  host: HTMLElement | null;
  /** Back to the words after a pick. */
  after: () => void;
  /** The words being written, and how to change them (the badge's press). */
  words: string;
  setWords: (change: (words: string) => string) => void;
  /** The agents the words name with `@` (compose/useComposeTags.ts), each with the name it has there. */
  tagged?: NamesInWords;
  /** "Send to X instead": the session it put in To (`first` is that one then), and the one of To's own that waits. */
  instead?: { session: string | null; own: string | null; set: (session: string | null) => void };
  /** A phone's one list is To's own too: the row To names (or a start's key), To's own picks, and what To can start where. */
  to: { selected: string | null; start: (start: ComposeStart) => void; pick: (target: ComposeTarget) => void; launch: ComponentProps<typeof PhoneToSheet>['start']; ref?: RefObject<HTMLButtonElement | null> };
}) {
  /** Added in To's own list. */
  const [added, setPicks] = useState<SwarmPick[]>([]);
  /** Named in the words and taken out of To's list since: out while the name stands. */
  const [leftOut, setLeftOut] = useState<ReadonlySet<string>>(NOBODY);
  const [open, setOpen] = useState(false);
  /** "Add instead", for every agent named (a reply's `tagMode`). */
  const [adds, setAdds] = useState(false);
  const firstSession = input.first?.session ?? null;
  const keeps = input.on && (!!input.first || !!input.starting);
  const anchor = keeps && !input.held;
  const on = input.swarm && carriesSwarm(input.words);
  const instead = input.instead?.session ?? null;

  // To emptied, or its pick is one of the others now: that one leaves the others.
  useEffect(() => {
    setPicks((had) => {
      const kept = keeps ? had.filter((p) => p.target.session !== firstSession) : [];
      return kept.length === had.length ? had : kept;
    });
  }, [firstSession, keeps]);

  const tagged = input.tagged ?? NO_NAMES;
  // Another agent chosen in To in this one's place: out, though its name stands. Chosen again, it is in.
  const [was, setWas] = useState(firstSession);
  if (!instead && firstSession !== was && (firstSession || input.starting)) {
    setWas(firstSession);
    if ((was && tagged.has(was)) || (firstSession && leftOut.has(firstSession))) setLeftOut((had) => new Set([...had, ...(was && tagged.has(was) ? [was] : [])].filter((id) => id !== firstSession)));
  }
  // The name gone, a new `@` pick of that agent adds it again.
  useEffect(() => {
    if (!anchor) return; // Coordinator ticked, say: the names stand and come back.
    setLeftOut((had) => ([...had].every((id) => tagged.has(id)) ? had : new Set([...had].filter((id) => tagged.has(id)))));
  }, [tagged, anchor]);
  const running = useMemo(() => input.machines.filter(agentsPickable).flatMap((m) => m.groups.flatMap((g) => g.sessions.map((target) => ({ id: target.session, target, machineKey: m.key })))), [input.machines]);
  // One that ends stays in To as an added one does: the Send says what became of it.
  const seen = useSeenTags(running);
  const byHand = input.swarm && !instead ? added : NO_PICKS;
  /** Named in the words, and gets nothing now: taken out of To, or put aside by "Send to X instead" until To is back. */
  const plain = useMemo(() => (instead ? new Set([...leftOut, ...added.map((p) => p.target.session), ...(input.instead?.own ? [input.instead.own] : [])]) : leftOut), [instead, input.instead?.own, leftOut, added]);
  /** The agents named that get the message for their name, To's own too: not one in To by hand. */
  const named = useMemo(() => (keeps ? [...tagged.keys()].filter((id) => !plain.has(id) && !byHand.some((p) => p.target.session === id)) : []), [byHand, tagged, plain, keeps]);
  const others = named.filter((id) => id !== firstSession);
  const mode: TagMode = instead ? 'handoff' : adds ? 'add' : 'ask';
  /** The named ones are in To: added, or members of the swarm the words start. */
  const joins = mode === 'add' || on;
  /** The others this window knows: a reopened draft can name one that ended, or whose computer has not answered. */
  const known = useMemo<SwarmPick[]>(() => named.flatMap((id) => (id !== firstSession && seen.get(id)) || []), [named, firstSession, running]);
  /** The other agents in To. */
  const picks = useMemo<SwarmPick[]>(() => (joins && known.length > 0 ? [...byHand, ...known] : byHand), [byHand, known, joins]);
  // The choice goes with the last agent it was for, as a reply's does.
  useEffect(() => {
    if (anchor && adds && others.length === 0) setAdds(false);
  }, [anchor, adds, others.length]);
  const leave = (session: string) => {
    if (tagged.has(session)) setLeftOut((was) => new Set([...was, session]));
  };
  /** To chosen by hand under "Send to X instead": what that put aside stays out, and so does X unless it is the one chosen. */
  const settle = (to: string | null) => {
    for (const session of [...added.map((p) => p.target.session), ...(instead && instead !== to ? [instead] : [])]) leave(session);
    setPicks([]);
  };

  // The Gather once for a second agent added, and once for a new agent being started; then the badge rests. A phone's
  // To list changes its one agent too (a new session among them): only a second agent plays it there.
  const [highlight, setHighlight] = useState(0);
  const had = useRef({ several: false, starting: false });
  const several = picks.length > 0;
  const starting = anchor && input.swarm && !!input.starting && !input.phone;
  // Before paint, so the badge never shows a frame of rest before its Gather.
  useLayoutEffect(() => {
    const before = had.current;
    had.current = { several, starting };
    if ((several && !before.several) || (starting && !before.starting)) setHighlight((n) => n + 1);
  }, [several, starting]);

  // The picker lists running agents only: nothing starts from Add an agent.
  const machines = useMemo(() => input.machines.map((m) => ({ ...m, launch: null })), [input.machines]);
  const checked = useMemo(() => new Set(picks.map((p) => p.target.session)), [picks]);
  // The sessions running now: To's first taken out, the next one still running is To (one that ended can't be).
  const live = useMemo(() => new Set(input.machines.flatMap((m) => m.groups.flatMap((g) => g.sessions.map((s) => s.session)))), [input.machines]);
  /** To's first taken out: the first other agent still running is To, and the ended ones leave (none can take words). */
  const promote = () => {
    const next = picks.find((p) => live.has(p.target.session));
    if (!next) return;
    setPicks((was) => was.filter((p) => live.has(p.target.session)));
    if (firstSession) leave(firstSession);
    input.to.pick(next.target);
  };
  const stackRef = useRef<HTMLButtonElement | null>(null);
  /** The button that opened the list (the `+` or the stack): Escape gives focus back to it. */
  const openedBy = useRef<HTMLElement | null>(null);

  /** Adds the agent beside To, or takes it out; To's own first is never one of them. */
  const flip = (target: ComposeTarget, machine: string | null) => {
    const machineKey = input.machines.find((m) => (m.machine ?? null) === (machine ?? null))?.key ?? input.first?.machineKey ?? '';
    if (target.session === firstSession) return;
    if (checked.has(target.session)) {
      setPicks((was) => was.filter((p) => p.target.session !== target.session));
      return leave(target.session);
    }
    // Beside the agent that stands in To's place: that one is To by hand now.
    if (instead && input.first) input.to.pick(input.first.target);
    setLeftOut((was) => (was.has(target.session) ? new Set([...was].filter((id) => id !== target.session)) : was));
    if (!joins || !tagged.has(target.session)) setPicks((was) => [...was, { target, machineKey }]);
  };
  const toggle = (target: ComposeTarget, machine: string | null) => {
    // Several in To (one button for them all): To's own first taken out, the next is To.
    if (target.session === firstSession) promote();
    // Swarm off, nobody is added by hand: another agent is To in the first one's place, as in To's own list.
    else if (!input.swarm && !checked.has(target.session)) input.to.pick(target);
    else flip(target, machine);
    setOpen(false);
    input.after();
  };

  // A phone's badge is in the list: its first-time note waits for the list, and a Gather it missed plays there once
  // (counted as seen when the list closes, so the badge mounts with it still due).
  const [gathered, setGathered] = useState(0);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (wasOpen.current && !open) setGathered(highlight);
    wasOpen.current = open;
  }, [open, highlight]);
  const tip = useSwarmTip(anchor && input.swarm && highlight > 0 && (!input.phone || open), on);
  const asIs = (pill: ReactNode) => pill;
  /**
   * The other agents as a Send carries them, to a thread on that computer whose own agent (`owner`) gets it anyway: each
   * with `machine` when it runs on another one, and by its `label` when the words name it. One this window does not know
   * goes by its id and its name in the words, so the Inbox finds it or says by name that it is not running.
   */
  const tagsFor = (machine: string | null, owner: string | null): TagToSend[] => {
    if (!anchor) return [];
    const ids = [...byHand.map((p) => p.target.session), ...named];
    const options = ids.flatMap((id) => seen.get(id) ?? []).map(({ id, target, machineKey }) => {
      const on = input.machines.find((m) => m.key === machineKey)?.machine ?? null;
      // The thread's own computer needs no `machine`; this computer, seen from a linked one, is named by its id.
      return { id, host: target.host, machine: on === machine ? null : (on ?? input.selfId) };
    });
    return tagsToSend(ids, options, owner, new Map(joins ? named.map((id) => [id, 'add']) : [])).map((tag) => asInWords(tag, tagged));
  };
  const tags = tagsFor(input.threadMachine, firstSession);
  /** What Send adds to the new thread. */
  const send: Pick<StartThreadInput, 'tags'> = tags.length > 0 ? { tags } : {};
  const chosen = new Set([...others, ...(instead ? [instead] : [])]);
  /** The reply box's line, for the agents named that are not in To by hand. None while the badge is on: each is a member. */
  const note: NonNullable<FieldTags['note']> = ({ id, tagged: options, focusField }) =>
    anchor && !on ? (
      <TagModeNote
        id={id}
        tagged={options.filter((o) => chosen.has(o.id))}
        mode={mode}
        handOff={SEND_INSTEAD}
        onMode={(next) => {
          setAdds(next === 'add');
          input.instead?.set(next === 'handoff' ? (options.find((o) => chosen.has(o.id))?.id ?? null) : null);
          focusField(); // The link pressed is gone, as in a reply.
        }}
      />
    ) : null;
  const said = { send, tagsFor, note, plain, settle, picks, beside: [...(input.swarm ? added : NO_PICKS), ...known].map((p) => p.target) };
  // Swarm off and nobody added: To is its own button and list.
  if (!anchor || (!input.swarm && picks.length === 0)) return { row: null, phoneTo: asIs, deskTo: asIs, picker: null, on: false, ...said };

  // Add an agent stays beside To however many are in it (the owner, 2026-12-08: "I just always want the ability to add
  // agents. Especially when I start swarming, the plus button goes away"): it was drawn only while To had one agent.
  // With no other agent to pick it stays, disabled, and its Tip says why. Disabled by `aria-disabled`, never `disabled`:
  // it keeps focus, so a keyboard or a screen reader reaches it and hears why; a press does nothing.
  const more = running.some(({ id }) => id !== firstSession && !checked.has(id));
  const off = !more && !open;
  const add = input.swarm && (
    <Tip content={more ? null : 'No other agent is running.'}>
      <button
        type="button"
        className="ib-swarm-add"
        data-compose-add-agent=""
        aria-label={more ? 'Add an agent' : 'Add an agent. No other agent is running.'}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-disabled={off ? 'true' : undefined}
        onClick={(e) => {
          if (off) return;
          openedBy.current = e.currentTarget;
          setOpen((was) => !was);
        }}
      >
        <Icon name="plus" size={16} />
      </button>
    </Tip>
  );
  const badge = input.swarm && (
    <span className="ib-swarm-end">
      <SwarmBadge
        on={on}
        appear={input.phone && highlight > gathered}
        highlight={highlight}
        onToggle={(next) => {
          tip.close();
          input.setWords((words) => swarmWordsFor(words, next));
        }}
        tip={tip.node}
      />
    </span>
  );

  /** A computer: the badge, in To's row after To and its `+` (`deskTo`). */
  const row: ReactNode = input.phone ? null : badge;
  /**
   * A phone's list. One agent in To and Swarm off: a row is To's own list's, a tap puts it in To and closes the list
   * (a `+` at a row's end adds it instead). Swarm on, or two or more agents: a tap adds or takes out, the list stays
   * open; To's first taken out, the next is To; the last one stays.
   */
  const one = picks.length === 0 && !on;
  const phonePick = (target: ComposeTarget, machine: string | null) => {
    if (one) {
      setOpen(false);
      input.to.pick(target);
      return input.after();
    }
    if (!input.swarm) return toggle(target, machine);
    if (target.session !== firstSession) return flip(target, machine);
    promote();
  };
  /** A linked computer's name, as To names the computer its agent is on; null for this one. */
  const machineNameOf = (key: string) => {
    const m = input.machines.find((x) => x.key === key);
    return m && !m.self ? m.name : null;
  };
  /** A phone: To's own pill (one agent) or the several agents' button, each opening the one list. */
  const phoneTo = (pill: ReactNode): ReactNode => {
    if (!input.phone || !isValidElement(pill) || pill.type !== AgentPill) return pill;
    const props = (pill as ReactElement<ComponentProps<typeof AgentPill>>).props;
    const attrs = { ...props.attrs, 'data-swarm': on ? 'on' : 'off' };
    const tap = () => setOpen((was) => !was);
    if (picks.length === 0) return cloneElement(pill as ReactElement<ComponentProps<typeof AgentPill>>, { open: open || props.open, onClick: tap, attrs });
    // Said as To says one agent (its project, its computer, "a new … session"), so two of one agent stay apart.
    const firstWords = input.first ? toSessionWords(input.first.target, input.first.machineName) : input.starting ? toStartWords(input.starting.name) : (props.label ?? '');
    const names = [firstWords, ...picks.map((p) => toSessionWords(p.target, machineNameOf(p.machineKey)))];
    const marks = [{ host: props.host ?? '', agent: props.agent ?? null, key: 'to' }, ...picks.map((p) => ({ host: p.target.host, agent: p.target.session, key: p.target.session }))];
    return <SwarmToButton marks={marks} on={on} open={open} onClick={tap} buttonRef={props.buttonRef} attrs={props.attrs} ariaLabel={`To: ${names.slice(0, -1).join(', ')} and ${names.at(-1)}. Change`} />;
  };
  /**
   * A computer: To's own button (one agent), or with more than one the one button for them all, on one line however
   * many: up to five marks stacked, "N agents", a Tip naming each (as the list does: its name, else its agent and
   * project). It opens the list with each of them checked. A new session in To keeps its name field (StartName.tsx),
   * the stack after it on the same line.
   */
  const deskTo = (button: ReactNode): ReactNode => {
    if (input.phone) return button;
    // To and its `+` are one piece of the row: a row too narrow for one line wraps around it, never between them.
    const who = (to: ReactNode) => (
      <span className="ib-swarm-who">
        {to}
        {add}
      </span>
    );
    if (picks.length === 0) return who(button);
    const namedAs = (target: ComposeTarget, machineKey: string) => {
      const name = input.nameOf(target);
      const words = toNamedWords(target, name, machineNameOf(machineKey));
      return { name: name ?? `${hostLabel(target.host, target.runtime)} · ${target.project.name}`, words };
    };
    const first = input.first ? namedAs(input.first.target, input.first.machineKey) : { name: `New ${input.starting?.name ?? ''} session`, words: toStartWords(input.starting?.name ?? '') };
    const all = [first, ...picks.map((p) => namedAs(p.target, p.machineKey))];
    const marks = [
      input.first ? { host: input.first.target.host, agent: input.first.target.session, key: 'to' } : { host: input.starting?.host ?? '', agent: null, key: 'to' },
      ...picks.map((p) => ({ host: p.target.host, agent: p.target.session, key: p.target.session })),
    ];
    const tipNames = (
      <span className="ib-swto-tip" data-swarm-to-tip="">
        {all.map((s, i) => (
          <bdi key={i}>{s.name}</bdi>
        ))}
      </span>
    );
    const words = all.map((s) => s.words);
    const stack = (
      <SwarmToButton
        marks={marks}
        on={false}
        open={open}
        cap={SWARM_TO_MARKS_DESK}
        tip={tipNames}
        popup="listbox"
        onClick={() => {
          openedBy.current = stackRef.current;
          setOpen((was) => !was);
        }}
        buttonRef={(el) => {
          stackRef.current = el;
          // To's control while it names them all; a new session's To is its name field's arrow (StartName.tsx).
          if (input.first && input.to.ref) input.to.ref.current = el;
        }}
        attrs={{ 'data-compose-to': input.first?.session ?? 'several', 'data-compose-to-several': '' }}
        ariaLabel={`To: ${words.slice(0, -1).join(', ')} and ${words.at(-1)}. Change`}
      />
    );
    return who(
      input.first ? (
        stack
      ) : (
        <>
          {button}
          {stack}
        </>
      ),
    );
  };
  /** The list closed (Escape, Back or a press outside): focus back on what opened it (the `+` or the stack), as To's own list does. */
  const closeStack = () => {
    setOpen(false);
    const back = openedBy.current?.isConnected ? openedBy.current : stackRef.current;
    back?.focus();
  };
  const opensOn = input.first?.machineKey ?? input.starting?.machineKey ?? machines[0]?.key;
  const picker: ReactNode = input.phone ? (
    <PhoneToSheet
      open={open}
      host={input.host}
      groups={[]}
      selected={input.to.selected}
      start={input.to.launch}
      checked={checked}
      onPick={phonePick}
      onAdd={one ? flip : undefined}
      onStart={(start) => {
        setOpen(false);
        input.to.start(start);
      }}
      onClose={() => setOpen(false)}
      machines={input.machines}
      opensOn={opensOn}
      aside={badge}
    />
  ) : (
    open && <ToPicker groups={[]} selected={firstSession} checked={checked} home={input.home} phone={false} onPick={toggle} onClose={closeStack} machines={machines} opensOn={opensOn} />
  );
  return { row, phoneTo, deskTo, picker, on, ...said };
}
