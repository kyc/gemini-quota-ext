import {
  AUTO_REFRESH_MESSAGE,
  REFRESH_MESSAGE,
  type RefreshReply,
} from '../shared/messages';
import {
  isFreshUsageState,
  toDisplayPercent,
  USAGE_STATE_KEY,
  type UsagePool,
  type UsageSnapshot,
  type UsageState,
} from '../shared/usage';

function must<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`popup 缺少元素: ${selector}`);
  return element;
}

const tierEl = must<HTMLElement>('#tier');
const statusEl = must<HTMLElement>('#status');
const hintEl = must<HTMLElement>('#hint');
const updatedEl = must<HTMLElement>('#updated');
const refreshButton = must<HTMLButtonElement>('#refresh');
const openUsageButton = must<HTMLButtonElement>('#open-usage');

const TIER_LABELS: Record<string, string> = {
  TIER0: '免费版',
};

interface PoolView {
  section: HTMLElement;
  percent: HTMLElement;
  bar: HTMLElement;
  fill: HTMLElement;
  reset: HTMLElement;
}

function poolView(key: 'weekly' | 'five-hour'): PoolView {
  const section = must<HTMLElement>(`.pool[data-pool="${key}"]`);
  const bar = must<HTMLElement>(`#${key === 'weekly' ? 'weekly' : 'five'}-bar`);
  const fill = bar.querySelector<HTMLElement>('.bar-fill');
  if (!fill) throw new Error('进度条缺少 .bar-fill');
  return {
    section,
    percent: must<HTMLElement>(`#${key === 'weekly' ? 'weekly' : 'five'}-percent`),
    bar,
    fill,
    reset: must<HTMLElement>(`#${key === 'weekly' ? 'weekly' : 'five'}-reset`),
  };
}

const views = {
  weekly: poolView('weekly'),
  'five-hour': poolView('five-hour'),
};

function usageLevel(percent: number): 'normal' | 'warn' | 'danger' {
  if (percent >= 90) return 'danger';
  if (percent >= 70) return 'warn';
  return 'normal';
}

function clearPool(view: PoolView): void {
  view.section.dataset.level = 'normal';
  view.percent.textContent = '—';
  view.fill.style.width = '0%';
  delete view.fill.dataset.nonzero;
  view.bar.removeAttribute('aria-valuenow');
  view.bar.removeAttribute('aria-valuetext');
  view.reset.textContent = '重置：—';
}

function renderPool(view: PoolView, pool: UsagePool | undefined): void {
  if (!pool) {
    clearPool(view);
    return;
  }

  // Gemini 自己的界面是向上取整显示的（0.85% 显示 1%），这里保持一致。
  const percent = toDisplayPercent(pool.percentageUsed);
  view.section.dataset.level = usageLevel(percent);
  view.percent.textContent = `${percent}%`;
  view.fill.style.width = `${Math.min(100, Math.max(0, pool.percentageUsed * 100))}%`;
  if (percent > 0) {
    view.fill.dataset.nonzero = 'true';
  } else {
    delete view.fill.dataset.nonzero;
  }
  view.bar.setAttribute('aria-valuenow', String(percent));
  view.bar.setAttribute('aria-valuetext', `已使用 ${percent}%`);
  view.reset.textContent = formatReset(pool.windowRefreshesAt);
}

function formatReset(iso: string | null): string {
  if (!iso) return '重置：未知';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '重置：未知';

  const time = date.toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  return `重置：${time}（${formatRelative(date.getTime() - Date.now())}）`;
}

function formatRelative(deltaMs: number): string {
  if (deltaMs <= -60_000) return '已重置';
  if (deltaMs <= 0) return '即将重置';
  const minutes = Math.floor(deltaMs / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} 分钟后`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours} 小时后` : `${hours} 小时 ${rest} 分后`;
  }
  const days = Math.floor(hours / 24);
  const restHours = hours % 24;
  return restHours === 0 ? `${days} 天后` : `${days} 天 ${restHours} 小时后`;
}

