/**
 * New message closes as Send is pressed (compose/composeAway.ts), as the window draws it: the whole window (InboxApp)
 * over a REAL Inbox server in a temp data dir (tests/helpers/inbox-dom-server.ts), its Sends held or refused here.
 *
 * What this catches: the modal dialog covering the window until the Inbox answers; words that are on no draft while
 * the Send is out, or a draft left behind once it went; a refusal nobody hears of; a Reopen that lost something (the
 * agent to start, its model and place, the extra agents, the Board, the name, the files, the time) or that misses the
 * step the refusal asks for; a second New message sharing anything with the one on its way.
 *
 * DOM-gated: runs under DOM_TESTS=1 (happy-dom), from tests/dom-test-list.txt.
 */
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NO_BROWSER } from '../../tests/helpers/no-browser';
import { SERVER_SCRIPT } from '../../tests/helpers/inbox-dom-server-script';
import type { AwayCompose, ComposeSending } from './compose/composeAway';
import { createWindowToast } from './app/useWindowToast';

const hasDom = typeof document !== 'undefined';
const { InboxApp } = (hasDom ? await import('./App') : {}) as typeof import('./App');
const { useAwayToasts, useComposeAway } = (hasDom ? await import('./compose/composeAway') : {}) as typeof import('./compose/composeAway');
const { COMPOSE_BOARD_CHOICE_KEY } = (hasDom ? await import('./compose/model') : {}) as typeof import('./compose/model');
const { laterArm, laterArmedAt, laterDisarm } = (hasDom ? await import('./data/later') : {}) as typeof import('./data/later');
const { setSkillScope, withProjectSkills } = (hasDom ? await import('./data/skillScope') : {}) as typeof import('./data/skillScope');

type Answer = { status: number; body: Record<string, unknown> };
type Sent = Record<string, unknown> & { to: { launch?: Record<string, unknown> }; body: string; idempotency_key: string; draft_id?: string };

let child: ReturnType<typeof Bun.spawn> | null = null;
let port = 0;
let dir: string | null = null;
let project = { id: '', root: '' };
let root: Root | null = null;
let host: HTMLElement | null = null;
let savedFetch: typeof fetch;
let savedEventSource: unknown;
/** The Sends, in order, and what each is answered with (null: the Inbox itself answers). */
let sends: Sent[];
let answerSend: (send: Sent) => Promise<Answer | null> | Answer | null;
/** What the sessions read says can be started (the test Inbox starts nothing). */
let launch: Record<string, unknown> | null;
/** The threads an older computer's row was told of, as the one that asks for its update. */
let asks: string[];
let refuseDrafts: boolean;
let refuseLater: Answer | null;
/** The answer to a draft's save waits for this. */
let slowDrafts: Promise<unknown> | null;
/** Every read, by its path. */
let reads: string[];
/** The window's own event stream: what the Inbox says of its own accord. */
const hears = new Map<string, Set<(event: unknown) => void>>();
const frame = (name: string, data: unknown) => act(() => hears.get(name)?.forEach((hear) => hear({ data: JSON.stringify(data), lastEventId: '' })));
/** A linked computer's launch block (null: no computer is linked), answered through the forward. */
let mini: Record<string, unknown> | null;
let miniUpdate: Record<string, unknown> | undefined;
const SELF = 'ibx_01ARZ3NDEKTSV4RRFFQ69G5FAV';
const MINI = 'ibx_01ARZ3NDEKTSV4RRFFQ69G5FAW';
const machine = (id: string, name: string, over = {}) => ({ id, name, self: false, state: 'online', since: '2026-12-01T09:00:00.000Z', reason: null, version: '0.29.0', address: null, both_ways: true, waiting: 0, list_cursor: 1, snoozes: true, launch: true, ...over });

const machines = () => [machine(SELF, 'MacBook', { self: true, launch: null }), machine(MINI, 'Mac mini', { update: miniUpdate })];

function loopback(path: string, method = 'GET', body?: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> {
  return new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { 'Content-Type': 'application/json', Host: `127.0.0.1:${port}`, ...headers } }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', fail);
    if (body) req.write(body);
    req.end();
  });
}
const read = async <T,>(path: string) => JSON.parse((await loopback(path)).text) as T;

/** One poll from an agent connection working in the project: the session is live for 30 s after it. */
async function poll(session: string, hostName: string) {
  const { token } = JSON.parse(readFileSync(join(dir!, 'data', 'inbox', 'inbox.json'), 'utf8')) as { token: string };
  const answer = await loopback('/api/inbox/bridge/poll', 'POST', JSON.stringify({ session, host: hostName, waitMs: 0, project_path: project.root, started_at: Date.now() - 60_000, busy: false }), { Authorization: `Bearer ${token}` });
  expect(answer.status).toBe(200);
}

beforeAll(async () => {
  if (!hasDom) return;
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'plannotator-inbox-send-closes-')));
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin', 'tailscale'), '#!/bin/sh\nexit 1\n');
  chmodSync(join(dir, 'bin', 'tailscale'), 0o755);
  child = Bun.spawn(['bun', SERVER_SCRIPT, join(dir, 'data'), join(dir, 'projects'), '1'], {
    env: { ...process.env, DOM_TESTS: '0', PLANNOTATOR_DATA_DIR: join(dir, 'data'), HOME: dir, PATH: `${join(dir, 'bin')}:${process.env.PATH}`, PLANNOTATOR_INBOX_CONNECT: '0', PLANNOTATOR_BROWSER: NO_BROWSER },
    stdout: 'pipe',
    stderr: 'inherit',
  });
  const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
  let line = '';
  while (!line.includes('\n')) {
    const { value, done } = await reader.read();
    if (done) throw new Error('the Inbox did not start');
    line += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  port = (JSON.parse(line.trim()) as { port: number }).port;
  project = (await read<{ projects: { id: string; root: string }[] }>('/api/inbox/projects')).projects[0]!;
});

