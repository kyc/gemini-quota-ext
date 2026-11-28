# Gemini 用量限额接口（实测记录）

> 采集时间：2026-11-28，账号：免费版（`TIER0`），页面：`https://gemini.google.com/usage`。
> 结论来自真实浏览器抓包 + 页面内 `fetch` 复验，不是推测。

## 结论

用量数据不走 `batchexecute`，走 **GraphQL persisted query**：

```
GET https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery
    ?query_signature=<hash>
    &variables=<urlencoded JSON>
```

- 同源 GET，鉴权**只靠 Cookie**（浏览器自动带）。
- 多账号页面（如 `https://gemini.google.com/u/1/app`）需在路径前保留 `/u/<n>` 前缀，即 `https://gemini.google.com/u/<n>/_/BardChatUi/...`，否则默认命中 `/u/0` 账号。
- 不需要 `x-browser-validation`、`x-client-data`、`at=` 之类自定义头——实测裸
  `fetch(url, { credentials: 'include' })` 返回 200、6837 字节、数据完整。
- 因此 content script 直接 fetch 即可，不需要 background 代发，也不需要 `scripting` 权限。

## 完整 URL（可直接作为常量）

```
https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery?query_signature=2%2Foee4e7iJB%2BYlSRDtGuxpv36rfWVddgii370z2JvCuVM%3D&variables=%7B%22g1Request%22%3A%7B%22entrypoints%22%3A%5B%22GEMINI_USAGE_SETTINGS_UPGRADE_BANNER%22%2C%22GEMINI_USAGE_SETTINGS_AI_CREDITS_UPSELL_CARD%22%2C%22GEMINI_USAGE_SETTINGS_UPGRADE_AND_CREDITS_BANNER%22%5D%7D%2C%22workspaceRequest%22%3A%7B%22recommendationsForSurfaceRequests%22%3A%5B%7B%22recommendationSurface%22%3A%7B%22rpOnramp%22%3A%22GEMINI_CHAT_USAGE_LIMITS_UPSELL%22%2C%22version%22%3A%221%22%7D%2C%22maxRecommendationCount%22%3A1%7D%5D%7D%7D
```

解码后的 variables：

```json
{
  "g1Request": {
    "entrypoints": [
      "GEMINI_USAGE_SETTINGS_UPGRADE_BANNER",
      "GEMINI_USAGE_SETTINGS_AI_CREDITS_UPSELL_CARD",
      "GEMINI_USAGE_SETTINGS_UPGRADE_AND_CREDITS_BANNER"
    ]
  },
  "workspaceRequest": {
    "recommendationsForSurfaceRequests": [
      {
        "recommendationSurface": {
          "rpOnramp": "GEMINI_CHAT_USAGE_LIMITS_UPSELL",
          "version": "1"
        },
        "maxRecommendationCount": 1
      }
    ]
  }
}
```

**这组 variables 必须原样带上。** 实测把 `workspaceRequest` 去掉、把 `entrypoints` 减到一个或置空、
甚至整个 `variables={}`，都返回 200 但**不含** `getUsageInfo`（服务端按变量决定是否组装这段数据）。
换句话说：看起来无关的 upsell 变量，其实是用量数据的开关。

## 响应

外层是数组，取 `[0].data.viewer`：

```json
{
  "data": {
    "viewer": {
      "status": {
        "featureGates": { "canSeeUsageLimits": true, "...": "..." },
        "accountAttributes": { "isDasherAccount": false }
      },
      "rpcs": {
        "id": "ViewerRpcs__viewer_rpcs_v1",
        "getUsageInfo": {
          "subscriptionTier": "TIER0",
          "pools": [
            {
              "poolType": "GXU_WEEKLY",
              "percentageUsed": 0.0085,
              "gxu": { "windowRefreshesAt": "2026-12-01T00:00:00Z" }
            },
            {
              "poolType": "GXU_FIVE_HOURLY",
              "percentageUsed": 0,
              "gxu": { "windowRefreshesAt": "2026-11-28T12:00:00Z" }
            }
          ],
          "advancedSettings": null,
          "useOverageAiCredits": false
        }
      },
      "if_extra_usage_enabled": { "rpcs": { "getUsageInfo": { "...": "同上" } } }
    }
  }
}
```

### 字段含义

| 字段 | 含义 |
|---|---|
| `poolType` | `GXU_WEEKLY` = 每周限额；`GXU_FIVE_HOURLY` = 当前 5 小时窗口。**顺序不保证**，按类型取。 |
| `percentageUsed` | 0..1 的**小数比例**，不是百分数。`0.0085` 对应 UI 上的「已使用 1%」（UI 会向上取整）。 |
| `gxu.windowRefreshesAt` | ISO-8601 UTC，窗口重置时刻。 |
| `subscriptionTier` | `TIER0` = 免费版；付费档位不同。 |
| `useOverageAiCredits` | 是否启用超额 AI credits。 |
| `viewer.if_extra_usage_enabled` | 同一份数据的条件分支（GraphQL `@include`），仅在相关开关开启时出现，内容与 `rpcs` 重复。 |

