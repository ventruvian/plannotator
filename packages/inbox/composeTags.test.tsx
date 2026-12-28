/**
 * `@` in New message (compose/useComposeTags.ts and swarm/useSwarmPicks.tsx in the real ComposeDialog, over a mocked
 * fetch): the same choices as in a reply. What this catches: a named agent that gets nothing, or more than the line
 * under the words says (asked but added, sent to but the former To written to as well); a choice that can't be taken
 * back, or that outlives its name; a press in To that changes nothing; a pick that turns Swarm on, or needs it; a retry
 * whose changed choice the Inbox would answer with the first Send; and a reopened draft that lost the agent its words
 * name.
 *
 * DOM-gated: runs under DOM_TESTS=1 (happy-dom), from tests/dom-test-list.txt. Fetch is mocked: no server.
 */
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DraftView } from './api';
import { COMPOSE_AUTOSAVE_MS } from './compose/composeAutosave';
import type { ComposeRequest } from './compose/dialogProps';

const hasDom = typeof document !== 'undefined';
const { ComposeDialog } = (hasDom ? await import('./compose/ComposeDialog') : {}) as typeof import('./compose/ComposeDialog');
const { ASSISTANT_DRAFT_TO, useAssistantSwitchFromSettings } = (hasDom ? await import('./assistant/assistantStore') : {}) as typeof import('./assistant/assistantStore');
const { setAgentNames } = (hasDom ? await import('./agents/agentNames') : {}) as typeof import('./agents/agentNames');
const { adoptSwarmOn } = (hasDom ? await import('./swarm/swarmOn') : {}) as typeof import('./swarm/swarmOn');
const { resetMachineRoutes, setSelfMachine } = (hasDom ? await import('./inboxUrl') : {}) as typeof import('./inboxUrl');
const { resetMachineLaunchesForTests } = (hasDom ? await import('./compose/useMachineLaunches') : {}) as typeof import('./compose/useMachineLaunches');

const PROJECT = { id: 'prj_1', name: 'ledger', root: '/work/ledger' };
const LAUNCH = {
  agents: [{ agent: 'claude-code', name: 'Claude Code' }],
  projects: [{ ...PROJECT, exists: true }],
  start_in: { default: 'inbox', places: [{ id: 'rex', agents: ['claude-code'], here: true }], lists: true },
};
const REX_SESSION = 'session:22222222-2222-4222-8222-222222222222';
const live = (session: string, host: string, label?: string) => ({ session, host, ...(label ? { label } : {}), started_at: '2026-11-24T14:00:00.000Z', last_seen_at: '2026-11-24T15:00:00.000Z', busy: false, idle_since: null, last_thread: null });

let root: Root | null = null;
let host: HTMLElement | null = null;
let savedFetch: typeof fetch;
/** The running agents the next read answers. */
let running: ReturnType<typeof live>[] = [];
/** Whether an agent can be started here. */
let canStart = false;
/** Answers to the next Send and draft save. */
let refuseSend = false;
/** Sends go out and nothing answers. */
let loseSends = false;
/** A linked computer, and whether its agents have been read. */
const LAPTOP = 'ibx_01ARZ3NDEKTSV4RRFFQ69G5FAW';
let linked: { marks: string[]; answers: boolean } | null = null;
/** What the Laptop says of an agent the words name: why nothing was sent. */
let goneThere: string | null = null;
let conflict: DraftView | null = null;
let posts: { path: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  if (!hasDom) return;
  posts = [];
  canStart = false;
  refuseSend = false;
  loseSends = false;
  linked = null;
  goneThere = null;
  running = [live('ses_claude', 'claude-code'), live('ses_codex', 'codex'), live('ses_pi', 'pi')];
  savedFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (init?.method === 'POST') {
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      posts.push({ path, body });
      if (path.endsWith('/messages') && loseSends) throw new TypeError('Load failed');
      if (path === `/api/inbox/m/${LAPTOP}/messages` && !linked!.marks.length) return Response.json({ code: 'validation_error', error: 'tags: not taken in a New message.', field: 'tags' }, { status: 422 });
      if (path === `/api/inbox/m/${LAPTOP}/messages` && goneThere) return Response.json({ code: goneThere, error: 'Nothing was sent.' }, { status: 409 });
      if (path === '/api/inbox/messages' && refuseSend) return Response.json({ error: 'server_error', message: 'No answer.' }, { status: 500 });
      if (path.includes('/drafts/') && conflict) return Response.json({ error: 'Changed in another window.', code: 'draft_conflict', draft: conflict }, { status: 409 });
      if (path === '/api/inbox/messages') return Response.json({ thread_id: 'msg_01M4XXVG0ZCPSD10B1KPG7DPMZ' });
      if (path.includes('/drafts/')) return Response.json({ draft: { ...draftOf(''), ...body, updated_at: new Date(Date.UTC(2026, 11, 28, 3, 0, posts.length)).toISOString() } });
      if (path.includes('/reveal')) return Response.json({ show: false, reveal: { next: null }, board: { on: false }, steps: { on: false } });
      return Response.json({});
    }
    if (path.startsWith('/api/inbox/sessions')) {
      return Response.json({ serverSession: 's', home: '/home/charlie', projects: [{ project: PROJECT, sessions: running }], ...(canStart ? { launch: LAUNCH } : {}) });
    }
    if (path.endsWith('/api/inbox/drafts') && conflict) return Response.json({ serverSession: 's', drafts: [conflict], replies: [] });
    if (path.startsWith('/api/inbox/machines')) return Response.json({ self: SELF, machines: machines() });
    if (path.startsWith(`/api/inbox/m/${LAPTOP}/sessions`)) {
      return linked?.answers ? Response.json({ serverSession: 't', home: '/home/laptop', projects: [{ project: PROJECT, sessions: [live('ses_far', 'opencode', 'Porter')] }] }) : Response.json({ error: 'No answer.' }, { status: 503 });
    }
    if (path.startsWith('/api/inbox/launch/places')) return Response.json({ start_in: 'rex', places: [{ place: { rex_session: REX_SESSION }, name: 'ledger-ops', whose: 'yours' }] });
    if (path === '/api/inbox/assistant') return Response.json({ assistant: { agent: 'claude-code' } });
    if (path.startsWith('/api/inbox/skills')) return Response.json({ skills: [] });
    return Response.json({});
  }) as typeof fetch;
});

afterEach(() => {
  if (!hasDom) return;
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  globalThis.fetch = savedFetch;
  adoptSwarmOn(false);
  resetMachineRoutes();
  resetMachineLaunchesForTests();
});

const SELF = 'ibx_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const machines = () =>
  linked
    ? [
        { id: SELF, name: 'Studio', self: true, state: 'online', since: '2026-12-28T01:00:00.000Z', launch: null, marks: [] },
        { id: LAPTOP, name: 'Laptop', self: false, state: 'online', since: '2026-12-28T01:00:00.000Z', launch: false, marks: linked.marks },
      ]
    : [];
