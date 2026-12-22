# AI 素材助手与本地 MCP 服务

桌面端内置两件互补的能力：应用里的 **AI 素材助手悬浮球**，以及可供外部 AI 客户端连接的 **本机 MCP 服务**。两者复用同一套工具运行时，能搜索 / 导出音频与图片素材，也能查询软件功能帮助。

## 1. 快速开始

1. 启动 Windows 桌面版，点击右下角的圆形「素材助手」悬浮球。
2. 点面板右上角的设置按钮：默认已填好 DeepSeek 官方地址 `https://api.deepseek.com` 与模型 `deepseek-flash`，通常只需填写 DeepSeek API Key。需要换模型时点模型输入框右侧的「拉取模型列表」，从 `/models` 返回的下拉框中选择后点击「保存」；也可以手动输入其他 OpenAI 兼容地址（如 `https://api.openai.com/v1` 或本机 `http://127.0.0.1:11434/v1`）。请求发往 `<API 地址>/chat/completions`。「工具调用轮数上限」默认 10、可设 1–50 的整数，随「保存」写入配置。
3. 在「MCP 提取服务」分组确认服务已启用（默认开启），可修改端口与访问令牌；保存并重启后，状态行会显示在线地址。
4. 外部 AI 客户端使用如下配置连接（默认端口 `38175`）：

```json
{
  "mcpServers": {
    "dfae-assets": {
      "url": "http://127.0.0.1:38175/mcp"
    }
  }
}
```

如果设置了访问令牌，客户端需在请求头带 `Authorization: Bearer <访问令牌>`（也接受 `x-api-key`）。面板中的「复制 MCP 配置」只复制地址，不包含令牌。

> 前提：先在应用的「音频提取」/「图片提取」页选择游戏目录并建立索引。没有索引时工具会返回 `indexReady:false` 与操作提示，不会编造结果。

## 2. MCP 服务

- 实现文件：`electron/mcp-server.cjs`，由 `electron/ai.cjs` 随应用启动 / 停止。
- 传输：Streamable HTTP 上的 JSON-RPC 2.0，`POST /mcp` 直接返回 `application/json`；不提供 SSE 流。
- 健康检查：`GET /health`，返回服务名、版本与工具数，不包含配置或路径。
- 协议版本：支持 `2025-06-18`、`2025-03-26`、`2024-11-05`（客户端请求较新版本时回落到 `2025-06-18`）。
- 会话：`initialize` 返回 `Mcp-Session-Id`（30 分钟无活动过期）；服务端按无状态方式工作，不强制后续请求携带。`DELETE /mcp` 可结束会话。
- 端口：默认 `38175`；被占用时依次尝试后面 9 个端口，面板显示实际在线地址。修改配置后服务自动重启。
- 监听：仅 `127.0.0.1`；校验 `Host` 必须是 `127.0.0.1` 或 `localhost`，拒绝其他 Host（防 DNS rebinding）。不返回 CORS 响应头。

### 工具清单

| 工具 | 作用 | 关键参数 |
|---|---|---|
| `get_extraction_status` | 检查音频 / 图片模块、索引、游戏目录与导出目录 | 无 |
| `search_audio_assets` | 搜索音频索引，不写盘 | `query?`、`category?`、`limit` 1–20（默认 8） |
| `extract_audio_assets` | 导出选中音频到音频导出目录；可用时同时解码 `.wav`，否则保留 `.wem` | `ids` 1–20、`decode?`（默认 true） |
| `search_image_assets` | 搜索图标 / 图片 / 贴图索引，不写盘 | `query?`、`kind?`（all/icon/image/texture）、`category?`、`limit` 1–30（默认 10） |
| `extract_image_assets` | 导出选中素材为 PNG 到图片导出目录；图标可染色，图片 / 贴图不染色 | `ids` 1–30、`tint?`（默认 none） |
| `search_app_help` | 查询软件功能与排障知识库 | `query`、`limit` 1–6（默认 4） |
| `perform_app_action` | 在用户明确要求时操作软件界面并等待真实结果（见下文「软件控制」） | `action`：`list_pages` / `list_animations` / `navigate` / `preview_audio` / `preview_image` / `play_pause` / `switch_animation` / `set_theme`，以及对应的 `page` / `id` / `play` / `key` / `theme` |

