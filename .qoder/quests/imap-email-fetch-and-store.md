# IMAP 邮箱获取与存储系统设计文档

## 概述

本项目基于 Cloudflare Workflows 构建一个持久化 IMAP 邮箱获取系统，用于从邮箱服务器获取收件箱和已发送邮件，并将邮件内容存储到 D1 数据库，附件存储到 R2 对象存储。系统采用 Prisma ORM 进行数据库管理，支持邮件批量处理和增量同步。

### 核心功能
- **IMAP 邮箱连接与认证**：支持主流邮箱服务商的 IMAP 协议连接
- **邮件批量获取**：按时间范围、邮件夹类型获取邮件列表和内容
- **邮件内容解析**：解析邮件头部、正文、HTML 内容和附件
- **数据持久化存储**：邮件元数据存储到 D1，附件存储到 R2
- **增量同步机制**：支持定期增量获取新邮件
- **错误处理与重试**：网络异常和邮箱服务器异常的自动重试机制

## 技术架构

### 系统架构图

```mermaid
graph TB
    subgraph "Cloudflare Workers 环境"
        HTTP[HTTP 入口] --> WF[Workflow Entrypoint]
        WF --> |创建工作流实例| Instance[EmailFetchWorkflow]
        
        subgraph "工作流步骤"
            Instance --> Step1[步骤1: IMAP连接验证]
            Step1 --> Step2[步骤2: 获取邮件列表]
            Step2 --> Step3[步骤3: 批量解析邮件]
            Step3 --> Step4[步骤4: 存储邮件内容]
            Step4 --> Step5[步骤5: 处理附件上传]
            Step5 --> Step6[步骤6: 更新同步状态]
        end
    end
    
    subgraph "外部服务"
        IMAP[IMAP 邮箱服务器]
        D1[(D1 数据库)]
        R2[(R2 对象存储)]
    end
    
    Step1 --> |IMAP连接| IMAP
    Step2 --> |获取邮件| IMAP
    Step3 --> |解析内容| IMAP
    Step4 --> |存储元数据| D1
    Step5 --> |上传附件| R2
    Step6 --> |记录状态| D1
    
    style Instance fill:#f9f,stroke:#333
    style D1 fill:#bbf,stroke:#333
    style R2 fill:#bbf,stroke:#333
```

### 技术栈

- **运行环境**：Cloudflare Workers + Workflows
- **数据库**：D1 (SQLite)
- **对象存储**：R2
- **ORM 框架**：Prisma
- **IMAP 客户端**：node-imap (通过 polyfill)
- **邮件解析**：mailparser
- **包管理器**：pnpm

## 数据模型设计

### Prisma Schema 定义

