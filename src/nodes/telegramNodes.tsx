// Telegram nodes (Phase 6). Registered from App.tsx / types.tsx / run.ts: see INTEGRATION.md.
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type { AFNode } from './types';
import type { NodeResult, RunCtx } from '../lib/run';
import { template } from '../lib/run';
import * as tg from '../lib/telegram';

export const TELEGRAM_KINDS = {
  telegramTrigger: {
    title: 'Telegram message received', group: 'Trigger', color: '#0088cc', inputs: false,
    // ownerChatIds: comma-separated allow-list. Messages from any other chat are ignored.
    defaults: { token: '{{secret.telegram_bot_token}}', ownerChatIds: '', text: '' },
  },
  telegramSend: {
    title: 'Send Telegram message', group: 'Output', color: '#0088cc', inputs: true,
    defaults: { token: '{{secret.telegram_bot_token}}', chatId: '', ownerChatIds: '', text: '{{input}}' },
  },
} as const;

export type TelegramKind = keyof typeof TELEGRAM_KINDS;
export const isTelegramKind = (t?: string): t is TelegramKind => !!t && t in TELEGRAM_KINDS;

function makeView(kind: TelegramKind) {
  const spec = TELEGRAM_KINDS[kind];
  return function TelegramNodeView({ data, selected }: NodeProps<AFNode>) {
    return (
      <div className={'af-node' + (selected ? ' selected' : '') + (data.run ? ' run-' + data.run : '')} style={{ borderTopColor: spec.color }}>
        {data.run && <span className={'af-run-dot ' + data.run} title={data.run} />}
        {spec.inputs && <Handle type="target" position={Position.Left} />}
        <div className="af-node-group" style={{ color: spec.color }}>{spec.group} · Telegram</div>
        <div className="af-node-label">{data.label}</div>
        <Handle type="source" position={Position.Right} />
      </div>
    );
  };
}

export const telegramNodeTypes = {
  telegramTrigger: makeView('telegramTrigger'),
  telegramSend: makeView('telegramSend'),
};

/** Shown under the config panel in App.tsx. */
export const TELEGRAM_HINTS: Record<TelegramKind, string> = {
  telegramTrigger: 'Waits for the next message from an allowed chat ID (yours). Get your ID by messaging the bot, then reading getUpdates, or from @userinfobot. Token comes only from the vault.',
  telegramSend: 'Sends text to a chat. Asks you the first time per chat, and every time for a chat not in the owner allow-list.',
};

/** Run one Telegram node. Returns undefined if the node is not a Telegram node. */
export async function runTelegramNode(node: AFNode, cfg: Record<string, string>, input: string, vars: Record<string, string>, ctx: RunCtx): Promise<Partial<NodeResult> | undefined> {
  const T = (s: string) => template(s, input, vars);
  const tokenRef = cfg.token;
  switch (node.type) {
    case 'telegramTrigger': {
      // Test value typed in the node skips polling (useful in the editor without the phone).
      if (cfg.text) return { output: T(cfg.text) };
      const allow = tg.parseAllowList(cfg.ownerChatIds);
      if (!allow.size) throw new Error('Add your chat ID to "ownerChatIds" first');
      ctx.notify('Waiting for a Telegram message…');
      const m = await tg.nextMessage(allow, ctx.signal, tokenRef);
      vars.telegram_chat_id = String(m.chat.id);
      return { output: m.text || m.caption || (m.voice ? '[voice note]' : '') };
    }
    case 'telegramSend': {
      const chatId = (T(cfg.chatId || '') || vars.telegram_chat_id || '').trim();
      if (!/^-?\d+$/.test(chatId)) throw new Error('Set a numeric chat ID (or put a Telegram trigger before this node)');
      const text = T(cfg.text || '{{input}}');
      if (!text.trim()) throw new Error('Nothing to send');
      tg.checkToken(tokenRef);
      const owner = tg.parseAllowList(cfg.ownerChatIds).has(chatId);
      if (!owner || !tg.isChatApproved(chatId)) {
        const ok = await ctx.approve({
          title: owner ? 'Send to this Telegram chat for the first time?' : 'Send to a chat that is NOT yours?',
          detail: `Chat ${chatId}:\n\n${text.slice(0, 600)}`,
          danger: !owner,
        });
        if (!ok) throw new Error('Sending was not approved');
        if (owner) tg.rememberChatApproved(chatId);
      }
      await tg.sendMessage(chatId, text, tokenRef, ctx.signal);
      return { output: text };
    }
  }
  return undefined;
}
