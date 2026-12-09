# 部署到 Cloudflare Workers + D1 + R2（免费额度即可运行）

本项目已内置完整的 Cloudflare Workers 边缘后端（`worker/index.ts`），与本地版本共用同一套 React 前端界面。电脑关机后，用手机或电脑打开你的 Cloudflare 域名即可随时看书、听书！

## 一、准备工作（仅需执行一次）

在项目目录下打开终端：

```bash
# 1. 登录你的 Cloudflare 账号（会弹出浏览器授权）
npx wrangler login

# 2. 创建 D1 云端 SQLite 数据库
npx wrangler d1 create mimo-novel-db
```
> 执行后会输出一段 `database_id = "xxxx-xxxx-..."`，把它复制到项目根目录的 `wrangler.toml` 中替换 `REPLACE_WITH_YOUR_D1_DATABASE_ID`。

```bash
# 3. 初始化远程 D1 表结构与默认音色
npx wrangler d1 execute mimo-novel-db --remote --file=worker/schema.sql

# 4. 创建 R2 存储桶（每月 10GB 免费，用于永久存放合成的 MP3 音频与复刻样本）
npx wrangler r2 bucket create mimo-novel-audio
```

## 二、一键构建并发布上线

```bash
npm run cf:deploy
```

发布成功后，终端会输出你的专属公网访问地址（例如 `https://mimo-novel-reader.<你的子域>.workers.dev`）：
1. 打开 `https://<你的地址>/#/admin`（初始密码 `admin123`，建议立即在设置中修改密码）；
2. 填入你的 **小米 MiMo API Key** 并保存；
3. 在「小说上下架 → 导入 TXT」上传你本地的《蛊真人》或其他小说 TXT，立即就能在手机/电脑随时听书！