```prisma
// schema.prisma
generator client {
  provider = "prisma-client-js"
  previewFeatures = ["driverAdapters"]
}

datasource db {
  provider = "sqlite"
  url      = env("DATABASE_URL")
}

// 邮箱账户配置
model EmailAccount {
  id          String @id @default(cuid())
  accountName String @unique // 账户名称标识
  imapHost    String         // IMAP 服务器地址
  imapPort    Int            // IMAP 端口
  username    String         // 邮箱用户名
  password    String         // 邮箱密码或应用专用密码
  useSSL      Boolean @default(true) // 是否使用 SSL
  isActive    Boolean @default(true) // 账户是否激活
  
  // 关联邮件
  emails      Email[]
  
  // 同步状态记录
  syncHistories SyncHistory[]
  
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  
  @@map("email_accounts")
}

// 邮件信息
model Email {
  id            String @id @default(cuid())
  messageId     String @unique // 邮件的 Message-ID
  
  // 邮件基本信息
  subject       String?        // 邮件主题
  from          String         // 发件人
  to            String?        // 收件人 (JSON 数组格式)
  cc            String?        // 抄送 (JSON 数组格式)
  bcc           String?        // 密送 (JSON 数组格式)
  date          DateTime       // 邮件日期
  
  // 邮件内容
  textContent   String?        // 纯文本内容
  htmlContent   String?        // HTML 内容
  
  // 邮件属性
  folder        String         // 邮件夹 (inbox, sent, draft 等)
  isRead        Boolean @default(false) // 是否已读
  isFlagged     Boolean @default(false) // 是否标记
  size          Int?           // 邮件大小 (字节)
  
  // 关联信息
  accountId     String         // 关联的邮箱账户
  account       EmailAccount @relation(fields: [accountId], references: [id], onDelete: Cascade)
  
  // 附件
  attachments   EmailAttachment[]
  
  // 元数据
  rawHeaders    String?        // 原始邮件头 (JSON 格式)
  inReplyTo     String?        // 回复的邮件 ID
  references    String?        // 引用的邮件 ID 列表
  
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  
  @@map("emails")
  @@index([accountId, folder])
  @@index([accountId, date])
  @@index([messageId])
}

// 邮件附件
model EmailAttachment {
  id          String @id @default(cuid())
  
  // 附件基本信息
  filename    String         // 附件文件名
  contentType String         // MIME 类型
  size        Int            // 文件大小 (字节)
  
  // R2 存储信息
  r2Key       String @unique // R2 存储的 key
  r2Bucket    String         // R2 存储桶名称
  r2Url       String?        // 可访问的 URL (如果公开)
  
  // 附件属性
  contentId   String?        // Content-ID (用于内嵌图片等)
  disposition String?        // Content-Disposition (attachment/inline)
  
  // 关联邮件
  emailId     String
  email       Email @relation(fields: [emailId], references: [id], onDelete: Cascade)
  
  createdAt   DateTime @default(now())
  
  @@map("email_attachments")
  @@index([emailId])
  @@index([r2Key])
}

// 同步历史记录
model SyncHistory {
  id          String @id @default(cuid())
  
  // 同步信息
  accountId   String
  account     EmailAccount @relation(fields: [accountId], references: [id], onDelete: Cascade)
  
  // 同步参数
  folder      String         // 同步的邮件夹
  startDate   DateTime?      // 同步开始日期
  endDate     DateTime?      // 同步结束日期
  
  // 同步结果
  status      SyncStatus     // 同步状态
  totalEmails Int @default(0) // 总邮件数
  newEmails   Int @default(0) // 新增邮件数
  errorCount  Int @default(0) // 错误数量
  errorMessage String?       // 错误信息
  
  // 时间记录
  startedAt   DateTime @default(now()) // 开始时间
  completedAt DateTime?      // 完成时间
  duration    Int?           // 执行时长 (秒)
  
  @@map("sync_histories")
  @@index([accountId, startedAt])
}

// 同步状态枚举
enum SyncStatus {
  PENDING    // 等待中
  RUNNING    // 执行中
  COMPLETED  // 已完成
  FAILED     // 失败
  CANCELLED  // 已取消
}
```

### 数据关系图

```mermaid
erDiagram
    EmailAccount ||--o{ Email : "has many"
    EmailAccount ||--o{ SyncHistory : "has many"
    Email ||--o{ EmailAttachment : "has many"
    
    EmailAccount {
        string id PK
        string accountName UK
        string imapHost
        int imapPort
        string username
        string password
        boolean useSSL
        boolean isActive
        datetime createdAt
        datetime updatedAt
    }
    
    Email {
        string id PK
        string messageId UK
        string subject
        string from
        string to
        string cc
        string bcc
        datetime date
        string textContent
        string htmlContent
        string folder
        boolean isRead
        boolean isFlagged
        int size
        string accountId FK
        string rawHeaders
        string inReplyTo
        string references
        datetime createdAt
        datetime updatedAt
    }
    
    EmailAttachment {
        string id PK
        string filename
        string contentType
        int size
        string r2Key UK
        string r2Bucket
        string r2Url
        string contentId
        string disposition
        string emailId FK
        datetime createdAt
    }
    
    SyncHistory {
        string id PK
        string accountId FK
        string folder
        datetime startDate
        datetime endDate
        SyncStatus status
        int totalEmails
        int newEmails
        int errorCount
        string errorMessage
        datetime startedAt
        datetime completedAt
        int duration
    }
```

