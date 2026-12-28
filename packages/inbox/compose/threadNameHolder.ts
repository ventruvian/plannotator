import type { InboxAuthor } from '@plannotator/core/inbox-types';
import { inboxApi } from '../api';
import { wordsMessage } from '../sendTargets';
import { pinnedState, type PinnedState } from '../pins';
import { INBOX_REPLY_SKILL_AUDIENCE, inboxSkillsBlock, withSkillsBlock } from '../skills';
import type { TagToSend } from '../tags';
import type { ComposeJoined } from './composeResults';
import { hostLabel, joinThreadKey } from './model';

export const THREAD_NAME_TAKEN = 'Another open thread in this project has this name.';

type AgentAuthor = Extract<InboxAuthor, { kind: 'agent' }>;

export interface ThreadNameHolder {
  threadId: string;
  messageId: string;
  name: string;
  agent: string;
  author: AgentAuthor;
  state: PinnedState | null;
}

export async function threadNameHolder(threadId: string): Promise<ThreadNameHolder | null> {
  try {
    const { thread, row } = await inboxApi.thread(threadId, 5000);
    if (thread.resolved_at !== null || thread.thread_name === null) return null;
    const target = wordsMessage(thread);
    const author: AgentAuthor = target.author.kind === 'agent' ? target.author : { kind: 'agent', host: target.to?.host ?? null, session: target.to?.session ?? null, name: null };
    const agent = author.name ?? (author.host ? hostLabel(author.host) : 'That thread’s agent');
    return { threadId, messageId: target.id, name: thread.thread_name, agent, author, state: row ? pinnedState(row) : null };
  } catch {
    return null;
  }
}

/**
 * The message, with its files, into the open thread that has the typed name, as a reply typed in that thread would go
 * (`wordsMessage`, `POST …/reply`): nothing is started and no thread is made. `sent`: `words` as the agent reads them,
 * the mentioned threads referenced; `tags`: the other agents it goes to. Its draft is done, as after a Send.
 */
export async function replyToHolder(holder: ThreadNameHolder, message: { sendKey: string; words: string; sent: string; uploads: string[]; tags: TagToSend[]; draftId: string | null }): Promise<ComposeJoined> {
  const feedback = withSkillsBlock('', await inboxSkillsBlock([message.words], INBOX_REPLY_SKILL_AUDIENCE));
  await inboxApi.reply(holder.messageId, {
    idempotency_key: joinThreadKey(message.sendKey),
    words: message.sent,
    questions: [],
    ...(feedback ? { feedback } : {}),
    ...(message.uploads.length > 0 ? { uploads: message.uploads } : {}),
    ...(message.tags.length > 0 ? { tags: message.tags } : {}),
  });
  if (message.draftId) await inboxApi.deleteDraft(message.draftId).catch(() => {});
  return { threadId: holder.threadId, threadName: holder.name, agent: holder.agent, draftId: message.draftId };
}