工具成功时返回 `content[0].text`（JSON 字符串）与 `structuredContent`（对象）；执行失败返回 `isError:true`。未知工具返回 JSON-RPC `-32602`。

### 工具返回示例

```json
{
  "ok": true,
  "saved": 2,
  "failed": 0,
  "outDir": "C:\\Users\\<用户>\\Downloads\\DFAE-Audio",
  "decoded": true,
  "errors": []
}
```

## 3. 应用内 AI 悬浮球

- 前端：`src/ai-assistant.ts` / `src/ai-assistant.css`，由 `src/main.ts` 在桌面端按需动态加载；网页版、Android、`--smoke` / `--measure` 模式不挂载。
- 桥接：`electron/preload.cjs` 的 `window.dfaeAI`，全部具名 IPC；`ipcMain` 处理在 `electron/main.cjs` 的 6e 段。
- 面板里可以开新对话、查看工具调用轨迹、停止生成、进入设置。对话历史只在当前页面会话内保存，刷新后清空。
- 对话走 OpenAI 兼容的 `/chat/completions`，非流式；模型可用 `tools` / `tool_calls`（function calling）调用与 MCP 相同的工具。单次模型请求 90 秒超时。
- 工具循环轮数上限默认 `10` 轮（配置项 `api.maxToolRounds`，可设 `1–50` 的整数）；达到上限后会自动追加一次禁止工具的收尾请求，让模型基于已有工具结果回答，而不是直接报错。
- 发送给模型的消息只允许 `user` / `assistant` 角色；`tool` 消息只由主进程在工具执行后追加。
- 悬浮球只切到设置页改配置，不会把 API Key 写进 `localStorage`。

### 悬浮球与窗口绑定

- **拖动**：面板标题栏空白处（含标题 / 副标题 / 图标，不含按钮与输入框）可拖动整个窗口；悬浮球本身也可拖动。两者是同一组的父子绑定：拖窗口时悬浮球随窗口平移，拖悬浮球时窗口随球平移，锚点与间距保持不变（回归断言相对位置误差 ≤ 2px）。
- **位置模型**：拖动 / 缩放后会从旧版自动贴靠切换为绑定模型，偏好存 `panelLeft` / `panelTop`（窗口左上角）、`anchorX` / `anchorY`（球吸附窗口的哪条边）与 `ballGapX` / `ballGapY`（球与窗口锚定边的间距）。窗口缩放把手始终位于远离球的一角，拖把手只改窗口尺寸，球位置不动；改变球大小时球仍贴着锚定边。
- **边界夹紧**：拖动时按整组可行区间限制窗口左上角，窗口和球一起停在视口边缘、间距不变；视口缩小时先缩面板尺寸给窗口外侧的球留空间，再不够才收缩锚点间距（仅极端小窗），不会把球甩出屏幕。视口恢复后按保存的偏好回到原位。
- **开关与持久化**：面板关闭 / 重新打开只切换显隐，不改绑定几何；新模型写入时同步维护旧版 `right` / `bottom` 字段作为降级快照。读取到只有 `right` / `bottom` 的旧 `localStorage` 数据时自动按旧版贴靠算法布局，首次拖动 / 缩放后写回新字段。右键「恢复默认位置」只清位置绑定字段；设置里的「恢复默认位置与大小」清掉位置、大小与窗口尺寸。
- **点击 / 键盘 / 无障碍**：悬浮球拖动阈值 5px，位移不足阈值仍按点击开合面板，超过阈值后不会误触发点击；标题栏按钮从按下起就不参与拖动。标题栏可聚焦，聚焦后方向键每次移动 16px（Shift 32px）；悬浮球聚焦后方向键同样整组移动；缩放把手保留方向键调尺寸（Shift 32px）。所有移动实时写回本地偏好。

