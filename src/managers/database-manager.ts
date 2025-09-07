/**
 * 数据库管理器
 * 基于 Prisma 的数据库操作封装，提供邮件、附件、账户等数据管理功能
 * 适配 Cloudflare D1 数据库
 */

import { PrismaClient } from '@prisma/client';
import { PrismaD1 } from '@prisma/adapter-d1';
import { 
  ParsedEmail, 
  EmailAttachmentStorage, 
  SyncHistoryCreateData,
  PaginationParams,
  PaginatedResponse,
  DatabaseError,
  SyncStatus
} from '../types';

/**
 * 数据库管理器类
 * 提供所有数据库操作的统一接口
 */
export class DatabaseManager {
  private prisma: PrismaClient;
  private db: D1Database;

  constructor(db: D1Database) {
    this.db = db;
    // 使用 D1 适配器初始化 Prisma
    const adapter = new PrismaD1(db);
    this.prisma = new PrismaClient({ adapter });
  }

  // =============================================================================
  // 注意：邮箱账户管理功能已移除
  // 新架构中邮箱配置通过环境变量和 Secrets 管理
  // =============================================================================

  // =============================================================================
  // 邮件管理
  // =============================================================================

  /**
   * 保存邮件（从工作流调用，不需要 accountId）
   * @param email 解析后的邮件对象
   * @returns Promise<string> 邮件 ID
   */
  async saveEmailFromWorkflow(email: ParsedEmail): Promise<string> {
    try {
      // 检查邮件是否已存在
      const existingEmail = await this.prisma.email.findUnique({
        where: { messageId: email.messageId }
      });

      if (existingEmail) {
        console.log(`邮件已存在，跳过: ${email.messageId}`);
        return existingEmail.id;
      }

      // 创建新邮件记录（不需要 accountId）
      const savedEmail = await this.prisma.email.create({
        data: {
          messageId: email.messageId,
          subject: email.subject,
          from: email.from,
          to: email.to ? JSON.stringify(email.to) : null,
          cc: email.cc ? JSON.stringify(email.cc) : null,
          bcc: email.bcc ? JSON.stringify(email.bcc) : null,
          date: email.date,
          textContent: email.textContent,
          htmlContent: email.htmlContent,
          folder: email.folder,
          isRead: email.isRead || false,
          isFlagged: email.isFlagged || false,
          size: email.size,
          rawHeaders: email.headers ? JSON.stringify(email.headers) : null,
          inReplyTo: email.inReplyTo,
          references: email.references
        }
      });

      console.log(`保存邮件成功: ${savedEmail.id} - ${email.subject}`);
      return savedEmail.id;
    } catch (error) {
      const dbError = new Error(`保存邮件失败: ${error instanceof Error ? error.message : '未知错误'}`) as DatabaseError;
      dbError.operation = 'create';
      dbError.table = 'emails';
      throw dbError;
    }
  }

  /**
   * 检查邮件是否已存在
   * @param messageId 邮件 Message-ID
   * @returns Promise<boolean> 是否存在
   */
  async emailExists(messageId: string): Promise<boolean> {
    try {
      const count = await this.prisma.email.count({
        where: { messageId }
      });
      return count > 0;
    } catch (error) {
      console.error(`检查邮件存在性失败: ${error}`);
      return false;
    }
  }

  /**
   * 批量保存邮件（从工作流调用）
   * @param emails 邮件数组
   * @returns Promise<{ saved: number, skipped: number, errors: number }> 保存结果
   */
  async saveEmailsBatch(emails: ParsedEmail[]): Promise<{ saved: number, skipped: number, errors: number }> {
    let saved = 0;
    let skipped = 0;
    let errors = 0;

    for (const email of emails) {
      try {
        const exists = await this.emailExists(email.messageId);
        if (exists) {
          skipped++;
          continue;
        }

        await this.saveEmailFromWorkflow(email);
        saved++;
      } catch (error) {
        console.error(`批量保存邮件失败: ${email.messageId}`, error);
        errors++;
      }
    }

    console.log(`批量保存邮件完成: 保存 ${saved}, 跳过 ${skipped}, 错误 ${errors}`);
    return { saved, skipped, errors };
  }

  // =============================================================================
  // 附件管理
  // =============================================================================

