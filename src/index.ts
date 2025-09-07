/**
 * Cloudflare Workers IMAP 邮件处理系统
 * 基于 Cron Triggers + Workflows 的定时邮件同步系统（无 API 访问）
 */

import { WorkflowEntrypoint, WorkflowStep, WorkflowEvent } from 'cloudflare:workers';
import { 
  Env, 
  EmailFetchWorkflowParams,
  IMAPConnectionResult,
  FolderListResult,
  EmailListResult,
  EmailBatchResult,
  WORKFLOW_STEPS,
  EMAIL_FOLDERS,
  EmailAccountConfig,
  CronEvent
} from './types';
import { IMAPManager } from './managers/imap-manager';
import { EmailParser } from './managers/email-parser';
import { DatabaseManager } from './managers/database-manager';
import { R2Manager } from './managers/r2-manager';

// 同步状态枚举（临时定义，避免 Prisma 依赖）
enum SyncStatus {
  PENDING = 'PENDING',
  RUNNING = 'RUNNING', 
  COMPLETED = 'COMPLETED',
  FAILED = 'FAILED',
  CANCELLED = 'CANCELLED'
}

/**
 * 邮箱配置辅助类
 * 从环境变量构建 IMAP 配置
 */
class EmailConfigHelper {
  private env: Env;

  constructor(env: Env) {
    this.env = env;
  }

  /**
   * 从环境变量获取邮箱配置
   */
  getEmailConfig(): EmailAccountConfig {
    return {
      host: this.env.IMAP_HOST,
      port: parseInt(this.env.IMAP_PORT),
      username: this.env.IMAP_USERNAME,
      password: this.env.IMAP_PASSWORD,
      useSSL: this.env.IMAP_USE_SSL.toLowerCase() === 'true'
    };
  }

  /**
   * 获取 IMAP 连接配置
   */
  getIMAPConfig() {
    const config = this.getEmailConfig();
    return {
      host: config.host,
      port: config.port,
      secure: config.useSSL,
      auth: {
        user: config.username,
        pass: config.password
      },
      tls: { rejectUnauthorized: false },
      connTimeout: 60000,
      authTimeout: 10000,
      keepalive: true
    };
  }

  /**
   * 验证配置是否完整
   */
  validateConfig(): boolean {
    const requiredVars = [
      'IMAP_HOST',
      'IMAP_PORT', 
      'IMAP_USERNAME',
      'IMAP_PASSWORD',
      'IMAP_USE_SSL'
    ];
    
    for (const varName of requiredVars) {
      if (!this.env[varName as keyof Env]) {
        console.error(`缺少必要的环境变量: ${varName}`);
        return false;
      }
    }
    
    return true;
  }
}

/**
 * 邮件获取工作流主类
 * 负责协调 IMAP 连接、邮件解析、数据存储等步骤
 */