### 工具循环与并行

- **同一轮多个工具并行执行**：同一条 assistant 消息里的多个 `tool_calls` 会同时启动（`Promise.allSettled`，各调用开始前检查取消信号）。完成后统一按原始 `tool_calls` 顺序落地：回传给模型的 `tool` 消息（`tool_call_id`）、返回给前端的 `toolCalls` 轨迹，以及 `phase:'tool'` 进度事件都保持原顺序，不受各工具实际完成先后影响。参数不是合法 JSON、调用未知工具或工具抛错时，会归一成 `ok:false` 的结果与摘要，不影响同轮其它工具。
- **系统提示鼓励批量调用**：系统提示要求模型对互不依赖的查询 / 导出在同一轮一次性给出多个 `tool_calls`，减少轮次；同时明确 id 必须来自真实搜索结果，不得编造工具、id、调用或结果。
- **轮数用尽后的收尾**：常规每轮以 `tools + tool_choice:'auto'` 请求模型。若 `maxToolRounds` 轮用尽时模型仍在调用工具，循环结束后会追加一条「不要再调用工具、基于以上工具结果回答」的指令，并再发一次 `tools + tool_choice:'none'` 的收尾请求（`tools` 定义仍随请求携带，但模型不能再发起工具调用）。收尾回答照常返回 `content`，并发出 `thinking` → `answering` 进度事件。
- **收尾请求回退**：若服务商对 `tool_choice:'none'` 返回 HTTP 400 或 422，会自动改为发送一次**不带 `tools` / `tool_choice`** 的请求，其它消息与工具结果保持不变。收尾请求仍失败时按原 HTTP 错误提示；收尾响应仍无文本内容时，返回明确错误（说明已达轮数上限、共执行多少次工具调用、模型在收尾时没有给出回答，并提示重试、拆小问题或调高工具轮数上限）。

### 对话超链接

- 搜索结果里的音频 / 图片条目带 `deeplink`（`dfae://audio/<id>`、`dfae://image/<id>`），帮助条目与 `list_pages` 的页面带 `dfae://page/<页面 id>`。系统提示要求模型把这些链接原样放进 Markdown 回答（如 `[试听这个音效](dfae://audio/...)`、`[打开设置](dfae://page/settings)`），不得编造素材 id。
- 前端只把两类链接渲染成可点击锚点：**应用内 `dfae://` 链接**与 **`http(s)` 外链**；`javascript:` / `data:` 等协议与未知页面的死链保持纯文本，行内代码 / 代码块里的链接不会变成锚点。支持 `[文字](地址)`、全角括号 `[文字]（地址）`、`<地址>` 自动链接与裸地址；裸地址尾部的标点 / 强调符 / 不成对右括号会被裁掉并留在锚点外，`**链接**` 会收拢成 `<strong>` 包裹的锚点。
- 点击应用内链接：`src/ai-app-actions.ts` 的 `parseAIAppLink` 校验后派发 `dfae:ai-open-link`，由 `src/main.ts` 调 `dfae:navigate` 切页，再调 `openAIAppLinkTarget` 等对应页面（懒加载时最多等 8 秒注册）执行并返回结果；音频链接定位并试听、图片链接打开预览。**点击任何链接都不关闭悬浮球面板**：面板保持展开、位置不变，可在面板顶部看到约 2.4 秒的「已跳转：…」轻提示（`.dfai-link-toast`，`role=status`）。点击 `http(s)` 外链交给 `window.dfaeDesktop.openExternal` 用系统浏览器打开，同样不关闭面板。
- **解析坑**：Electron 的 Chromium 126 对非特殊协议执行 `new URL('dfae://page/settings')` 时 `hostname` 为空、`pathname` 为 `//page/settings`。`parseAIAppLink` 因此不能依赖 `URL.hostname`，必须按 `^dfae://(audio|image|page)/<id>$` 固定语法解析，否则真实桌面端所有链接都会退化成纯文本（浏览器回归查不出，需 `verify-ai-electron.mjs` 的真实窗口断言）。

