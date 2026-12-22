# Epotek website

Epotek 的靜態品牌網站，加上 Next.js App Router API。HTML 前台由 CDN 直接提供，詢價表單送至 `/api/contact`，部署到 Vercel 時會以 serverless function 執行。

## Local development

需求：Node.js 20.9 以上、pnpm。

```bash
pnpm install
pnpm dev
```

開啟 `http://localhost:3000`。驗證正式版：

```bash
pnpm typecheck
pnpm build
pnpm start
```

## Email setup

先複製 `.env.example` 為 `.env.local`。兩種寄信方式都已支援，若兩者同時設定會優先使用 Resend。

### Resend（建議用於 Vercel）

```dotenv
CONTACT_TO=sales@epotek.com.tw
MAIL_FROM=Epotek Website <website@your-verified-domain.com>
RESEND_API_KEY=re_xxxxxxxxx
```

Resend 使用 HTTPS API，對短生命週期的 serverless function 比 SMTP socket 更合適。正式寄送前需在 Resend 驗證寄件網域，並完成 SPF、DKIM；建議也設定 DMARC。

### Existing SMTP relay

```dotenv
CONTACT_TO=sales@epotek.com.tw
MAIL_FROM=Epotek Website <website@epotek.com.tw>
SMTP_HOST=smtp.example.com
SMTP_PORT=465
SMTP_SECURE=true
SMTP_USER=your-user
SMTP_PASS=your-password
```

Port 465 通常搭配 `SMTP_SECURE=true`；587 通常搭配 `false` 並由 STARTTLS 升級。不要使用 port 25，也不要把密碼提交到 Git。

## Deploy to Vercel

1. 將 repository 匯入 Vercel，Framework Preset 選 Next.js。
2. 在 Project Settings → Environment Variables 加入上方其中一組寄信設定。
3. 部署後確認 `/api/health` 回傳 `{"ok":true}`。
4. 從網站送一筆測試詢價，確認收件匣與 Reply-To。
5. 將正式網域指向 Vercel，再確認寄件網域的 SPF / DKIM / DMARC。

## Cloudflare Turnstile

The contact form requires Cloudflare Turnstile in both the browser and the server. Create a production widget in the Cloudflare dashboard, restrict it to the production hostnames, and add these variables to Vercel:

```dotenv
TURNSTILE_SITE_KEY=your-public-site-key
TURNSTILE_SECRET=your-secret-key
TURNSTILE_ALLOWED_HOSTNAMES=epotek-site-private.vercel.app,www.example.com
```

The browser receives only the public site key. `/api/contact` validates every single-use token with Cloudflare Siteverify before it sends email. Use Cloudflare's official dummy keys only for local or automated testing.

## GitHub to Vercel

Vercel 原生 Git integration 已連接 GitHub repository。推送至 `master` 時會自動建立 Production deployment；其他 branch 與 pull request 則建立 Preview deployment，不需要 GitHub Actions 或 Vercel CLI token。

## API behavior

- 使用 Zod 驗證姓名、Email、需求說明與長度。
- HTML email 內容會 escape，避免注入。
- 內建 honeypot 與每個 function instance 的簡易 10 分鐘 rate limit。
- 服務未設定或寄送失敗時，前台會顯示中英文錯誤，不會回報假成功。

> Serverless instance 的記憶體 rate limit 不是全域一致。若上線後有大量垃圾詢價，建議再接 Vercel WAF、Upstash Redis 或 Turnstile。

## Cloudflare Workers API

前台維持同源的 `/api/contact` 與 `/api/health`。設定 Vercel 的 `EPOTEK_API_ORIGIN` 後重新建置，Next.js 會優先將這兩條路徑轉送至 Worker。未設定時沿用原本的 Next.js API。兩者共用表單驗證、附件、Turnstile 與寄信程式。

### 部署與共用

1. 在專案根目錄安裝依賴，使用 Node.js 22 或更新版本執行 `npx wrangler@4.177.0 whoami`。需要登入時執行 `npx wrangler@4.177.0 login`。確認目標帳號與 Worker 名稱 `epotek-api`，避免覆蓋同名服務。
2. 執行 `npx wrangler@4.177.0 deploy --config worker/wrangler.jsonc`，記下 HTTPS 網址。之後修改 API 程式也要重新部署 Worker。Vercel 的 Git 整合只會部署網站。
3. 在 Cloudflare → Workers & Pages → epotek-api → Settings → Variables and Secrets 設定下表，儲存並部署。Wrangler 的 `keep_vars` 會保留控制台變數。正式環境不要設定 `TURNSTILE_TESTING`。
4. 在 Cloudflare 帳戶的 Members 邀請可信任的協作者，範圍只選 `epotek-api`，授予 Workers Editor。這個角色也可以修改及部署程式，因此能透過程式存取執行時的密鑰。Secret 可覆寫，無法直接從控制台讀回。
5. 確認 Worker 的 `GET /api/health` 有 `X-Epotek-API: worker`，`GET /api/contact` 只回傳 ok 與公開 siteKey。在 Turnstile 允許的測試網域，以 Vercel Preview 的 `EPOTEK_API_ORIGIN` 指向 Worker 網址（不含 /api）。重新部署並用測試信箱驗證實際收件、Reply-To、附件與接近 4 MiB 的檔案。健康檢查無法證明 SMTP 可用。
6. 確認正式收件地址、寄件設定與 Turnstile 網域後，再設定 Production 的 `EPOTEK_API_ORIGIN` 並重新部署。切換後直接在 Worker 管理郵件與驗證設定。若需復原，回滾 Vercel 到切換前的部署。保留原本的 Vercel 設定直到回復期結束。

| 類型 | 名稱 |
| --- | --- |
| Text | TURNSTILE_SITE_KEY、TURNSTILE_ALLOWED_HOSTNAMES（逗號分隔的前台網域） |
| Text | MAIL_FROM、CONTACT_TO |
| Text（SMTP） | SMTP_HOST、SMTP_PORT（465）、SMTP_SECURE（true）、SMTP_USER |
| Secret | TURNSTILE_SECRET、SMTP_PASS |
| Secret（選用） | RESEND_API_KEY，設定後優先使用 Resend |

### 本機檢查

在未載入真實密鑰的乾淨工作目錄啟動 Worker，再用另一個終端執行測試。

```sh
npx wrangler@4.177.0 dev --config worker/wrangler.jsonc --local --port 8787 --var TURNSTILE_SITE_KEY:test-key
node --test worker/smoke.mjs
```

測試轉送時，將本機 `EPOTEK_API_ORIGIN` 設為 `http://127.0.0.1:8787`，執行 `pnpm build` 和 `pnpm start -p 3182`，再執行 `node worker/smoke.mjs --proxy`。測試只連本機，預期缺少驗證密鑰時回傳 503。
