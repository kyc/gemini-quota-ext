/** popup / background / content script 之间的消息协议。 */

/** popup → background：刷新所有 Gemini 标签页里的用量。 */
export type RefreshRequest = { type: 'refresh-usage' };

/** background → content script：就地刷新（同一个载荷）。 */
export type RefreshContentRequest = { type: 'refresh-usage' };

export type RefreshReply = {
  /** 有多少个标签页成功响应。 */
  refreshed: number;
  /** 找到了多少个 Gemini 标签页。 */
  tabs: number;
};

export const REFRESH_MESSAGE: RefreshRequest = { type: 'refresh-usage' };