## 业务逻辑层架构

### 工作流主流程设计

```mermaid
sequenceDiagram
    participant Client as 客户端
    participant Worker as Cloudflare Worker
    participant Workflow as EmailFetchWorkflow
    participant IMAP as IMAP服务器
    participant D1 as D1数据库
    participant R2 as R2存储
    
    Client->>Worker: POST /sync (邮箱配置)
    Worker->>Workflow: 创建工作流实例
    
    Workflow->>IMAP: 步骤1: 验证连接
    IMAP-->>Workflow: 连接成功
    
    Workflow->>IMAP: 步骤2: 获取邮件夹列表
    IMAP-->>Workflow: 返回 [INBOX, Sent, Draft]
    
    loop 处理每个邮件夹
        Workflow->>IMAP: 步骤3: 获取邮件列表
        IMAP-->>Workflow: 返回邮件 UID 列表
        
        loop 批量处理邮件
            Workflow->>IMAP: 步骤4: 获取邮件详情
            IMAP-->>Workflow: 返回邮件内容和附件
            
            Workflow->>D1: 步骤5: 存储邮件元数据
            D1-->>Workflow: 存储成功
            
            alt 有附件
                Workflow->>R2: 步骤6: 上传附件
                R2-->>Workflow: 返回存储路径
                
                Workflow->>D1: 更新附件路径
                D1-->>Workflow: 更新成功
            end
        end
    end
    
    Workflow->>D1: 步骤7: 记录同步历史
    D1-->>Workflow: 记录成功
    
    Workflow-->>Worker: 返回同步结果
    Worker-->>Client: 返回响应
```

### 核心业务组件

#### 1. IMAP 连接管理器

```typescript
// 连接配置接口
interface IMAPConfig {
  host: string;
  port: number;
  secure: boolean;
  auth: {
    user: string;
    pass: string;
  };
  tls?: {
    rejectUnauthorized: boolean;
  };
}

// IMAP 管理器类
class IMAPManager {
  private config: IMAPConfig;
  private connection?: any;
  
  constructor(config: IMAPConfig) {
    this.config = config;
  }
  
  // 建立连接
  async connect(): Promise<void>;
  
  // 获取邮件夹列表
  async getFolders(): Promise<string[]>;
  
  // 获取指定邮件夹的邮件列表
  async getMessageList(folder: string, since?: Date): Promise<number[]>;
  
  // 获取邮件详情
  async getMessage(uid: number): Promise<ParsedEmail>;
  
  // 关闭连接
  async disconnect(): Promise<void>;
}
```

#### 2. 邮件解析器

```typescript
// 解析后的邮件结构
interface ParsedEmail {
  messageId: string;
  subject?: string;
  from: string;
  to?: string[];
  cc?: string[];
  bcc?: string[];
  date: Date;
  textContent?: string;
  htmlContent?: string;
  headers: Record<string, any>;
  attachments: ParsedAttachment[];
}

// 解析后的附件结构
interface ParsedAttachment {
  filename: string;
  contentType: string;
  size: number;
  content: Buffer;
  contentId?: string;
  disposition?: string;
}

// 邮件解析器类
class EmailParser {
  // 解析原始邮件数据
  static async parseEmail(rawEmail: Buffer): Promise<ParsedEmail>;
  
  // 提取附件
  static extractAttachments(emailData: any): ParsedAttachment[];
  
  // 清理 HTML 内容
  static sanitizeHtml(html: string): string;
}
```

#### 3. 存储管理器

