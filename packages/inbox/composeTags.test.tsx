/**
 * `@` in New message (compose/useComposeTags.ts and swarm/useSwarmPicks.tsx in the real ComposeDialog, over a mocked
 * fetch): the same choices as in a reply. What this catches: a named agent that gets nothing, or more than the line
 * under the words says (asked but added, sent to but the former To written to as well); a choice that can't be taken
 * back, or that outlives its name or a To changed by hand; a pick that turns Swarm on, or needs it; an agent back in
 * To after the person took it out there; a retry whose changed choice the Inbox would answer with the first Send; and
 * a reopened draft that lost the agent its words name.
 *
 * DOM-gated: runs under DOM_TESTS=1 (happy-dom), from tests/dom-test-list.txt. Fetch is mocked: no server.
 */
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DraftView } from './api';
import { COMPOSE_AUTOSAVE_MS } from './compose/composeAutosave';

const hasDom = typeof document !== 'undefined';
const { ComposeDialog } = (hasDom ? await import('./compose/ComposeDialog') : {}) as typeof import('./compose/ComposeDialog');
const { setAgentNames } = (hasDom ? await import('./agents/agentNames') : {}) as typeof import('./agents/agentNames');
const { adoptSwarmOn } = (hasDom ? await import('./swarm/swarmOn') : {}) as typeof import('./swarm/swarmOn');
const { resetMachineRoutes, setSelfMachine } = (hasDom ? await import('./inboxUrl') : {}) as typeof import('./inboxUrl');
const { resetMachineLaunchesForTests } = (hasDom ? await import('./compose/useMachineLaunches') : {}) as typeof import('./compose/useMachineLaunches');