### 软件控制（perform_app_action）

- 链路：模型 `tool_calls` → `electron/ai.cjs` → `mcp-server.cjs` 运行时 → `electron/main.cjs` 的 `performAIAppAction`（白名单校验 + 30 秒超时）→ `dfae:ai-app-action` IPC → `preload.cjs` 派发 DOM 事件 → `src/ai-app-actions.ts` 找已注册 handler → `src/main.ts` 实际执行 → ACK 原路返回；只有渲染进程真正执行完才回 `ok:true`，不能把「已派发」当完成。
- 动作：`list_pages`（页面与能力，不操作界面）、`list_animations`（当前构建的动画 `key` / `label` / `no` / `active`，经渲染进程实时读取，切换动画前用来查可用 key）、`navigate`（打开页面）、`preview_audio` / `preview_image`（打开提取页并按真实 id 定位 / 试听 / 预览，无索引时如实返回失败原因）、`play_pause`（`play:true/false` 或切换）、`switch_animation`（按 key / 名称 / 序号匹配，自动进编辑器并等加载完成）、`set_theme`（`light` / `dark`）。
- 未知动作、非法页面 / 参数、未知动画 key 都返回 `ok:false` 与可读提示（未知 key 会提示先用 `list_animations`），不改变界面状态；`animations` 数组在渲染进程、主进程 ACK 清洗与前端 `normalizeResult` 三处都做白名单化透传。外部 MCP 客户端调用 `perform_app_action` 走同一套运行时与 IPC。

### 配置与密钥

配置保存在 `<userData>/ai-assistant.json`（Electron 用户数据目录由应用名决定），结构：

```json
{
  "api": {
    "baseUrl": "https://api.deepseek.com",
    "apiKey": "sk-...",
    "model": "deepseek-flash",
    "temperature": 0.3,
    "maxToolRounds": 10
  },
  "mcp": {
    "enabled": true,
    "port": 38175,
    "token": ""
  }
}
```

渲染进程拿到的永远只有 `hasApiKey` / `apiKeyHint`（末 4 位）与 `hasToken` / `tokenHint`。配置文件是用户目录里的普通 JSON（非系统密钥链加密）；共享电脑上请自行保护系统账户。若 API 地址是本机回环（`localhost` / `127.0.0.1` / `::1`），允许不填 API Key（适合本地 Ollama 等）。旧版默认的 OpenAI 地址 + `gpt-4o-mini` 组合会在读取时自动迁移到 DeepSeek 默认值（保留已保存的 Key）；用户自定义的地址或模型不会被覆盖。

`api.maxToolRounds` 默认 `10`、范围 `1–50` 的整数：通过 `publicConfig` / `getState().config.maxToolRounds` 脱敏暴露给设置面板，`saveConfig({ maxToolRounds })` 校验并持久化（非法值返回错误且不改动现有配置，保存其它项不会重置它）。旧配置文件缺少该字段、或值越界 / 非整数时，读取自动回落到默认 `10`。

### 模型列表

- 设置面板的「拉取模型列表」调用 `window.dfaeAI.listModels({ baseUrl?, apiKey?, clearApiKey? })`；主进程 `AIService.listModels()` 请求 `GET <API 地址>/models`（地址带 `/v1` 时先试 `/v1/models`，404/405 再回退到去掉 `/v1` 的 `/models`，适配 DeepSeek 官方文档地址）。
- 返回条目的 `id` 用于 `/chat/completions` 的 `model` 字段，可选的 `name` 作为展示名（DeepSeek 会返回 `DeepSeek-V4.1-Flash` 等名称）。下拉选择后只回填模型输入框，仍需点击「保存」写入配置。
- 试拉可以使用设置里尚未保存的地址与 Key；Key 输入框留空时沿用已保存的 Key，本机回环地址可不带 Key。拉取不会修改配置或发送聊天请求。

