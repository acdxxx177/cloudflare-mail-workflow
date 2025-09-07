/**
 * IMAP 连接管理器
 * 负责处理 IMAP 服务器连接、认证和邮件操作
 * 适配 Cloudflare Workers 环境，使用 Node.js 兼容性
 */

import * as Imap from 'imap';
import { 
  IMAPConfig, 
  IMAPConnectionResult, 
  FolderListResult, 
  EmailListResult, 
  ParsedEmail,
  IMAPError,
  EMAIL_FOLDERS 
} from '../types';

/**
 * IMAP 连接管理器类
 * 提供邮箱连接、邮件获取等核心功能
 */
export class IMAPManager {
  private config: IMAPConfig;
  private connection: Imap | null = null;
  private isConnected: boolean = false;

  constructor(config: IMAPConfig) {
    this.config = {
      ...config,
      connTimeout: config.connTimeout || 60000,
      authTimeout: config.authTimeout || 5000,
      keepalive: config.keepalive !== false,
    };
  }

  /**
   * 建立 IMAP 连接并认证
   * @returns Promise<IMAPConnectionResult> 连接结果
   */
  async connect(): Promise<IMAPConnectionResult> {
    try {
      return new Promise((resolve, reject) => {
        this.connection = new Imap({
          host: this.config.host,
          port: this.config.port,
          user: this.config.auth.user,
          password: this.config.auth.pass,
          connTimeout: this.config.connTimeout,
          authTimeout: this.config.authTimeout,
          keepalive: this.config.keepalive
        });

        // 连接成功事件
        this.connection.once('ready', () => {
          this.isConnected = true;
          console.log('IMAP 连接建立成功');
          
          resolve({
            success: true,
            serverInfo: {
              host: this.config.host,
              capabilities: this.connection?.serverSupports ? 
                Object.keys(this.connection.serverSupports) : []
            }
          });
        });

        // 连接错误事件
        this.connection.once('error', (err: Error) => {
          this.isConnected = false;
          console.error('IMAP 连接错误:', err.message);
          
          const imapError: IMAPError = new Error(`IMAP 连接失败: ${err.message}`) as IMAPError;
          imapError.code = 'CONNECTION_ERROR';
          imapError.retryable = true;
          
          resolve({
            success: false,
            error: imapError.message
          });
        });

        // 连接结束事件
        this.connection.once('end', () => {
          this.isConnected = false;
          console.log('IMAP 连接已断开');
        });

        // 开始连接
        this.connection.connect();

        // 设置连接超时
        setTimeout(() => {
          if (!this.isConnected) {
            reject(new Error('IMAP 连接超时'));
          }
        }, this.config.connTimeout);
      });
    } catch (error) {
      console.error('IMAP 连接异常:', error);
      return {
        success: false,
        error: error instanceof Error ? error.message : '连接异常'
      };
    }
  }

  /**
   * 获取邮件夹列表
   * @returns Promise<FolderListResult> 邮件夹列表
   */
  async getFolders(): Promise<FolderListResult> {
    if (!this.isConnected || !this.connection) {
      throw new Error('IMAP 连接未建立');
    }

    return new Promise((resolve, reject) => {
      this.connection!.getBoxes((err, boxes) => {
        if (err) {
          reject(new Error(`获取邮件夹失败: ${err.message}`));
          return;
        }

        const folders = this.extractFolderNames(boxes);
        console.log(`发现 ${folders.length} 个邮件夹:`, folders);

        resolve({
          folders,
          totalFolders: folders.length
        });
      });
    });
  }

  /**
   * 获取指定邮件夹的邮件列表
   * @param folder 邮件夹名称
   * @param since 获取此日期之后的邮件
   * @returns Promise<EmailListResult> 邮件列表
   */
  async getMessageList(folder: string, since?: Date): Promise<EmailListResult> {
    if (!this.isConnected || !this.connection) {
      throw new Error('IMAP 连接未建立');
    }

    return new Promise((resolve, reject) => {
      this.connection!.openBox(folder, true, (err, box) => {
        if (err) {
          reject(new Error(`打开邮件夹 ${folder} 失败: ${err.message}`));
          return;
        }

        // 构建搜索条件
        const searchCriteria: any[] = ['ALL'];
        if (since) {
          searchCriteria.push(['SINCE', since]);
        }

        this.connection!.search(searchCriteria, (searchErr, results) => {
          if (searchErr) {
            reject(new Error(`搜索邮件失败: ${searchErr.message}`));
            return;
          }

          console.log(`邮件夹 ${folder} 中找到 ${results.length} 封邮件`);

          resolve({
            folder,
            messageIds: results,
            totalCount: results.length,
            sinceDate: since
          });
        });
      });
    });
  }

