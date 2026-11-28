import type { UsageState } from './usage';

/** popup → background → content：刷新 Gemini 标签页里的用量。 */
export type RefreshRequest = {
  type: 'refresh-usage';
  /** 为 false 时允许命中 60 秒新鲜缓存；省略或为 true 时强制重新拉取。 */
  force?: boolean;
};

/**
 * content script 对刷新请求的应答。
 * 只要应答返回就说明页面响应了——即使本次拉取失败，也要区别于「页面没响应」，
 * 否则 popup 会把「签名失效」误报成「页面还没准备好」。
 */
export interface RefreshAck {
  kind: UsageState['kind'];
}

export type RefreshReply = {
  /** 有多少个标签页应答了（含失败应答）。 */
  refreshed: number;
  /** 找到了多少个 Gemini 标签页。 */
  tabs: number;
  /** 应答时的状态类别，便于调用方区分结果。 */
  kind?: UsageState['kind'];
};

export const REFRESH_MESSAGE: RefreshRequest = { type: 'refresh-usage' };
export const AUTO_REFRESH_MESSAGE: RefreshRequest = { type: 'refresh-usage', force: false };