```typescript
// D1 数据库管理器
class DatabaseManager {
  private prisma: PrismaClient;
  
  constructor(databaseUrl: string) {
    this.prisma = new PrismaClient({
      datasources: { db: { url: databaseUrl } }
    });
  }
  
  // 保存邮件
  async saveEmail(email: ParsedEmail, accountId: string, folder: string): Promise<string>;
  
  // 检查邮件是否已存在
  async emailExists(messageId: string): Promise<boolean>;
  
  // 保存附件元数据
  async saveAttachment(attachment: EmailAttachment): Promise<void>;
  
  // 记录同步历史
  async recordSyncHistory(history: SyncHistory): Promise<void>;
}

// R2 存储管理器
class R2Manager {
  private bucket: R2Bucket;
  
  constructor(bucket: R2Bucket) {
    this.bucket = bucket;
  }
  
  // 上传附件
  async uploadAttachment(
    key: string, 
    content: Buffer, 
    contentType: string
  ): Promise<string>;
  
  // 生成附件访问 URL
  generateAttachmentUrl(key: string): string;
  
  // 删除附件
  async deleteAttachment(key: string): Promise<void>;
}
```

## API 端点参考

### HTTP API 设计

#### 1. 创建同步任务

```http
POST /api/sync
Content-Type: application/json

{
  "accountId": "account_123",
  "folders": ["INBOX", "Sent"],
  "sinceDays": 30,
  "force": false
}
```

**响应：**
```json
{
  "workflowId": "wf_456",
  "status": "running",
  "estimatedDuration": "5-10 minutes"
}
```

#### 2. 查询同步状态

```http
GET /api/sync/{workflowId}
```

**响应：**
```json
{
  "workflowId": "wf_456",
  "status": "running",
  "progress": {
    "currentFolder": "INBOX",
    "processedEmails": 150,
    "totalEmails": 300,
    "errors": 2
  },
  "startTime": "2024-01-15T10:00:00Z",
  "estimatedCompletion": "2024-01-15T10:08:00Z"
}
```

#### 3. 邮箱账户管理

```http
POST /api/accounts
Content-Type: application/json

{
  "accountName": "work-email",
  "imapHost": "imap.gmail.com",
  "imapPort": 993,
  "username": "user@example.com",
  "password": "app_password",
  "useSSL": true
}
```

### 工作流内部 API

#### step.do 步骤定义

| 步骤名称 | 功能描述 | 重试策略 | 超时时间 |
|---------|----------|----------|----------|
| `imap-connect` | 建立 IMAP 连接 | 3次，指数退避 | 30秒 |
| `fetch-folders` | 获取邮件夹列表 | 2次，固定间隔 | 15秒 |
| `fetch-email-list` | 获取邮件列表 | 3次，指数退避 | 60秒 |
| `parse-email-batch` | 批量解析邮件 | 2次，线性退避 | 5分钟 |
| `store-emails` | 存储邮件到 D1 | 5次，指数退避 | 3分钟 |
| `upload-attachments` | 上传附件到 R2 | 3次，指数退避 | 10分钟 |
| `update-sync-status` | 更新同步状态 | 2次，固定间隔 | 30秒 |

#### step.waitForEvent 事件定义

| 事件名称 | 触发条件 | 超时时间 | 用途 |
|----------|----------|----------|------|
| `manual-approval` | 大量邮件同步前 | 30分钟 | 人工确认大批量操作 |
| `error-resolution` | 关键错误发生 | 2小时 | 等待管理员处理错误 |
| `rate-limit-reset` | API 限流恢复 | 1小时 | 等待邮箱服务器限流重置 |

## 配置与部署

### 环境变量配置

```bash
# D1 数据库配置
DATABASE_URL="prisma://accelerate.prisma-data.net/?api_key=your_key"

# 邮箱配置加密密钥
EMAIL_ENCRYPTION_KEY="your_encryption_key_32_chars"

# R2 存储配置
R2_BUCKET_NAME="email-attachments"
R2_PUBLIC_URL="https://your-domain.r2.cloudflarestorage.com"

# 同步配置
MAX_EMAILS_PER_BATCH=50
MAX_ATTACHMENT_SIZE_MB=10
SYNC_TIMEOUT_MINUTES=30
```

### Wrangler 配置更新

