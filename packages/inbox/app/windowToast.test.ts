/** When the window's toast comes, waits and goes (useWindowToast.ts), and that the live region says every one of two at once. */
import { afterEach, beforeEach, expect, jest, test } from 'bun:test';
import { InboxApiError } from '../api';
import { errorToast } from '../toastError';
import { createLiveWords } from './liveWords';
import { createWindowToast } from './useWindowToast';

beforeEach(() => void jest.useFakeTimers());
afterEach(() => void jest.useRealTimers());

const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};
const start = () => createWindowToast(() => {});
const up = (toasts: ReturnType<typeof start>) => toasts.get()?.toast.lead ?? null;

test('it leaves by itself, never while held, and never the moment it is let go', () => {
  const toasts = start();
  toasts.show({ icon: 'archive', lead: 'Archived', onUndo: () => {} });
  jest.advanceTimersByTime(6_900);
  toasts.hold('pointer', true);
  toasts.hold('focus', true);
  jest.advanceTimersByTime(60_000);
  toasts.hold('pointer', false);
  jest.advanceTimersByTime(60_000);
  expect(up(toasts)).toBe('Archived');
  toasts.hold('focus', false);
  jest.advanceTimersByTime(1_400);
  expect(up(toasts)).toBe('Archived');
  jest.advanceTimersByTime(200);
  expect(up(toasts)).toBeNull();
});

test('a problem stays until it is closed', () => {
  const toasts = start();
  toasts.show({ icon: 'warn', lead: 'The thread did not change.' });
  jest.advanceTimersByTime(600_000);
  expect(up(toasts)).toBe('The thread did not change.');
  toasts.dismiss();
  expect(up(toasts)).toBeNull();
});

test('an Undo comes back after news that took its place, and not after the next thing done', () => {
  const toasts = start();
  let undone = '';
  toasts.show({ icon: 'archive', lead: 'Archived', onUndo: () => void (undone += 'a') });
  toasts.show({ icon: 'check', lead: 'Link copied' }, 2_000);
  expect(up(toasts)).toBe('Link copied');
  jest.advanceTimersByTime(2_100);
  expect(up(toasts)).toBe('Archived');
  toasts.show({ icon: 'check', lead: 'Marked read', onUndo: () => void (undone += 'r') });
  toasts.undo();
  expect(undone).toBe('r');
  expect(up(toasts)).toBeNull();
});

test('an Undo runs once however often it is pressed, and says it is on its way', async () => {
  const toasts = start();
  let runs = 0;
  let end = (_: unknown) => {};
  toasts.show({ icon: 'archive', lead: 'Archived', onUndo: () => (runs++, new Promise((resolve) => (end = resolve))) });
  toasts.undo();
  toasts.undo();
  expect([runs, toasts.get()?.busy]).toEqual([1, true]);
  // Longer than the toast's own time: it waits for the answer.
  jest.advanceTimersByTime(9_000);
  expect(up(toasts)).toBe('Archived');
  end(undefined);
  await settle();
  expect(up(toasts)).toBeNull();
});

test('an Undo that did not go offers Try again on what it said, which runs the Undo again', async () => {
  const toasts = start();
  let tries = 0;
  toasts.show({
    icon: 'archive',
    lead: 'Archived',
    onUndo: async () => {
      if (++tries > 2) return;
      return toasts.show({ icon: 'warn', lead: 'The Inbox did not answer.' });
    },
  });
  toasts.undo();
  await settle();
  for (const at of [1, 2]) {
    expect([tries, up(toasts), toasts.get()?.toast.action?.label]).toEqual([at, 'The Inbox did not answer.', 'Try again']);
    toasts.get()!.toast.action!.onPress();
    await settle();
  }
  expect([tries, up(toasts)]).toEqual([3, null]);
});

test('a reaction made while a problem is up is undone by Z, and one Z cannot reach is not said to be', () => {
  const said: [string, boolean][] = [];
  const toasts = createWindowToast((toast) => void said.push([toast.lead, !!toast.onUndo]));
  let undone = '';
  toasts.show({ icon: 'warn', lead: 'The Inbox did not answer.' });
  toasts.show({ hidden: true, icon: 'thumb', lead: 'Looks good', onUndo: () => void (undone += 'g') });
  expect([up(toasts), toasts.canUndo()]).toEqual(['The Inbox did not answer.', true]);
  toasts.undo();
  expect([undone, up(toasts), toasts.canUndo()]).toEqual(['g', 'The Inbox did not answer.', false]);
  toasts.show({ icon: 'archive', lead: 'Archived', onUndo: () => void (undone += 'a') });
  toasts.show({ hidden: true, icon: 'thumb', lead: 'Heart', onUndo: () => void (undone += 'h') });
  toasts.undo();
  expect(undone).toBe('ga');
  expect(said.slice(1)).toEqual([['Looks good', true], ['Archived', true], ['Heart', false]]);
});

test('an Undo with the server’s end goes by it, held or under a problem, and a refusal that stands offers no Try again', async () => {
  const toasts = start();
  let undone = 0;
  const sent = () => toasts.show({ icon: 'thumb', lead: 'Looks good', until: Date.now() + 9_500, onUndo: () => void undone++ });
  sent();
  toasts.hold('pointer', true);
  jest.advanceTimersByTime(9_600);
  expect(up(toasts)).toBeNull();
  toasts.hold('pointer', false);
  sent();
  toasts.show({ icon: 'warn', lead: 'The Inbox did not answer.' });
  jest.advanceTimersByTime(9_600);
  toasts.dismiss();
  expect([up(toasts), undone]).toEqual([null, 0]);
  toasts.show({ icon: 'thumb', lead: 'Looks good', onUndo: async () => toasts.show(errorToast(new InboxApiError(409, 'ack_sent', 'This reaction was sent already; it can’t be taken back.'), '')) });
  toasts.undo();
  await settle();
  expect(toasts.get()?.toast.icon).toBe('warn');
  expect(toasts.get()?.toast.action).toBeUndefined();
});

