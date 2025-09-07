# 数据库结构文档

Cloudflare IMAP 邮件处理系统数据库设计文档

## 概述

本系统采用 **SQLite** 数据库（通过 Cloudflare D1 服务），使用 **Prisma ORM** 进行数据访问管理。数据库设计遵循简化架构原则，移除了传统的邮箱账户管理表，配置信息通过环境变量和 Cloudflare Secrets 管理。

### 技术栈
- **数据库**: SQLite (Cloudflare D1)
- **ORM**: Prisma v5.22.0
- **适配器**: @prisma/adapter-d1
- **预览功能**: driverAdapters

## 数据模型设计

### 架构特点

1. **去中心化配置**: 无邮箱账户表，配置通过环境变量管理
2. **简化关联**: 减少复杂的表关联，提高查询性能
3. **私有存储**: 附件存储在 R2 私有桶中，无公共访问
4. **审计追踪**: 完整的同步历史记录

## 表结构详细说明

### 1. Email 表 - 邮件信息

存储解析后的邮件元数据和内容，系统的核心数据表。

#### 表名
- **Prisma Model**: `Email`
- **数据库表名**: `emails`

#### 字段详情

| 字段名 | 类型 | 约束 | 说明 |
|--------|------|------|------|
| `id` | String | PRIMARY KEY, CUID | 邮件唯一标识符 |
| `messageId` | String | UNIQUE, NOT NULL | 邮件的 Message-ID 头 |
| `subject` | String | NULL | 邮件主题 |
| `from` | String | NOT NULL | 发件人地址 |
| `to` | String | NULL | 收件人列表 (JSON 数组格式) |
| `cc` | String | NULL | 抄送列表 (JSON 数组格式) |
| `bcc` | String | NULL | 密送列表 (JSON 数组格式) |
| `date` | DateTime | NOT NULL | 邮件发送日期 |
| `textContent` | String | NULL | 邮件纯文本内容 |
| `htmlContent` | String | NULL | 邮件 HTML 内容 |
| `folder` | String | NOT NULL | 邮件所在文件夹 |
| `isRead` | Boolean | DEFAULT: false | 是否已读状态 |
| `isFlagged` | Boolean | DEFAULT: false | 是否标记重要 |
| `size` | Int | NULL | 邮件大小（字节） |
| `rawHeaders` | String | NULL | 原始邮件头信息 (JSON 格式) |
| `inReplyTo` | String | NULL | 回复的邮件 Message-ID |
| `references` | String | NULL | 引用的邮件 ID 列表 |
| `createdAt` | DateTime | DEFAULT: now() | 记录创建时间 |
| `updatedAt` | DateTime | AUTO UPDATE | 记录更新时间 |

#### 索引策略
```sql
-- 文件夹查询优化
CREATE INDEX idx_emails_folder ON emails(folder);

-- 日期排序优化  
CREATE INDEX idx_emails_date ON emails(date);

-- Message-ID 唯一性和查找
CREATE UNIQUE INDEX idx_emails_messageId ON emails(messageId);
```

#### 关系
- **一对多**: 一封邮件可以有多个附件 (`attachments`)

#### 示例数据
```json
{
  "id": "cm123456789",
  "messageId": "<example@mail.com>",
  "subject": "重要会议通知",
  "from": "sender@company.com",
  "to": "[\"recipient1@company.com\", \"recipient2@company.com\"]",
  "cc": "[\"cc@company.com\"]",
  "date": "2024-01-15T09:30:00.000Z",
  "textContent": "会议将于明天上午10点举行...",
  "htmlContent": "<html><body>会议将于明天上午10点举行...</body></html>",
  "folder": "INBOX",
  "isRead": false,
  "isFlagged": true,
  "size": 2048,
  "createdAt": "2024-01-15T09:35:00.000Z"
}
```

---

### 2. EmailAttachment 表 - 邮件附件

存储邮件附件的元数据和 R2 存储位置信息。

#### 表名
- **Prisma Model**: `EmailAttachment`
- **数据库表名**: `email_attachments`

#### 字段详情

| 字段名 | 类型 | 约束 | 说明 |
|--------|------|------|------|
| `id` | String | PRIMARY KEY, CUID | 附件唯一标识符 |
| `filename` | String | NOT NULL | 附件原始文件名 |
| `contentType` | String | NOT NULL | MIME 类型 |
| `size` | Int | NOT NULL | 文件大小（字节） |
| `r2Key` | String | UNIQUE, NOT NULL | R2 存储的唯一键 |
| `r2Bucket` | String | NOT NULL | R2 存储桶名称 |
| `contentId` | String | NULL | Content-ID (内嵌资源) |
| `disposition` | String | NULL | Content-Disposition |
| `emailId` | String | FOREIGN KEY | 关联的邮件 ID |
| `createdAt` | DateTime | DEFAULT: now() | 记录创建时间 |