export class EmailFetchWorkflow extends WorkflowEntrypoint<Env, EmailFetchWorkflowParams> {
  /**
   * 工作流主运行逻辑
   * @param event 工作流事件
   * @param step 工作流步骤执行器
   */
  async run(event: WorkflowEvent<EmailFetchWorkflowParams>, step: WorkflowStep) {
    const { folders, sinceDays, force, triggerSource } = event.payload;
    const instanceId = event.instanceId;
    
    console.log(`启动邮件同步工作流: ${instanceId}, 触发源: ${triggerSource}, 文件夹: ${folders.join(', ')}`);

    // 初始化管理器和配置
    const dbManager = new DatabaseManager(this.env.EMAIL_DB);
    const r2Manager = new R2Manager(this.env.EMAIL_ATTACHMENTS, 'email-attachments');
    const configHelper = new EmailConfigHelper(this.env);

    // 验证配置
    if (!configHelper.validateConfig()) {
      throw new Error('邮箱配置不完整，请检查环境变量');
    }

    let syncHistoryId: string | null = null;
    const startTime = new Date();

    try {
      // 步骤 1: 验证IMAP连接
      const connectionResult = await step.do(
        WORKFLOW_STEPS.IMAP_CONNECT,
        {
          retries: { limit: 3, delay: '10 seconds', backoff: 'exponential' },
          timeout: '1 minute'
        },
        async (): Promise<IMAPConnectionResult> => {
          console.log('步骤 1: 建立 IMAP 连接...');
          
          const imapConfig = configHelper.getIMAPConfig();
          const imapManager = new IMAPManager(imapConfig);

          // 建立连接
          const result = await imapManager.connect();
          if (!result.success) {
            throw new Error(`IMAP 连接失败: ${result.error}`);
          }

          await imapManager.disconnect();
          console.log('IMAP 连接验证成功:', result.serverInfo);
          return result;
        }
      );

      // 步骤 2: 获取可用邮件夹列表
      const folderListResult = await step.do(
        WORKFLOW_STEPS.FETCH_FOLDERS,
        {
          retries: { limit: 2, delay: '5 seconds', backoff: 'linear' },
          timeout: '30 seconds'
        },
        async (): Promise<FolderListResult> => {
          console.log('步骤 2: 获取邮件夹列表...');
          
          const imapConfig = configHelper.getIMAPConfig();
          const imapManager = new IMAPManager(imapConfig);

          await imapManager.connect();
          const result = await imapManager.getFolders();
          await imapManager.disconnect();

          console.log(`发现 ${result.totalFolders} 个邮件夹:`, result.folders);
          return result;
        }
      );

      // 计算同步日期范围
      const sinceDate = new Date();
      sinceDate.setDate(sinceDate.getDate() - sinceDays);

      let totalProcessed = 0;
      let totalErrors = 0;
      let totalNewEmails = 0;

      // 步骤 3: 处理每个邮件夹
      for (const folder of folders) {
        // 验证邮件夹是否存在
        if (!folderListResult.folders.includes(folder)) {
          console.warn(`邮件夹不存在，跳过: ${folder}`);
          continue;
        }

        // 记录同步历史
        if (!syncHistoryId) {
          syncHistoryId = await dbManager.recordSyncHistory({
            folder,
            startDate: sinceDate,
            endDate: new Date(),
            status: SyncStatus.RUNNING,
            startedAt: startTime,
            triggerSource
          });
        }

        // 获取邮件列表
        const emailListResult = await step.do(
          `${WORKFLOW_STEPS.FETCH_EMAIL_LIST}-${folder}`,
          {
            retries: { limit: 3, delay: '10 seconds', backoff: 'exponential' },
            timeout: '2 minutes'
          },
          async (): Promise<EmailListResult> => {
            console.log(`步骤 3: 获取邮件夹 ${folder} 的邮件列表...`);
            
            const imapConfig = configHelper.getIMAPConfig();
            const imapManager = new IMAPManager(imapConfig);

            await imapManager.connect();
            const result = await imapManager.getMessageList(folder, force ? undefined : sinceDate);
            await imapManager.disconnect();

            console.log(`邮件夹 ${folder} 中找到 ${result.totalCount} 封邮件`);
            return result;
          }
        );

        if (emailListResult.totalCount === 0) {
          console.log(`邮件夹 ${folder} 没有新邮件，跳过`);
          continue;
        }

        // 批量处理邮件
        const batchSize = parseInt(this.env.MAX_EMAILS_PER_BATCH) || 50;
        const messageIds = emailListResult.messageIds;
        
        for (let i = 0; i < messageIds.length; i += batchSize) {
          const batch = messageIds.slice(i, i + batchSize);
          const batchNumber = Math.floor(i / batchSize) + 1;
          const totalBatches = Math.ceil(messageIds.length / batchSize);

          // 步骤 4: 批量解析邮件
          const batchResult = await step.do(
            `${WORKFLOW_STEPS.PARSE_EMAIL_BATCH}-${folder}-${batchNumber}`,
            {
              retries: { limit: 2, delay: '15 seconds', backoff: 'linear' },
              timeout: '5 minutes'
            },
            async (): Promise<EmailBatchResult> => {
              console.log(`步骤 4: 处理邮件批次 ${batchNumber}/${totalBatches} (${batch.length} 封邮件)`);
              
              const imapConfig = configHelper.getIMAPConfig();
              const imapManager = new IMAPManager(imapConfig);

              await imapManager.connect();
              
              let processedCount = 0;
              let newEmailsCount = 0;
              let errorCount = 0;
              const errors: Array<{ messageId: number, error: string }> = [];

              try {
                // 批量获取邮件数据
                const emailsData = await imapManager.getMessagesBatch(batch);
                
                for (const { uid, data } of emailsData) {
                  try {
                    // 解析邮件
                    const parsedEmail = await EmailParser.parseEmail(data, folder);
                    
                    // 检查邮件是否已存在
                    const exists = await dbManager.emailExists(parsedEmail.messageId);
                    if (exists && !force) {
                      console.log(`邮件已存在，跳过: ${parsedEmail.messageId}`);
                      processedCount++;
                      continue;
                    }

                    // 保存邮件到数据库（不需要 accountId）
                    const emailId = await dbManager.saveEmailFromWorkflow(parsedEmail);
                    newEmailsCount++;
                    
                    // 处理附件
                    if (parsedEmail.attachments.length > 0) {
                      await this.processAttachments(parsedEmail.attachments, emailId, r2Manager, dbManager);
                    }
                    
                    processedCount++;
                  } catch (error) {
                    errorCount++;
                    errors.push({
                      messageId: uid,
                      error: error instanceof Error ? error.message : '未知错误'
                    });
                    console.error(`处理邮件失败 (UID: ${uid}):`, error);
                  }
                }
              } finally {
                await imapManager.disconnect();
              }

              console.log(`批次处理完成: 处理 ${processedCount}, 新增 ${newEmailsCount}, 错误 ${errorCount}`);
              
              return {
                folder,
                processedCount,
                newEmailsCount,
                errorCount,
                errors
              };
            }
          );

          totalProcessed += batchResult.processedCount;
          totalNewEmails += batchResult.newEmailsCount;
          totalErrors += batchResult.errorCount;

          // 如果批次处理失败太多，可以选择等待人工干预
          if (batchResult.errorCount > batchResult.processedCount * 0.5) {
            await step.waitForEvent('error-resolution', {
              type: 'high-error-rate',
              timeout: '30 minutes'
            });
          }
        }
      }

      // 步骤 5: 更新同步状态
      await step.do(
        WORKFLOW_STEPS.UPDATE_SYNC_STATUS,
        {
          retries: { limit: 2, delay: '5 seconds', backoff: 'linear' },
          timeout: '30 seconds'
        },
        async () => {
          console.log('步骤 5: 更新同步状态...');
          
          const endTime = new Date();
          const duration = Math.floor((endTime.getTime() - startTime.getTime()) / 1000);

          if (syncHistoryId) {
            await dbManager.updateSyncHistory(syncHistoryId, {
              status: totalErrors > 0 ? SyncStatus.COMPLETED : SyncStatus.COMPLETED,
              totalEmails: totalProcessed,
              newEmails: totalNewEmails,
              errorCount: totalErrors,
              completedAt: endTime,
              duration
            });
          }

          console.log(`同步完成: 处理 ${totalProcessed} 封邮件, 新增 ${totalNewEmails} 封, 错误 ${totalErrors} 个, 耗时 ${duration} 秒`);
        }
      );

      return {
        success: true,
        summary: {
          folders,
          totalProcessed,
          totalNewEmails,
          totalErrors,
          duration: Math.floor((new Date().getTime() - startTime.getTime()) / 1000),
          triggerSource
        }
      };

    } catch (error) {
      console.error('工作流执行失败:', error);
      
      // 记录失败状态
      if (syncHistoryId) {
        const endTime = new Date();
        const duration = Math.floor((endTime.getTime() - startTime.getTime()) / 1000);
        
        await dbManager.updateSyncHistory(syncHistoryId, {
          status: SyncStatus.FAILED,
          errorMessage: error instanceof Error ? error.message : '未知错误',
          completedAt: endTime,
          duration
        });
      }
      
      throw error;
    }
  }