test('what stays comes back after anything that took its place, with the time it had left; an answer that comes late ends no Undo', () => {
  const toasts = start();
  toasts.show({ icon: 'clock', lead: 'Starts when it is back', stays: true, action: { label: 'Cancel', onPress: () => {} } }, 12_000);
  jest.advanceTimersByTime(4_000);
  toasts.show({ icon: 'archive', lead: 'Archived', onUndo: () => {} });
  toasts.show({ hidden: true, icon: 'thumb', lead: 'Heart', onUndo: () => {} });
  toasts.show({ icon: 'check', lead: 'Sent to Pi', late: true, action: { label: 'Open', onPress: () => {} } });
  const seen = [up(toasts)];
  for (const wait of [7_000, 7_000, 7_900]) {
    jest.advanceTimersByTime(wait);
    seen.push(up(toasts));
  }
  expect(seen).toEqual(['Sent to Pi', 'Archived', 'Starts when it is back', 'Starts when it is back']);
  jest.advanceTimersByTime(200);
  expect(up(toasts)).toBeNull();
});

const heldSend = (lead: string, onPress: () => unknown = () => {}) => ({ icon: 'clock' as const, lead, stays: true as const, action: { label: 'Cancel', onPress: () => void onPress() } });
const refusal = (lead: string) => ({ icon: 'warn' as const, lead, stays: true as const, action: { label: 'Reopen', onPress: () => {} } });

test('what stays goes by its own id only: another action that takes the toast on screen away, or a cleared window, leaves it', () => {
  const toasts = start();
  const id = toasts.show(heldSend('Starts when it is back'), 12_000);
  toasts.dismiss();
  toasts.clear();
  expect(up(toasts)).toBe('Starts when it is back');
  toasts.dismiss(id!);
  expect(up(toasts)).toBeNull();
});

test('put aside, what stays is off the screen and its time stands still; it is there again after, and said once in all', () => {
  const said: string[] = [];
  const toasts = createWindowToast((toast) => void said.push(toast.lead));
  let pressed = 0;
  toasts.show(heldSend('Starts when it is back', () => pressed++), 12_000);
  toasts.putAside((toast) => toast.stays === true);
  expect(up(toasts)).toBeNull();
  // One that comes meanwhile waits too, and is said as it is first on screen: nobody could act on it before.
  toasts.show(refusal('Not sent.'));
  jest.advanceTimersByTime(60_000);
  toasts.show({ icon: 'check', lead: 'Link copied' }, 2_000);
  expect([up(toasts), ...said]).toEqual(['Link copied', 'Starts when it is back', 'Link copied']);
  jest.advanceTimersByTime(2_100);
  toasts.putAside(null);
  expect(up(toasts)).toBe('Starts when it is back');
  // Nothing was in its place, so a press is meant for it.
  toasts.get()!.toast.action!.onPress();
  expect(pressed).toBe(1);
  jest.advanceTimersByTime(11_900);
  expect(up(toasts)).toBe('Starts when it is back');
  jest.advanceTimersByTime(200);
  expect(up(toasts)).toBe('Not sent.');
  toasts.show({ icon: 'check', lead: 'Link copied' }, 2_000);
  jest.advanceTimersByTime(2_100);
  expect([up(toasts), ...said]).toEqual(['Not sent.', 'Starts when it is back', 'Link copied', 'Not sent.', 'Link copied']);
});

test('a refusal has no end, so it comes after what has one: an Undo that is up can still be pressed', () => {
  const toasts = start();
  let undone = 0;
  toasts.show({ icon: 'archive', lead: 'Archived', onUndo: () => void undone++ });
  toasts.show({ icon: 'clock', lead: 'Sending to Pi' }, 60_000);
  toasts.show(refusal('Not sent.'));
  expect(up(toasts)).toBe('Archived');
  toasts.undo();
  expect(undone).toBe(1);
  expect(up(toasts)).toBe('Not sent.');
});

test('two held Sends, Cancel pressed twice: the second press, on the one that came back in its place, does nothing', () => {
  const toasts = start();
  const cancelled: string[] = [];
  for (const lead of ['First', 'Second']) {
    const id = toasts.show(heldSend(lead, () => (toasts.dismiss(id!), cancelled.push(lead))), 12_000);
  }
  toasts.get()!.toast.action!.onPress();
  jest.advanceTimersByTime(250);
  toasts.get()!.toast.action!.onPress();
  toasts.close(toasts.get()!.toast.id);
  expect([up(toasts), ...cancelled]).toEqual(['First', 'Second']);
  jest.advanceTimersByTime(250);
  toasts.get()!.toast.action!.onPress();
  expect([up(toasts), ...cancelled]).toEqual([null, 'Second', 'First']);
});

test('two things said at once are both said', () => {
  const words = createLiveWords();
  const said: string[] = [];
  words.subscribe(() => words.get() && said.push(words.get()));
  words.say('Archived.');
  words.say('Marked read.');
  jest.advanceTimersByTime(3_000);
  expect(said).toEqual(['Archived.', 'Marked read.']);
});
