/**
 * `@` in New message (compose/useComposeTags.tsx over swarm/useSwarmPicks.tsx, wired into the real ComposeDialog over
 * a mocked fetch). What this catches: a pick that names an agent in the words and doesn't hand it the message (To and
 * Send without it); a pick that turns Swarm on; an agent still in To after its name left the words, or back in To after
 * the person took it out in To's list; a reopened draft that lost the agents its words name; and `@` offering agents
 * while Swarm is off, when the server refuses several.
 *
 * DOM-gated: runs under DOM_TESTS=1 (happy-dom), from tests/dom-test-list.txt. Fetch is mocked: no server.
 */
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DraftView } from '../api';

const hasDom = typeof document !== 'undefined';
const { ComposeDialog } = (hasDom ? await import('../compose/ComposeDialog') : {}) as typeof import('../compose/ComposeDialog');
const { adoptSwarmOn } = (hasDom ? await import('./swarmOn') : {}) as typeof import('./swarmOn');

const PROJECT = { id: 'prj_1', name: 'ledger', root: '/work/ledger' };
const live = (session: string, host: string) => ({ session, host, started_at: '2026-11-24T14:00:00.000Z', last_seen_at: '2026-11-24T15:00:00.000Z', busy: false, idle_since: null, last_thread: null });

let root: Root | null = null;
let host: HTMLElement | null = null;
let savedFetch: typeof fetch;
let posts: { path: string; body: Record<string, unknown> }[] = [];

beforeEach(() => {
  if (!hasDom) return;
  posts = [];
  savedFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    if (init?.method === 'POST') {
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      posts.push({ path, body });
      if (path === '/api/inbox/messages') return Response.json({ thread_id: 'msg_01M4XXVG0ZCPSD10B1KPG7DPMZ' });
      if (path.includes('/drafts/')) return Response.json({ draft: { ...draftOf(''), ...body, updated_at: new Date(Date.UTC(2026, 11, 28, 3, 0, posts.length)).toISOString() } });
      if (path.includes('/reveal')) return Response.json({ show: false, reveal: { next: null }, board: { on: false }, steps: { on: false } });
      return Response.json({});
    }
    if (path.startsWith('/api/inbox/sessions')) {
      return Response.json({ serverSession: 's', home: '/home/charlie', projects: [{ project: PROJECT, sessions: [live('ses_claude', 'claude-code'), live('ses_codex', 'codex'), live('ses_pi', 'pi')] }] });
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
});

const draftOf = (body: string, over: Partial<DraftView> = {}): DraftView =>
  ({ v: 1, id: 'drf_01JD5DRAFT0000000000000000', created_at: '2026-12-28T02:00:00.000Z', updated_at: '2026-12-28T02:00:00.000Z', body, to: { host: 'claude-code', session: 'ses_claude', project_root: PROJECT.root, project_name: PROJECT.name, started_at: null }, project: PROJECT, files: [], status: 'live', ...over }) as DraftView;

const inDialog = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector('dialog[data-compose]')?.querySelector<T>(selector) ?? null;
const words = () => inDialog<HTMLTextAreaElement>('[data-compose-text] textarea')!;
const offered = () => [...document.querySelectorAll<HTMLElement>('[data-tag-option]')].map((el) => el.dataset.tagOption);
const inTo = () => inDialog('[data-compose-to]')?.getAttribute('aria-label') ?? '';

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

async function open(request: { session?: string; draft?: DraftView } = {}) {
  host = document.createElement('div');
  host.className = 'pn-inbox';
  document.body.appendChild(host);
  act(() => {
    root = createRoot(host!);
    root.render(<ComposeDialog request={request} phone={false} current={null} lastSent={null} home="/home/charlie" onSent={() => {}} onJoined={() => {}} onSaved={() => {}} onDeleted={() => {}} onClose={() => {}} />);
  });
  await until(() => inDialog('[data-compose-to]:not([data-loading])') !== null, 'To');
}

async function send(): Promise<Record<string, unknown>> {
  click(inDialog('[data-compose-send]'));
  await until(() => posts.some((p) => p.path === '/api/inbox/messages'), 'the Send');
  return posts.find((p) => p.path === '/api/inbox/messages')!.body;
}

test.skipIf(!hasDom)('an agent picked with @ joins the one in To, Swarm stays off, and Send hands it the message', async () => {
  adoptSwarmOn(true);
  await open({ session: 'ses_claude' });
  await tag('Split this with ', 'co', 'ses_codex');
  await until(() => inTo().includes('Codex in ledger'), 'Codex in To');
  expect(inTo()).toContain('Claude Code in ledger');
  expect(inDialog('[data-swarm-badge]')?.getAttribute('aria-pressed')).toBe('false');
  // To says who gets the words: no second list of them under the field.
  expect(inDialog('[data-tag-notes]')).toBeNull();
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_claude' });
  expect(body.tags).toEqual([{ host: 'codex', session: 'ses_codex' }]);
  expect(body.body).toContain('@Codex');
});

test.skipIf(!hasDom)('with nobody in To the first agent picked with @ is To, and the second joins it', async () => {
  adoptSwarmOn(true);
  await open();
  await tag('', 'pi', 'ses_pi');
  await until(() => inTo().includes('Pi'), 'Pi in To');
  await tag(words().value, 'co', 'ses_codex');
  await until(() => inTo().includes('Codex'), 'Codex beside it');
  const body = await send();
  expect(body.to).toMatchObject({ session: 'ses_pi' });
  expect(body.tags).toEqual([{ host: 'codex', session: 'ses_codex' }]);
});

test.skipIf(!hasDom)("the agent leaves To with its name; taken out in To's list it stays out while its name stands", async () => {
  adoptSwarmOn(true);
  await open({ session: 'ses_claude' });
  await tag('Ask ', 'co', 'ses_codex');
  await until(() => inTo().includes('Codex'), 'Codex in To');
  await type('Ask ');
  await until(() => !inTo().includes('Codex'), 'Codex out of To');
  await tag('Ask ', 'co', 'ses_codex');
  await until(() => inTo().includes('Codex'), 'Codex in To again');
  click(inDialog('[data-compose-to-several]'));
  click(document.querySelector('[data-compose-session="ses_codex"]'));
  await until(() => !inTo().includes('Codex'), 'Codex taken out');
  await type(`${words().value} about the refunds`);
  expect(inTo()).not.toContain('Codex');
  expect(await send()).not.toHaveProperty('tags');
});

test.skipIf(!hasDom)('a draft keeps the agents its words name, and reopened it has them in To', async () => {
  adoptSwarmOn(true);
  await open({ draft: draftOf('Ask @Codex about the refunds', { tags: [{ session: 'ses_codex', label: 'Codex' }] }) });
  await until(() => inTo().includes('Codex'), 'Codex in To');
  await type('Ask @Codex about the refunds today');
  await until(() => posts.some((p) => p.path.includes('/drafts/')), 'the save');
  expect(posts.find((p) => p.path.includes('/drafts/'))!.body.tags).toEqual([{ session: 'ses_codex', label: 'Codex' }]);
  expect((await send()).tags).toEqual([{ host: 'codex', session: 'ses_codex' }]);
});

test.skipIf(!hasDom)('Swarm off: @ is plain text', async () => {
  await open({ session: 'ses_claude' });
  await type('Ask @co');
  await act(async () => {
    await new Promise((r) => setTimeout(r, 60));
  });
  expect(document.querySelector('[data-tag-picker]')).toBeNull();
  expect(await send()).not.toHaveProperty('tags');
});