  /**
   * 处理邮件附件
   * @param attachments 附件列表
   * @param emailId 邮件 ID
   * @param r2Manager R2 管理器
   * @param dbManager 数据库管理器
   */
  private async processAttachments(
    attachments: any[], 
    emailId: string, 
    r2Manager: R2Manager, 
    dbManager: DatabaseManager
  ): Promise<void> {
    console.log(`处理 ${attachments.length} 个附件...`);
    
    const maxSizeMB = parseInt(this.env.MAX_ATTACHMENT_SIZE_MB) || 10;
    
    for (const attachment of attachments) {
      try {
        // 验证附件
        const validation = EmailParser.validateAttachment(attachment, maxSizeMB);
        if (!validation.valid) {
          console.warn(`附件验证失败: ${attachment.filename} - ${validation.reason}`);
          continue;
        }

        // 上传到 R2（私有存储）
        const uploadResult = await r2Manager.uploadAttachment(attachment, emailId);
        
        // 保存附件信息到数据库
        await dbManager.saveAttachment({
          id: '', // 由数据库生成
          filename: attachment.filename,
          contentType: attachment.contentType,
          size: attachment.size,
          r2Key: uploadResult.key,
          r2Bucket: 'email-attachments',
          contentId: attachment.contentId,
          disposition: attachment.disposition,
          emailId
        });
        
        console.log(`附件处理成功: ${attachment.filename}`);
      } catch (error) {
        console.error(`附件处理失败: ${attachment.filename}`, error);
      }
    }
  }
}