  /**
   * 获取单个邮件的详细信息
   * @param uid 邮件 UID
   * @returns Promise<Buffer> 原始邮件数据
   */
  async getMessageRaw(uid: number): Promise<Buffer> {
    if (!this.isConnected || !this.connection) {
      throw new Error('IMAP 连接未建立');
    }

    return new Promise((resolve, reject) => {
      const fetch = this.connection!.fetch(uid, {
        bodies: '',
        struct: true
      });

      let messageData = Buffer.alloc(0);

      fetch.on('message', (msg) => {
        msg.on('body', (stream) => {
          const chunks: Buffer[] = [];
          
          stream.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
          });

          stream.on('end', () => {
            messageData = Buffer.concat(chunks);
          });
        });

        msg.on('attributes', (attrs) => {
          console.log(`邮件 ${uid} 属性:`, {
            uid: attrs.uid,
            flags: attrs.flags,
            date: attrs.date,
            size: attrs.size
          });
        });
      });

      fetch.on('error', (err) => {
        reject(new Error(`获取邮件 ${uid} 失败: ${err.message}`));
      });

      fetch.on('end', () => {
        resolve(messageData);
      });
    });
  }

  /**
   * 批量获取邮件的基本信息
   * @param uids 邮件 UID 数组
   * @returns Promise<Array<{ uid: number, data: Buffer }>> 邮件数据数组
   */
  async getMessagesBatch(uids: number[]): Promise<Array<{ uid: number, data: Buffer }>> {
    if (!this.isConnected || !this.connection) {
      throw new Error('IMAP 连接未建立');
    }

    if (uids.length === 0) {
      return [];
    }

    return new Promise((resolve, reject) => {
      const results: Array<{ uid: number, data: Buffer }> = [];
      let completedCount = 0;

      const fetch = this.connection!.fetch(uids, {
        bodies: '',
        struct: true
      });

      fetch.on('message', (msg, seqno) => {
        let messageData = Buffer.alloc(0);
        let currentUid = 0;

        msg.on('body', (stream) => {
          const chunks: Buffer[] = [];
          
          stream.on('data', (chunk: Buffer) => {
            chunks.push(chunk);
          });

          stream.on('end', () => {
            messageData = Buffer.concat(chunks);
          });
        });

        msg.on('attributes', (attrs) => {
          currentUid = attrs.uid;
        });

        msg.on('end', () => {
          results.push({
            uid: currentUid,
            data: messageData
          });
          
          completedCount++;
          if (completedCount === uids.length) {
            // 按原始 UID 顺序排序
            results.sort((a, b) => 
              uids.indexOf(a.uid) - uids.indexOf(b.uid)
            );
            resolve(results);
          }
        });
      });

      fetch.on('error', (err) => {
        reject(new Error(`批量获取邮件失败: ${err.message}`));
      });
    });
  }

  /**
   * 标记邮件为已读
   * @param uid 邮件 UID
   */
  async markAsRead(uid: number): Promise<void> {
    if (!this.isConnected || !this.connection) {
      throw new Error('IMAP 连接未建立');
    }

    return new Promise((resolve, reject) => {
      this.connection!.addFlags(uid, ['\\Seen'], (err) => {
        if (err) {
          reject(new Error(`标记邮件 ${uid} 为已读失败: ${err.message}`));
          return;
        }
        resolve();
      });
    });
  }

  /**
   * 检查连接状态
   * @returns boolean 是否已连接
   */
  isConnectionActive(): boolean {
    return this.isConnected && !!this.connection;
  }

  /**
   * 关闭 IMAP 连接
   */
  async disconnect(): Promise<void> {
    if (this.connection && this.isConnected) {
      return new Promise((resolve) => {
        this.connection!.once('end', () => {
          this.isConnected = false;
          this.connection = null;
          console.log('IMAP 连接已安全关闭');
          resolve();
        });

        this.connection!.end();
      });
    }
  }

  /**
   * 递归提取邮件夹名称
   * @param boxes IMAP 邮件夹结构
   * @param prefix 前缀路径
   * @returns string[] 邮件夹名称数组
   */
  private extractFolderNames(boxes: any, prefix: string = ''): string[] {
    const folders: string[] = [];
    
    for (const [name, box] of Object.entries(boxes)) {
      const fullName = prefix ? `${prefix}${(box as any).delimiter}${name}` : name;
      
      // 检查是否为可选择的邮件夹（非 \\Noselect）
      if (!(box as any).attribs || !(box as any).attribs.includes('\\Noselect')) {
        folders.push(fullName);
      }
      
      // 递归处理子邮件夹
      if ((box as any).children) {
        folders.push(...this.extractFolderNames((box as any).children, fullName));
      }
    }
    
    return folders;
  }

  /**
   * 验证邮件夹是否存在
   * @param folder 邮件夹名称
   * @returns Promise<boolean> 是否存在
   */
  async validateFolder(folder: string): Promise<boolean> {
    try {
      const folderList = await this.getFolders();
      return folderList.folders.includes(folder);
    } catch (error) {
      console.error(`验证邮件夹 ${folder} 失败:`, error);
      return false;
    }
  }

  /**
   * 获取邮件夹状态信息
   * @param folder 邮件夹名称
   * @returns Promise<any> 邮件夹状态
   */
  async getFolderStatus(folder: string): Promise<any> {
    if (!this.isConnected || !this.connection) {
      throw new Error('IMAP 连接未建立');
    }

    return new Promise((resolve, reject) => {
      this.connection!.openBox(folder, true, (err, box) => {
        if (err) {
          reject(new Error(`打开邮件夹 ${folder} 失败: ${err.message}`));
          return;
        }

        resolve({
          name: box.name,
          total: box.messages.total,
          new: box.messages.new,
          unseen: box.messages.unseen,
          uidvalidity: box.uidvalidity,
          uidnext: box.uidnext,
          flags: box.flags,
          permanentFlags: (box as any).permanentFlags || []
        });
      });
    });
  }
}