  /**
   * 保存附件信息
   * @param attachment 附件信息
   * @returns Promise<void>
   */
  async saveAttachment(attachment: EmailAttachmentStorage): Promise<void> {
    try {
      await this.prisma.emailAttachment.create({
        data: {
          filename: attachment.filename,
          contentType: attachment.contentType,
          size: attachment.size,
          r2Key: attachment.r2Key,
          r2Bucket: attachment.r2Bucket,
          // R2 私有存储，不生成公共 URL
          contentId: attachment.contentId,
          disposition: attachment.disposition,
          emailId: attachment.emailId
        }
      });

      console.log(`保存附件信息成功: ${attachment.filename}`);
    } catch (error) {
      const dbError = new Error(`保存附件失败: ${error instanceof Error ? error.message : '未知错误'}`) as DatabaseError;
      dbError.operation = 'create';
      dbError.table = 'email_attachments';
      throw dbError;
    }
  }

  /**
   * 获取邮件的附件列表
   * @param emailId 邮件 ID
   * @returns Promise<EmailAttachmentStorage[]> 附件列表
   */
  async getEmailAttachments(emailId: string): Promise<EmailAttachmentStorage[]> {
    try {
      const attachments = await this.prisma.emailAttachment.findMany({
        where: { emailId },
        orderBy: { createdAt: 'asc' }
      });

      return attachments.map(att => ({
        id: att.id,
        filename: att.filename,
        contentType: att.contentType,
        size: att.size,
        r2Key: att.r2Key,
        r2Bucket: att.r2Bucket,
        contentId: att.contentId || undefined,
        disposition: att.disposition || undefined,
        emailId: att.emailId
      }));
    } catch (error) {
      const dbError = new Error(`获取附件列表失败: ${error instanceof Error ? error.message : '未知错误'}`) as DatabaseError;
      dbError.operation = 'read';
      dbError.table = 'email_attachments';
      throw dbError;
    }
  }

  // =============================================================================
  // 同步历史管理
  // =============================================================================

  /**
   * 记录同步历史（简化版，不需要 accountId）
   * @param historyData 同步历史数据
   * @returns Promise<string> 同步历史 ID
   */
  async recordSyncHistory(historyData: SyncHistoryCreateData): Promise<string> {
    try {
      const history = await this.prisma.syncHistory.create({
        data: {
          folder: historyData.folder,
          startDate: historyData.startDate,
          endDate: historyData.endDate,
          status: historyData.status,
          totalEmails: historyData.totalEmails || 0,
          newEmails: historyData.newEmails || 0,
          errorCount: historyData.errorCount || 0,
          errorMessage: historyData.errorMessage,
          startedAt: historyData.startedAt,
          completedAt: historyData.completedAt,
          duration: historyData.duration
        }
      });

      console.log(`记录同步历史成功: ${history.id}`);
      return history.id;
    } catch (error) {
      const dbError = new Error(`记录同步历史失败: ${error instanceof Error ? error.message : '未知错误'}`) as DatabaseError;
      dbError.operation = 'create';
      dbError.table = 'sync_histories';
      throw dbError;
    }
  }

  /**
   * 更新同步历史状态
   * @param historyId 同步历史 ID
   * @param updates 更新数据
   * @returns Promise<void>
   */
  async updateSyncHistory(historyId: string, updates: Partial<SyncHistoryCreateData>): Promise<void> {
    try {
      await this.prisma.syncHistory.update({
        where: { id: historyId },
        data: updates
      });

      console.log(`更新同步历史成功: ${historyId}`);
    } catch (error) {
      const dbError = new Error(`更新同步历史失败: ${error instanceof Error ? error.message : '未知错误'}`) as DatabaseError;
      dbError.operation = 'update';
      dbError.table = 'sync_histories';
      throw dbError;
    }
  }

