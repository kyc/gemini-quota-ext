/** 扩展内部消息协议：改动时先改这里的类型，再改两端实现。 */

export const STORAGE_COUNT_KEY = 'pingCount';
export const STORAGE_LAST_PING_KEY = 'lastPingAt';

export type PingRequest = { type: 'ping' };
export type PingReply = { count: number; at: number };

export type Request = PingRequest;
export type Reply = PingReply;

export async function readCount(): Promise<number> {
  const stored = await chrome.storage.local.get(STORAGE_COUNT_KEY);
  const value = stored[STORAGE_COUNT_KEY];
  return typeof value === 'number' ? value : 0;
}
