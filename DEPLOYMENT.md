# 部署指南

Cloudflare IMAP 邮件处理系统的详细部署步骤。

## 前置要求

### 必需工具
- **Node.js** 18.0.0 或更高版本
- **pnpm** 包管理器
- **Cloudflare Account** 已验证的 Cloudflare 账户
- **wrangler CLI** 最新版本

### 安装工具
```bash
# 安装 Node.js (推荐使用 nvm)
nvm install 18
nvm use 18

# 安装 pnpm
npm install -g pnpm

# 安装 wrangler CLI
npm install -g wrangler
```

## 步骤 1：账户准备

### 1.1 Cloudflare 账户设置
```bash
# 登录 Cloudflare 账户
wrangler login

# 验证登录状态
wrangler whoami
```

### 1.2 启用必需服务
在 Cloudflare Dashboard 中确保已启用：
- **Workers & Pages** (Workers Paid Plan)
- **D1 Database**
- **R2 Object Storage**
- **Workflows** (需要 Workers Paid Plan)

## 步骤 2：项目初始化

### 2.1 代码部署
```bash
# 进入项目目录
cd cloudflare-mail-processing

# 安装依赖
pnpm install

# 生成 Prisma 客户端
pnpm db:generate
```

### 2.2 TypeScript 编译检查
```bash
# 检查代码语法
pnpm type-check
```

## 步骤 3：Cloudflare 资源创建

### 3.1 创建 D1 数据库
```bash
# 创建数据库实例
wrangler d1 create email-database

# 输出示例：
# ✅ Successfully created DB 'email-database' in region APAC
# Created your database using D1's new storage backend.
# 
# [[d1_databases]]
# binding = "EMAIL_DB"
# database_name = "email-database"
# database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

**重要**：复制输出的 `database_id`，需要更新到 `wrangler.jsonc` 配置文件中。

### 3.2 创建 R2 存储桶
```bash
# 创建私有存储桶
wrangler r2 bucket create email-attachments

# 验证创建成功
wrangler r2 bucket list
```

**重要**：确保不要为存储桶设置公共访问权限，保持私有状态。

### 3.3 更新配置文件
编辑 `wrangler.jsonc` 文件，更新数据库 ID：

```jsonc
{
  "d1_databases": [
    {
      "binding": "EMAIL_DB",
      "database_name": "email-database",
      "database_id": "你的数据库ID" // 替换为实际的 database_id
    }
  ]
}
```

## 步骤 4：数据库初始化

### 4.1 应用数据库架构
```bash
# 推送 Prisma schema 到 D1
pnpm db:push

# 或者使用迁移（推荐）
wrangler d1 migrations apply email-database
```

### 4.2 验证数据库
```bash
# 测试数据库连接
wrangler d1 execute email-database --query="SELECT name FROM sqlite_master WHERE type='table'"

# 应该看到以下表：
# - Email
# - Attachment  
# - SyncHistory
```

## 步骤 5：环境配置

### 5.1 开发环境配置
复制并编辑环境文件：

```bash
# 复制示例配置
cp .env.example .env

# 编辑配置文件
nano .env  # 或使用你喜欢的编辑器
```

编辑 `.env` 文件内容：
```bash
# IMAP 邮箱配置
IMAP_HOST="imap.gmail.com"              # 你的 IMAP 服务器
IMAP_PORT="993"                          # IMAP 端口
IMAP_USERNAME="your-email@gmail.com"     # 邮箱地址
IMAP_PASSWORD="your-app-password"        # 应用专用密码
IMAP_USE_SSL="true"                      # 启用 SSL

# 系统配置
DEFAULT_SYNC_DAYS="7"                    # 默认同步天数
MAX_EMAILS_PER_BATCH="50"               # 每批处理邮件数
MAX_ATTACHMENT_SIZE_MB="10"             # 附件大小限制
```

### 5.2 生产环境密钥配置
**重要**：生产环境必须使用 secrets 而非环境变量：

```bash
# 设置 IMAP 配置（逐个设置）
wrangler secret put IMAP_HOST
# 输入：imap.gmail.com

wrangler secret put IMAP_PORT  
# 输入：993

wrangler secret put IMAP_USERNAME
# 输入：your-email@gmail.com

wrangler secret put IMAP_PASSWORD
# 输入：your-app-password

wrangler secret put IMAP_USE_SSL
# 输入：true

# 可选：系统配置
wrangler secret put DEFAULT_SYNC_DAYS
# 输入：7

wrangler secret put MAX_EMAILS_PER_BATCH
# 输入：50

wrangler secret put MAX_ATTACHMENT_SIZE_MB
# 输入：10
```

### 5.3 Gmail 专用配置

如果使用 Gmail，需要额外设置：

1. **启用两因素认证**
2. **生成应用专用密码**：
   - 访问 [Google 账户设置](https://myaccount.google.com/)
   - 安全性 → 两步验证 → 应用专用密码
   - 选择"邮件"和设备，生成密码
   - 使用生成的密码作为 `IMAP_PASSWORD`

3. **启用 IMAP**：
   - 打开 Gmail → 设置 → 转发和 POP/IMAP
   - 启用 IMAP 访问

## 步骤 6：本地测试

### 6.1 本地开发环境
```bash
# 启动本地开发服务器
pnpm start

# 或者使用 wrangler 直接运行
wrangler dev
```

### 6.2 测试健康检查
```bash
# 测试基本功能（仅限开发环境）
curl http://localhost:8787/health