#### 索引策略
```sql
-- 邮件附件查询优化
CREATE INDEX idx_attachments_emailId ON email_attachments(emailId);

-- R2 存储键查找
CREATE UNIQUE INDEX idx_attachments_r2Key ON email_attachments(r2Key);
```

#### 关系
- **多对一**: 多个附件属于一封邮件 (`email`)

#### R2 存储策略
- **存储桶**: `email-attachments` (私有访问)
- **键格式**: `{emailId}/{filename}_{timestamp}_{uuid}`
- **访问方式**: 仅通过 Worker 内部访问，无公共 URL

#### 示例数据
```json
{
  "id": "att123456789",
  "filename": "会议议程.pdf",
  "contentType": "application/pdf",
  "size": 524288,
  "r2Key": "cm123456789/会议议程_1705312200_uuid123",
  "r2Bucket": "email-attachments",
  "contentId": null,
  "disposition": "attachment",
  "emailId": "cm123456789",
  "createdAt": "2024-01-15T09:35:00.000Z"
}
```

---

### 3. SyncHistory 表 - 同步历史记录

记录每次邮件同步操作的详细信息，用于监控和审计。

#### 表名
- **Prisma Model**: `SyncHistory`
- **数据库表名**: `sync_histories`

#### 字段详情

| 字段名 | 类型 | 约束 | 说明 |
|--------|------|------|------|
| `id` | String | PRIMARY KEY, CUID | 同步记录唯一标识符 |
| `folder` | String | NOT NULL | 同步的邮件文件夹 |
| `startDate` | DateTime | NULL | 同步开始日期范围 |
| `endDate` | DateTime | NULL | 同步结束日期范围 |
| `status` | String | NOT NULL | 同步状态 |
| `totalEmails` | Int | DEFAULT: 0 | 处理的总邮件数 |
| `newEmails` | Int | DEFAULT: 0 | 新增的邮件数 |
| `errorCount` | Int | DEFAULT: 0 | 错误数量 |
| `errorMessage` | String | NULL | 错误详细信息 |
| `startedAt` | DateTime | DEFAULT: now() | 同步开始时间 |
| `completedAt` | DateTime | NULL | 同步完成时间 |
| `duration` | Int | NULL | 执行耗时（秒） |

#### 同步状态枚举
- `PENDING`: 待执行
- `RUNNING`: 执行中  
- `COMPLETED`: 已完成
- `FAILED`: 执行失败
- `CANCELLED`: 已取消

#### 索引策略
```sql
-- 时间排序查询优化
CREATE INDEX idx_sync_histories_startedAt ON sync_histories(startedAt);
```

#### 示例数据
```json
{
  "id": "sync123456789",
  "folder": "INBOX",
  "startDate": "2024-01-14T00:00:00.000Z",
  "endDate": "2024-01-15T23:59:59.000Z",
  "status": "COMPLETED",
  "totalEmails": 150,
  "newEmails": 25,
  "errorCount": 2,
  "errorMessage": null,
  "startedAt": "2024-01-15T08:00:00.000Z",
  "completedAt": "2024-01-15T08:05:30.000Z",
  "duration": 330
}
```

## 数据类型映射

### SQLite 到 Prisma 类型映射
| SQLite 类型 | Prisma 类型 | TypeScript 类型 | 说明 |
|-------------|-------------|-----------------|------|
| TEXT | String | string | 字符串类型 |
| INTEGER | Int | number | 整数类型 |
| REAL | Float | number | 浮点数类型 |
| BOOLEAN | Boolean | boolean | 布尔类型 |
| DATETIME | DateTime | Date | 日期时间类型 |
| BLOB | Bytes | Buffer | 二进制数据 |

### JSON 字段说明

系统中部分字段使用 JSON 格式存储复杂数据：

#### 1. 邮件地址列表 (`to`, `cc`, `bcc`)
```json
["user1@example.com", "user2@example.com", "User Name <user3@example.com>"]
```

