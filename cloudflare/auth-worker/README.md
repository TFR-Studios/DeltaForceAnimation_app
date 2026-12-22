# TFR Studio 授权云函数（Cloudflare Worker）

QQ 邮箱验证码登录 + IP 记录 + 后台锁定，不需要自己买服务器。

## 一、准备

1. 注册 Cloudflare 账号，安装 Wrangler 并登录：
   ```bash
   npm i -g wrangler
   wrangler login
   ```
2. 创建 KV：
   ```bash
   cd cloudflare/auth-worker
   wrangler kv namespace create AUTH_KV
   ```
   把返回的 `id` 填进 `wrangler.toml` 的 `[[kv_namespaces]]`。
3. 选一个发信服务（正式上线要给任意用户发信，必须用下面这类有免费额度的服务）：
   - **Resend**：注册 https://resend.com → Domains 添加 `tfr-studio.top` → 按提示到 Cloudflare DNS 添加 SPF / DKIM 记录 → 创建 API Key。免费额度约 3000 封/月、100 封/天。
   - **Brevo**：注册 https://www.brevo.com → Senders & IP 验证 `tfr-studio.top` → 创建 API Key。免费额度约 300 封/天。
   > 发件地址默认是 `login@tfr-studio.top`，可在 `wrangler.toml` 改 `MAIL_FROM_ADDRESS`。
   >
   > **注意：Cloudflare Email Sending 的免费版只能发给账号里已验证的目标地址**，给任意 QQ 邮箱发信需要 Workers Paid（约 $5/月）。它只适合自测，不能作为正式免费发信通道。
4. 设置密钥：
   ```bash
   wrangler secret put RESEND_API_KEY   # 或 BREVO_API_KEY
   wrangler secret put ADMIN_TOKEN      # 后台管理密码，自己设一个长随机串
   ```

## 二、部署

```bash
wrangler deploy
```

在 Cloudflare 控制台给 Worker 绑定自定义域名 `auth.tfr-studio.top`（Workers → 你的 Worker → Settings → Domains & Routes → Add custom domain）。也可以直接用 `*.workers.dev` 地址，但客户端默认连的是 `https://auth.tfr-studio.top`。

## 三、验证

- 健康检查：`https://auth.tfr-studio.top/api/health`
- 管理后台：`https://auth.tfr-studio.top/admin`（输入 `ADMIN_TOKEN`）
- 本地调试可以设 `DEV_MODE = "true"`，`/api/send-code` 会返回 `devCode` 而不发信；正式上线记得改回 `false`。

## 四、接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| POST | `/api/send-code` | `{ email }` 发送 6 位验证码，10 分钟有效 |
| POST | `/api/verify-code` | `{ email, code, deviceId }` 登录并返回会话令牌 |
| POST | `/api/check` | `{ token }` 启动 / 心跳校验，锁定返回 423 |
| POST | `/api/logout` | `{ token }` 退出登录 |
| GET | `/api/admin/users` | 用户列表（Bearer ADMIN_TOKEN） |
| POST | `/api/admin/lock` | `{ email, locked, reason }` 锁定 / 解封 |

## 五、免费额度与限制

- 正式发信：Resend / Brevo 免费额度可直接发给任意收件人（需先完成域名验证）；Cloudflare Email Sending 免费版只能发已验证地址。
- Workers 免费版每天 10 万次请求；KV 免费版每天 10 万次读、1000 次写。
- 软件默认每 10 分钟心跳一次，每次 2 次 KV 读，约可支撑 300+ 活跃用户；用户量上来或想更快锁定时，升级 Workers Paid 或改用 D1。
- KV 是最终一致，锁定最多约 60 秒全网生效。
- 邮箱验证码只能证明用户控制这个 QQ 邮箱；用户仍可换别的 QQ 邮箱绕过封锁。