## 4. 架构

```text
┌──────────────────────────┐       ┌──────────────────────────┐
│ 外部 AI 客户端(MCP)       │       │ 应用内悬浮球(OpenAI 兼容) │
│ POST /mcp JSON-RPC       │       │ IPC dfae:ai-chat          │
└────────────┬─────────────┘       └────────────┬─────────────┘
             │                                  │
             ▼                                  ▼
      electron/mcp-server.cjs            electron/ai.cjs
      · HTTP/Host/Token/Auth             · 配置读写与脱敏
      · JSON-RPC / tools/*               · chat/completions 循环
             │                                  │
             └──────────────┬───────────────────┘
                            ▼
                 createToolRuntime()
       ┌────────────┼──────────────┐
       ▼            ▼              ▼
 electron/audio  electron/icons  electron/help-kb.cjs
 (pak 音频索引)   (图标/图片索引)   (软件帮助检索)
```

关键边界：

- 工具只接收查询条件与条目 id，不接收任意文件路径；导出目录由各提取页设置决定。
- 搜索工具只读索引；`extract_*` 才写盘，并且工具描述与系统提示都要求模型仅在用户明确要求导出时调用。
- 外部 MCP 调用和内置助手调用走同一个 `runtime.call()`，两者的索引缺省提示、参数上限与摘要逻辑一致。

## 5. 自检

```bash
node tools/check-ai-mcp.mjs      # 纯 Node：MCP 握手/鉴权/工具调用 + 假 OpenAI 服务工具循环（并行顺序 / 自定义轮数 / 收尾与回退）
node tools/verify-ai-assistant.mjs  # 构建后：浏览器内 mock 桥验证悬浮球交互与截图
node tools/verify-ai-electron.mjs  # 构建后（Windows）：真实 Electron + 隔离 userData + 真实 MCP + 假模型全链路
npx tsc --noEmit
npm run build
```

`check-ai-mcp.mjs` 使用临时目录与假提取服务，不会读真实游戏包；`verify-ai-assistant.mjs` 通过 `evaluateOnNewDocument` 注入模拟的 `window.dfaeAI`，截图写入 `release/ai-assistant/`；`verify-ai-electron.mjs` 用独立 `--user-data-dir` 启动真实桌面窗口（不触碰真实用户配置），跑完自动结束进程并清理临时目录。

## 6. 已知边界

- 对话非流式，长回答要等整段生成完才显示；工具执行期间面板显示当前工具与摘要。
- 只支持 OpenAI 兼容 `chat/completions` + function calling；不支持只提供 Responses API 或原生 Anthropic 格式的端点。
- 内置助手常规轮次带 `tools` + `tool_choice:'auto'`，收尾请求带 `tools` + `tool_choice:'none'`；只有服务商对 `tool_choice:'none'` 返回 400/422 时才回退为完全不传 `tools` / `tool_choice` 的请求。所选模型必须支持 OpenAI 风格的 function calling（不支持工具调用的模型可能返回 400）。
- 模型列表依赖服务端实现 OpenAI 兼容的 `GET /models`；个别只提供聊天接口的私有服务会拉取失败，此时仍可手动输入模型名。
- 视觉理解、图片生成、向量索引不在本功能范围内；图片工具返回索引元数据与导出结果，不把二进制图片发给模型。
- 外部 MCP 客户端与内置助手共用导出目录；并发导出由各自的菜单操作顺序决定文件名覆盖规则（与对应提取页现有逻辑一致）。