#### 2. 邮件头信息 (`rawHeaders`)
```json
{
  "message-id": "<example@mail.com>",
  "date": "Mon, 15 Jan 2024 09:30:00 +0000",
  "from": "sender@example.com",
  "to": "recipient@example.com",
  "subject": "邮件主题",
  "content-type": "text/html; charset=utf-8",
  "x-mailer": "Microsoft Outlook"
}
```

## 查询优化策略

### 常用查询模式

#### 1. 按文件夹查询邮件
```sql
SELECT * FROM emails 
WHERE folder = 'INBOX' 
ORDER BY date DESC 
LIMIT 20 OFFSET 0;
```

#### 2. 搜索邮件内容
```sql
SELECT * FROM emails 
WHERE (
  subject LIKE '%关键词%' OR 
  textContent LIKE '%关键词%' OR 
  from LIKE '%关键词%'
)
ORDER BY date DESC;
```

#### 3. 统计文件夹邮件数量
```sql
SELECT folder, COUNT(*) as count 
FROM emails 
GROUP BY folder 
ORDER BY count DESC;
```

#### 4. 查询邮件附件
```sql
SELECT e.subject, e.from, a.filename, a.size
FROM emails e
JOIN email_attachments a ON e.id = a.emailId
WHERE e.folder = 'INBOX'
ORDER BY e.date DESC;
```

### 性能优化建议

1. **索引使用**: 确保查询条件字段有适当的索引
2. **分页查询**: 使用 LIMIT 和 OFFSET 进行分页
3. **字段选择**: 避免 SELECT *，只查询需要的字段
4. **JSON 查询**: SQLite JSON 函数查询复杂结构
5. **批量操作**: 使用事务进行批量插入和更新

## 数据管理

### 备份策略

#### 1. 定期数据导出
```bash
# 导出最近 7 天的邮件数据
wrangler d1 execute email-database --query="
SELECT * FROM emails 
WHERE createdAt > datetime('now', '-7 days')
" --output json > backup_emails.json
```

#### 2. 同步历史清理
```bash
# 清理 30 天前的同步历史
wrangler d1 execute email-database --query="
DELETE FROM sync_histories 
WHERE startedAt < datetime('now', '-30 days')
"
```

### 数据迁移

#### 1. Schema 更新
```bash
# 生成迁移文件
npx prisma migrate dev --name "添加新字段"

# 应用到 D1 数据库
wrangler d1 migrations apply email-database
```

#### 2. 数据清理脚本
```sql
-- 清理孤立的附件记录
DELETE FROM email_attachments 
WHERE emailId NOT IN (SELECT id FROM emails);

-- 清理过大的邮件内容
UPDATE emails 
SET htmlContent = NULL 
WHERE LENGTH(htmlContent) > 1000000;
```

## 安全考虑

### 1. 数据加密
- **静态加密**: Cloudflare D1 提供静态数据加密
- **传输加密**: 所有数据库连接使用 TLS
- **访问控制**: 通过 Cloudflare Workers 限制访问

### 2. 敏感数据处理
- **邮件内容**: 存储在私有数据库中
- **附件文件**: 存储在私有 R2 桶中
- **配置信息**: 使用环境变量和 Secrets 管理

### 3. 审计日志
- **同步历史**: 完整记录每次同步操作
- **错误追踪**: 详细的错误信息和堆栈跟踪
- **性能监控**: 执行时间和资源使用统计

## 监控和维护

### 关键指标

1. **存储使用量**
   - 数据库大小增长趋势
   - R2 存储使用量
   - 平均邮件大小

2. **同步性能**
   - 平均同步时间
   - 同步成功率
   - 错误发生频率

3. **系统健康**
   - 数据库连接状态
   - 查询响应时间
   - 错误日志分析

### 维护任务

#### 每日维护
- 检查同步状态
- 监控错误日志
- 验证数据一致性

#### 每周维护  
- 清理临时数据
- 优化查询性能
- 更新统计信息

#### 每月维护
- 数据库备份
- 历史数据归档
- 性能报告生成

---

## 相关文档

- [README.md](./README.md) - 项目概述和使用指南
- [DEPLOYMENT.md](./DEPLOYMENT.md) - 部署步骤和配置
- [schema.prisma](./schema.prisma) - Prisma 数据模型定义

## 更新记录

| 版本 | 日期 | 变更说明 |
|------|------|----------|
| v1.0 | 2024-01-15 | 初始版本，基于 Cron Triggers 的简化架构 |

---

**注意**: 本文档基于当前的数据库 schema 版本，如有更新请及时同步文档内容。