```jsonc
{
  "name": "cloudflare-mail-processing",
  "main": "src/index.ts",
  "compatibility_date": "2024-10-22",
  "compatibility_flags": ["nodejs_compat"],
  
  "workflows": [
    {
      "name": "email-fetch-workflow",
      "binding": "EMAIL_WORKFLOW",
      "class_name": "EmailFetchWorkflow"
    }
  ],
  
  "d1_databases": [
    {
      "binding": "EMAIL_DB",
      "database_name": "email-database",
      "database_id": "your-d1-database-id"
    }
  ],
  
  "r2_buckets": [
    {
      "binding": "EMAIL_ATTACHMENTS",
      "bucket_name": "email-attachments"
    }
  ],
  
  "vars": {
    "MAX_EMAILS_PER_BATCH": "50",
    "MAX_ATTACHMENT_SIZE_MB": "10",
    "SYNC_TIMEOUT_MINUTES": "30"
  }
}
```

### 依赖包管理

```json
{
  "dependencies": {
    "@prisma/client": "^5.7.0",
    "@prisma/adapter-d1": "^5.7.0",
    "imap": "^0.8.19",
    "mailparser": "^3.6.5",
    "uuid": "^9.0.1"
  },
  "devDependencies": {
    "@types/imap": "^0.8.40",
    "@types/mailparser": "^3.4.4",
    "@types/uuid": "^9.0.7",
    "prisma": "^5.7.0"
  }
}
```

## 测试策略

### 单元测试覆盖

| 组件 | 测试用例 | 覆盖率目标 |
|------|----------|------------|
| `IMAPManager` | 连接、认证、邮件获取 | 90% |
| `EmailParser` | 邮件解析、附件提取 | 95% |
| `DatabaseManager` | CRUD 操作、事务处理 | 85% |
| `R2Manager` | 文件上传、URL 生成 | 80% |
| `EmailFetchWorkflow` | 工作流步骤、错误处理 | 85% |

### 集成测试场景

```typescript
// 测试邮箱连接
describe('IMAP Integration', () => {
  test('should connect to Gmail IMAP', async () => {
    const config = {
      host: 'imap.gmail.com',
      port: 993,
      secure: true,
      auth: { user: 'test@gmail.com', pass: 'app_password' }
    };
    const manager = new IMAPManager(config);
    await expect(manager.connect()).resolves.not.toThrow();
  });
});

// 测试工作流执行
describe('Workflow Integration', () => {
  test('should complete email sync workflow', async () => {
    const params = {
      accountId: 'test_account',
      folders: ['INBOX'],
      sinceDays: 7
    };
    const instance = await env.EMAIL_WORKFLOW.create({ params });
    const status = await instance.status();
    expect(status.status).toBe('running');
  });
### 性能测试基准

| 指标 | 目标值 | 测试场景 |
|------|--------|----------|
| 单邮件处理时间 | < 2秒 | 包含 3MB 附件的邮件 |
| 批量处理吞吐量 | 100 邮件/分钟 | 1000 封邮件批量同步 |
| 内存使用峰值 | < 128MB | 处理大附件时 |
| D1 写入延迟 | < 100ms | 单次邮件元数据写入 |
| R2 上传速度 | > 10MB/s | 大附件上传 |

### 错误处理测试

```typescript
// 测试网络中断恢复
describe('Error Recovery', () => {
  test('should retry on IMAP timeout', async () => {
    const mockIMAP = jest.fn()
      .mockRejectedValueOnce(new Error('ETIMEDOUT'))
      .mockResolvedValueOnce({ messages: [] });
    
    const result = await withRetry(mockIMAP, {
      retries: 3,
      delay: '1s',
      backoff: 'exponential'
    });
    
    expect(mockIMAP).toHaveBeenCalledTimes(2);
    expect(result).toEqual({ messages: [] });
  });
});
```

## 最佳实践与优化

### 邮件批量处理策略

```mermaid
graph LR
    subgraph "批量处理流程"
        A[获取邮件列表] --> B[按时间分批]
        B --> C[并发限制处理]
        C --> D[错误邮件记录]
        D --> E[重试失败邮件]
    end
    
    subgraph "优化策略"
        F[增量同步] --> G[重复邮件检测]
        G --> H[附件去重]
        H --> I[压缩存储]
    end