const PROJECT = { id: 'prj_1', name: 'ledger', root: '/work/ledger' };
const LAUNCH = {
  agents: [{ agent: 'claude-code', name: 'Claude Code' }],
  projects: [{ ...PROJECT, exists: true }],
  start_in: { default: 'inbox', places: [{ id: 'rex', agents: ['claude-code'], here: true }] },
};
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
/** A linked computer, and whether its agents have been read. */
const LAPTOP = 'ibx_01ARZ3NDEKTSV4RRFFQ69G5FAW';
let linked: { marks: string[]; answers: boolean } | null = null;
/** The Laptop says an agent the words name is not running. */
let goneThere = false;
let conflict: DraftView | null = null;
let posts: { path: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  if (!hasDom) return;
  posts = [];
  canStart = false;
  refuseSend = false;
  linked = null;
  goneThere = false;
  running = [live('ses_claude', 'claude-code'), live('ses_codex', 'codex'), live('ses_pi', 'pi')];
  savedFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (init?.method === 'POST') {
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      posts.push({ path, body });
      if (path === `/api/inbox/m/${LAPTOP}/messages` && !linked!.marks.length) return Response.json({ code: 'validation_error', error: 'tags: not taken in a New message.', field: 'tags' }, { status: 422 });
      if (path === `/api/inbox/m/${LAPTOP}/messages` && goneThere) return Response.json({ code: 'session_not_live', error: 'Porter is not running any more: nothing was sent.' }, { status: 409 });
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

/** One of To's buttons pressed, then that agent in its list. */
async function choose(button: string, session: string) {
  click(inDialog(button));
  await until(() => document.querySelector(`[data-compose-session="${session}"]`) !== null, `${session} in To's list`);
  click(document.querySelector(`[data-compose-session="${session}"]`));
}

async function open(request: { session?: string; draft?: DraftView; launch?: { agent: string } } = {}, phone = false) {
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
  await tag('Over to ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('handoff');
  expect(inTo()).toContain('Codex');
  instead('ask');
  const body = await send();
  expect(body.to).toMatchObject({ launch: { agent: 'claude-code', project_id: 'prj_1', start_in: 'rex' } });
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
  // Taken out of To there: it gets nothing, and its name is plain words.
  expect(line()).toBeNull();
  expect(chips()).toEqual([]);
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_pi' });
  expect(body).not.toHaveProperty('tags');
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
  // Its name gone, the one still named is To: never a message to nobody.
  await type('@Codex look at the refunds');
  await until(() => inTo().includes('Codex'), 'Codex in To');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_codex' });
  expect(body).not.toHaveProperty('tags');
});

test.skipIf(!hasDom).each([['on', true], ['off', false]])("Swarm %s: taken out in To's list, an added agent gets nothing while its name stands", async (_, swarm) => {
  adoptSwarmOn(swarm);
  await open({ session: 'ses_claude' });
  await tag('Ask ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('add');
  await choose('[data-compose-to-several]', 'ses_codex');
  await until(() => !inTo().includes('Codex'), 'Codex taken out');
  expect(words().value).toContain('@Codex');
  expect(chips()).toEqual([]);
  expect(line()).toBeNull();
  await type(`${words().value} about the refunds`);
  // The choice went with it: the next one named is asked.
  await tag(`${words().value} `, 'pi', 'ses_pi');
  await until(() => line() === 'ask', 'the line');
  expect((await send()).tags).toEqual([{ host: 'pi', session: 'ses_pi', label: 'Pi' }]);
});

test.skipIf(!hasDom)("a phone: Add instead puts the named agent in To, and a tap on its row takes it out, its name plain words", async () => {
  await open({ session: 'ses_claude' }, true);
  await tag('Split this with ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('add');
  expect(inTo()).toContain('Claude Code in ledger and Codex in ledger');
  await choose('[data-compose-to]', 'ses_codex');
  await until(() => !inTo().includes('Codex'), 'Codex taken out');
  expect(chips()).toEqual([]);
  expect(await send()).not.toHaveProperty('tags');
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

test.skipIf(!hasDom)("To's list wins over the names in the words", async () => {
  await open();
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  // Another agent chosen in Pi's place: Pi is out, though its name stands.
  await choose('[data-compose-to]', 'ses_claude');
  await until(() => inTo().includes('Claude Code'), 'Claude Code in To');
  expect(line()).toBeNull();
  expect(chips()).toEqual([]);
  // Pi chosen by hand stays, whatever the words name next.
  await choose('[data-compose-to]', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To by hand');
  expect(chips()).toEqual(['@Pi']);
  await tag('Ask ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_pi' });
  expect(body.tags).toEqual([CODEX]);
});

test.skipIf(!hasDom)('the name that filled To gone, an agent added with + is To, never one taken out', async () => {
  adoptSwarmOn(true);
  await open();
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  await tag('@Pi and ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('add');
  await choose('[data-compose-to-several]', 'ses_codex');
  await until(() => !inTo().includes('Codex'), 'Codex taken out');
  await choose('[data-compose-add-agent]', 'ses_claude');
  await until(() => inTo().includes('Claude Code'), 'Claude Code added');
  await type('and @Codex look at the refunds');
  await until(() => !inTo().includes('Pi'), 'Pi out of To');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_claude' });
  expect(body).not.toHaveProperty('tags');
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

test.skipIf(!hasDom)('a Send refused by name, pressed again: its own key, since the outbox answers the refused one with the refusal for good', async () => {
  link();
  await open({ draft: draftOf('Ask @Codex about the refunds', { to: null, tags: [{ session: 'ses_codex', label: 'Codex' }] }) });
  await chooseOn(LAPTOP, 'ses_far');
  click(document.querySelector('[data-compose-session="ses_far"]'));
  await until(() => inTo().includes('Porter'), 'Porter in To');
  goneThere = true;
  const there = () => posts.filter((p) => p.path === `/api/inbox/m/${LAPTOP}/messages`).map((p) => p.body.idempotency_key);
  click(inDialog('[data-compose-send]'));
  await until(() => inDialog('[data-compose-error]') !== null, 'the refusal');
  goneThere = false;
  click(inDialog('[data-compose-send]'));
  await until(() => there().length === 2, 'the second Send');
  expect(there()[1]).not.toBe(there()[0] as string);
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

test.skipIf(!hasDom)('Send to it instead is for the agent the line names, not one that ended', async () => {
  await open({ session: 'ses_claude' });
  await tag('Over to ', 'co', 'ses_codex');
  await tag(`${words().value} or `, 'pi', 'ses_pi');
  await until(() => line() === 'ask', 'the line');
  running = running.filter((s) => s.session !== 'ses_codex');
  await readAgain();
  await until(() => offers().includes('handoff'), 'one agent on the line');
  instead('handoff');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_pi' });
  // The one that ended is named still: the Inbox says so, and nothing goes to Pi alone unsaid.
  expect(body.tags).toEqual([CODEX]);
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

test.skipIf(!hasDom)('Send to it instead ended by taking every name out: an agent added with + is To again, never nobody', async () => {
  adoptSwarmOn(true);
  await open();
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  await choose('[data-compose-add-agent]', 'ses_claude');
  await until(() => inTo().includes('Claude Code'), 'Claude Code added');
  await tag('@Pi or ', 'co', 'ses_codex');
  await until(() => line() === 'ask', 'the line');
  instead('handoff');
  await type('Look at the refunds');
  await until(() => inTo().includes('Claude Code'), 'Claude Code in To');
  expect((await send()).to).toMatchObject({ session: 'ses_claude' });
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