/**
 * Cron 触发器处理器
 * 定时触发邮件同步工作流
 */
export default {
  async scheduled(event: CronEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    console.log(`Cron 触发器执行: ${event.cron}, 时间: ${new Date(event.scheduledTime).toISOString()}`);
    
    try {
      // 验证配置
      const configHelper = new EmailConfigHelper(env);
      if (!configHelper.validateConfig()) {
        console.error('邮箱配置不完整，跳过本次同步');
        return;
      }

      // 创建工作流实例
      const workflowId = `cron-sync-${Date.now()}`;
      const instance = await env.EMAIL_WORKFLOW.create({
        id: workflowId,
        params: {
          folders: [EMAIL_FOLDERS.INBOX, EMAIL_FOLDERS.SENT],
          sinceDays: parseInt(env.DEFAULT_SYNC_DAYS) || 7,
          force: false,
          triggerSource: 'cron'
        }
      });
      
      console.log(`已创建工作流实例: ${instance.id}`);
      
      // 等待工作流开始执行
      ctx.waitUntil(
        (async () => {
          try {
            // 监控工作流状态
            let attempts = 0;
            const maxAttempts = 10;
            
            while (attempts < maxAttempts) {
              await new Promise(resolve => setTimeout(resolve, 5000)); // 等待 5 秒
              
              const status = await instance.status();
              console.log(`工作流状态检查 (${attempts + 1}/${maxAttempts}):`, status.status);
              
              if (status.status === 'complete' || status.status === 'errored') {
                console.log(`工作流执行完成，状态: ${status.status}`);
                break;
              }
              
              attempts++;
            }
          } catch (error) {
            console.error('工作流状态监控失败:', error);
          }
        })()
      );
      
    } catch (error) {
      console.error('Cron 触发器执行失败:', error);
    }
  },

  // 保留 fetch 处理器用于健康检查
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    
    // 只提供基本的健康检查
    if (url.pathname === '/health') {
      const configHelper = new EmailConfigHelper(env);
      const isConfigValid = configHelper.validateConfig();
      
      return Response.json({
        status: 'ok',
        service: 'Cloudflare IMAP Email Processing (Cron-only)',
        timestamp: new Date().toISOString(),
        config: {
          valid: isConfigValid,
          host: env.IMAP_HOST || 'not-set'
        }
      });
    }
    
    // 其他所有请求返回 404
    return Response.json({
      error: 'Not Found',
      message: '本系统仅支持 Cron 触发器，不提供 HTTP API 访问'
    }, { status: 404 });
  },
};