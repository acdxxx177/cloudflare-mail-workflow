# Cloudflare IMAP 邮件处理系统

基于 Cloudflare Workers + Workflows 的定时 IMAP 邮件处理系统，通过 Cron Triggers 自动同步邮件数据。

## 系统特点

- ✅ **纯定时触发**：仅通过 Cron Triggers 执行，无 HTTP API 暴露
- ✅ **安全存储**：R2 对象存储私有访问，敏感配置使用环境变量和密钥
- ✅ **持久化工作流**：基于 Cloudflare Workflows 的可靠邮件处理
- ✅ **多邮件夹同步**：支持收件箱、发件箱等多个文件夹
- ✅ **附件处理**：自动下载和存储邮件附件到 R2
- ✅ **错误重试**：内置重试机制和错误处理
- ✅ **增量同步**：智能增量同步，避免重复处理

## 技术架构

```
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   Cron Trigger  │───▶│  Email Workflow  │───▶│   IMAP Server   │
│   (定时触发器)    │    │    (工作流)       │    │   (邮件服务器)   │
└─────────────────┘    └──────────────────┘    └─────────────────┘
                                │
                                ▼
                       ┌──────────────────┐
                       │   Data Storage   │
                       │                  │
                       │  ┌─────────────┐ │
                       │  │ D1 Database │ │  邮件元数据
                       │  └─────────────┘ │
                       │  ┌─────────────┐ │
                       │  │ R2 Storage  │ │  邮件附件(私有)
                       │  └─────────────┘ │
                       └──────────────────┘
```

## 核心组件

- **EmailFetchWorkflow**: 主工作流，协调整个邮件同步过程
- **IMAPManager**: IMAP 协议处理，连接邮件服务器
- **EmailParser**: 邮件内容解析，提取文本、HTML、附件
- **DatabaseManager**: 数据库操作，存储邮件元数据
- **R2Manager**: 对象存储管理，处理附件上传(私有访问)

## 数据模型

### 邮件表 (Email)
- 基本信息：消息ID、主题、发件人、收件人
- 内容：文本内容、HTML内容、邮件头
- 状态：已读、标记、文件夹
- 时间：接收时间、解析时间

### 附件表 (Attachment)
- 文件信息：文件名、大小、MIME类型
- 存储信息：R2密钥、存储桶
- 关联：邮件ID、内容ID

### 同步历史表 (SyncHistory)
- 同步信息：文件夹、时间范围、状态
- 统计：处理数量、新增数量、错误数量
- 性能：开始时间、完成时间、耗时

## 部署指南

### 1. 前置准备

确保已安装：
- Node.js 18+
- pnpm
- Cloudflare Workers CLI (wrangler)

### 2. 初始化项目

```bash
# 克隆项目
git clone <your-repo>
cd cloudflare-mail-processing

# 安装依赖
pnpm install

# 生成 Prisma 客户端
pnpm db:generate
```

### 3. 配置资源

#### 创建 D1 数据库
```bash
# 创建数据库
wrangler d1 create email-database

# 更新 wrangler.jsonc 中的 database_id
# 复制输出的 database_id 到配置文件

# 应用数据库架构
wrangler d1 migrations apply email-database
```

#### 创建 R2 存储桶
```bash
# 创建私有存储桶
wrangler r2 bucket create email-attachments

# 注意：确保不要设置公共访问权限
```

### 4. 环境配置

#### 开发环境
复制 `.env.example` 到 `.env` 并配置：

```bash
cp .env.example .env
# 编辑 .env 文件，填入你的 IMAP 配置
```

#### 生产环境
使用 wrangler secrets 设置敏感配置：

```bash
# IMAP 邮箱配置
wrangler secret put IMAP_HOST
wrangler secret put IMAP_PORT  
wrangler secret put IMAP_USERNAME
wrangler secret put IMAP_PASSWORD
wrangler secret put IMAP_USE_SSL

# 系统配置（可选，使用默认值）
wrangler secret put DEFAULT_SYNC_DAYS
wrangler secret put MAX_EMAILS_PER_BATCH
wrangler secret put MAX_ATTACHMENT_SIZE_MB
```

### 5. 部署

```bash
# 部署到 Cloudflare Workers
pnpm deploy

# 检查部署状态
wrangler deployments list
```

### 6. 验证部署

```bash
# 检查健康状态（仅用于验证）
curl https://your-worker.your-subdomain.workers.dev/health

# 查看 Cron 触发器状态
wrangler tail --format=pretty
```

## 配置说明

### Cron 触发器配置

在 `wrangler.jsonc` 中配置定时任务：

```jsonc
"triggers": {
  "crons": [
    "0 */6 * * *"  // 每6小时执行一次
  ]
}
```

