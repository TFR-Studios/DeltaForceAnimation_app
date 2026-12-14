# 诊断数据发送(不依赖自建服务器)

> 什么时候读它:要给桌面端 / 安卓端加「发送诊断数据」,或评估要不要引入一个上报端点时。

## 0. 结论

可以做到,**客户端侧不需要任何服务器**。整件事拆成四段,只有最后一段(交付)和"服务器"有关:

1. **采集** —— 全部在本机内存 / 已有日志文件里,现成能力足够;
2. **脱敏** —— 纯字符串处理,无依赖;
3. **打包** —— 单个 UTF-8 文本文件(不用 zip,理由见 §2);
4. **交付** —— 四条落地通道,按"要不要收全量包"分档:
   - A 手动搬运(零成本,首发就用这条);
   - B 免费表单转发到邮箱(FormSubmit),真正的"点一下就发";
   - C 公共 pub/sub(ntfy.sh),适合小摘要 + 推送提醒;
   - D 免费 Serverless(Cloudflare Worker),要收全量包再上,仍然不用买机器。

## 1. 现状(已核实的可复用地基)

| 能力 | 位置 | 事实 |
| --- | --- | --- |
| 用户日志 | `src/logs.ts` | 内存 2000 条,页面最多渲染 500;`export const logs` 只有 debug/info/warn/error 四个写入口,**没有快照接口** |
| 磁盘日志 | `electron/logs.cjs` | `<userData>/logs/dfae.log`(JSONL,2MB 轮转一代) |
| 开发者日志 | `src/devlog.ts` | 采集 console / fetch / 页面事件 / 启动环境,`isMobileLike()` 已有平台判定 |
| 日志导出(桌面) | `electron/main.cjs:1287` `dfae:logs-export` | 系统另存为 → `logs.writeText`,取消不算失败 |
| 日志导出(网页/手机) | `src/logs.ts:828-940` | 复制到剪贴板 / `<a download>` |
| 落盘(桌面 Electron) | `electron/downloads.cjs:526` `saveBytes` | **不看扩展名**,任何文件名都能存进下载目录并登记历史 |
| 落盘(桌面 Tauri) | `src-tauri/src/downloads.rs:582` | 同上,任意扩展名 |
| 落盘(安卓) | `src-tauri/src/mediastore.rs:156` | **只分 image/ 和其它**,非图片一律插 `MediaStore$Video$Media` + `Movies/` |
| MIME 映射 | `src-tauri/src/ipc.rs:361` `mime_of` | 默认 `application/octet-stream` |
| 打开外链 | `electron/main.cjs:1159`、`src-tauri/src/platform.rs:110` | **只放行 http(s)**,`mailto:` 被拒 |
| 应用信息 | `src-tauri/src/ipc.rs:76` `InfoOut` | version / shell / exportDir / userDataDir 等 |
| 启动失败面板 | `index.html:1067-1121` | 已有「复制诊断」:UA + 内核 + Android 版本 + 原因 |

已经否掉的三条捷径,别再试:

- `navigator.share` —— Android System WebView 不实现 Web Share,拿不到系统分享面板;
- `mailto:` 一键发邮件 —— 两个壳的 openExternal 都只放行 http(s);
- 打包成 zip —— `CompressionStream` 是 Chrome 80+ 才有的,本项目要跑在 Chromium 74~86 的旧 WebView 上(见 `tools/verify-bundle-target.mjs` 的语法下限守卫),为一个诊断包把下限抬高不划算。

## 2. 诊断包数据契约

**单文件、UTF-8、分节纯文本**,扩展名 `.txt`,体积硬顶 1.5MB(超过就从日志尾部截断,不是报错)。文件名:

```
dfae-diagnostic-v<版本>-<平台>-<yyyyMMdd-HHmmss>.txt
```

内容分节,每节 `## 名称`,便于人眼读、也便于以后用正则回灌:

