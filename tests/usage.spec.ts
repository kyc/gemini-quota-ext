import { expect, test } from '@playwright/test';
import {
  isFreshUsageState,
  parseUsageResponse,
  toDisplayPercent,
  USAGE_ENDPOINT,
  USAGE_FRESH_MS,
  usageEndpointForPath,
  type UsageState,
} from '../src/shared/usage';

test.describe('parseUsageResponse', () => {
  test('解析正常数组响应并夹紧异常比例、过滤无效池', () => {
    const payload = [
      {
        data: {
          viewer: {
            rpcs: {
              getUsageInfo: {
                subscriptionTier: 'TIER0',
                pools: [
                  {
                    poolType: 'GXU_WEEKLY',
                    percentageUsed: 1.5,
                    gxu: { windowRefreshesAt: '2026-12-01T00:00:00Z' },
                  },
                  {
                    poolType: 'GXU_FIVE_HOURLY',
                    percentageUsed: -0.2,
                    gxu: null,
                  },
                  {
                    poolType: 'INVALID_NAN',
                    percentageUsed: 'not-a-number',
                  },
                ],
              },
            },
          },
        },
      },
    ];

    const result = parseUsageResponse(JSON.stringify(payload), 12345);
    expect(result).toEqual({
      kind: 'ok',
      snapshot: {
        subscriptionTier: 'TIER0',
        fetchedAt: 12345,
        pools: [
          {
            poolType: 'GXU_WEEKLY',
            percentageUsed: 1,
            windowRefreshesAt: '2026-12-01T00:00:00Z',
          },
          {
            poolType: 'GXU_FIVE_HOURLY',
            percentageUsed: 0,
            windowRefreshesAt: null,
          },
        ],
      },
    });
  });

  test('非 JSON 文本返回 error', () => {
    const result = parseUsageResponse('<!doctype html><title>Sign in</title>');
    expect(result.kind).toBe('error');
  });

  test('合法的非对象 JSON（null / 空数组 / 原始值）返回 error 而非 no-data', () => {
    for (const raw of ['null', '[]', '123', '"oops"', 'true']) {
      const result = parseUsageResponse(raw);
      expect(result.kind, `input=${raw}`).toBe('error');
    }
  });

  test('含 GraphQL errors 且无 getUsageInfo 时返回 error', () => {
    const payload = [{ errors: [{ message: 'UNAUTHENTICATED' }], data: null }];
    const result = parseUsageResponse(JSON.stringify(payload));
    expect(result).toEqual({ kind: 'error', message: '接口返回错误：UNAUTHENTICATED' });
  });

  test('部分字段返回 GraphQL errors 但 getUsageInfo 完整时仍返回 ok', () => {
    const payload = [
      {
        errors: [{ message: 'upsell recommendation unavailable' }],
        data: {
          viewer: {
            rpcs: {
              getUsageInfo: {
                subscriptionTier: 'TIER1',
                pools: [
                  {
                    poolType: 'GXU_WEEKLY',
                    percentageUsed: 0.14,
                    gxu: { windowRefreshesAt: '2026-12-01T00:00:00Z' },
                  },
                ],
              },
            },
          },
        },
      },
    ];

    const result = parseUsageResponse(JSON.stringify(payload), 999);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.snapshot.subscriptionTier).toBe('TIER1');
      expect(result.snapshot.pools).toHaveLength(1);
    }
  });

  test('缺少 getUsageInfo 或 pools 为空时返回 no-data', () => {
    expect(parseUsageResponse(JSON.stringify([{ data: { viewer: { rpcs: {} } } }]))).toEqual({
      kind: 'no-data',
    });
    expect(
      parseUsageResponse(
        JSON.stringify([{ data: { viewer: { rpcs: { getUsageInfo: { pools: [] } } } } }]),
      ),
    ).toEqual({ kind: 'no-data' });
  });
});

test.describe('toDisplayPercent', () => {
  test('向上取整且不受 IEEE-754 乘法精度误差影响', () => {
    expect(toDisplayPercent(0)).toBe(0);
    expect(toDisplayPercent(0.0085)).toBe(1);
    expect(toDisplayPercent(0.00001)).toBe(1);
    expect(toDisplayPercent(0.14)).toBe(14);
    expect(toDisplayPercent(0.28)).toBe(28);
    expect(toDisplayPercent(0.29)).toBe(29);
    expect(toDisplayPercent(0.56)).toBe(56);
    expect(toDisplayPercent(0.57)).toBe(57);
    expect(toDisplayPercent(1)).toBe(100);
    expect(toDisplayPercent(-0.5)).toBe(0);
    expect(toDisplayPercent(1.5)).toBe(100);
  });
});

test.describe('isFreshUsageState', () => {
  const now = 1_700_000_000_000;
  const okAt = (fetchedAt: number): UsageState => ({
    kind: 'ok',
    snapshot: { subscriptionTier: 'TIER0', pools: [], fetchedAt },
  });

  test('仅在 ok 状态且距今 [0, USAGE_FRESH_MS) 内视为新鲜', () => {
    expect(isFreshUsageState(okAt(now), now)).toBe(true);
    expect(isFreshUsageState(okAt(now - (USAGE_FRESH_MS - 1)), now)).toBe(true);
    expect(isFreshUsageState(okAt(now - USAGE_FRESH_MS), now)).toBe(false);
    expect(isFreshUsageState(okAt(now - USAGE_FRESH_MS - 10_000), now)).toBe(false);
    expect(isFreshUsageState(okAt(now + 1_000), now)).toBe(false);
    expect(isFreshUsageState(undefined, now)).toBe(false);
    expect(isFreshUsageState({ kind: 'no-data', fetchedAt: now }, now)).toBe(false);
    expect(isFreshUsageState({ kind: 'error', message: 'HTTP 500', fetchedAt: now }, now)).toBe(
      false,
    );
    expect(
      isFreshUsageState({ kind: 'signature-expired', status: 404, fetchedAt: now }, now),
    ).toBe(false);
  });
});

test.describe('usageEndpointForPath', () => {
  test('默认账号路径使用根地址，副账号路径保留 /u/<n> 前缀', () => {
    expect(usageEndpointForPath('/app')).toBe(USAGE_ENDPOINT);
    expect(usageEndpointForPath('/usage')).toBe(USAGE_ENDPOINT);
    expect(usageEndpointForPath('/u/0/app')).toBe(USAGE_ENDPOINT);
    expect(usageEndpointForPath('/u/1/app')).toBe(
      USAGE_ENDPOINT.replace('https://gemini.google.com/', 'https://gemini.google.com/u/1/'),
    );
    expect(usageEndpointForPath('/u/12/usage')).toBe(
      USAGE_ENDPOINT.replace('https://gemini.google.com/', 'https://gemini.google.com/u/12/'),
    );
  });
});