afterAll(async () => {
  if (!hasDom) return;
  child?.kill();
  await child?.exited;
  if (dir) rmSync(dir, { recursive: true, force: true });
});

beforeEach(async () => {
  if (!hasDom) return;
  sends = [];
  asks = [];
  answerSend = () => null;
  launch = null;
  refuseDrafts = false;
  refuseLater = null;
  slowDrafts = null;
  reads = [];
  hears.clear();
  mini = null;
  miniUpdate = undefined;
  savedFetch = globalThis.fetch;
  const json = ({ status, body }: Answer) => Response.json(body, { status });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? String(init.body) : undefined;
    if (method === 'GET') reads.push(path);
    if (path === `/api/inbox/machines/${MINI}/update/asked`) return (asks.push(JSON.parse(body!).thread_id), json({ status: 200, body: {} }));
    if (mini && path.startsWith('/api/inbox/machines')) return json({ status: 200, body: { self: SELF, machines: machines() } });
    if (mini && path.startsWith(`/api/inbox/m/${MINI}/sessions`)) return json({ status: 200, body: { serverSession: 't', home: '/Users/mini', projects: [], launch: mini } });
    if (method === 'POST' && (path === '/api/inbox/messages' || path === `/api/inbox/m/${MINI}/messages`)) {
      const send = JSON.parse(body!) as Sent;
      sends.push(send);
      const said = await answerSend(send);
      if (said) return json(said);
    }
    if (method === 'POST' && path === '/api/inbox/later' && refuseLater) return json(refuseLater);
    if (method === 'POST' && refuseDrafts && /\/drafts\/[^/]+$/.test(path)) return json({ status: 500, body: { code: 'internal', error: 'No room.' } });
    if (path === '/api/inbox/outbox/k1') return json({ status: 200, body: { entry: HELD.body.outbox } });
    if (path === '/api/inbox/skills?thread=msg_open') return json({ status: 200, body: { project_skills: [{ name: 'ship-it', root: 'universal', dir: '/work/.agents/skills/ship-it' }] } });
    const answer = await loopback(path, method, body);
    if (slowDrafts && method === 'POST' && /\/drafts\/[^/]+$/.test(path)) await slowDrafts;
    if (launch && path.startsWith('/api/inbox/sessions')) return json({ status: answer.status, body: { ...JSON.parse(answer.text), launch } });
    // The list names every linked computer.
    if (mini && miniUpdate && answer.text.includes('"sections"')) return json({ status: answer.status, body: { ...JSON.parse(answer.text), machines: machines() } });
    return new Response(answer.text, { status: answer.status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  savedEventSource = (globalThis as Record<string, unknown>).EventSource;
  (globalThis as Record<string, unknown>).EventSource = class {
    addEventListener(name: string, hear: (event: unknown) => void) {
      hears.set(name, (hears.get(name) ?? new Set()).add(hear));
    }
    close() {}
  };
  await poll('ses_a', 'claude-code');
  await poll('ses_b', 'pi');
});

afterEach(async () => {
  if (!hasDom) return;
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  globalThis.fetch = savedFetch;
  (globalThis as Record<string, unknown>).EventSource = savedEventSource;
  laterDisarm('compose');
  setSkillScope(null);
  // The Board choice is remembered in the browser: left on, a later test's Send takes it or not as the settings happen to load.
  localStorage.removeItem(COMPOSE_BOARD_CHOICE_KEY);
  const { serverSession, drafts: left } = await read<{ serverSession: string; drafts: { id: string }[] }>('/api/inbox/drafts');
  for (const draft of left) await loopback(`/api/inbox/drafts/${draft.id}/delete`, 'POST', JSON.stringify({ serverSession }));
});

async function until(check: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 200; i++) {
    if (await check()) return;
    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
  }
  throw new Error(`timed out waiting for ${what}`);
}
/** A notice back in the place of another takes no press this long (app/useWindowToast.ts). */
const BACK_MS = 450;
const settle = (ms = 50) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

const dialog = () => document.querySelector('dialog[data-compose]') as HTMLDialogElement | null;
const inDialog = <T extends HTMLElement = HTMLElement>(selector: string) => dialog()?.querySelector<T>(selector) ?? null;
const press = (el: Element | null) => {
  if (!el) throw new Error('nothing to press');
  act(() => (el as HTMLElement).click());
};
const setValue = (el: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(() => {
    el.focus();
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el) as object, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
const type = (words: string) => setValue(inDialog<HTMLTextAreaElement>('textarea')!, words);
const words = () => inDialog<HTMLTextAreaElement>('textarea')!.value;
const toast = () => document.querySelector('[data-inbox-toast] .ib-tell-say')?.textContent ?? null;
const closeToast = () => press(document.querySelector('[data-inbox-toast] [data-toast-dismiss]'));
const toastAction = () => document.querySelector<HTMLButtonElement>('[data-inbox-toast] [data-toast-action]');
const drafts = async () => (await read<{ drafts: { id: string; body: string; thread_name?: string }[] }>('/api/inbox/drafts')).drafts;
const refused = (code: string, error: string): Answer => ({ status: 409, body: { code, error } });

async function renderApp() {
  window.location.hash = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  act(() => {
    root = createRoot(host!);
    root.render(<InboxApp />);
  });
  await until(() => !!host!.querySelector('.ib-side [data-open-compose]'), 'the window');
}
async function openCompose() {
  press(host!.querySelector('.ib-side [data-open-compose]'));
  await until(() => inDialog('button[data-compose-to]:not([data-loading])') !== null, 'New message');
}
async function pick(session: string) {
  press(inDialog('button[data-compose-to]'));
  await until(() => inDialog(`[role="option"][data-compose-session="${session}"]`) !== null, `${session} in the picker`);
  press(inDialog(`[role="option"][data-compose-session="${session}"]`));
  await until(() => inDialog(`[data-compose-to="${session}"]`) !== null, `To names ${session}`);
}
const pressSend = () => press(inDialog('[data-compose-send]'));

/** A Send held until told how it ends. */
function gate() {
  let open!: (answer: Answer | null) => void;
  const answer = new Promise<Answer | null>((done) => (open = done));
  return { answer, open };
}

test.skipIf(!hasDom)('the dialog is gone while the Inbox still checks, the words safe in a draft; once it went, the toast opens the thread and no draft is left', async () => {
  const held = gate();
  answerSend = () => held.answer;
  await renderApp();
  await openCompose();
  await pick('ses_a');
  type('Look at the relay budget.');
  pressSend();
  await until(() => dialog() === null, 'the dialog gone');
  expect(sends).toHaveLength(1);
  // A reload or a crash now: the words are there. In this window they are on their way, not a draft to finish.
  expect((await drafts()).map((d) => d.body)).toEqual(['Look at the relay budget.']);
  await until(() => toast() !== null, 'the toast');
  expect(toast()).toContain('Sending to Claude Code…');
  expect(toastAction()).toBeNull();
  press(host!.querySelector('[data-drafts-nav]'));
  await until(() => host!.querySelector('[data-drafts-page]') !== null, 'the Drafts page, with the Send still out');
  await settle(200);
  expect(host!.querySelector('[data-draft-id]')).toBeNull();

  held.open(null);
  await until(() => toastAction()?.textContent === 'Open', 'the thread');
  expect(toast()).toContain('Sent to Claude Code');
  expect(await drafts()).toEqual([]);
  expect(dialog()).toBeNull();
});

const STARTS = () => ({
  agents: [{ agent: 'claude-code', name: 'Claude Code', choices: { models: ['fable', 'opus'], efforts: ['low', 'high'], effort_word: 'Effort' } }],
  projects: [{ id: project.id, name: 'billing', root: project.root, exists: true }],
  start_in: { default: 'inbox', places: [{ id: 'orca', agents: ['claude-code'], here: true }] },
});
async function pickStart() {
  press(inDialog('button[data-compose-to]'));
  await until(() => inDialog('[data-compose-start="claude-code"]') !== null, 'the start row');
  press(inDialog('[data-compose-start="claude-code"]'));
  await until(() => inDialog('[data-compose-to="start"]') !== null, 'To names the start');
}

test.skipIf(!hasDom)('refused: the toast gives the reason, the draft is there, and Reopen brings back all of it, so the next Send is the same one', async () => {
  const { serverSession } = await read<{ serverSession: string }>('/api/inbox/settings');
  expect((await loopback('/api/inbox/settings', 'POST', JSON.stringify({ serverSession, board: { on: true }, experimental: { swarm: true } }))).status).toBe(200);
  await loopback('/api/inbox/board/intro', 'POST', '{}');
  launch = STARTS();
  answerSend = () => refused('agent_unavailable', "Claude Code can't be started here: claude is not on the PATH.");
  await renderApp();
  await openCompose();
  await pickStart();
  press(inDialog('[data-compose-choice]'));
  await until(() => inDialog('[data-compose-choice-value="opus"]') !== null, 'the models');
  press(inDialog('[data-compose-choice-value="opus"]'));
  press(inDialog('[data-compose-choice]'));
  press(inDialog('[data-compose-starts-in]'));
  await until(() => inDialog('[data-compose-starts-in-value="orca"]') !== null, 'the places');
  press(inDialog('[data-compose-starts-in-value="orca"]'));
  await until(() => inDialog('[data-compose-add-agent]') !== null, 'Add an agent');
  press(inDialog('[data-compose-add-agent]'));
  await until(() => inDialog('[role="option"][data-compose-session="ses_b"]') !== null, 'the other agents');
  press(inDialog('[role="option"][data-compose-session="ses_b"]'));
  await until(() => inDialog('[data-compose-board]') !== null, 'the Board chip');
  if (inDialog('[data-compose-board]')!.getAttribute('aria-pressed') !== 'true') press(inDialog('[data-compose-board]'));
  type('Tidy the harbor retry.');
  setValue(inDialog<HTMLInputElement>('[data-compose-thread-name] input')!, 'Harbor retry');

  pressSend();
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal');
  expect(dialog()).toBeNull();
  expect(toast()).toBe("Not sent. Claude Code can't be started here: claude is not on the PATH.");
  expect(await drafts()).toMatchObject([{ body: 'Tidy the harbor retry.', thread_name: 'Harbor retry' }]);
  expect(sends[0]).toMatchObject({ to: { launch: { agent: 'claude-code', project_id: project.id, model: 'opus', start_in: 'orca' } }, thread_name: 'Harbor retry', board_request: true, tags: [{ host: 'pi', session: 'ses_b' }] });

  press(toastAction());
  await until(() => dialog() !== null, 'the dialog again');
  expect(words()).toBe('Tidy the harbor retry.');
  expect(inDialog('[data-compose-error]')?.textContent).toBe("Claude Code can't be started here: claude is not on the PATH.");
  pressSend();
  await until(() => sends.length === 2, 'the second Send');
  // The same Send to the last field, its key included: the Inbox can never start two agents for one message.
  expect(sends[1]).toEqual(sends[0]!);

  // Its toast missed: the draft's row opens that same dialog, which holds the model and the place a draft does not.
  await until(() => toastAction()?.textContent === 'Reopen', 'the second refusal');
  closeToast();
  await until(() => toast() === null, 'the toast closed');
  press(host!.querySelector('[data-drafts-nav]'));
  await until(() => host!.querySelector('[data-draft-id] .ib-draft-open') !== null, 'the draft row');
  press(host!.querySelector('[data-draft-id] .ib-draft-open'));
  await until(() => dialog() !== null, 'the dialog from its draft');
  pressSend();
  await until(() => sends.length === 3, 'the third Send');
  expect(sends[2]).toEqual(sends[0]!);
}, 20_000);

test.skipIf(!hasDom)('a refusal that asks for a next step: Reopen lands on that step (Trust and start, its warning changed)', async () => {
  launch = { ...STARTS(), agents: [{ agent: 'claude-code', name: 'Claude Code', untrusted: { [project.id]: { folder: project.root, facts: ['Runs 4 hooks'], warns: true } } }] };
  answerSend = () => refused('trust_warning_changed', 'What this folder runs changed. Look again before you trust it.');
  await renderApp();
  await openCompose();
  await pickStart();
  type('Tidy the readme.');
  pressSend();
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal');
  // A press begins outside the details, which close on one while they show.
  act(() => void toastAction()!.dispatchEvent(new Event('pointerdown', { bubbles: true })));
  press(toastAction());
  await until(() => dialog() !== null, 'the dialog again');
  expect(inDialog('[data-compose-trust-circle]')!.getAttribute('aria-expanded')).toBe('true');
  expect(dialog()!.textContent).toContain('What this folder runs changed. Look again before you trust it.');
  expect(inDialog('[data-compose-send]')!.textContent).toContain('Trust and start');
});

test.skipIf(!hasDom)('two at once: the second New message starts empty with its own key and draft; the first one\'s refusal waits for it to close, and neither closes or loses the other', async () => {
  const first = gate();
  const second = gate();
  answerSend = (send) => (send.body.startsWith('First') ? first.answer : second.answer);
  await renderApp();
  await openCompose();
  await pick('ses_a');
  type('First idea.');
  pressSend();
  await until(() => dialog() === null, 'the first on its way');

  await openCompose();
  expect(words()).toBe('');
  expect(inDialog('[data-compose-to="choose"]')).not.toBeNull();
  await pick('ses_b');
  type('Second idea.');
  // The first one fails under the open dialog: the dialog stays as it is, and the refusal can't be reached yet.
  first.open(refused('session_not_live', 'gone'));
  await settle(300);
  expect(words()).toBe('Second idea.');
  expect(inDialog('[data-compose-error]')).toBeNull();
  expect(toastAction()).toBeNull();

  pressSend();
  await until(() => dialog() === null, 'the second on its way');
  expect(sends).toHaveLength(2);
  expect(sends[1]!.idempotency_key).not.toBe(sends[0]!.idempotency_key);
  expect(sends[1]!.draft_id).not.toBe(sends[0]!.draft_id);
  await until(() => toastAction()?.textContent === 'Reopen', "the first one's refusal");
  await settle(200);
  expect(toastAction()?.textContent).toBe('Reopen');
  expect(toast()).toContain('That session is not live any more: nothing was sent.');

  // The second goes and takes the toast's place; the first is still only in its draft, and is offered again.
  second.open(null);
  await until(() => toast()?.includes('Sent to Pi') === true, 'the second sent');
  expect((await drafts()).map((d) => d.body)).toEqual(['First idea.']);
  press(toastAction());
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal offered again');
  await settle(BACK_MS);
  press(toastAction());
  await until(() => dialog() !== null, 'the first again');
  expect(words()).toBe('First idea.');
});

test.skipIf(!hasDom)('words the Inbox could not keep as a draft: the dialog stays until the Send is answered, as nothing else holds them', async () => {
  const held = gate();
  answerSend = () => held.answer;
  refuseDrafts = true;
  await renderApp();
  await openCompose();
  await pick('ses_a');
  type('Kept nowhere else.');
  pressSend();
  await until(() => sends.length === 1, 'the Send');
  await settle(100);
  expect(words()).toBe('Kept nowhere else.');
  held.open(null);
  await until(() => dialog() === null, 'closed once it went');
});

test.skipIf(!hasDom)('Send later goes with its own message: refused and reopened the time is picked again, and a New message opened meanwhile has none', async () => {
  const at = new Date(Date.now() + 86_400_000).toISOString();
  refuseLater = refused('later_blocked', 'Nothing can wait there now.');
  await renderApp();
  await openCompose();
  await pick('ses_a');
  type('For tomorrow.');
  act(() => laterArm('compose', at));
  pressSend();
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal');
  expect(laterArmedAt('compose')).toBeNull();
  press(toastAction());
  await until(() => dialog() !== null, 'the dialog again');
  expect(laterArmedAt('compose')).toBe(at);
  // Taken back, and refused again: another New message's time is not this one's.
  act(() => laterDisarm('compose'));
  answerSend = () => refused('session_not_live', 'gone');
  pressSend();
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal of a Send with no time');
  await openCompose();
  act(() => laterArm('compose', at));
  escape();
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal again');
  press(toastAction());
  await until(() => dialog() !== null, 'the dialog again');
  expect(laterArmedAt('compose')).toBeNull();
  sends = [];
  act(() => laterArm('compose', at));
  // Taken: scheduled, with no "on its way" and no draft left.
  refuseLater = null;
  pressSend();
  await until(() => dialog() === null, 'the dialog gone');
  await until(async () => (await read<{ later: { words: string }[] }>('/api/inbox/later')).later.some((row) => row.words === 'For tomorrow.'), 'the scheduled message');
  await until(async () => (await drafts()).length === 0, 'no draft left');
  expect(laterArmedAt('compose')).toBeNull();
  expect(sends).toEqual([]);
});

test.skipIf(!hasDom)('To on a linked computer: the same. Refused there, Reopen still starts it there; held for it, its own toast follows and no draft is left', async () => {
  launch = STARTS();
  mini = { agents: [{ agent: 'claude-code', name: 'Claude Code' }], projects: [{ id: 'prj_infra', name: 'infra', root: '/Users/mini/code/infra', exists: true }] };
  answerSend = () => refused('agent_unavailable', "Claude Code can't be started on Mac mini.");
  await renderApp();
  await openCompose();
  await pickStart();
  press(inDialog('[data-compose-folder]'));
  await until(() => inDialog('[data-compose-folder-option="prj_infra"]') !== null, "Mac mini's projects");
  press(inDialog('[data-compose-folder-option="prj_infra"]'));
  await until(() => inDialog(`[data-compose-folder] [data-compose-machine="${MINI}"]`) !== null, 'infra on Mac mini');
  type('Rotate the staging password.');
  pressSend();
  await until(() => dialog() === null, 'the dialog gone');
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal');
  // The draft of a New message stays on this computer, wherever it goes.
  expect((await drafts()).map((d) => d.body)).toEqual(['Rotate the staging password.']);
  press(toastAction());
  await until(() => inDialog(`[data-compose-folder] [data-compose-machine="${MINI}"]`) !== null, 'To still on Mac mini');

  answerSend = () => ({ status: 202, body: { outbox: { key: 'k1', machine: MINI, route: 'messages', state: 'queued', queued_at: '2026-12-01T09:00:00.000Z', settled_at: null, status: null, answer: null }, machine: machine(MINI, 'Mac mini', { state: 'offline' }) } });
  pressSend();
  await until(() => toastAction()?.textContent === 'Cancel', 'the held toast');
  expect(dialog()).toBeNull();
  expect(sends[1]).toEqual(sends[0]!);
  await until(async () => (await drafts()).length === 0, 'no draft left');
});

test.skipIf(!hasDom)('a reopened draft with a file: refused, Reopen still has the file, and the next Send carries it', async () => {
  const { serverSession } = await read<{ serverSession: string }>('/api/inbox/settings');
  const up = JSON.parse((await loopback(`/api/inbox/uploads?name=plan.txt&serverSession=${serverSession}`, 'POST', 'the plan')).text) as { upload: { upload_id: string } };
  const id = `drf_${'2'.repeat(26)}`;
  expect((await loopback(`/api/inbox/drafts/${id}`, 'POST', JSON.stringify({ serverSession, body: 'Read the plan.', to: { host: 'claude-code', session: 'ses_a' }, project: { id: project.id, name: 'x', root: project.root }, files: [up.upload.upload_id], base: null }))).status).toBe(200);
  answerSend = () => refused('session_not_live', 'gone');
  await renderApp();
  await until(() => host!.querySelector('[data-drafts-nav]') !== null, 'Drafts');
  press(host!.querySelector('[data-drafts-nav]'));
  await until(() => host!.querySelector(`[data-draft-id="${id}"]`) !== null, 'the draft row');
  press(host!.querySelector(`[data-draft-id="${id}"] .ib-draft-open`));
  await until(() => inDialog('[data-compose-to="ses_a"]') !== null, 'the draft open');
  pressSend();
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal');
  press(toastAction());
  await until(() => dialog() !== null, 'the dialog again');
  expect(dialog()!.textContent).toContain('plan.txt');
  answerSend = () => null;
  pressSend();
  await until(() => toastAction()?.textContent === 'Open', 'sent');
  expect(sends[1]).toEqual(sends[0]!);
  expect(sends[1]!.uploads).toEqual([up.upload.upload_id]);
  expect(await drafts()).toEqual([]);
});

/** A draft written before the window opens, so its row can be deleted there. */
async function keepDraft(body: string, session?: string) {
  const { serverSession } = await read<{ serverSession: string }>('/api/inbox/settings');
  const id = `drf_${'3'.repeat(26)}`;
  expect((await loopback(`/api/inbox/drafts/${id}`, 'POST', JSON.stringify({ serverSession, body, to: session ? { host: 'claude-code', session } : null, project: session ? { id: project.id, name: 'billing', root: project.root } : null, files: [], base: null }))).status).toBe(200);
  return id;
}
const undo = () => document.querySelector('[data-inbox-toast] [data-toast-undo]');

test.skipIf(!hasDom)('an answer that comes while an Undo is on screen is only news: the Undo is there again after it, and works', async () => {
  const id = await keepDraft('An older idea.');
  const held = gate();
  answerSend = () => held.answer;
  await renderApp();
  await openCompose();
  await pick('ses_a');
  type('Look at the relay budget.');
  pressSend();
  await until(() => dialog() === null, 'the dialog gone');
  press(host!.querySelector('[data-drafts-nav]'));
  await until(() => host!.querySelector(`[data-draft-id="${id}"] [data-draft-delete]`) !== null, 'the older draft');
  press(host!.querySelector(`[data-draft-id="${id}"] [data-draft-delete]`));
  await until(() => undo() !== null, 'its Undo');
  held.open(null);
  await until(() => toast()?.includes('Sent to Claude Code') === true, 'the answer');
  closeToast();
  await until(() => undo() !== null, 'the Undo again');
  press(undo());
  await until(async () => (await drafts()).map((d) => d.body).join() === 'An older idea.', 'the deleted draft back');
});

const HELD: Answer = { status: 202, body: { outbox: { key: 'k1', machine: MINI, route: 'messages', state: 'queued', queued_at: '2026-12-01T09:00:00.000Z', settled_at: null, status: null, answer: null }, machine: machine(MINI, 'Mac mini', { state: 'offline' }) } };
const escape = () => act(() => void document.querySelector('dialog[open]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
const goTo = (hash: string) =>
  act(() => {
    window.location.hash = hash;
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
async function openDraftRow() {
  press(host!.querySelector('[data-drafts-nav]'));
  await until(() => host!.querySelector('[data-draft-id] .ib-draft-open') !== null, 'the draft row');
  press(host!.querySelector('[data-draft-id] .ib-draft-open'));
  await until(() => dialog() !== null, 'the dialog from its draft');
}
async function sendToMini(words: string) {
  launch = STARTS();
  mini = { agents: [{ agent: 'claude-code', name: 'Claude Code' }], projects: [{ id: 'prj_infra', name: 'infra', root: '/Users/mini/code/infra', exists: true }] };
  await renderApp();
  await openCompose();
  await pickStart();
  press(inDialog('[data-compose-folder]'));
  await until(() => inDialog('[data-compose-folder-option="prj_infra"]') !== null, "Mac mini's projects");
  press(inDialog('[data-compose-folder-option="prj_infra"]'));
  type(words);
  pressSend();
  await until(() => dialog() === null, 'the dialog gone');
}
async function refuseOne(words: string) {
  answerSend = () => refused('agent_unavailable', 'First reason.');
  await renderApp();
  await openCompose();
  await pick('ses_a');
  type(words);
  pressSend();
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal');
}

test.skipIf(!hasDom)('held for a linked computer while another New message is open: no draft is left, its Cancel can be pressed in that dialog, and is there again after the next Send', async () => {
  const first = gate();
  const second = gate();
  answerSend = (send) => (send.body.startsWith('Rotate') ? first.answer : second.answer);
  await sendToMini('Rotate the staging password.');
  await openCompose();
  first.open(HELD);
  await until(async () => (await drafts()).length === 0, 'the draft done');
  await until(() => toastAction()?.textContent === 'Cancel', 'the held toast');
  expect(dialog()!.contains(toastAction())).toBe(true);
  await pick('ses_a');
  type('Then look at the relay.');
  pressSend();
  await until(() => toast()?.includes('Sending to Claude Code…') === true, 'the second one on its way');
  second.open(null);
  await until(() => toast()?.includes('Sent to Claude Code') === true, "the second one's answer");
  closeToast();
  await until(() => toastAction()?.textContent === 'Cancel', 'the held toast again');
});

test.skipIf(!hasDom)('an answer that comes as the next message is written offers no Open: the thread would open under that one', async () => {
  const first = gate();
  answerSend = () => first.answer;
  await renderApp();
  await openCompose();
  await pick('ses_a');
  type('First idea.');
  pressSend();
  await until(() => dialog() === null, 'the first on its way');
  await openCompose();
  type('Second idea.');
  first.open(null);
  await until(() => toast()?.includes('Sent to Claude Code') === true, 'the answer');
  expect(toastAction()).toBeNull();
  expect(words()).toBe('Second idea.');
});

test.skipIf(!hasDom)("a refusal's toast goes with what it says: opened from its Drafts row and sent again, the window says what that Send does", async () => {
  await refuseOne('Retry me.');
  await openDraftRow();
  await until(() => toast() === null, 'no Reopen in the open dialog');
  const retry = gate();
  answerSend = () => retry.answer;
  pressSend();
  await until(() => toast()?.includes('Sending to Claude Code…') === true, 'on its way again');
  retry.open(refused('agent_unavailable', 'Second reason.'));
  await until(() => toast()?.includes('Second reason.') === true, 'the new reason');
  // Opened and closed again: a Reopen still on screen opens it.
  await openDraftRow();
  escape();
  await until(() => dialog() === null, 'closed');
  await settle(200);
  expect(toast() ?? '').not.toContain('Second reason.');
});

test.skipIf(!hasDom)('the tour is not the place for a refusal or a held Send: both are there again once the tour is left, and an answer meanwhile offers no Open', async () => {
  const later = gate();
  answerSend = (send) => (send.body.startsWith('Rotate') ? HELD : send.body === 'Retry me.' ? refused('agent_unavailable', 'First reason.') : later.answer);
  await sendToMini('Rotate the staging password.');
  await until(() => toastAction()?.textContent === 'Cancel', 'the held Send');
  for (const words of ['Retry me.', 'Then this.']) {
    await openCompose();
    await pick('ses_a');
    type(words);
    pressSend();
    await until(() => dialog() === null, `closed: ${words}`);
  }
  await until(() => sends.length === 3, 'all three sent');
  goTo('#tour=2');
  await settle(500);
  expect(toastAction()).toBeNull();
  later.open(null);
  await until(() => toast()?.includes('Sent to Claude Code') === true, 'the answer, over the tour');
  expect(toastAction()).toBeNull();
  closeToast();
  await settle(200);
  expect(toast()).toBeNull();
  goTo('');
  await until(() => toastAction()?.textContent === 'Cancel', 'the held Send, after the tour');
  await settle(BACK_MS);
  closeToast();
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal, after the tour');
}, 20_000);

test.skipIf(!hasDom)('a held Send that went has nothing to cancel: its notice goes', async () => {
  answerSend = () => HELD;
  await sendToMini('Rotate the staging password.');
  await until(() => toastAction()?.textContent === 'Cancel', 'the held Send');
  frame('outbox', { ...(HELD.body.outbox as object), state: 'sending' });
  await settle(100);
  expect(toastAction()?.textContent).toBe('Cancel');
  frame('outbox', { ...(HELD.body.outbox as object), state: 'delivered' });
  await until(() => toast() === null, 'the notice gone');
});

test.skipIf(!hasDom)('held as something else can be undone: the Undo is there again after it', async () => {
  const id = await keepDraft('An older idea.');
  const held = gate();
  answerSend = () => held.answer;
  await sendToMini('Rotate the staging password.');
  press(host!.querySelector('[data-drafts-nav]'));
  await until(() => host!.querySelector(`[data-draft-id="${id}"] [data-draft-delete]`) !== null, 'the older draft');
  press(host!.querySelector(`[data-draft-id="${id}"] [data-draft-delete]`));
  await until(() => undo() !== null, 'its Undo');
  held.open(HELD);
  await until(() => toastAction()?.textContent === 'Cancel', 'the held Send');
  closeToast();
  await until(() => undo() !== null, 'the Undo again');
});

test.skipIf(!hasDom)('a New message closed with words while a refusal waits: "Draft saved" with its Reopen comes first, the refusal after it', async () => {
  const first = gate();
  answerSend = () => first.answer;
  await renderApp();
  await openCompose();
  await pick('ses_a');
  type('First idea.');
  pressSend();
  await until(() => dialog() === null, 'the first on its way');
  await openCompose();
  type('Second idea.');
  first.open(refused('agent_unavailable', 'First reason.'));
  await settle(200);
  escape();
  await until(() => dialog() === null, 'the second kept');
  await settle(200);
  expect(toast()).toContain('Draft saved');
  expect(toastAction()?.textContent).toBe('Reopen');
  closeToast();
  await until(() => toast()?.includes('First reason.') === true, 'the refusal');
});

test.skipIf(!hasDom)('Escape in the moment after Send, a draft opened and not changed: the refusal is still told, and the draft is still in the list', async () => {
  const id = await keepDraft('An older idea.', 'ses_a');
  answerSend = () => refused('agent_unavailable', 'First reason.');
  await renderApp();
  await until(() => host!.querySelector('[data-drafts-nav]') !== null, 'Drafts');
  await openDraftRow();
  await until(() => inDialog('[data-compose-to="ses_a"]') !== null, 'To read');
  pressSend();
  escape();
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal');
  expect(dialog()).toBeNull();
  await until(() => host!.querySelector(`[data-draft-id="${id}"]`) !== null, 'the draft row');
});

test.skipIf(!hasDom)('words added between Send and the close are on the draft too once it is refused, and its row still opens the message as it was', async () => {
  launch = STARTS();
  answerSend = () => refused('agent_unavailable', 'First reason.');
  const saving = gate();
  await renderApp();
  await openCompose();
  await pickStart();
  slowDrafts = saving.answer;
  type('Tidy the readme.');
  pressSend();
  await until(async () => (await drafts()).length === 1, 'the draft');
  type('Tidy the readme. And the licence.');
  saving.open(null);
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal');
  expect(sends[0]!.body).toBe('Tidy the readme.');
  expect((await drafts()).map((d) => d.body)).toEqual(['Tidy the readme. And the licence.']);
  await openDraftRow();
  expect(inDialog('[data-compose-to="start"]')).not.toBeNull();
});

test.skipIf(!hasDom)('a refused draft changed in another window: its row opens what that window wrote, and the older words are not offered again', async () => {
  await refuseOne('First words.');
  const [draft] = (await read<{ drafts: { id: string; updated_at: string }[] }>('/api/inbox/drafts')).drafts;
  const { serverSession } = await read<{ serverSession: string }>('/api/inbox/settings');
  expect((await loopback(`/api/inbox/drafts/${draft!.id}`, 'POST', JSON.stringify({ serverSession, body: 'Newer words.', to: null, project: null, files: [], base: draft!.updated_at }))).status).toBe(200);
  frame('drafts', { compose: true });
  press(host!.querySelector('[data-drafts-nav]'));
  await until(() => host!.querySelector('[data-draft-id]')?.textContent?.includes('Newer words') === true, 'the newer words in the list');
  await openDraftRow();
  expect(words()).toBe('Newer words.');
  escape();
  await until(() => dialog() === null, 'closed');
  await settle(200);
  expect(toast() ?? '').not.toContain('First reason.');
});

test.skipIf(!hasDom)('a refused draft deleted: nothing offers to reopen it, only its own Undo', async () => {
  await refuseOne('Retry me.');
  press(host!.querySelector('[data-drafts-nav]'));
  await until(() => host!.querySelector('[data-draft-delete]') !== null, 'the draft row');
  press(host!.querySelector('[data-draft-delete]'));
  await until(() => undo() !== null, 'its Undo');
  closeToast();
  await settle(200);
  expect(toast()).toBeNull();
});

test.skipIf(!hasDom)('"Leave page?" is each New message\'s own: one that went never answers for the words in the next', async () => {
  const first = gate();
  answerSend = () => first.answer;
  await renderApp();
  await openCompose();
  await pick('ses_a');
  type('First idea.');
  pressSend();
  await until(() => dialog() === null, 'the first on its way');
  const wouldAsk = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
  expect(wouldAsk()).toBe(false);
  refuseDrafts = true;
  await openCompose();
  type('Second idea.');
  expect(wouldAsk()).toBe(true);
  first.open(null);
  await until(() => toast()?.includes('Sent to Claude Code') === true, 'the first sent');
  expect(wouldAsk()).toBe(true);
});

test.skipIf(!hasDom)("a closed New message reads no sessions and gives the open thread its project's skills back; opened again, it does both", async () => {
  const seen = async () => {
    reads = [];
    // The window is looked at again: what is open reads the live agents at once.
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    await settle(100);
    return { reads: reads.filter((path) => /\/sessions(\?|$)/.test(path)).length, skills: (await withProjectSkills([])).length };
  };
  launch = STARTS();
  mini = { agents: [], projects: [] };
  await refuseOne('Retry me.');
  setSkillScope('msg_open');
  const closed = await seen();
  press(toastAction());
  await until(() => dialog() !== null, 'the dialog again');
  const open = await seen();
  // Closed, the one read left is the window's own.
  expect([closed, open.skills]).toEqual([{ reads: 1, skills: 1 }, 0]);
  expect(open.reads).toBeGreaterThan(closed.reads);
});

test.skipIf(!hasDom)("an older computer asked to update: its row is told of that message's thread, not of another New message's that went there first", async () => {
  launch = STARTS();
  mini = { agents: [{ agent: 'claude-code', name: 'Claude Code' }], projects: [{ id: 'prj_infra', name: 'infra', root: '/Users/mini/code/infra', exists: true }], scratch: { root: '/Users/mini/Plannotator' } };
  miniUpdate = { phase: 'behind', target: '0.30.0', from: '0.29.0', can_update: false, self_update: false };
  const thread = (n: string): Answer => ({ status: 200, body: { thread_id: `msg_${n.repeat(26)}`, message: {}, replayed: false } });
  const ask = gate();
  answerSend = (send) => (send.body.startsWith('Then') ? thread('B') : ask.answer);
  await renderApp();
  goTo('#settings/machines');
  await until(() => document.querySelector('[data-machine-update]') !== null, 'How to update');
  press(document.querySelector('[data-machine-update]'));
  await until(() => document.querySelector('[data-machine-ask-start]') !== null, 'Start an agent there');
  press(document.querySelector('[data-machine-ask-start]'));
  await until(() => inDialog('[data-compose-to="start"]') !== null, 'the ask, to a new agent there');
  pressSend();
  await until(() => dialog() === null, 'the ask on its way');
  await openCompose();
  await pickStart();
  press(inDialog('[data-compose-folder]'));
  await until(() => inDialog('[data-compose-folder-option="prj_infra"]') !== null, "Mac mini's projects");
  press(inDialog('[data-compose-folder-option="prj_infra"]'));
  type('Then this.');
  pressSend();
  await until(() => sends.length === 2, 'both sent');
  await settle(200);
  expect(asks).toEqual([]);
  ask.open(thread('A'));
  await until(() => asks.length > 0, 'the row told');
  expect(asks).toEqual([`msg_${'A'.repeat(26)}`]);
}, 20_000);

test.skipIf(!hasDom)('a reaction made while a refusal is on screen: Z takes it back, as the window says, and the refusal is there again', async () => {
  // Plain news: a message with an open question takes no reaction.
  const call = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'send_message', arguments: { body: 'The import page is in.', project_path: project.root, agent_session: 'ses_a', agent_host: 'claude-code' } } };
  const id = /msg_[0-9A-Z]{26}/.exec((await loopback('/mcp', 'POST', JSON.stringify(call), { Accept: 'application/json, text/event-stream' })).text)![0];
  await refuseOne('Retry me.');
  goTo(`#thread=${id}`);
  const face = () => document.querySelector(`[data-react-face="${id}"]`);
  await until(() => face() !== null, "the agent's message");
  press(face());
  await until(() => document.querySelector(`[data-react-strip="${id}"] button`) !== null, 'the reactions');
  press(document.querySelector(`[data-react-strip="${id}"] button`));
  const reacted = () => document.querySelector(`[data-ack-for="${id}"] .ib-ackemoji`) !== null;
  await until(reacted, 'the reaction');
  await settle(200);
  act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', bubbles: true, cancelable: true })));
  await until(() => !reacted(), 'the reaction taken back');
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal again');
});

test.skipIf(!hasDom)('refused as its place is gone: its Drafts row still opens the message as it was sent, not only its words', async () => {
  const { serverSession } = await read<{ serverSession: string }>('/api/inbox/settings');
  const id = `drf_${'5'.repeat(26)}`;
  launch = { ...STARTS(), start_in: { ...STARTS().start_in, lists: true } };
  expect((await loopback(`/api/inbox/drafts/${id}`, 'POST', JSON.stringify({ serverSession, body: 'Placed.', to: null, project: { id: project.id, name: 'billing', root: project.root }, start_in: 'orca', start_place: { place: { orca_workspace: 'w1' }, name: 'W one' }, files: [], base: null }))).status).toBe(200);
  answerSend = () => refused('place_unavailable', 'That place is gone.');
  await renderApp();
  await until(() => host!.querySelector('[data-drafts-nav]') !== null, 'Drafts');
  await openDraftRow();
  await until(() => inDialog('button[data-compose-to]:not([data-loading])') !== null, 'To read');
  await settle(300);
  await pickStart();
  pressSend();
  await until(() => toastAction()?.textContent === 'Reopen', 'the refusal');
  // Longer than the pause after which an open dialog saves; then the window reads its drafts again.
  await settle(1500);
  goTo('');
  await settle(300);
  press(host!.querySelector('[data-drafts-nav]'));
  await settle(1000);
  await openDraftRow();
  expect(inDialog('[data-compose-to="start"]')).not.toBeNull();
}, 20_000);

/** The toasts alone, over a window that is only its one toast. */
async function drawToasts(refused?: string, sending: Partial<ComposeSending> = {}) {
  const toasts = createWindowToast(() => {});
  const at = { away: null! as ReturnType<typeof useComposeAway>, toasts, up: () => toasts.get()?.toast ?? null };
  const Window = () => {
    at.away = useComposeAway();
    useAwayToasts({ away: at.away, composing: false, tour: false, toasts, onReopen: () => {} });
    return null;
  };
  host = document.createElement('div');
  root = createRoot(host);
  await act(async () => root!.render(<Window />));
  const send = (over: Partial<ComposeSending>) => act(async () => at.away.leave({} as AwayCompose['request'], { draft: null, agent: 'Pi', projectName: 'billing', launched: false, later: false, ...over }, null));
  await send(sending);
  if (refused) await act(async () => at.away.refuse(0, refused));
  return { ...at, send };
}

test.skipIf(!hasDom)('"Sending to…" is said of a Send on its way: not of one that waits for its time, and never over a refusal', async () => {
  const later = await drawToasts(undefined, { later: true });
  await settle(400);
  expect(later.up()).toBeNull();
  await later.send({ agent: 'Codex' });
  await settle(400);
  expect(later.up()?.lead).toBe('Sending to Codex…');
  act(() => root!.unmount());
  const { up, send } = await drawToasts('That did not work.');
  await send({ agent: 'Codex' });
  await settle(400);
  expect(up()?.lead).toBe('Not sent. That did not work.');
});

test.skipIf(!hasDom)('an answer as "on its way" is about to be said: the answer stays, however long the window takes to draw it', async () => {
  const { away, toasts, up } = await drawToasts();
  // Nothing is drawn inside an act: the time for "Sending to…" comes between the answer and its drawing.
  await act(async () => {
    away.take(() => true);
    toasts.show({ icon: 'check', lead: 'Sent to Pi', late: true });
    await new Promise((r) => setTimeout(r, 400));
  });
  expect(up()?.lead).toBe('Sent to Pi');
});

test.skipIf(!hasDom)("a refusal's toast has no time limit, and only Reopen or its \u00d7 end it", async () => {
  const { toasts, up } = await drawToasts('That did not work.');
  expect(up()?.lead).toBe('Not sent. That did not work.');
  // Another action's end takes the window's toast down with it, whichever it is.
  await act(async () => toasts.dismiss());
  expect(up()?.lead).toBe('Not sent. That did not work.');
  await act(async () => toasts.close(up()!.id));
  expect(up()).toBeNull();
});
