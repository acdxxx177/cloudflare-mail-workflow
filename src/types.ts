/**
 * TypeScript 类型定义和接口文件
 * 定义 IMAP 邮件处理系统的所有核心类型和接口
 */

// 同步状态枚举（临时定义，避免 Prisma 依赖）
export enum SyncStatus {
  PENDING = 'PENDING',
  RUNNING = 'RUNNING', 
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED'
}

// =============================================================================
// 环境变量和绑定类型定义
// =============================================================================

/**
 * Cloudflare Workers 环境绑定类型
 */
export interface Env {
  // Workflows 绑定
  EMAIL_WORKFLOW: Workflow;
  
  // D1 数据库绑定
  EMAIL_DB: D1Database;
  
  // R2 存储绑定（私有访问）
  EMAIL_ATTACHMENTS: R2Bucket;
  
  // 环境变量（非敏感配置）
  MAX_EMAILS_PER_BATCH: string;
  MAX_ATTACHMENT_SIZE_MB: string;
  SYNC_TIMEOUT_MINUTES: string;
  DEFAULT_SYNC_DAYS: string;
  
  // 密钥配置（通过 wrangler secret 设置）
  DATABASE_URL: string;
  EMAIL_ENCRYPTION_KEY: string;
  IMAP_HOST: string;
  IMAP_PORT: string;
  IMAP_USERNAME: string;
  IMAP_PASSWORD: string;
  IMAP_USE_SSL: string;
}

// =============================================================================
// IMAP 配置和连接类型
// =============================================================================

/**
 * IMAP 连接配置接口
 */
export interface IMAPConfig {
  host: string;          // IMAP 服务器地址
  port: number;          // IMAP 端口
  secure: boolean;       // 是否使用 SSL/TLS
  auth: {
    user: string;        // 用户名
    pass: string;        // 密码或应用专用密码
  };
  tls?: {
    rejectUnauthorized: boolean;
  };
  connTimeout?: number;  // 连接超时时间
  authTimeout?: number;  // 认证超时时间
  keepalive?: boolean;   // 是否保持连接
}

/**
 * 邮箱配置（从环境变量构建）
 */
export interface EmailAccountConfig {
  host: string;
  port: number;
  username: string;
  password: string;
  useSSL: boolean;
}

// =============================================================================
// 邮件数据类型定义
// =============================================================================

/**
 * 解析后的邮件接口
 */
export interface ParsedEmail {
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
  folder: string;
  size?: number;
  isRead?: boolean;
  isFlagged?: boolean;
  inReplyTo?: string;
  references?: string;
}

/**
 * 解析后的附件接口
 */
export interface ParsedAttachment {
  filename: string;
  contentType: string;
  size: number;
  content: Buffer;
  contentId?: string;
  disposition?: string;
}

/**
 * 邮件附件存储信息（私有 R2 存储）
 */
export interface EmailAttachmentStorage {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  r2Key: string;
  r2Bucket: string;
  contentId?: string;
  disposition?: string;
  emailId: string;
}

// =============================================================================
// API 请求和响应类型
// =============================================================================

/**
 * 同步任务创建请求
 */
export interface CreateSyncRequest {
  accountId: string;
  folders?: string[];     // 要同步的邮件夹，默认 [\"INBOX\", \"Sent\"]
  sinceDays?: number;     // 同步最近 N 天的邮件，默认 30
  force?: boolean;        // 是否强制重新同步，默认 false
}

/**
 * 同步任务响应
 */
export interface SyncResponse {
  workflowId: string;
  status: 'running' | 'pending' | 'completed' | 'failed';
  estimatedDuration?: string;
}

/**
 * 同步状态查询响应
 */
export interface SyncStatusResponse {
  workflowId: string;
  status: SyncStatus;
  progress?: {
    currentFolder: string;
    processedEmails: number;
    totalEmails: number;
    errors: number;
  };
  startTime: string;
  estimatedCompletion?: string;
  completedAt?: string;
  errorMessage?: string;
}

/**
 * 工作流参数类型（基于环境变量）
 */
export interface EmailFetchWorkflowParams {
  folders: string[];
  sinceDays: number;
  force: boolean;
  triggerSource: 'cron' | 'manual';
}

// =============================================================================
// 工作流步骤结果类型
// =============================================================================

/**
 * IMAP 连接验证结果
 */