| 节 | 内容 | 是否可关 |
| --- | --- | --- |
| 头部 | 版本、渠道(桌面/手机/网页)、外壳(Electron/tauri/tauri-android)、时间、一次性报告 ID | 否 |
| 环境 | UA(截断 200)、内核、系统、DPI、屏幕/视口、语言、时区、内存/核数 | 否 |
| 能力 | H.264 编码器、WebCodecs、AAC、WebAudio、OffscreenCanvas、存储配额 | 否 |
| 设置 | `loadSettings()` 全量 + 主题 + 侧栏/底栏默认值 | 否(全是枚举) |
| 导出链路 | 并行度(`export-threads.ts`)、最近一次导出的格式/耗时/降级原因 | 是 |
| 用户日志 | 尾部 300 条(带 tag/level/时间) | 是 |
| 开发者日志 | 尾部 300 条(fetch 失败、页面事件、异常) | 是 |
| 备注 | 用户手填一句"当时在做什么" | 是 |

> 一次性报告 ID:每份包随机 8 位,只用来在收件箱里把"同一台设备的两次反馈"分开;**不做设备指纹**,不含任何硬件序列号。

## 3. 采集

新增 `src/diagnose.ts`,只做拼装,不碰 DOM:

```ts
export type DiagOptions = { includeLogs: boolean; includeDevLog: boolean; note?: string };

/** 给 logs.ts / devlog.ts 补的最小快照接口(现在都没有)。 */
export type DiagSnapshot = {
  entries: Array<{ t: number; level: string; tag: string; msg: string; detail?: string }>;
  dev: Array<{ t: number; kind: string; text: string }>;
};

export function buildDiagnostics(opts: DiagOptions): { text: string; filename: string } { /* ... */ }
```

需要给两个日志模块各加一个只读导出函数(`logs.snapshot()`、`devlog.snapshot()`),返回内存里已有的数组副本 —— 桌面端**不读磁盘那份**,避免把上一次会话的日志混进来(要看历史,用户本来就能打开日志目录)。

## 4. 脱敏

发送前一律过一遍 `redact()`,顺序不能反(先长后短,否则 `C:\\Users\\hht\\...` 会先被短规则切碎):

1. 家目录 / userData 绝对路径 → `<用户目录>`;
2. `C:\\Users\\<name>` → `C:\\Users\\<用户>`;`/home/<name>`、`/data/user/0/<pkg>` 同理;
3. 游戏安装路径(含 `Delta Force`/`DeltaForce`)→ `<游戏目录>`;
4. IPv4 / IPv6 / MAC → `<IP>` / `<MAC>`;
5. 主机名(`os.hostname` 前缀匹配)与 `whoami` 结果 → `<主机>` / `<用户>`;
6. 32 位以上十六进制串(疑似 token / 密钥)→ `<TOKEN>`;
7. 名片 / 素材的绝对路径里的中段 → 只保留后两段。

脱敏在**拼装时**做,不在展示时做 —— 展示给用户预览的就是将要发出去的那份原文。

## 5. 交付通道(按平台分派)

统一入口 `deliverDiagnostics(text, filename)`,内部按平台走:

### 5.1 网页版(浏览器)

```ts
const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
const url = URL.createObjectURL(blob);
const a = document.createElement('a');
a.href = url; a.download = filename; a.click();
setTimeout(() => URL.revokeObjectURL(url), 4000);
```

外加「复制全文」按钮(`navigator.clipboard` → `execCommand('copy')` 兜底,与 `logs.ts` 现有写法一致)。

### 5.2 Electron 桌面

复用现有 IPC 家族,新增一个 `dfae:diag-save`(`main.cjs` 6b 段旁边),行为 = 另存为 + 成功后 `shell.showItemInFolder`:

```js
ipcMain.handle('dfae:diag-save', async (_e, text, name) => {
  const options = { title: '保存诊断包', defaultPath: path.join(app.getPath('downloads'), safeLogName(name)),
    filters: [{ name: '诊断包', extensions: ['txt'] }] };
  const picked = mainWindow ? await dialog.showSaveDialog(mainWindow, options) : await dialog.showSaveDialog(options);
  if (!picked || picked.canceled || !picked.filePath) return { ok: true, canceled: true };
  const r = logs.writeText(picked.filePath, String(text || ''));
  if (!r.ok) return { ok: false, error: r.error };
  shell.showItemInFolder(r.path);
  return { ok: true, path: r.path };
});
```