# 期望输出：
# {
#   "status": "ok",
#   "service": "Cloudflare IMAP Email Processing (Cron-only)",
#   "timestamp": "2025-01-XX...",
#   "config": {
#     "valid": true,
#     "host": "imap.gmail.com"
#   }
# }
```

## 步骤 7：生产部署

### 7.1 部署到 Cloudflare
```bash
# 部署 Worker
pnpm deploy

# 或直接使用 wrangler
wrangler deploy
```

成功部署后应该看到：
```
✨ Successfully published your Worker to the following routes:
  - your-worker.your-subdomain.workers.dev

✨ Your Workflow is accessible at:
  - email-fetch-workflow

✨ Upload complete.
```

### 7.2 验证部署
```bash
# 检查部署状态
wrangler deployments list

# 验证健康检查（注意：生产环境无 API 访问）
curl https://your-worker.your-subdomain.workers.dev/health
# 应该返回 404，说明正确配置了仅 Cron 访问
```

### 7.3 测试 Cron 触发器
```bash
# 查看实时日志
wrangler tail --format=pretty

# 手动触发 Cron（如果需要测试）
# 注意：Cron 会按配置的时间自动执行
```

## 步骤 8：监控与验证

### 8.1 查看 Cron 执行日志
```bash
# 实时查看日志
wrangler tail --format=pretty

# 过滤邮件相关日志
wrangler tail --format=pretty --grep="工作流"
```

### 8.2 检查数据库数据
```bash
# 查看同步历史
wrangler d1 execute email-database --query="SELECT * FROM SyncHistory ORDER BY startedAt DESC LIMIT 5"

# 查看邮件数量
wrangler d1 execute email-database --query="SELECT COUNT(*) as total_emails FROM Email"

# 查看附件数量
wrangler d1 execute email-database --query="SELECT COUNT(*) as total_attachments FROM Attachment"
```

### 8.3 查看 R2 存储
```bash
# 查看存储桶对象
wrangler r2 object list email-attachments --limit 10
```

## 步骤 9：Cron 调度配置

### 9.1 自定义 Cron 表达式
编辑 `wrangler.jsonc` 中的触发器：

```jsonc
"triggers": {
  "crons": [
    "0 */6 * * *"    // 每6小时执行
    // "0 9 * * 1-5"    // 工作日上午9点
    // "0 0 * * *"      // 每天午夜
    // "*/30 * * * *"   // 每30分钟（测试用）
  ]
}
```

### 9.2 重新部署更新配置
```bash
# 部署新的 Cron 配置
pnpm deploy
```

## 安全检查清单

在完成部署后，确认以下安全设置：

- [ ] **邮箱密码**：使用应用专用密码，非主密码
- [ ] **存储桶权限**：R2 存储桶为私有，无公共访问
- [ ] **密钥管理**：生产环境使用 `wrangler secret`，非环境变量
- [ ] **网络访问**：Worker 无 HTTP API 暴露，仅 Cron 触发
- [ ] **日志监控**：定期检查执行日志和错误
- [ ] **数据备份**：制定 D1 数据库备份策略

## 故障排除

### 常见部署问题

#### 1. 数据库连接失败
```bash
# 检查数据库配置
wrangler d1 list

# 确认 database_id 正确配置
grep -n "database_id" wrangler.jsonc
```

#### 2. Secret 未设置
```bash
# 列出已设置的 secrets
wrangler secret list

# 重新设置缺失的 secret
wrangler secret put IMAP_HOST
```

#### 3. R2 权限问题
```bash
# 检查 R2 存储桶
wrangler r2 bucket list

# 确认存储桶存在且可访问
wrangler r2 object put email-attachments/test.txt --file README.md
wrangler r2 object delete email-attachments/test.txt
```

#### 4. Workflow 配置错误
检查 `wrangler.jsonc` 中的 workflows 配置：
```jsonc
"workflows": [
  {
    "name": "email-fetch-workflow", 
    "binding": "EMAIL_WORKFLOW",
    "class_name": "EmailFetchWorkflow"  // 确保类名正确
  }
]
```

#### 5. IMAP 连接问题
```bash
# 查看详细错误日志
wrangler tail --format=pretty --grep="IMAP"

# 常见原因：
# - 邮箱未启用 IMAP
# - 防火墙阻止连接
# - 密码错误或过期
# - 需要应用专用密码
```

## 生产环境维护

### 定期维护任务

1. **监控执行状态**（每周）
   ```bash
   wrangler tail --format=pretty --grep="工作流完成"
   ```

2. **检查存储使用**（每月）
   ```bash
   wrangler r2 object list email-attachments --limit 1
   wrangler d1 execute email-database --query="SELECT COUNT(*) FROM Email"
   ```

3. **清理旧数据**（根据需要）
   ```bash
   # 清理 30 天前的同步历史
   wrangler d1 execute email-database --query="DELETE FROM SyncHistory WHERE startedAt < datetime('now', '-30 days')"
   ```

4. **备份重要数据**（每月）
   ```bash
   # 导出重要邮件数据
   wrangler d1 execute email-database --query="SELECT * FROM Email WHERE date > datetime('now', '-7 days')" --output json > recent_emails.json
   ```

### 性能优化建议

1. **调整批处理大小**：根据邮箱大小调整 `MAX_EMAILS_PER_BATCH`
2. **优化同步频率**：根据实际需求调整 Cron 表达式
3. **监控资源使用**：通过 Cloudflare Dashboard 监控 CPU 和内存使用

---

**部署完成！** 🎉

系统现在将按照配置的 Cron 表达式自动执行邮件同步。您可以通过 `wrangler tail` 命令实时监控执行状态，或通过 Cloudflare Dashboard 查看详细的执行日志和性能指标。