### 时区

接口里全是 UTC。UI 按账号时区渲染（例如 UTC-8 时区下，
`2026-11-28T12:00:00Z` 显示为「4:00」，`2026-12-01T00:00:00Z` 显示为「11月30日16:00」）。
扩展里用 `Intl.DateTimeFormat` 按用户本地时区格式化即可，不要写死偏移。

## 失败模式（实测）

| 情况 | 现象 |
|---|---|
| `query_signature` 被改坏 | **HTTP 404** + Google 的错误页 HTML（不是 JSON error）。说明签名轮换可以直接用 404 识别。 |
| variables 不完整 | 200，但没有 `getUsageInfo`（容易被误判成「用量为 0」，必须显式判空）。 |
| 部分 GraphQL `errors` | 该 persisted query 捆绑了 upsell 推荐字段；解析时应优先提取有效的 `getUsageInfo`，仅在缺失时才由 `errors` 归因。 |
| 未登录 / Cookie 失效 | 预期没有 `viewer` 或返回登录页 HTML，需按「无数据 / 获取失败」处理（未实测）。 |

## 风险与建议

1. **`query_signature` 会随 Gemini 前端构建轮换**。它是 persisted query 的哈希，不是稳定 API。
   一旦轮换，请求变 404。建议：失败时降级到解析 `/usage` 页面的 DOM，并在设置页暴露「接口失效」提示。
2. **这是未公开接口**，随时可能改结构或加风控。不要高频轮询（页面自己约 100s 一次）；
   扩展里 60s 缓存 + 手动刷新足够。
3. `canSeeUsageLimits` 为 false 的账号不应该请求，直接显示「不可用」。
4. 抓包导出的原始文件含请求头/响应，不要提交进仓库（已在 `/tmp`，用后删除）。

## 最小验证脚本（页面控制台 / content script 均可）

```js
const USAGE_URL =
  'https://gemini.google.com/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery' +
  '?query_signature=2%2Foee4e7iJB%2BYlSRDtGuxpv36rfWVddgii370z2JvCuVM%3D' +
  '&variables=%7B%22g1Request%22%3A%7B%22entrypoints%22%3A%5B%22GEMINI_USAGE_SETTINGS_UPGRADE_BANNER%22%2C%22GEMINI_USAGE_SETTINGS_AI_CREDITS_UPSELL_CARD%22%2C%22GEMINI_USAGE_SETTINGS_UPGRADE_AND_CREDITS_BANNER%22%5D%7D%2C%22workspaceRequest%22%3A%7B%22recommendationsForSurfaceRequests%22%3A%5B%7B%22recommendationSurface%22%3A%7B%22rpOnramp%22%3A%22GEMINI_CHAT_USAGE_LIMITS_UPSELL%22%2C%22version%22%3A%221%22%7D%2C%22maxRecommendationCount%22%3A1%7D%5D%7D%7D';

const res = await fetch(USAGE_URL, {
  credentials: 'include',
  headers: { accept: 'application/json' },
});
if (!res.ok) throw new Error(`usage api ${res.status}`);

const payload = JSON.parse(await res.text());
const info = payload?.[0]?.data?.viewer?.rpcs?.getUsageInfo;
if (!info) throw new Error('usage api: no getUsageInfo');

const pools = Object.fromEntries(info.pools.map((p) => [p.poolType, p]));
// pools.GXU_FIVE_HOURLY.percentageUsed  -> 0..1
// pools.GXU_WEEKLY.percentageUsed
```

---

## 附录：同站其他内部接口（2026-11-28 从 bundle 提取）

来源：抓 `https://gemini.google.com/app` 的匿名 shell（未登录也能拿到），再下载主 bundle
（`BardChatUi...`，5.7 MB），用 `kc:"<rpcid>",rc:"<service.method>"` 的注册表格式提取，
共 **297 条**。这批是 `batchexecute` 的 RPC，不是 GraphQL：

| 服务 | 条数 | 说明 |
|---|---:|---|
| `BardFrontendService` | 209 | 对话、生成、配额、任务、Gems、Notebook、技能、记忆等 |
| `InternalPeopleService` | 55 | 联系人 / 通讯录（共享基础库，与 Gemini 功能无直接关系） |
| `FootprintsTransparencyAndControlService` | 17 | 隐私足迹、同意流 |
| `ConsentPrimitiveDataService` | 11 | 同意与实验开关 |
| `DasherGrowthPromotionService` | 5 | 套餐推荐 / 免费转付费促销 |

### 配额与账号相关（最值得关注）