支持的 Cron 表达式格式：
- `0 */6 * * *` - 每6小时
- `0 0 * * *` - 每天午夜
- `0 9,17 * * 1-5` - 工作日上午9点和下午5点

### IMAP 邮箱配置

支持的邮箱提供商：

#### Gmail
```bash
IMAP_HOST=imap.gmail.com
IMAP_PORT=993
IMAP_USE_SSL=true
# 需要启用"应用专用密码"
```

#### Outlook/Hotmail
```bash
IMAP_HOST=outlook.office365.com
IMAP_PORT=993
IMAP_USE_SSL=true
```

#### 企业邮箱
```bash
IMAP_HOST=your-company-imap.com
IMAP_PORT=993
IMAP_USE_SSL=true
```

### 系统参数

```bash
DEFAULT_SYNC_DAYS=7          # 默认同步天数
MAX_EMAILS_PER_BATCH=50      # 每批处理邮件数量
MAX_ATTACHMENT_SIZE_MB=10    # 附件大小限制(MB)
SYNC_TIMEOUT_MINUTES=30      # 同步超时时间(分钟)
```

## 监控与日志

### 查看实时日志
```bash
# 查看 Worker 日志
wrangler tail --format=pretty

# 过滤特定事件
wrangler tail --format=pretty --grep="工作流"
```

### 监控指标
通过 Cloudflare Dashboard 查看：
- 触发器执行次数
- 工作流成功/失败率
- 平均执行时间
- 错误日志详情

### D1 数据库查询
```bash
# 查看同步历史
wrangler d1 execute email-database --query="SELECT * FROM SyncHistory ORDER BY startedAt DESC LIMIT 10"

# 查看邮件统计
wrangler d1 execute email-database --query="SELECT folder, COUNT(*) as count FROM Email GROUP BY folder"

# 查看错误记录
wrangler d1 execute email-database --query="SELECT * FROM SyncHistory WHERE status='FAILED' ORDER BY startedAt DESC"
```

## 安全最佳实践

### 1. 敏感信息保护
- ✅ 使用 `wrangler secret` 存储邮箱密码
- ✅ 启用邮箱两因素认证和应用专用密码
- ✅ 定期轮换访问密钥

### 2. 存储安全
- ✅ R2 存储桶设置为私有访问
- ✅ 不生成公共 URL
- ✅ 通过 Worker 控制访问权限

### 3. 网络安全
- ✅ 仅使用 SSL/TLS 连接
- ✅ 无 HTTP API 暴露
- ✅ Cron 触发器内部调用

### 4. 数据保护
- ✅ 邮件内容存储在私有数据库
- ✅ 附件存储在私有对象存储
- ✅ 实施数据保留策略

## 故障排除

### 常见问题

#### 1. IMAP 连接失败
```bash
# 检查配置
wrangler tail --grep="IMAP 连接失败"

# 常见原因：
# - 邮箱密码错误
# - 未启用 IMAP
# - 防火墙阻止
# - 需要应用专用密码
```

#### 2. 工作流执行失败
```bash
# 查看工作流状态
wrangler tail --grep="工作流执行失败"

# 检查资源配置
wrangler whoami
wrangler r2 bucket list
wrangler d1 list
```

#### 3. 附件上传失败
```bash
# 检查 R2 权限
wrangler r2 bucket list

# 检查附件大小限制
# 默认限制 10MB，可通过环境变量调整
```

#### 4. 数据库错误
```bash
# 检查数据库连接
wrangler d1 execute email-database --query="SELECT 1"

# 重新应用 schema
pnpm db:push
```

### 调试模式

开发环境启用详细日志：

```bash
# 本地开发
pnpm start

# 查看详细日志
LOG_LEVEL=debug pnpm start
```

## 性能优化

### 1. 批处理优化
- 调整 `MAX_EMAILS_PER_BATCH` 参数
- 根据邮箱大小设置合适的批次

### 2. 同步频率优化
- 根据邮件接收频率调整 Cron 表达式
- 避免过于频繁的同步

### 3. 存储优化
- 定期清理旧的同步历史
- 设置附件大小限制

### 4. 网络优化
- 使用 Cloudflare 的全球网络
- 启用连接池和保持连接

## 升级指南

### 数据库架构更新
```bash
# 生成新的迁移
npx prisma migrate dev --name "描述更改"

# 应用到 D1
wrangler d1 migrations apply email-database
```

### Worker 代码更新
```bash
# 部署新版本
pnpm deploy

# 回滚（如需要）
wrangler rollback
```

## 支持与反馈

如有问题或建议，请：
1. 查看本文档的故障排除部分
2. 检查 Cloudflare Workers 日志
3. 创建 Issue 并提供详细的错误信息

---

**注意**：本系统专为企业内部邮件处理设计，请确保遵守相关的数据保护法规和邮箱服务提供商的使用条款。