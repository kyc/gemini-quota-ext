/**
 * Gemini 用量限额接口的访问与解析。
 * 接口细节与实测记录见 docs/gemini-usage-api.md。
 */

export const USAGE_ENDPOINT =
  'https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery' +
  '?query_signature=2%2Foee4e7iJB%2BYlSRDtGuxpv36rfWVddgii370z2JvCuVM%3D' +
  '&variables=%7B%22g1Request%22%3A%7B%22entrypoints%22%3A%5B%22GEMINI_USAGE_SETTINGS_UPGRADE_BANNER%22%2C%22GEMINI_USAGE_SETTINGS_AI_CREDITS_UPSELL_CARD%22%2C%22GEMINI_USAGE_SETTINGS_UPGRADE_AND_CREDITS_BANNER%22%5D%7D%2C%22workspaceRequest%22%3A%7B%22recommendationsForSurfaceRequests%22%3A%5B%7B%22recommendationSurface%22%3A%7B%22rpOnramp%22%3A%22GEMINI_CHAT_USAGE_LIMITS_UPSELL%22%2C%22version%22%3A%221%22%7D%2C%22maxRecommendationCount%22%3A1%7D%5D%7D%7D';

export const USAGE_STATE_KEY = 'usageState';

export type PoolType = 'GXU_WEEKLY' | 'GXU_FIVE_HOURLY';

export interface UsagePool {
  poolType: PoolType | string;
  /** 0..1 的小数比例，不是百分数。 */
  percentageUsed: number;
  /** 窗口重置时刻，ISO-8601 UTC。 */
  windowRefreshesAt: string | null;
}

export interface UsageSnapshot {
  subscriptionTier: string;
  pools: UsagePool[];
  fetchedAt: number;
}

export type UsageState =
  | { kind: 'ok'; snapshot: UsageSnapshot }
  | { kind: 'signature-expired'; status: number; fetchedAt: number }
  | { kind: 'no-data'; fetchedAt: number }
  | { kind: 'error'; message: string; fetchedAt: number };

interface GraphqlPool {
  poolType?: unknown;
  percentageUsed?: unknown;
  gxu?: { windowRefreshesAt?: unknown } | null;
}

interface GraphqlPayload {
  data?: {
    viewer?: {
      rpcs?: {
        getUsageInfo?: {
          subscriptionTier?: unknown;
          pools?: unknown;
        } | null;
      } | null;
    } | null;
  } | null;
}

function toPool(raw: GraphqlPool): UsagePool | null {
  if (typeof raw?.poolType !== 'string') return null;
  if (typeof raw.percentageUsed !== 'number' || !Number.isFinite(raw.percentageUsed)) return null;

  const refreshesAt = raw.gxu?.windowRefreshesAt;
  return {
    poolType: raw.poolType,
    // 防御：接口理论上给 0..1，异常值夹到区间内，避免进度条越界。
    percentageUsed: Math.min(1, Math.max(0, raw.percentageUsed)),
    windowRefreshesAt: typeof refreshesAt === 'string' ? refreshesAt : null,
  };
}

/**
 * 解析 GraphQL 响应文本。
 * 返回 null 表示响应里没有 `getUsageInfo`（账号不可见或未登录），
 * 调用方必须当成「无数据」而不是「用量 0%」。
 */
export function parseUsageResponse(text: string, fetchedAt = Date.now()): UsageSnapshot | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }

  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  const info = (first as GraphqlPayload)?.data?.viewer?.rpcs?.getUsageInfo;
  if (!info || !Array.isArray(info.pools)) return null;

  const pools = info.pools
    .map((pool) => toPool(pool as GraphqlPool))
    .filter((pool): pool is UsagePool => pool !== null);

  if (pools.length === 0) return null;

  return {
    subscriptionTier: typeof info.subscriptionTier === 'string' ? info.subscriptionTier : 'UNKNOWN',
    pools,
    fetchedAt,
  };
}