/** The list names the linked computer, as it does before New message opens. */
const link = (over: Partial<NonNullable<typeof linked>> = {}) => {
  linked = { marks: ['tag-across'], answers: true, ...over };
  setSelfMachine(SELF, machines());
};
/** The window reads the running agents again. */
const readAgain = () => act(async () => void document.dispatchEvent(new Event('visibilitychange')));

const draftOf = (body: string, over: Partial<DraftView> = {}): DraftView =>
  ({ v: 1, id: 'drf_01JD5DRAFT0000000000000000', created_at: '2026-12-28T02:00:00.000Z', updated_at: '2026-12-28T02:00:00.000Z', body, to: { host: 'claude-code', session: 'ses_claude', project_root: PROJECT.root, project_name: PROJECT.name, started_at: null }, project: PROJECT, files: [], status: 'live', ...over }) as DraftView;

const inDialog = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector('dialog[data-compose]')?.querySelector<T>(selector) ?? null;
const words = () => inDialog<HTMLTextAreaElement>('[data-compose-text] textarea')!;
const offered = () => [...document.querySelectorAll<HTMLElement>('[data-tag-option]')].map((el) => el.dataset.tagOption);
/** The agents' names drawn as chips in the words. */
const chips = () => [...(inDialog('[data-compose-text]')?.querySelectorAll('.ib-tg-tok') ?? [])].map((el) => el.textContent);
const inTo = () => inDialog('[data-compose-to]')?.getAttribute('aria-label') ?? '';
/** What the line under the words says Send does with the agents they name; null: no line. */
const line = () => inDialog('[data-tag-mode]')?.dataset.tagMode ?? null;
const offers = () => [...document.querySelectorAll<HTMLElement>('dialog[data-compose] [data-tag-mode-to]')].map((el) => el.dataset.tagModeTo);
const instead = (mode: 'ask' | 'add' | 'handoff') => click(inDialog(`[data-tag-mode-to="${mode}"]`));

async function until(check: () => boolean, what: string) {
  for (let i = 0; i < 250; i++) {
    if (check()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 10));
    });
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function type(text: string) {
  const input = words();
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, text);
    input.setSelectionRange(text.length, text.length);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const click = (el: Element | null) => {
  if (!el) throw new Error('nothing to press');
  act(() => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })));
};

/** `@` and the first letters after `lead`, then the row pressed. */
async function tag(lead: string, query: string, session: string) {
  await type(`${lead}@${query}`);
  await until(() => offered().includes(session), `${session} in the @ list`);
  await act(async () => {
    document.querySelector(`[data-tag-option="${session}"]`)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  });
}

/** The words the line says, its links left out. */
const says = () => inDialog('[data-tag-mode-words]')?.textContent ?? null;

/** One of To's buttons pressed, then that agent in its list. */
async function choose(button: string, session: string) {
  click(inDialog(button));
  await until(() => document.querySelector(`[data-compose-session="${session}"]`) !== null, `${session} in To's list`);
  click(document.querySelector(`[data-compose-session="${session}"]`));
}

async function open(request: Pick<ComposeRequest, 'session' | 'draft' | 'launch' | 'coordinator'> = {}, phone = false) {
  host = document.createElement('div');
  host.className = 'pn-inbox';
  document.body.appendChild(host);
  act(() => {
    root = createRoot(host!);
    root.render(<ComposeDialog request={request} phone={phone} current={null} lastSent={null} home="/home/charlie" onSent={() => {}} onJoined={() => {}} onSaved={() => {}} onDeleted={() => {}} onClose={() => {}} />);
  });
  await until(() => inDialog('[data-compose-to]:not([data-loading])') !== null, 'To');
}

async function send(): Promise<Record<string, unknown>> {
  click(inDialog('[data-compose-send]'));
  await until(() => posts.some((p) => p.path === '/api/inbox/messages'), 'the Send');
  return posts.find((p) => p.path === '/api/inbox/messages')!.body;
}