function formatClock(timestamp: number): string {
  const date = new Date(timestamp);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();

  if (sameDay) {
    return date.toLocaleTimeString('zh-CN', { hour12: false });
  }
  return date.toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** 已知档位用中文名；其他 TIER 编号兜底成「付费版（TIERn）」，不直接甩英文枚举。 */
function tierLabel(tier: string): string {
  const known = TIER_LABELS[tier];
  if (known) return known;
  if (/^TIER\d+$/.test(tier)) return `付费版（${tier}）`;
  return tier;
}

function renderPoolsFromSnapshot(snapshot: UsageSnapshot): boolean {
  const byType = new Map(snapshot.pools.map((pool) => [pool.poolType, pool]));
  const weekly = byType.get('GXU_WEEKLY');
  const fiveHour = byType.get('GXU_FIVE_HOURLY');
  renderPool(views.weekly, weekly);
  renderPool(views['five-hour'], fiveHour);
  tierEl.textContent = tierLabel(snapshot.subscriptionTier);
  return Boolean(weekly || fiveHour);
}

function renderSnapshot(snapshot: UsageSnapshot): void {
  const hasKnownPool = renderPoolsFromSnapshot(snapshot);
  if (!hasKnownPool) {
    statusEl.textContent = '接口返回了未知的限额类型，扩展可能需要更新。';
    statusEl.className = 'status warn';
  } else {
    statusEl.textContent = '';
    statusEl.className = 'status';
  }
  updatedEl.textContent = `更新于 ${formatClock(snapshot.fetchedAt)}`;
}

function renderUnavailable(
  message: string,
  tone: 'warn' | 'error' = 'warn',
  fallback?: UsageSnapshot,
): void {
  if (fallback) {
    renderPoolsFromSnapshot(fallback);
  } else {
    clearPool(views.weekly);
    clearPool(views['five-hour']);
    tierEl.textContent = '—';
  }
  statusEl.textContent = message;
  statusEl.className = `status ${tone}`;
}

function render(state: UsageState | undefined): void {
  if (!state) {
    renderUnavailable('还没有数据。打开 Gemini 页面后会自动获取。');
    updatedEl.textContent = '';
    return;
  }

  switch (state.kind) {
    case 'ok':
      renderSnapshot(state.snapshot);
      return;
    case 'signature-expired':
      renderUnavailable(
        `接口签名已失效（HTTP ${state.status}）。Gemini 前端可能已更新，扩展需要跟进。`,
        'warn',
        state.lastSnapshot,
      );
      updatedEl.textContent = state.lastSnapshot
        ? `上次成功 ${formatClock(state.lastSnapshot.fetchedAt)} · 失效于 ${formatClock(state.fetchedAt)}`
        : `更新于 ${formatClock(state.fetchedAt)}`;
      return;
    case 'no-data':
      renderUnavailable('账号没有返回用量数据（可能未登录，或该账号不显示限额）。');
      updatedEl.textContent = `更新于 ${formatClock(state.fetchedAt)}`;
      return;
    case 'error':
      renderUnavailable(`获取失败：${state.message}`, 'error', state.lastSnapshot);
      updatedEl.textContent = state.lastSnapshot
        ? `上次成功 ${formatClock(state.lastSnapshot.fetchedAt)} · 失败于 ${formatClock(state.fetchedAt)}`
        : `更新于 ${formatClock(state.fetchedAt)}`;
      return;
  }
}

async function readState(): Promise<UsageState | undefined> {
  const stored = await chrome.storage.local.get(USAGE_STATE_KEY);
  return stored[USAGE_STATE_KEY] as UsageState | undefined;
}

async function renderFromStorage(): Promise<UsageState | undefined> {
  try {
    const state = await readState();
    render(state);
    return state;
  } catch (error) {
    renderUnavailable(
      `读取本地缓存失败：${error instanceof Error ? error.message : String(error)}`,
      'error',
    );
    return undefined;
  }
}

let refreshing = false;

async function refresh(options: { auto?: boolean } = {}): Promise<void> {
  if (refreshing) return;
  refreshing = true;
  const auto = options.auto === true;

  refreshButton.disabled = true;
  refreshButton.dataset.loading = 'true';
  hintEl.textContent = '正在刷新…';

  try {
    const message = auto ? AUTO_REFRESH_MESSAGE : REFRESH_MESSAGE;
    const reply = (await chrome.runtime.sendMessage(message)) as RefreshReply | undefined;

    if (!reply || reply.tabs === 0) {
      if (auto) {
        const existing = await readState().catch(() => undefined);
        hintEl.textContent = existing ? '未打开 Gemini 标签页，当前显示上次缓存。' : '';
      } else {
        hintEl.textContent = '没有打开的 Gemini 标签页，先打开 gemini.google.com 再刷新。';
      }
    } else if (reply.refreshed === 0) {
      hintEl.textContent = 'Gemini 页面还没准备好，刷新一下页面再试。';
    } else {
      hintEl.textContent = auto ? '' : `已刷新 ${reply.refreshed} 个标签页。`;
    }
  } catch (error) {
    hintEl.textContent = `刷新失败：${error instanceof Error ? error.message : String(error)}`;
  } finally {
    refreshing = false;
    refreshButton.disabled = false;
    delete refreshButton.dataset.loading;
    await renderFromStorage();
  }
}

async function init(): Promise<void> {
  const state = await renderFromStorage();
  if (isFreshUsageState(state)) return;
  await refresh({ auto: true });
}

refreshButton.addEventListener('click', () => {
  void refresh();
});

openUsageButton.addEventListener('click', () => {
  void chrome.tabs.create({ url: 'https://gemini.google.com/usage' });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes[USAGE_STATE_KEY]) return;
  render(changes[USAGE_STATE_KEY].newValue as UsageState | undefined);
});

void init();