preload 加一行 `saveDiagnostics`。**不要**在这里做"发邮件":openExternal 只放行 http(s),把 `mailto` 例外开出来等于给渲染进程一个任意协议跳板。

### 5.3 Tauri 桌面

`window.dfaeDownloads.save(filename, bytes)` 直接可用(扩展名不限),落进应用导出目录并登记历史;`reveal(id)` 让用户一眼看到文件在哪。

### 5.4 安卓(必须动 Rust 侧)

两件事:

**(a) 落盘目标要改。** 现在 `mediastore.rs` 只判 `is_image`,非图片一律进 `MediaStore$Video$Media` + `Movies/` —— 一个 `.txt` 会变成图库里一条打不开的"视频"。加一个文档分支:

```rust
let is_image = mime.starts_with("image/");
let is_doc = !is_image && !mime.starts_with("video/");
let relative = if is_image { IMAGE_ALBUM } else if is_doc { DOC_ALBUM } else { VIDEO_ALBUM };
let collection_class = if is_image { "android/provider/MediaStore$Images$Media" }
  else if is_doc { "android/provider/MediaStore$Downloads" }
  else { "android/provider/MediaStore$Video$Media" };
```

`const DOC_ALBUM: &str = "Download/三角洲行动动画编辑器";`。API < 29 仍走现有的 `ensure_legacy_permission`;`MediaStore$Downloads` 在 API 29 才存在,更老的系统退到 `context.getExternalFilesDir(null)/diagnostics/`(文件管理器能看到,不需要权限)。

对应把 `mime_of` 补上 `txt -> text/plain`。

**(b) 交付给别的应用。** 安卓唯一像样的"发送"是 `Intent.ACTION_SEND`。两种做法:

- 写 JNI(推荐,和 `mediastore.rs` 同一口径,不引入 Kotlin 文件):拿到刚落盘条目的 `content://` Uri,`Intent("android.intent.action.SEND").setType("text/plain").putExtra(Intent.EXTRA_STREAM, uri).addFlags(FLAG_GRANT_READ_URI_PERMISSION)` → `startActivity(createChooser(...))`;需要 Activity 引用(`ndk_context` 只给 Context),可从 `app.get_webview_window(..)` 的 JNI 或 `MainActivity` 静态字段取;
- 用社区插件 `tauri-plugin-sharehub`(`ACTION_SEND` 落 Android,还带 `share_file`)。省事,但引入一个带 Gradle 依赖的插件,和 Cargo.toml 里"不写无法本机验证的代码"的口径有冲突。

无论哪条,**兜底必须是剪贴板**:老机器、无 GMS、分享目标为空的场景都要能落地,复制完提示"粘到 QQ / 微信 / 邮件里"。

### 5.5 交付后的一步:帮用户找到收件箱

桌面端保存成功后,直接给一个可点的 `https://github.com/TFR-Studios/DeltaForceAnimation_app/issues/new`,`body` 里预填诊断包的**头部节**(不含日志);GitHub / GitCode 的 issue 都支持把 `.txt` / `.zip` 拖进评论。这一步把"发送"变成"两次点击 + 一次拖拽",零服务器成本。

## 6. 无服务器接收端选型

| 方案 | 免费额度 | 客户端要做的事 | 隐私 | 建议 |
| --- | --- | --- | --- | --- |
| A 手动搬运(issue 拖附件) | 无限制 | 保存 + 预填 issue | 用户完全知情 | **首发就用** |
| B FormSubmit(`POST https://formsubmit.co/ajax/<邮箱>`) | 免费,文件合计 ≤10MB,首次需邮箱确认 | POST JSON,含脱敏后的包 | 经过第三方 | 想要"一键发"时用 |
| C ntfy.sh `POST https://ntfy.sh/<私有 topic>` | 免注册,topic 即密码,消息体有大小限制 | POST 摘要文本;完整包另走 A/B | 明文经公网,靠 topic 保密 | 只发摘要 + 推送提醒 |
| D Cloudflare Worker(`POST /diag`) | 免费档按请求数计 | POST 完整包 | 自己的代码,可加限流 / 保留策略 | 要收全量包时上 |
| E GitHub API 直传(Release/Gist) | 免费 | 需要内置 token | token 泄露即失控 | **不要放进客户端** |

