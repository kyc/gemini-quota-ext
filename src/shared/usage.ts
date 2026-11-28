/**
 * Gemini 用量限额接口的访问与解析。
 * 接口细节与实测记录见 docs/gemini-usage-api.md。
 */

const USAGE_ORIGIN = 'https://gemini.google.com';
const USAGE_PATH_AND_QUERY =
  '/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery' +
  '?query_signature=2%2Foee4e7iJB%2BYlSRDtGuxpv36rfWVddgii370z2JvCuVM%3D' +
  '&variables=%7B%22g1Request%22%3A%7B%22entrypoints%22%3A%5B%22GEMINI_USAGE_SETTINGS_UPGRADE_BANNER%22%2C%22GEMINI_USAGE_SETTINGS_AI_CREDITS_UPSELL_CARD%22%2C%22GEMINI_USAGE_SETTINGS_UPGRADE_AND_CREDITS_BANNER%22%5D%7D%2C%22workspaceRequest%22%3A%7B%22recommendationsForSurfaceRequests%22%3A%5B%7B%22recommendationSurface%22%3A%7B%22rpOnramp%22%3A%22GEMINI_CHAT_USAGE_LIMITS_UPSELL%22%2C%22version%22%3A%221%22%7D%2C%22maxRecommendationCount%22%3A1%7D%5D%7D%7D';

export const USAGE_ENDPOINT = `${USAGE_ORIGIN}${USAGE_PATH_AND_QUERY}`;

/** 根据页面路径拼接多账号前缀（/u/1/ 等），默认账号（/u/0 或无前缀）使用根路径。 */
export function usageEndpointForPath(pathname: string): string {
  const match = /^\/u\/([1-9]\d*)(?:\/|$)/.exec(pathname);
  if (!match) return USAGE_ENDPOINT;
  return `${USAGE_ORIGIN}/u/${match[1]}${USAGE_PATH_AND_QUERY}`;
}

export const USAGE_STATE_KEY = 'usageState';

/** 自动刷新（页面加载或打开 popup）时，快照多久内视为新鲜、跳过重复请求。 */
export const USAGE_FRESH_MS = 60_000;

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
  | { kind: 'signature-expired'; status: number; fetchedAt: number; lastSnapshot?: UsageSnapshot }
  | { kind: 'no-data'; fetchedAt: number }
  | { kind: 'error'; message: string; fetchedAt: number; lastSnapshot?: UsageSnapshot };

/** 判断已有状态是否为仍在新鲜期内的有效快照。 */
export function isFreshUsageState(
  state: UsageState | undefined,
  now = Date.now(),
): boolean {
  if (state?.kind !== 'ok') return false;
  const age = now - state.snapshot.fetchedAt;
  return age >= 0 && age < USAGE_FRESH_MS;
}

/** 按 Gemini 界面规则向上取整（0.85% -> 1%），并消除 IEEE-754 乘法尾差（如 0.14 * 100）。 */
export function toDisplayPercent(percentageUsed: number): number {
  const clamped = Math.min(1, Math.max(0, percentageUsed));
  return Math.min(100, Math.ceil(Number((clamped * 100).toPrecision(12))));
}

/** 解析结果：把「接口出错」和「账号没有数据」分开，避免把前者说成后者。 */
export type ParseResult =
  | { kind: 'ok'; snapshot: UsageSnapshot }
  | { kind: 'no-data' }
  | { kind: 'error'; message: string };

interface GraphqlPool {
  poolType?: unknown;
  percentageUsed?: unknown;
  gxu?: { windowRefreshesAt?: unknown } | null;
}

interface GraphqlPayload {
  errors?: unknown;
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

/** 从 GraphQL 响应的 `errors` 数组里取第一条 message；没有则返回 null。 */
function firstGraphqlError(parsed: unknown): string | null {
  const candidates = Array.isArray(parsed) ? parsed : [parsed];
  for (const candidate of candidates) {
    const errors = (candidate as GraphqlPayload | null)?.errors;
    if (!Array.isArray(errors) || errors.length === 0) continue;
    const first = errors[0] as { message?: unknown } | undefined;
    return typeof first?.message === 'string' ? first.message.slice(0, 200) : 'unknown error';
  }
  return null;
}

/**
 * 解析 GraphQL 响应文本。
 *
 * - 非 JSON / 含 `errors` → `error`（Google 改版返回 HTML、或接口报错）。
 * - JSON 正常但缺 `getUsageInfo` → `no-data`（未登录 / 账号不显示限额）。
 *
 * 两者都不能当成「用量 0%」。
 */
export function parseUsageResponse(text: string, fetchedAt = Date.now()): ParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { kind: 'error', message: '响应不是 JSON（可能被重定向到登录页或错误页）' };
  }

  const first = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!first || typeof first !== 'object' || Array.isArray(first)) {
    return { kind: 'error', message: '响应格式异常（缺少有效的 GraphQL 对象）' };
  }

  // 优先提取 getUsageInfo：persisted query 捆绑了 upsell 字段，
  // 若仅无关字段返回部分 GraphQL errors，不应丢弃已拿到的用量数据。
  const info = (first as GraphqlPayload).data?.viewer?.rpcs?.getUsageInfo;
  if (info && Array.isArray(info.pools)) {
    const pools = info.pools
      .map((pool) => toPool(pool as GraphqlPool))
      .filter((pool): pool is UsagePool => pool !== null);

    if (pools.length > 0) {
      return {
        kind: 'ok',
        snapshot: {
          subscriptionTier:
            typeof info.subscriptionTier === 'string' ? info.subscriptionTier : 'UNKNOWN',
          pools,
          fetchedAt,
        },
      };
    }
  }

  const graphqlError = firstGraphqlError(parsed);
  if (graphqlError) {
    return { kind: 'error', message: `接口返回错误：${graphqlError}` };
  }

  return { kind: 'no-data' };
}