```

### 内存管理优化

1. **流式处理**：大邮件内容采用流式解析，避免全部加载到内存
2. **附件分块上传**：大附件分块上传到 R2，降低内存占用
3. **连接池管理**：复用 IMAP 连接，减少连接开销
4. **垃圾回收**：及时释放已处理邮件的内存引用

### 安全考虑

```typescript
// 邮箱密码加密存储
class PasswordManager {
  private static encrypt(password: string, key: string): string {
    // 使用 AES-256-GCM 加密
    return crypto.encrypt(password, key);
  }
  
  private static decrypt(encrypted: string, key: string): string {
    // 解密邮箱密码
    return crypto.decrypt(encrypted, key);
  }
}

// 敏感数据清理
class SecurityUtils {
  static sanitizeEmail(email: ParsedEmail): ParsedEmail {
    // 移除敏感头部信息
    const sanitized = { ...email };
    delete sanitized.headers['x-forwarded-for'];
    delete sanitized.headers['received'];
    return sanitized;
  }
}
```

### 监控与告警

| 监控指标 | 告警阈值 | 处理措施 |
|----------|----------|----------|
| 工作流失败率 | > 5% | 自动重试，通知管理员 |
| IMAP 连接超时 | > 10次/小时 | 检查网络，切换服务器 |
| D1 写入错误 | > 1% | 检查数据库容量 |
| R2 上传失败 | > 2% | 检查存储配额 |
| 内存使用率 | > 80% | 优化批处理大小 |

### 成本优化策略

1. **智能调度**：避开流量高峰期进行大批量同步
2. **增量同步**：只同步新邮件，减少重复处理
3. **附件压缩**：对文档类附件进行压缩存储
4. **生命周期管理**：定期清理旧附件，降低存储成本

## 故障排除指南

### 常见问题诊断

#### 1. IMAP 连接失败

**症状**：工作流在 "imap-connect" 步骤失败

**排查步骤**：
```bash
# 检查邮箱服务器连通性
curl -v telnet://imap.gmail.com:993

# 验证邮箱凭据
echo "用户名:密码" | base64
```

**可能原因**：
- 邮箱密码错误或过期
- 未启用应用专用密码
- 邮箱服务器维护
- 网络防火墙阻拦

#### 2. 邮件解析错误

**症状**："parse-email-batch" 步骤部分邮件解析失败

**调试方法**：
```typescript
// 启用详细日志
const parser = new EmailParser({ debug: true });
const result = await parser.parseEmail(rawEmail);
console.log('解析结果:', JSON.stringify(result, null, 2));
```

**常见解决方案**：
- 更新邮件解析器版本
- 添加特殊字符编码处理
- 增加邮件格式兼容性

#### 3. 附件上传失败

**症状**：R2 上传步骤超时或失败

**检查清单**：
- [ ] R2 存储桶配额是否充足
- [ ] 附件大小是否超过限制
- [ ] 网络连接是否稳定
- [ ] R2 服务是否正常

### 性能调优建议

#### 批处理大小优化

```typescript
// 根据邮件大小动态调整批处理数量
function calculateBatchSize(averageEmailSize: number): number {
  const maxMemoryMB = 64; // 最大内存使用 64MB
  const maxBatchSize = 100;
  
  const optimalBatch = Math.floor(
    (maxMemoryMB * 1024 * 1024) / averageEmailSize
  );
  
  return Math.min(optimalBatch, maxBatchSize);
}
```

#### 并发控制

```typescript
// 限制并发连接数
class ConcurrencyManager {
  private maxConcurrent = 3;
  private running = 0;
  private queue: Array<() => Promise<any>> = [];
  
  async execute<T>(task: () => Promise<T>): Promise<T> {
    if (this.running >= this.maxConcurrent) {
      await new Promise(resolve => this.queue.push(resolve));
    }
    
    this.running++;
    try {
      return await task();
    } finally {
      this.running--;
      const next = this.queue.shift();
      if (next) next();
    }
  }
}
```