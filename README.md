# 声阅阁 · AI 有声小说阅读平台 (AIttsbook)

基于 **小米 MiMo-V2.5-TTS**（三模全支持：预置精品音色 / 文字捏声 / 声音复刻）与 **小米 MiMo-V2.6 大模型** 构建的全栈中文有声小说阅读与 AI 伴读平台，原生支持 **Cloudflare Workers + D1 + R2** 云端部署与本地 Node.js 运行。

## 界面演示

### 书城首页 & 自动封面 / 进度跟踪
![书城首页](./docs/screenshots/home.png)

### 电脑端沉浸式阅读 & 底部有声播放器
![电脑端阅读与听书](./docs/screenshots/reader.png)

### AI 伴读工作室（自定义分析范围 + 剧情思维导图 / 多角色剧本 / 意境配图）
![AI 伴读工作室](./docs/screenshots/ai-studio.png)

### 手机端竖屏适配
<p align="center">
  <img src="./docs/screenshots/mobile-reader.png" alt="手机端阅读效果" width="320" />
</p>

## 核心特性

- **沉浸式阅读 & 多端适配**
  - 电脑端居中纸质卡片、手机端全屏紧凑排版，支持字号、字重、行距、段距（无空行/紧凑/适中）、首行缩进、页宽与 4 套主题（暖米/纯白/护眼/深夜）。
  - 自动跟踪阅读与听书进度，支持定时关闭、倍速播放与锁屏媒体控制。
- **小米 MiMo-V2.5-TTS 语音演播**
  - 内置 8 款高真人感演播音色，支持「单人朗读」「旁白+对话双角色」「AI 多角色广播剧」三种听书模式。
  - **浏览器内存预缓冲 + 请求去重**：句间零等待无缝衔接。
  - **按当前演播模式预缓存后 3 章**：看文字不消耗，开播后才分批温和预热（严格限制单次 Worker 外部请求数，贴合 Cloudflare 免费额度）。
  - **永久缓存**：合成过的 MP3 自动存入 R2（或本地 `data/`），复听秒播不重复调用。
- **AI 伴读工作室（小米 MiMo-V2.6 驱动）**
  - 支持自定义分析范围（默认连续 3 小节，可一键选 1~3 大章或任意起止章节）：
    - **剧情思维导图**：提炼人物关系、核心转折、悬念伏笔与设定。
    - **AI 多角色剧本**：智能合并碎段并分配角色音色与表演语气。
    - **AI 章节意境配图**：生成 16:9 矢量氛围插画（支持接入独立生图 API）。
- **独立管理后台 (`/#/admin`)**
  - 小说一键上下架、TXT 自动分章导入（兼容 UTF-8 / GBK）、**导入自动生成专属国风矢量封面**、AI 重绘封面与自定义封面上传。
  - 小米音色实验室（在线调教提示词、实时试听、声音复刻样本上传）。
  - 整书/区间批量预合成队列、单章合并导出 MP3。
  - **云端运行日志**：自动保留最近 300 条 TTS / AI / 书籍 / 报错记录与耗时监控。

## 技术栈

- **前端**：React 19 + TypeScript + Vite 6 + Tailwind CSS v4 + Lucide Icons
- **云端后端**：Cloudflare Workers (Hono) + Cloudflare D1 (SQLite) + Cloudflare R2
- **本地后端**：Node.js 22+ (`node:sqlite`) + Express 5

## 快速开始

### 1. 本地运行

```bash
npm install
npm run dev
```

前端默认运行在 `http://localhost:5173`，后端 API 运行在 `http://localhost:3001`。首次进入管理后台（`/#/admin`）初始密码为 `admin123`（请登录后立即在「API 与 AI 模型设置」中修改密码并填入小米 MiMo API Key）。

### 2. 部署到 Cloudflare Workers

详细配置见 [CLOUDFLARE_DEPLOY.md](./CLOUDFLARE_DEPLOY.md)：

```bash
# 1. 创建 D1 数据库与 R2 存储桶并初始化表结构
npx wrangler d1 create mimo-novel-db
npx wrangler d1 execute mimo-novel-db --remote --file=./worker/schema.sql
npx wrangler r2 bucket create mimo-novel-audio

# 2. 构建并部署
npm run cf:deploy
```

## 安全说明

- 所有 API Key、管理员密码哈希与部署令牌哈希均保存在数据库或本地忽略文件中，代码仓库不包含任何密钥。
- `.gitignore` 已排除 `data/`、`.env`、`.deploy.env`、`dist/`、`.worker-dist/` 与 `node_modules/`。