export interface IMAPConnectionResult {
  success: boolean;
  serverInfo?: {
    host: string;
    capabilities: string[];
  };
  error?: string;
}

/**
 * 邮件夹列表获取结果
 */
export interface FolderListResult {
  folders: string[];
  totalFolders: number;
}

/**
 * 邮件列表获取结果
 */
export interface EmailListResult {
  folder: string;
  messageIds: number[];
  totalCount: number;
  sinceDate?: Date;
}

/**
 * 邮件批量处理结果
 */
export interface EmailBatchResult {
  folder: string;
  processedCount: number;
  newEmailsCount: number;
  errorCount: number;
  errors: Array<{
    messageId: number;
    error: string;
  }>;
}

/**
 * 附件上传结果
 */
export interface AttachmentUploadResult {
  emailId: string;
  uploadedCount: number;
  failedCount: number;
  totalSize: number;
  errors: Array<{
    filename: string;
    error: string;
  }>;
}

/**
 * 同步历史记录创建数据
 */
export interface SyncHistoryCreateData {
  folder: string;
  startDate?: Date;
  endDate?: Date;
  status: SyncStatus;
  totalEmails?: number;
  newEmails?: number;
  errorCount?: number;
  errorMessage?: string;
  startedAt: Date;
  completedAt?: Date;
  duration?: number;
  triggerSource: 'cron' | 'manual';
}

// =============================================================================
// 错误处理类型
// =============================================================================

/**
 * API 错误响应
 */
export interface ApiErrorResponse {
  error: string;
  message: string;
  details?: any;
  timestamp: string;
}

/**
 * IMAP 操作错误
 */
export interface IMAPError extends Error {
  code?: string;
  serverResponse?: string;
  retryable?: boolean;
}

/**
 * 数据库操作错误
 */
export interface DatabaseError extends Error {
  code?: string;
  operation?: string;
  table?: string;
}

/**
 * R2 存储错误
 */
export interface R2Error extends Error {
  code?: string;
  key?: string;
  bucket?: string;
}

// =============================================================================
// 工具类型和常量
// =============================================================================

/**
 * 分页参数
 */
export interface PaginationParams {
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

/**
 * 分页响应
 */
export interface PaginatedResponse<T> {
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}

/**
 * 常用邮件夹名称常量
 */
export const EMAIL_FOLDERS = {
  INBOX: 'INBOX',
  SENT: 'Sent',
  DRAFT: 'Drafts',
  TRASH: 'Trash',
  SPAM: 'Spam',
  ARCHIVE: 'Archive'
} as const;

/**
 * 支持的邮件服务商预设配置
 */
export const EMAIL_PROVIDERS = {
  GMAIL: {
    host: 'imap.gmail.com',
    port: 993,
    secure: true
  },
  OUTLOOK: {
    host: 'outlook.office365.com',
    port: 993,
    secure: true
  },
  YAHOO: {
    host: 'imap.mail.yahoo.com',
    port: 993,
    secure: true
  },
  QQ: {
    host: 'imap.qq.com',
    port: 993,
    secure: true
  },
  NETEASE_163: {
    host: 'imap.163.com',
    port: 993,
    secure: true
  }
} as const;

/**
 * 重试策略配置
 */
export interface RetryConfig {
  limit: number;
  delay: string;
  backoff: 'linear' | 'exponential';
}

/**
 * 工作流步骤配置
 */
export interface WorkflowStepConfig {
  retries?: RetryConfig;
  timeout?: string;
}

/**
 * 工作流步骤名称常量
 */
export const WORKFLOW_STEPS = {
  IMAP_CONNECT: 'imap-connect',
  FETCH_FOLDERS: 'fetch-folders',
  FETCH_EMAIL_LIST: 'fetch-email-list',
  PARSE_EMAIL_BATCH: 'parse-email-batch',
  STORE_EMAILS: 'store-emails',
  UPLOAD_ATTACHMENTS: 'upload-attachments',
  UPDATE_SYNC_STATUS: 'update-sync-status'
} as const;

/**
 * Cron 触发器事件类型
 */
export interface CronEvent {
  scheduledTime: number;
  cron: string;
}

/**
 * 邮箱配置辅助函数类型
 */
export interface EmailConfigHelper {
  getIMAPConfig(): IMAPConfig;
  validateConfig(): boolean;
}