  /**
   * 获取同步历史（所有记录）
   * @param pagination 分页参数
   * @returns Promise<PaginatedResponse<any>> 同步历史列表
   */
  async getSyncHistory(pagination?: PaginationParams): Promise<PaginatedResponse<any>> {
    try {
      const page = pagination?.page || 1;
      const limit = pagination?.limit || 20;
      const skip = (page - 1) * limit;

      const [histories, total] = await Promise.all([
        this.prisma.syncHistory.findMany({
          skip,
          take: limit,
          orderBy: { startedAt: 'desc' }
        }),
        this.prisma.syncHistory.count()
      ]);

      return {
        data: histories,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1
        }
      };
    } catch (error) {
      const dbError = new Error(`获取同步历史失败: ${error instanceof Error ? error.message : '未知错误'}`) as DatabaseError;
      dbError.operation = 'read';
      dbError.table = 'sync_histories';
      throw dbError;
    }
  }

  // =============================================================================
  // 查询和统计
  // =============================================================================

  /**
   * 获取邮件统计信息
   * @returns Promise<any> 统计信息
   */
  async getEmailStats(): Promise<any> {
    try {
      const [total, unread, flagged, folderStats] = await Promise.all([
        this.prisma.email.count(),
        this.prisma.email.count({ where: { isRead: false } }),
        this.prisma.email.count({ where: { isFlagged: true } }),
        this.prisma.email.groupBy({
          by: ['folder'],
          _count: { folder: true },
          orderBy: { _count: { folder: 'desc' } }
        })
      ]);

      return {
        total,
        unread,
        flagged,
        folders: folderStats.map(stat => ({
          folder: stat.folder,
          count: stat._count.folder
        }))
      };
    } catch (error) {
      const dbError = new Error(`获取邮件统计失败: ${error instanceof Error ? error.message : '未知错误'}`) as DatabaseError;
      dbError.operation = 'read';
      dbError.table = 'emails';
      throw dbError;
    }
  }

  /**
   * 搜索邮件
   * @param query 搜索关键词
   * @param filters 过滤条件
   * @param pagination 分页参数
   * @returns Promise<PaginatedResponse<any>> 搜索结果
   */
  async searchEmails(
    query?: string, 
    filters?: { folder?: string, isRead?: boolean, dateFrom?: Date, dateTo?: Date },
    pagination?: PaginationParams
  ): Promise<PaginatedResponse<any>> {
    try {
      const page = pagination?.page || 1;
      const limit = pagination?.limit || 20;
      const skip = (page - 1) * limit;

      // 构建查询条件
      const where: any = {};

      if (query) {
        where.OR = [
          { subject: { contains: query } },
          { from: { contains: query } },
          { textContent: { contains: query } }
        ];
      }

      if (filters?.folder) {
        where.folder = filters.folder;
      }

      if (filters?.isRead !== undefined) {
        where.isRead = filters.isRead;
      }

      if (filters?.dateFrom || filters?.dateTo) {
        where.date = {};
        if (filters.dateFrom) where.date.gte = filters.dateFrom;
        if (filters.dateTo) where.date.lte = filters.dateTo;
      }

      const [emails, total] = await Promise.all([
        this.prisma.email.findMany({
          where,
          skip,
          take: limit,
          orderBy: { date: 'desc' },
          select: {
            id: true,
            messageId: true,
            subject: true,
            from: true,
            to: true,
            date: true,
            folder: true,
            isRead: true,
            isFlagged: true,
            size: true,
            _count: {
              select: { attachments: true }
            }
          }
        }),
        this.prisma.email.count({ where })
      ]);

      return {
        data: emails,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
          hasNext: page * limit < total,
          hasPrev: page > 1
        }
      };
    } catch (error) {
      const dbError = new Error(`搜索邮件失败: ${error instanceof Error ? error.message : '未知错误'}`) as DatabaseError;
      dbError.operation = 'read';
      dbError.table = 'emails';
      throw dbError;
    }
  }

  // =============================================================================
  // 事务处理
  // =============================================================================

  /**
   * 在事务中执行操作
   * @param callback 事务回调函数
   * @returns Promise<T> 执行结果
   */
  async transaction<T>(callback: (prisma: PrismaClient) => Promise<T>): Promise<T> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        return await callback(tx as PrismaClient);
      });
    } catch (error) {
      const dbError = new Error(`事务执行失败: ${error instanceof Error ? error.message : '未知错误'}`) as DatabaseError;
      dbError.operation = 'transaction';
      throw dbError;
    }
  }

  // =============================================================================
  // 清理和维护
  // =============================================================================

  /**
   * 清理过期的同步历史记录
   * @param daysToKeep 保留天数
   * @returns Promise<number> 删除的记录数
   */
  async cleanupSyncHistory(daysToKeep: number = 30): Promise<number> {
    try {
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);

      const result = await this.prisma.syncHistory.deleteMany({
        where: {
          startedAt: {
            lt: cutoffDate
          }
        }
      });

      console.log(`清理同步历史完成，删除 ${result.count} 条记录`);
      return result.count;
    } catch (error) {
      console.error('清理同步历史失败:', error);
      throw error;
    }
  }

  /**
   * 关闭数据库连接
   */
  async disconnect(): Promise<void> {
    await this.prisma.$disconnect();
  }
}