A 之外任何一条都要在 UI 上写明"这份数据会发到哪里",并让用户先看全文再点发送。

## 7. UI 契约(设置页「诊断」卡片)

在 `src/settings-page.ts:455` 的「诊断」卡片里加一行:

- 主按钮「导出诊断包」(桌面:另存为 + 定位;手机:落盘 + 分享;网页:下载);
- 次按钮「复制诊断信息」(只复制头部 + 环境,不复制日志);
- 一个预览抽屉:发送前展示将要发出的全文,`<pre>` 只读,可勾选去掉日志 / 开发者日志;
- 一行灰色说明:"诊断包不含素材与账号信息;日志里的路径与 IP 已替换为占位符"。

样式只用 `style.css` 令牌(`.settings-btn` / `.settings-hint` 现成),不加新色值。

## 8. 落地清单

| 文件 | 改动 | 量级 |
| --- | --- | --- |
| `src/diagnose.ts` | 新增:拼装 + 脱敏 + 体积截断 | ~220 行 |
| `src/logs.ts` | 加 `snapshot()` | ~10 行 |
| `src/devlog.ts` | 加 `snapshot()` | ~10 行 |
| `src/settings-page.ts` | 诊断卡片加两按钮 + 预览抽屉 | ~90 行 |
| `electron/main.cjs` | `dfae:diag-save` | ~20 行 |
| `electron/preload.cjs` | `saveDiagnostics` | ~2 行 |
| `src-tauri/src/mediastore.rs` | `is_doc` 分支 + `DOC_ALBUM` | ~15 行 |
| `src-tauri/src/ipc.rs` | `mime_of` 补 `txt/json`;分享命令(可选) | ~40 行 |
| `src-tauri/webview/dfae-bridge.js` | 暴露 `saveDiagnostics` / `share` | ~15 行 |
| `tools/verify-diagnostics.mjs` | 新回归:包结构、脱敏、体积截断、三端按钮不崩 | ~120 行 |

## 9. 坑

- **安卓落盘集合**:不改 `mediastore.rs`,诊断包会进 `Video` 集合,`mime_of` 默认给 `application/octet-stream`,图库里出现一条点不开的条目 —— 和历史上 `png` 被写成 `.png.mp4` 是同一个坑。
- **IPC 只认 base64 单串**:手机落盘走 `toBase64`,诊断包控制在 1.5MB 以内(约 2MB base64),别把两代 JSONL(4MB)整份塞进去。
- **旧内核**:没有 `CompressionStream`,也没有 `navigator.share`;不要为了"更小一点"引入 zip。
- **日志只有一个来源**:手机端 `window.dfaeLogs` 不存在,`logs.ts` 里 `bridge` 为 null,快照必须从内存数组取。
- **别混会话**:桌面端只取内存日志,不读磁盘那份(磁盘里是上一轮会话的历史)。
- **openExternal 白名单**是安全设计(避免协议跳板),加例外之前先想清楚。
- **一次性报告 ID 不是设备 ID**:不要顺手加上 `hardwareConcurrency + UA` 哈希当指纹,那会把"无后端"变成"隐性追踪"。

## 10. 验收

1. `node tools/verify-diagnostics.mjs`:包里出现全部必需节;脱敏后不含用户名与家目录原文;手动塞 5MB 日志后体积仍 ≤ 上限且尾部完整。
2. 桌面:`--smoke` 里加一步,保存到临时目录后读回校验行数。
3. 安卓真机:导出后 `adb shell content query --uri content://media/external/downloads` 能查到条目;点「分享」能拉起选择器(或剪贴板兜底成功)。
4. 旧内核(Chromium 74)模拟:`npx tsc --noEmit` + `node tools/verify-bundle-target.mjs` 全过。