/** The save on closing finds `theirs` from another window, and Use the other is pressed. */
async function useTheOther(theirs: DraftView) {
  conflict = theirs;
  await act(async () => void document.querySelector('dialog[data-compose]')!.dispatchEvent(new Event('cancel', { cancelable: true })));
  await until(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Use the other'), 'the conflict');
  conflict = null;
  click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Use the other')!);
}

const CODEX = { host: 'codex', session: 'ses_codex', label: 'Codex' };

test.skipIf(!hasDom).each([['on', true], ['off', false]])('Swarm %s: an agent named with @ is asked, and To keeps its own', async (_, swarm) => {
  adoptSwarmOn(swarm);
  await open({ session: 'ses_claude' });
  await tag('Which formats? ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  expect(offers()).toEqual(['add', 'handoff']);
  expect(inTo()).not.toContain('Codex');
  // A pick never turns Swarm on, and its parts are drawn only where it is on.
  expect(inDialog('[data-swarm-badge]')?.getAttribute('aria-pressed') ?? null).toBe(swarm ? 'false' : null);
  expect(inDialog('[data-compose-add-agent]') !== null).toBe(swarm);
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_claude' });
  expect(body.tags).toEqual([CODEX]);
  expect(body.body).toContain('@Codex');
});

test.skipIf(!hasDom).each([['on', true], ['off', false]])('Swarm %s: Add instead puts the named agents in To, and Ask instead takes them out', async (_, swarm) => {
  adoptSwarmOn(swarm);
  await open({ session: 'ses_claude' });
  await tag('Split this with ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('add');
  expect(line()).toBe('add');
  expect(inTo()).toContain('Claude Code in ledger and Codex in ledger');
  expect(inDialog('[data-compose-add-agent]') !== null).toBe(swarm);
  instead('ask');
  expect(line()).toBe('ask');
  expect(inTo()).not.toContain('Codex');
  // The choice goes with the names it was for: the next one named is asked.
  instead('add');
  await type('Split this with ');
  await until(() => line() === null, 'nobody named');
  await tag('Split this with ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'asked, not added');
  instead('add');
  // One choice for all of them.
  await tag(words().value, 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_claude' });
  expect(body.tags).toEqual([{ ...CODEX, mode: 'add' }, { host: 'pi', session: 'ses_pi', label: 'Pi', mode: 'add' }]);
});

test.skipIf(!hasDom)('Send to it instead: the named agent alone gets the message, and Ask instead puts To back', async () => {
  await open({ session: 'ses_claude' });
  await tag('Over to ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('handoff');
  expect(line()).toBe('handoff');
  expect(inTo()).toContain('Codex');
  expect(inTo()).not.toContain('Claude Code');
  instead('ask');
  expect(inTo()).toContain('Claude Code');
  expect(inTo()).not.toContain('Codex');
  instead('handoff');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_codex' });
  expect(body).not.toHaveProperty('tags');
});

test.skipIf(!hasDom)('Send to it instead of a new session: Ask instead puts the new session back, with where it starts', async () => {
  canStart = true;
  await open({ launch: { agent: 'claude-code' } });
  await until(() => inDialog('[data-compose-to="start"]') !== null, 'the new session in To');
  click(inDialog('button[data-compose-starts-in]'));
  await until(() => inDialog('[data-compose-starts-in-value="rex"]') !== null, 'the Starts in menu');
  click(inDialog('[data-compose-starts-in-value="rex"]'));
  if (!inDialog('[data-compose-starts-in-choose]')) click(inDialog('button[data-compose-starts-in]'));
  click(inDialog('[data-compose-starts-in-choose]'));
  await until(() => inDialog('[data-compose-starts-in-place-row]') !== null && !!inDialog('[data-compose-starts-in-list]')?.textContent?.includes('ledger-ops'), 'its sessions');
  click([...document.querySelectorAll('[data-compose-starts-in-place-row]')].find((row) => row.textContent?.includes('ledger-ops')) ?? null);
  await tag('Over to ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('handoff');
  expect(inTo()).toContain('Codex');
  instead('ask');
  const body = await send();
  expect(body.to).toMatchObject({ launch: { agent: 'claude-code', project_id: 'prj_1', start_in: 'rex', place: { rex_session: REX_SESSION } } });
  expect(body.tags).toEqual([CODEX]);
});

test.skipIf(!hasDom)('Send to it instead ends with the name, with a second name, and with another To', async () => {
  await open({ session: 'ses_claude' });
  const over = async () => {
    await tag('Over to ', 'co', 'ses_codex');
    await until(() => line() === 'ask', 'the line');
    instead('handoff');
    expect(inTo()).toContain('Codex');
  };
  await over();
  await type('Over to ');
  await until(() => inTo().includes('Claude Code'), 'the former To');
  await over();
  await tag('Over to @Codex and ', 'pi', 'ses_pi');
  await until(() => inTo().includes('Claude Code'), 'the former To');
  expect(line()).toBe('ask');
  expect(offers()).toEqual(['add']);
  await type('');
  await over();
  await choose('[data-compose-to]', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  // Its name stands: it is asked.
  expect(says()).toBe('Asks Codex');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_pi' });
  expect(body.tags).toEqual([CODEX]);
});

test.skipIf(!hasDom)('while the badge is on, a named agent is one of the swarm: no choice, and it is added', async () => {
  adoptSwarmOn(true);
  await open({ session: 'ses_claude' });
  await tag('Split this with ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  click(inDialog('[data-swarm-badge]'));
  await until(() => inTo().includes('Codex'), 'Codex in To');
  expect(line()).toBeNull();
  expect((await send()).tags).toEqual([{ ...CODEX, mode: 'add' }]);
});

test.skipIf(!hasDom)('an agent added with + is sent as it was, named in the words or not', async () => {
  adoptSwarmOn(true);
  await open({ session: 'ses_claude' });
  await tag('Split this with ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  await choose('[data-compose-add-agent]', 'ses_codex');
  await until(() => inTo().includes('Codex'), 'Codex in To');
  expect(line()).toBeNull();
  await choose('[data-compose-add-agent]', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  expect((await send()).tags).toEqual([CODEX, { host: 'pi', session: 'ses_pi' }]);
});

test.skipIf(!hasDom)('with nobody in To the first agent named is To, and leaves it with its name; the next one named is asked', async () => {
  await open();
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  expect(line()).toBeNull();
  await type('');
  await until(() => !inTo().includes('Pi'), 'Pi out of To');
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To again');
  await tag(words().value, 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  // Both names gone at once: nobody is To, not the one just taken out of the words.
  await type('');
  await until(() => !inTo().includes('Pi'), 'Pi out of To');
  expect(inTo()).not.toContain('Codex');
  await tag('', 'pi', 'ses_pi');
  await tag(words().value, 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  // Its name gone, the one still named is To: never a message to nobody.
  await type('@Codex look at the refunds');
  await until(() => inTo().includes('Codex'), 'Codex in To');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_codex' });
  expect(body).not.toHaveProperty('tags');
});

test.skipIf(!hasDom)('the agent a name put in To, chosen there by hand, stays when its name goes', async () => {
  await open();
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  await choose('[data-compose-to]', 'ses_pi');
  await type('Look at the refunds');
  expect((await send()).to).toMatchObject({ session: 'ses_pi' });
});

/** The agents running at the next read, once To shows it. */
async function runningNow(sessions: string[], shown: () => boolean) {
  running = [live('ses_claude', 'claude-code'), live('ses_codex', 'codex'), live('ses_pi', 'pi')].filter((s) => sessions.includes(s.session));
  await readAgain();
  await until(shown, `To with ${sessions.join(', ')} running`);
}

test.skipIf(!hasDom)("To's agent missing for one read: one named meanwhile fills in, and is asked once To's own is back", async () => {
  await open({ session: 'ses_claude' });
  await runningNow(['ses_codex', 'ses_pi'], () => inTo().includes('ended'));
  await tag('Look at this, ', 'co', 'ses_codex');
  await until(() => inTo().includes('Codex'), 'Codex in To');
  await runningNow(['ses_claude', 'ses_codex', 'ses_pi'], () => inTo().includes('Claude Code'));
  await until(() => line() === 'ask', 'Codex asked');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_claude' });
  expect(body.tags).toEqual([CODEX]);
});

test.skipIf(!hasDom)('the agent a name put in To missing for one read: it is To again, and still leaves with its name', async () => {
  await open();
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  await runningNow(['ses_claude', 'ses_codex'], () => inTo().includes('ended'));
  await tag('@Pi and ', 'co', 'ses_codex');
  await until(() => inTo().includes('Codex'), 'Codex in To');
  await runningNow(['ses_claude', 'ses_codex', 'ses_pi'], () => inTo().includes('Pi'));
  await until(() => says() === 'Asks Codex', 'Codex asked');
  await type('Look at the refunds');
  await until(() => !inTo().includes('Pi'), 'nobody in To');
  expect(inTo()).not.toContain('Codex');
});

const SURFACES = [
  ['a computer', 'on', false, true],
  ['a computer', 'off', false, false],
  ['a phone', 'on', true, true],
  ['a phone', 'off', true, false],
] as const;
/** That agent's row in the list To's one button for several opens. */
async function flipInTo(session: string, phone: boolean) {
  await choose(phone ? '[data-compose-to]' : '[data-compose-to-several]', session);
  // A phone's sheet stays open while Swarm is on: closed as the person does, a press outside it.
  const scrim = document.querySelector('[data-sheet-scrim]');
  if (scrim) click(scrim);
  await until(() => !document.querySelector('[data-compose-to-sheet][data-shown]'), 'the sheet closed');
}
const PI = { host: 'pi', session: 'ses_pi', label: 'Pi' };

test.skipIf(!hasDom).each(SURFACES)("%s, Swarm %s: an added agent taken out in To's list is asked again, and so are the others named", async (_, __, phone, swarm) => {
  adoptSwarmOn(swarm);
  await open({ session: 'ses_claude' }, phone);
  await tag('Ask ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('add');
  expect(inTo()).toContain('Claude Code in ledger and Codex in ledger');
  await flipInTo('ses_codex', phone);
  await until(() => line() === 'ask', 'Codex asked');
  expect(inTo()).not.toContain('Codex');
  expect(chips()).toEqual(['@Codex']);
  expect(offers()).toEqual(['add', 'handoff']);
  await tag(`${words().value} `, 'pi', 'ses_pi');
  instead('add');
  expect(inTo()).toContain('Codex');
  await flipInTo('ses_pi', phone);
  await until(() => line() === 'ask', 'both asked');
  expect(says()).toBe('Asks Codex and Pi');
  expect(inTo()).not.toContain('Codex');
  expect((await send()).tags).toEqual([CODEX, PI]);
});

/** That agent's row in the open list. */
const rowOf = (session: string) => document.querySelector<HTMLElement>(`[data-compose-session="${session}"]`)!;
/** Enter on it: from the filter on a computer, on the row itself on a phone. */
function enterOn(session: string, phone: boolean) {
  const press = (el: HTMLElement, key: string) => act(() => void el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
  if (phone) {
    // Tab reaches it, so its reason is heard (the DOM here would focus any element).
    expect(rowOf(session).getAttribute('tabindex')).toBe('0');
    return press(rowOf(session), 'Enter');
  }
  const filter = document.querySelector<HTMLInputElement>('[data-compose-picker] input')!;
  for (let i = 0; i < 9 && filter.getAttribute('aria-activedescendant') !== rowOf(session).id; i++) press(filter, 'ArrowDown');
  expect(filter.getAttribute('aria-activedescendant')).toBe(rowOf(session).id);
  press(filter, 'Enter');
}
const DEVICES = [['a computer', false], ['a phone', true]] as const;

test.skipIf(!hasDom).each(DEVICES)("%s, the badge on: a named agent is a member, To's own too, and its row can't be unticked and says why", async (_, phone) => {
  adoptSwarmOn(true);
  await open({}, phone);
  await tag('/swarm ', 'pi', 'ses_pi');
  await tag(`${words().value} and `, 'co', 'ses_codex');
  await until(() => inTo().includes('Codex'), 'both members');
  expect(line()).toBeNull();
  click(inDialog(phone ? '[data-compose-to]' : '[data-compose-to-several]'));
  await until(() => rowOf('ses_pi') !== null, 'the list');
  const before = inTo();
  for (const session of ['ses_pi', 'ses_codex']) {
    expect(rowOf(session).getAttribute('aria-disabled')).toBe('true');
    expect(rowOf(session).textContent).toContain('Named in the message');
    expect(rowOf(session).getAttribute('aria-label')).toContain('named in the message');
    expect(rowOf(session).querySelector('.ib-cp-check svg, .ib-sheet-check')).not.toBeNull();
    click(rowOf(session));
    enterOn(session, phone);
    expect(inTo()).toBe(before);
  }
  expect(rowOf('ses_claude').getAttribute('aria-disabled')).toBeNull();
  if (phone) click(document.querySelector('[data-sheet-scrim]'));
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_pi' });
  expect(body.tags).toEqual([{ ...CODEX, mode: 'add' }]);
});

test.skipIf(!hasDom).each(DEVICES)('%s, the badge on: an agent added with + and not named is taken out as before', async (_, phone) => {
  adoptSwarmOn(true);
  await open({ session: 'ses_claude' }, phone);
  await tag('/swarm ', 'co', 'ses_codex');
  await until(() => inTo().includes('Codex'), 'a member');
  await flipInTo('ses_pi', phone);
  await until(() => inTo().includes('Pi'), 'Pi added');
  await flipInTo('ses_pi', phone);
  await until(() => !inTo().includes('Pi'), 'Pi out');
  expect((await send()).tags).toEqual([{ ...CODEX, mode: 'add' }]);
});

test.skipIf(!hasDom).each([['a computer, Add', false, 'add'], ['a computer, Ask', false, 'ask'], ['a phone, Add', true, 'add']] as const)('%s: the choice made before the badge is back when the badge is off again, whatever To became meanwhile', async (_, phone, mode) => {
  adoptSwarmOn(true);
  canStart = true;
  await open({ draft: draftOf('', { to: null, project: null }) }, phone);
  await tag('', 'pi', 'ses_pi');
  await tag(`${words().value} and `, 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  if (mode === 'add') instead('add');
  await type(`/swarm ${words().value}`);
  await until(() => line() === null, 'members');
  if (phone) {
    // A phone's list lets a new session take To's place beside several.
    click(inDialog('[data-compose-to]'));
    await until(() => document.querySelector('[data-compose-start="claude-code"]') !== null, 'a new session');
    click(document.querySelector('[data-compose-start="claude-code"]'));
  } else await flipInTo('ses_claude', false);
  await until(() => inTo().includes('Claude Code'), 'Claude Code in To');
  await type(words().value.replace('/swarm ', ''));
  await until(() => line() !== null, 'the line again');
  expect(line()).toBe(mode);
  expect(inTo().includes('Codex')).toBe(mode === 'add');
});

test.skipIf(!hasDom).each(DEVICES)('%s: the badge turned on under Send to it instead: it alone gets the message still, and Ask instead makes it a member beside To', async (_, phone) => {
  adoptSwarmOn(true);
  await open({ session: 'ses_claude' }, phone);
  await tag('Over to ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('handoff');
  await type(`/swarm ${words().value}`);
  expect(line()).toBe('handoff');
  expect(inTo()).not.toContain('Claude Code');
  instead('ask');
  expect(line()).toBeNull();
  expect(inTo()).toContain('Claude Code in ledger and Codex in ledger');
  await type(words().value.replace('/swarm ', ''));
  await until(() => line() === 'ask', 'asked without the badge');
  instead('handoff');
  await type(`/swarm ${words().value}`);
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_codex' });
  expect(body).not.toHaveProperty('tags');
});

test.skipIf(!hasDom)('an agent added with + and named, taken out in To, is asked; one not named is gone', async () => {
  adoptSwarmOn(true);
  await open({ session: 'ses_claude' });
  await choose('[data-compose-add-agent]', 'ses_pi');
  await choose('[data-compose-add-agent]', 'ses_codex');
  await until(() => inTo().includes('Codex'), 'both added');
  await tag('Ask ', 'co', 'ses_codex');
  expect(line()).toBeNull();
  await flipInTo('ses_codex', false);
  await until(() => line() === 'ask', 'the line');
  await flipInTo('ses_pi', false);
  await until(() => !inTo().includes('Pi'), 'Pi out');
  expect((await send()).tags).toEqual([CODEX]);
});

test.skipIf(!hasDom)("Send to it instead is offered only for the one agent named, To's own counted", async () => {
  await open({ session: 'ses_claude' });
  await tag('Over to ', 'co', 'ses_codex');
  await until(() => offers().includes('handoff'), 'the offer');
  await tag(`${words().value} from `, 'cl', 'ses_claude');
  await until(() => chips().length === 2, 'both named');
  expect(says()).toBe('Asks Codex');
  expect(offers()).toEqual(['add']);
});

test.skipIf(!hasDom)("Swarm off: another agent picked in To's list of several takes To's place, as in To's own list", async () => {
  await open({ session: 'ses_claude' });
  await tag('Split this with ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('add');
  await choose('[data-compose-to-several]', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_pi' });
  expect(body.tags).toEqual([{ ...CODEX, mode: 'add' }]);
});

test.skipIf(!hasDom).each(SURFACES)("%s, Swarm %s: another agent chosen in To: the one whose name had filled To is asked", async (_, __, phone, swarm) => {
  adoptSwarmOn(swarm);
  await open({}, phone);
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  await choose('[data-compose-to]', 'ses_claude');
  await until(() => inTo().includes('Claude Code'), 'Claude Code in To');
  expect(says()).toBe('Asks Pi');
  expect(inTo()).not.toContain('Pi');
  // Pi chosen by hand stays, whatever the words name next.
  await choose('[data-compose-to]', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To by hand');
  expect(line()).toBeNull();
  await tag('Ask ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_pi' });
  expect(body.tags).toEqual([CODEX]);
});

test.skipIf(!hasDom).each([['another agent', '[data-compose-session="ses_claude"]', false], ['a new session', '[data-compose-start="claude-code"]', false], ['a new session', '[data-compose-start="claude-code"]', true]] as const)("the badge on: To's own named agent stays a member beside %s that takes its place", async (_, row, phone) => {
  adoptSwarmOn(true);
  canStart = true;
  await open({ draft: draftOf('', { to: null, project: null }) }, phone);
  await tag('/swarm ', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  click(inDialog('[data-compose-to]'));
  await until(() => document.querySelector(row) !== null, "the row in To's list");
  // The one agent in To is locked in its own list too.
  click(rowOf('ses_pi'));
  expect(rowOf('ses_pi').getAttribute('aria-disabled')).toBe('true');
  click(document.querySelector(row));
  await until(() => inDialog('[data-swarm-to]') !== null, 'two agents');
  expect(line()).toBeNull();
  expect((await send()).tags).toEqual([{ ...PI, mode: 'add' }]);
});

test.skipIf(!hasDom)("To's first of several taken out while its name stands: the next one is To, and it is asked", async () => {
  await open();
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  await tag('@Pi and ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  expect(offers()).toEqual(['add']);
  instead('add');
  await flipInTo('ses_pi', false);
  await until(() => says() === 'Asks Pi', 'Pi asked');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_codex' });
  expect(body.tags).toEqual([PI]);
});

test.skipIf(!hasDom)('the name that filled To gone, an agent added with + is To, and the others stay as they were', async () => {
  adoptSwarmOn(true);
  running = [...running, live('ses_more', 'opencode', 'Porter')];
  await open();
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  await tag('@Pi and ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('add');
  await choose('[data-compose-add-agent]', 'ses_claude');
  await choose('[data-compose-add-agent]', 'ses_more');
  await until(() => inTo().includes('Porter'), 'both added');
  await type('and @Codex look at the refunds');
  await until(() => !inTo().includes('Pi'), 'Pi out of To');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_claude' });
  expect(body.tags).toEqual([{ host: 'opencode', session: 'ses_more' }, { ...CODEX, mode: 'add' }]);
});

test.skipIf(!hasDom)('an agent that ends before Send is still sent to; a retry keeps its key, and one with another choice gets its own', async () => {
  await open({ session: 'ses_claude' });
  await tag('Split this with ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  refuseSend = true;
  const first = await send();
  posts = [];
  await until(() => inDialog('[data-compose-error]') !== null, 'the failed Send');
  instead('add');
  const added = await send();
  expect(added.idempotency_key).not.toBe(first.idempotency_key as string);
  await until(() => inDialog('[data-compose-send]:not([disabled])') !== null, 'Send again');
  running = running.filter((s) => s.session !== 'ses_codex');
  await readAgain();
  posts = [];
  refuseSend = false;
  const again = await send();
  expect(again.tags).toEqual([{ ...CODEX, mode: 'add' }]);
  expect(again.idempotency_key).toBe(added.idempotency_key as string);
});

test.skipIf(!hasDom)('a reopened draft asks the agents its words name, by the name in the words, whatever they are called now', async () => {
  running = [live('ses_claude', 'claude-code'), live('ses_codex', 'codex', 'Refund rules')];
  await open({ draft: draftOf('Ask @Codex about the refunds', { tags: [{ session: 'ses_codex', label: 'Codex' }] }) });
  await until(() => line() === 'ask', 'the line');
  expect(chips()).toEqual(['@Codex']);
  await type('Ask @Codex about the refunds today');
  await until(() => posts.some((p) => p.path.includes('/drafts/')), 'the save');
  expect(posts.find((p) => p.path.includes('/drafts/'))!.body.tags).toEqual([{ session: 'ses_codex', label: 'Codex' }]);
  expect((await send()).tags).toEqual([CODEX]);
});

test.skipIf(!hasDom)('a reopened draft: an agent taken out in To is asked, and the draft keeps naming it', async () => {
  await open({ draft: draftOf('Ask @Codex about the refunds', { tags: [{ session: 'ses_codex', label: 'Codex' }] }) });
  await until(() => line() === 'ask', 'the line');
  instead('add');
  await flipInTo('ses_codex', false);
  await until(() => line() === 'ask', 'Codex asked');
  await type('Ask @Codex about the refunds today');
  await until(() => posts.some((p) => p.path.includes('/drafts/')), 'the save');
  expect(posts.findLast((p) => p.path.includes('/drafts/'))!.body.tags).toEqual([{ session: 'ses_codex', label: 'Codex' }]);
  expect((await send()).tags).toEqual([CODEX]);
});

test.skipIf(!hasDom).each(DEVICES)('%s: a draft reopened with the badge on: the agents its words name are members, with no line', async (_, phone) => {
  adoptSwarmOn(true);
  await open({ draft: draftOf('/swarm Split it with @Codex and @Pi', { tags: [{ session: 'ses_codex', label: 'Codex' }, { session: 'ses_pi', label: 'Pi' }] }) }, phone);
  await until(() => inTo().includes('Pi'), 'members');
  expect(line()).toBeNull();
  expect((await send()).tags).toEqual([{ ...CODEX, mode: 'add' }, { ...PI, mode: 'add' }]);
});

test.skipIf(!hasDom).each([
  ['ended', () => (running = running.filter((s) => s.session !== 'ses_codex')), { session: 'ses_codex', label: 'Codex' }],
  ["is on a linked computer that has not answered", () => link({ answers: false }), { session: 'ses_far', label: 'Porter' }],
])('a reopened draft whose agent %s: the Send names it, never goes to To alone', async (_, now, gone) => {
  now();
  await open({ draft: draftOf(`Ask @${gone.label} about the refunds`, { tags: [gone] }) });
  await until(() => inTo().includes('Claude Code'), 'To');
  refuseSend = true;
  expect((await send()).tags).toEqual([gone]);
  // Its name taken out, the message is To's alone.
  await until(() => inDialog('[data-compose-send]:not([disabled])') !== null, 'Send again');
  await type('Ask about the refunds');
  posts = [];
  expect(await send()).not.toHaveProperty('tags');
});

test.skipIf(!hasDom)('a failed Send tried again once the computer of an agent it names has answered keeps its key: never a second thread', async () => {
  link({ answers: false });
  await open({ draft: draftOf('Ask @Porter about the refunds', { tags: [{ session: 'ses_far', label: 'Porter' }] }) });
  await until(() => inTo().includes('Claude Code'), 'To');
  refuseSend = true;
  const first = await send();
  await until(() => inDialog('[data-compose-send]:not([disabled])') !== null, 'Send again');
  linked!.answers = true;
  await readAgain();
  await until(() => line() === 'ask', 'the line');
  posts = [];
  const again = await send();
  expect(again.tags).toEqual([{ host: 'opencode', session: 'ses_far', label: 'Porter', machine: LAPTOP }]);
  expect(again.idempotency_key).toBe(first.idempotency_key as string);
});

test.skipIf(!hasDom)('a failed Send tried again once the agents it names are listed in another order keeps its key', async () => {
  const [claude, codex, pi] = running;
  running = [claude!];
  await open({ draft: draftOf('Ask @Codex and @Pi', { tags: [{ session: 'ses_pi', label: 'Pi' }, { session: 'ses_codex', label: 'Codex' }] }) });
  await until(() => inTo().includes('Claude Code'), 'To');
  refuseSend = true;
  const first = await send();
  await until(() => inDialog('[data-compose-send]:not([disabled])') !== null, 'Send again');
  running = [claude!, codex!, pi!];
  await readAgain();
  await until(() => chips().length === 2, 'both listed');
  posts = [];
  const again = await send();
  const order = (body: Record<string, unknown>) => (body.tags as { session: string }[]).map((t) => t.session);
  expect(order(again)).toEqual([...order(first)].reverse());
  expect(again.idempotency_key).toBe(first.idempotency_key as string);
});

test.skipIf(!hasDom)("a Send whose answer was lost, pressed again after To's agent was missing for one read, keeps its key: never a second thread", async () => {
  await open({ session: 'ses_claude' });
  await tag('Look at this, ', 'cod', 'ses_codex');
  refuseSend = true;
  const first = await send();
  await until(() => inDialog('[data-compose-error]') !== null, 'the error');
  running = running.filter((s) => s.session !== 'ses_claude');
  await readAgain();
  await until(() => inTo().includes('ended'), 'To without its agent');
  running = [live('ses_claude', 'claude-code'), ...running];
  await readAgain();
  await until(() => !inTo().includes('ended'), 'To back');
  posts = [];
  expect(await send()).toEqual(first);
});

/** The page reloaded, and the draft its Inbox holds opened: saved once it names a Send none of `before` was. */
async function reloaded(before: unknown[] = []) {
  const saved = () => posts.filter((p) => p.path.includes('/drafts/')).at(-1)?.body as Partial<DraftView> | undefined;
  await until(() => !!saved()?.send && !before.includes(saved()!.send!.key), 'the draft saved');
  const draft = draftOf(saved()!.body!, saved());
  act(() => root?.unmount());
  host?.remove();
  resetMachineLaunchesForTests();
  posts = [];
  await open({ draft });
  await until(() => inTo().includes('Claude Code') || inTo().includes('Porter'), 'To');
}

/** Claude Code in To, Codex and the Laptop's Porter named, sent as `mode`; no answer came, and the page reloaded. */
async function lostNaming(mode: 'ask' | 'add', reads: () => void = () => {}) {
  link();
  await open({ session: 'ses_claude' });
  await tag('Ask ', 'co', 'ses_codex');
  await tag(`${words().value}and `, 'por', 'ses_far');
  await until(() => says()?.includes('Codex and Porter') === true, 'both on the line');
  if (mode === 'add') instead('add');
  loseSends = true;
  const first = await send();
  loseSends = false;
  reads();
  await reloaded();
  return first.idempotency_key as string;
}

test.skipIf(!hasDom)('its answer lost and the page reloaded, a draft that names agents is the same Send, whatever their lists say by then', async () => {
  const key = await lostNaming('ask', () => {
    // Another order, another name, and a computer that has not answered yet.
    running = [live('ses_pi', 'pi'), live('ses_codex', 'codex', 'Refund export'), live('ses_claude', 'claude-code')];
    linked!.answers = false;
  });
  expect(await send()).toMatchObject({ idempotency_key: key, tags: expect.arrayContaining([CODEX, { session: 'ses_far', label: 'Porter' }]) });
});

test.skipIf(!hasDom).each([
  ['added, and added again', 'add', () => instead('add'), true],
  ['added, and asked now', 'add', () => {}, false],
  ['asked, and added now', 'ask', () => instead('add'), false],
  ['asked, and Pi in To now', 'ask', () => choose('[data-compose-to]', 'ses_pi'), false],
] as const)('its answer lost and the page reloaded, a draft whose agents were %s: whether it is the same Send', async (_, mode, change, same) => {
  const key = await lostNaming(mode);
  await until(() => line() === 'ask' && says()?.includes('Codex and Porter') === true, 'both on the line');
  await change();
  const again = await send();
  expect(again.idempotency_key === key).toBe(same);
});

test.skipIf(!hasDom)('its answer lost and the page reloaded, the name given to another agent called the same is another Send', async () => {
  await open({ session: 'ses_claude' });
  await tag('Ask ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  loseSends = true;
  const first = await send();
  loseSends = false;
  running = [live('ses_claude', 'claude-code'), live('ses_new', 'codex')];
  await reloaded();
  await type('Ask ');
  await tag('Ask ', 'co', 'ses_new');
  await until(() => line() === 'ask', 'the line');
  const again = await send();
  expect(again.body).toBe(first.body as string);
  expect(again.idempotency_key).not.toBe(first.idempotency_key as string);
});

test.skipIf(!hasDom).each(['session_not_live', 'tag_needs_update'])('a Send refused by name (%s), pressed again, and from its draft after a reload: its own key, since the outbox answers the refused one with the refusal for good', async (code) => {
  link();
  await open({ draft: draftOf('Ask @Codex about the refunds', { to: null, tags: [{ session: 'ses_codex', label: 'Codex' }] }) });
  await chooseOn(LAPTOP, 'ses_far');
  click(document.querySelector('[data-compose-session="ses_far"]'));
  await until(() => inTo().includes('Porter'), 'Porter in To');
  goneThere = code;
  // A pause in typing saved it: the Send goes under the key its draft holds.
  const saved = () => (posts.filter((p) => p.path.includes('/drafts/')).at(-1)?.body as Partial<DraftView> | undefined)?.send?.key;
  await until(() => saved() !== undefined, 'the draft saved');
  const held = saved()!;
  const there = () => posts.filter((p) => p.path === `/api/inbox/m/${LAPTOP}/messages`).map((p) => p.body.idempotency_key);
  click(inDialog('[data-compose-send]'));
  await until(() => inDialog('[data-compose-error]') !== null, 'the refusal');
  await until(() => inDialog('[data-compose-send]:not([disabled])') !== null, 'Send again');
  click(inDialog('[data-compose-send]'));
  await until(() => there().length === 2, 'the second Send');
  const refused = there();
  expect(refused[0]).toBe(held);
  expect(refused[1]).not.toBe(held);
  await until(() => inDialog('[data-compose-send]:not([disabled])') !== null, 'refused again');
  goneThere = null;
  await reloaded(refused);
  click(inDialog('[data-compose-send]'));
  await until(() => there().length === 1, 'the Send after the reload');
  expect(refused).not.toContain(there()[0]);
});

test.skipIf(!hasDom)('an agent taken out of a reopened draft stays out when another one is named what it was', async () => {
  running = [live('ses_claude', 'claude-code'), live('ses_codex', 'codex', 'Refund rules'), live('ses_pi', 'pi', 'Codex')];
  await open({ draft: draftOf('Ask @Codex', { tags: [{ session: 'ses_codex', label: 'Codex' }] }) });
  await until(() => line() === 'ask', 'the line');
  await type('Ask ');
  await until(() => line() === null, 'no agent named');
  await tag('Ask ', 'cod', 'ses_pi');
  await until(() => line() === 'ask', 'the line');
  running = [...running, live('ses_more', 'pi', 'Later')];
  await readAgain();
  await type(`${words().value}@la`);
  await until(() => offered().includes('ses_more'), 'the new list');
  await type('Ask @Codex about the refunds');
  expect((await send()).tags).toEqual([{ host: 'pi', session: 'ses_pi', label: expect.stringMatching(/^Codex/) }]);
});

test.skipIf(!hasDom).each([
  ['the same name in its place', undefined, ['Ask ', 'Ask @'], 'Codex'],
  ['a name that starts with it, typed on from it', 'Codex refunds', ['Ask @Codex ref'], 'Codex refunds'],
] as const)('a reopened draft whose agent ended: %s names the one picked alone', async (_, label, typed, name) => {
  running = [live('ses_claude', 'claude-code'), live('ses_new', 'codex', label)];
  await open({ draft: draftOf('Ask @Codex', { tags: [{ session: 'ses_codex', label: 'Codex' }] }) });
  await until(() => inTo().includes('Claude Code'), 'To');
  for (const text of typed) await type(text);
  await until(() => offered().includes('ses_new'), 'the @ list');
  await act(async () => void document.querySelector('[data-tag-option="ses_new"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })));
  await until(() => line() === 'ask', 'the line');
  expect((await send()).tags).toEqual([{ host: 'codex', session: 'ses_new', label: name }]);
});

test.skipIf(!hasDom)('a reopened draft whose agent ended: its name taken out is gone for good, written again it is plain words', async () => {
  running = running.filter((s) => s.session !== 'ses_codex');
  await open({ draft: draftOf('Ask @Codex', { tags: [{ session: 'ses_codex', label: 'Codex' }] }) });
  await until(() => inTo().includes('Claude Code'), 'To');
  await type('Ask ');
  await type('Ask @Codex');
  expect(await send()).not.toHaveProperty('tags');
});

test.skipIf(!hasDom)("To's own agent named too: the Send carries its name in the words beside To, so a message that comes back asks it still", async () => {
  await open();
  await tag('', 'co', 'ses_codex');
  await until(() => inTo().includes('Codex'), 'Codex in To');
  const body = await send();
  expect(body.recipient_tag).toEqual(CODEX);
  expect(body).not.toHaveProperty('tags');
});

test.skipIf(!hasDom)('Send to it instead is not offered while the name of one that ended stands: that one would get nothing unsaid', async () => {
  await open({ session: 'ses_claude' });
  await tag('Over to ', 'co', 'ses_codex');
  await tag(`${words().value} or `, 'pi', 'ses_pi');
  await until(() => line() === 'ask', 'the line');
  running = running.filter((s) => s.session !== 'ses_codex');
  await readAgain();
  await until(() => says() === 'Asks Pi', 'one agent on the line');
  expect(offers()).toEqual(['add']);
  expect((await send()).tags).toEqual([CODEX, PI]);
});

test.skipIf(!hasDom)('Send to it instead leaves out the agents added with + too, and Ask instead brings them back', async () => {
  adoptSwarmOn(true);
  await open({ session: 'ses_claude' });
  await choose('[data-compose-add-agent]', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  await tag('Over to ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('handoff');
  await until(() => inTo().includes('Codex'), 'Codex in To');
  expect(inTo()).not.toContain('Pi');
  instead('ask');
  expect(inTo()).toContain('Claude Code in ledger and Pi in ledger');
  instead('handoff');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_codex' });
  expect(body).not.toHaveProperty('tags');
});

test.skipIf(!hasDom)('Send to it instead, then an agent added with +: it goes beside the one in To, and what was put aside stays out', async () => {
  adoptSwarmOn(true);
  running = [...running, live('ses_more', 'opencode', 'Porter')];
  await open({ session: 'ses_claude' });
  await choose('[data-compose-add-agent]', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  await tag('Over to ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('handoff');
  await choose('[data-compose-add-agent]', 'ses_more');
  await until(() => inTo().includes('Porter'), 'Porter in To');
  expect(line()).toBeNull();
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_codex' });
  expect(body.tags).toEqual([{ host: 'opencode', session: 'ses_more' }]);
});

test.skipIf(!hasDom)('opening a draft that names two agents saves nothing, whatever order it kept them in', async () => {
  await open({ draft: draftOf('Ask @Pi and @Codex about the refunds', { tags: [{ session: 'ses_pi', label: 'Pi' }, { session: 'ses_codex', label: 'Codex' }] }) });
  await until(() => chips().length === 2, 'both named');
  await act(async () => void (await new Promise((r) => setTimeout(r, COMPOSE_AUTOSAVE_MS + 200))));
  expect(posts.filter((p) => p.path.includes('/drafts/'))).toEqual([]);
});

/** The Inbox assistant's switch, as the window adopts it from its settings. */
function Assistant() {
  useAssistantSwitchFromSettings({ experimental: { assistant: { on: true, env: null } } } as never);
  return null;
}

test.skipIf(!hasDom).each([
  ['to the Inbox assistant', { draft: draftOf('Ask @Codex about the refunds', { to: ASSISTANT_DRAFT_TO, tags: [{ session: 'ses_codex', label: 'Codex' }] }) }],
  ['that starts a coordinator', { coordinator: true, launch: { agent: 'claude-code' } }],
] as const)('a message %s goes to no other agent: @ is plain text', async (_, request) => {
  canStart = true;
  const settings = createRoot(document.createElement('div'));
  act(() => settings.render(<Assistant />));
  await open(request);
  await type('Ask @co');
  await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
  expect(offered()).toEqual([]);
  await type('Ask @Codex about the refunds');
  expect(chips()).toEqual([]);
  act(() => settings.unmount());
});

test.skipIf(!hasDom)('the Inbox assistant put in To and taken out again: the words still name their agent', async () => {
  const settings = createRoot(document.createElement('div'));
  act(() => settings.render(<Assistant />));
  await open({ session: 'ses_claude' });
  await tag('Ask ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  click(inDialog('[data-compose-to]'));
  await until(() => document.querySelector('[data-compose-assistant]') !== null, 'the assistant row');
  click(document.querySelector('[data-compose-assistant]'));
  await until(() => chips().length === 0, 'plain text');
  await choose('[data-compose-to]', 'ses_claude');
  await until(() => line() === 'ask', 'the line again');
  expect((await send()).tags).toEqual([CODEX]);
  act(() => settings.unmount());
});

/** That agent in To, from the linked computer's list or this one's. */
async function chooseOn(computer: string, session: string) {
  click(inDialog('[data-compose-to]'));
  await until(() => inDialog(`[data-compose-switch="${computer}"]`) !== null, 'the switch');
  click(inDialog(`[data-compose-switch="${computer}"]`));
  await until(() => document.querySelector(`[data-compose-session="${session}"]`) !== null, `${session} in To's list`);
}

test.skipIf(!hasDom)("an agent on another computer than the thread's is tagged with its computer, one on the thread's is not", async () => {
  link();
  await open({ session: 'ses_claude' });
  await tag('Ask ', 'por', 'ses_far');
  await until(() => line() === 'ask', 'the line');
  refuseSend = true;
  expect((await send()).tags).toEqual([{ host: 'opencode', session: 'ses_far', label: 'Porter', machine: LAPTOP }]);
  await until(() => inDialog('[data-compose-send]:not([disabled])') !== null, 'Send again');
  await type('');
  await chooseOn(LAPTOP, 'ses_far');
  click(document.querySelector('[data-compose-session="ses_far"]'));
  await tag('Ask ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  click(inDialog('[data-compose-send]'));
  const there = () => posts.find((p) => p.path === `/api/inbox/m/${LAPTOP}/messages`);
  await until(() => there() !== undefined, 'the Send to Laptop');
  expect(there()!.body.tags).toEqual([{ ...CODEX, machine: SELF }]);
});

test.skipIf(!hasDom).each([['takes tags', ['tag-across'], true], ['runs an older Plannotator', [], false]])('a linked computer that %s: whether @ lists its agents', async (_, marks, listed) => {
  link({ marks });
  await open({ session: 'ses_claude' });
  // Its agents are read: To's list has them.
  await chooseOn(LAPTOP, 'ses_far');
  click(inDialog('[data-compose-to]'));
  await type('Ask @');
  await until(() => offered().includes('ses_pi'), 'the @ list');
  expect(offered().includes('ses_far')).toBe(listed);
});

test.skipIf(!hasDom)('a linked computer whose older Plannotator takes no other agent in a New message: what is said names it', async () => {
  link({ marks: [] });
  await open({ session: 'ses_claude' });
  await tag('Ask ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  await chooseOn(LAPTOP, 'ses_far');
  click(document.querySelector('[data-compose-session="ses_far"]'));
  await until(() => inTo().includes('Porter'), 'Porter in To');
  click(inDialog('[data-compose-send]'));
  await until(() => inDialog('[data-compose-error]') !== null, 'the refusal');
  expect(inDialog('[data-compose-error]')!.textContent).toContain('Laptop runs an older Plannotator');
  // Laptop updated: its own key, since the outbox answers the refused one with the refusal for good.
  linked!.marks = ['tag-across'];
  await until(() => inDialog('[data-compose-send]:not([disabled])') !== null, 'Send again');
  click(inDialog('[data-compose-send]'));
  const keys = () => posts.filter((p) => p.path === `/api/inbox/m/${LAPTOP}/messages`).map((p) => p.body.idempotency_key);
  await until(() => keys().length === 2, 'the second Send');
  expect(new Set(keys()).size).toBe(2);
});

test.skipIf(!hasDom)("the name the person gave an agent stays in the Inbox: @ writes the agent's own", async () => {
  setAgentNames(new Map([['ses_codex', 'Grumpy']]));
  try {
    await open({ session: 'ses_claude' });
    await tag('Split this with ', 'gru', 'ses_codex');
    await until(() => line() === 'ask', 'the line');
    expect(JSON.stringify(await send())).not.toContain('Grumpy');
  } finally {
    setAgentNames(new Map());
  }
});

test.skipIf(!hasDom).each([
  ['none here', 'Ask about the refunds', undefined],
  ['the same one here', 'Ask @Codex about refunds', [{ session: 'ses_codex', label: 'Codex' }]],
])("Use the other takes that draft's agents: %s", async (_, mine, tags) => {
  await open({ draft: draftOf(mine, { tags }) });
  await until(() => (line() === 'ask') === !!tags, "this draft's agents");
  await type(`${mine} today`);
  await useTheOther(draftOf('Ask @Codex about the refunds', { tags: [{ session: 'ses_codex', label: 'Codex' }], updated_at: '2026-12-28T02:30:00.000Z' }));
  await until(() => words().value === 'Ask @Codex about the refunds' && line() === 'ask', 'Codex asked');
  await until(() => chips().length === 1, 'its name a chip');
  // Another To chosen by hand changes nothing for it.
  await choose('[data-compose-to]', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  expect((await send()).tags).toEqual([CODEX]);
});

test.skipIf(!hasDom)("Use the other keeps that draft's To, though a name in these words had put the same agent there", async () => {
  await open({ draft: draftOf('', { to: null }) });
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  await useTheOther(draftOf('Look at the refunds', { to: { host: 'pi', session: 'ses_pi', project_root: PROJECT.root, project_name: PROJECT.name, started_at: null }, updated_at: '2026-12-28T02:30:00.000Z' }));
  await until(() => words().value === 'Look at the refunds', 'the other words');
  await act(async () => void (await new Promise((r) => setTimeout(r, 30))));
  expect(inTo()).toContain('Pi');
  expect((await send()).to).toMatchObject({ session: 'ses_pi' });
});

test.skipIf(!hasDom)('a mentioned title that holds /swarm turns nothing on, and the badge pressed off leaves the title whole', async () => {
  adoptSwarmOn(true);
  const title = 'Polish the /swarm badge';
  await open({ draft: draftOf(`Read ${title} first`, { mentions: [{ thread_id: 'msg_01JD5RATE00000000000000000', title, label: title, project: 'ledger', at: 5 }] }) });
  const badge = () => inDialog('[data-swarm-badge]');
  await until(() => badge() !== null, 'the badge');
  expect(badge()!.getAttribute('aria-pressed')).toBe('false');
  click(badge());
  await until(() => badge()!.getAttribute('aria-pressed') === 'true', 'Swarm on');
  click(badge());
  await until(() => badge()!.getAttribute('aria-pressed') === 'false', 'Swarm off');
  expect(words().value.trim()).toBe(`Read ${title} first`);
});