| rpcid | 方法 | 推测用途 |
|---|---|---|
| `otAQ7b` | `BardFrontendService.GetUserStatus` | 账号状态（档位、可用性） |
| `ESY5D` | `BardFrontendService.ReadUserPreferences` | 用户偏好；`/usage` 页面上实际观测到调用 |
| `L5adhe` | `BardFrontendService.UpdateUserPreferences` | 写偏好 |
| `WTCNf` | `BardFrontendService.ReadUserProfile` | 账号资料 |
| `aPya6c` | `BardFrontendService.CheckQuota` | 通用配额检查 |
| `qpEbW` | `BardFrontendService.CheckGeminiQuota` | Gemini 配额检查 |
| `fgWMye` | `BardFrontendService.ConsumeGeminiQuota` | 扣减配额（写操作，勿试） |
| `MyzX6c` | `BardFrontendService.CheckGxuBudget` | GXU 预算（与 `GXU_*` 池同源） |
| `VxUbXb` | `BardFrontendService.CheckModeFeatureQuota` | 按模式/功能查配额 |
| `yrsZZd` | `BardFrontendService.GetStorageQuota` | 存储配额（附件/文件） |
| `maGuAc` | `BardFrontendService.GetAdvancedZsUpsell` | 升级推荐（GraphQL 里也有同类入口） |

### 其他数据域（举例）

- 对话：`ListConversations` (`MaZiqc`)、`GetConversationTurn` (`EqPOKe`)、`DeleteConversation` (`GzXR5e`)、`SearchConversations` (`qNCTkf`)
- 生成：`StreamGenerate` (`RxAFq`)、`AbortGeneration` (`NkpXw`)
- 任务：`CreateTask`、`GetAllTasks`、`PauseTask`、`ResumeTask`
- Gems：`CreateBot`、`ListBots`、`UpdateBotMetadata`、`GetBotAcl`
- Notebook / 技能：`ListNotebooks`、`CreateManagedSkill`、`ListManagedSkills`
- 记忆 / 目标：`RetrieveMemories`、`ListGoals`、`CreateRemySchedule`
- 文件与产物：`ProcessFile`、`ListArtifactVersions`、`DownloadGeneratedImage`

### 调用方式与风险

- `batchexecute` 需要页面里的 `at` 令牌（通常来自 `WIZ_global_data`），请求体是
  `f.req=[[["<rpcid>","<json 参数>",null,"generic"]]]&at=<token>`；字段 schema 在 bundle 的
  序列化器里，未逐个逆向。
- 只有 `ESY5D` 在真实 `/usage` 流量里被观测到；其余条目来自前端注册表，
  **方法名可信，参数/响应结构未验证**。
- `ConsumeGeminiQuota` 这类写操作不要调用。

---

## 实测：6 个只读配额 RPC（2026-11-28，登录态）

在真实页面里用 `window.WIZ_global_data.SNlM0e` 作为 `at` 令牌直接调
`/_/BardChatUi/data/batchexecute`，参数用 `[]`，**六个全部返回 200**：

| RPC | 真实返回（截断） | 结论 |
|---|---|---|
| `yrsZZd` GetStorageQuota | `[[1, 3221225472, 16106127360, null, [1700000000, 0]]]` | 存储配额：**已用字节 / 总配额字节**（示例：3 GiB / 15 GiB，数值已脱敏） |
| `MyzX6c` CheckGxuBudget | `[false, [[45,true,0,0,null,1], [47,true,0,0,null,1], … 共 33 条]]` | 33 个功能各一条预算：`[功能id, 是否启用, 数值, 0, null, 1]` |
| `VxUbXb` CheckModeFeatureQuota | `[null,null,[[44,null,1,"你已用完此功能的所有请求配额。你的配额即将重置。",[1]],[5,null,1,"…"]],0,null,null,0,false,false]` | 功能 44、5 当前配额耗尽，**带官方用户文案** |
| `aPya6c` CheckQuota | `[false, 0, []]` | 布尔（是否超限）+ 计数 + 列表，语义未完全确定 |
| `qpEbW` CheckGeminiQuota | `[[[[],2,0]], ""]` | 嵌套结构，语义未解 |
| `otAQ7b` GetUserStatus | 25 元素数组：含 114 个功能 id、22 个 16-hex 标识、84 字符字符串 | 账号能力位图，语义未解 |

### 已知与未知

- **已知**：字段形状、调用方式、`GetStorageQuota` 的字节语义（可直接做进度条）。
- **未知**：`gxuBudget` / `modeFeatureQuota` 里的功能 id（0–47 之间）**没有名称映射**。
  bundle 里只有序列化器（`qc:_.vGb, zc:_.tGb`），没法直接从 minified 代码读出 id 名称。
  要解出来，得结合 UI 逐个触发、或继续逆向 proto 字段。
- `CheckModeFeatureQuota` 的第二位为 `1` 且第三条文案非空时，表示该功能配额已耗尽；
  这条文案可以直接抄给用户看，比自己编措辞准确。
- 这些都是**登录态、同源**调用；`at` 令牌来自页面，扩展里从 `WIZ_global_data` 读即可。

### 对扩展的可用性

| 想加的能力 | 用哪个 | 成本 |
|---|---|---|
| 显示附件存储占用（已用 / 总配额 GB） | `yrsZZd` | 低，字段稳定 |
| 显示「哪些功能配额用完」 | `VxUbXb` | 中，需要 id→名称映射 |
| 按功能显示预算 | `MyzX6c` | 中，同上 |
| 账号档位/能力 | GraphQL 已有 | 已完成 |
