/**
 * R2 存储管理器
 * 负责邮件附件的上传、下载、删除等操作
 * 基于 Cloudflare R2 对象存储服务（私有访问）
 */

import { ParsedAttachment, R2Error } from '../types';
import { v4 as uuidv4 } from 'uuid';

/**
 * R2 存储管理器类
 * 提供附件文件的存储和管理功能（仅内部访问）
 */
export class R2Manager {
  private bucket: R2Bucket;
  private bucketName: string;

  constructor(bucket: R2Bucket, bucketName: string) {
    this.bucket = bucket;
    this.bucketName = bucketName;
  }

  /**
   * 上传单个附件到 R2（私有存储）
   * @param attachment 附件对象
   * @param emailId 关联的邮件 ID
   * @returns Promise<{ key: string }> 上传结果
   */
  async uploadAttachment(
    attachment: ParsedAttachment, 
    emailId: string
  ): Promise<{ key: string }> {
    try {
      // 生成唯一的存储 key
      const key = this.generateAttachmentKey(attachment.filename, emailId);
      
      // 准备元数据
      const metadata = {
        emailId,
        originalFilename: attachment.filename,
        contentType: attachment.contentType,
        uploadDate: new Date().toISOString(),
        size: attachment.size.toString()
      };

      // 上传文件到 R2（私有存储）
      await this.bucket.put(key, attachment.content, {
        httpMetadata: {
          contentType: attachment.contentType,
          contentDisposition: `attachment; filename="${attachment.filename}"`,
          cacheControl: 'private, max-age=31536000' // 私有缓存一年
        },
        customMetadata: metadata
      });

      console.log(`附件上传成功: ${attachment.filename} -> ${key}`);

      return { key };
    } catch (error) {
      const r2Error = new Error(`上传附件失败: ${error instanceof Error ? error.message : '未知错误'}`) as R2Error;
      r2Error.key = this.generateAttachmentKey(attachment.filename, emailId);
      r2Error.bucket = this.bucketName;
      throw r2Error;
    }
  }

  /**
   * 批量上传附件
   * @param attachments 附件数组
   * @param emailId 邮件 ID
   * @param maxSizeMB 单个文件最大大小限制（MB）
   * @returns Promise<{ success: Array<{ key: string, filename: string }>, failed: Array<{ filename: string, error: string }> }>
   */
  async uploadAttachmentsBatch(
    attachments: ParsedAttachment[], 
    emailId: string,
    maxSizeMB: number = 10
  ): Promise<{
    success: Array<{ key: string, filename: string }>,
    failed: Array<{ filename: string, error: string }>
  }> {
    const success: Array<{ key: string, filename: string }> = [];
    const failed: Array<{ filename: string, error: string }> = [];
    const maxBytes = maxSizeMB * 1024 * 1024;

    console.log(`开始批量上传 ${attachments.length} 个附件...`);

    for (const attachment of attachments) {
      try {
        // 检查文件大小限制
        if (attachment.size > maxBytes) {
          failed.push({
            filename: attachment.filename,
            error: `文件大小 ${(attachment.size / 1024 / 1024).toFixed(2)}MB 超过限制 ${maxSizeMB}MB`
          });
          continue;
        }

        // 上传附件
        const result = await this.uploadAttachment(attachment, emailId);
        success.push({
          key: result.key,
          filename: attachment.filename
        });

      } catch (error) {
        failed.push({
          filename: attachment.filename,
          error: error instanceof Error ? error.message : '上传失败'
        });
        console.error(`附件上传失败: ${attachment.filename}`, error);
      }
    }

    console.log(`批量上传完成: 成功 ${success.length}, 失败 ${failed.length}`);
    return { success, failed };
  }

  /**
   * 下载附件
   * @param key 附件存储 key
   * @returns Promise<{ content: ArrayBuffer, metadata: any }> 附件内容和元数据
   */
  async downloadAttachment(key: string): Promise<{ content: ArrayBuffer, metadata: any }> {
    try {
      const object = await this.bucket.get(key);
      
      if (!object) {
        throw new Error(`附件不存在: ${key}`);
      }

      const content = await object.arrayBuffer();
      const metadata = {
        size: object.size,
        etag: object.etag,
        uploaded: object.uploaded,
        httpMetadata: object.httpMetadata,
        customMetadata: object.customMetadata
      };

      console.log(`附件下载成功: ${key}, 大小: ${object.size} 字节`);
      
      return { content, metadata };
    } catch (error) {
      const r2Error = new Error(`下载附件失败: ${error instanceof Error ? error.message : '未知错误'}`) as R2Error;
      r2Error.key = key;
      r2Error.bucket = this.bucketName;
      throw r2Error;
    }
  }

  /**
   * 检查附件是否存在
   * @param key 附件存储 key
   * @returns Promise<boolean> 是否存在
   */
  async attachmentExists(key: string): Promise<boolean> {
    try {
      const object = await this.bucket.head(key);
      return !!object;
    } catch (error) {
      return false;
    }
  }

  /**
   * 获取附件元数据
   * @param key 附件存储 key
   * @returns Promise<any> 附件元数据
   */
  async getAttachmentMetadata(key: string): Promise<any> {
    try {
      const object = await this.bucket.head(key);
      
      if (!object) {
        throw new Error(`附件不存在: ${key}`);
      }

      return {
        key,
        size: object.size,
        etag: object.etag,
        uploaded: object.uploaded,
        httpMetadata: object.httpMetadata,
        customMetadata: object.customMetadata
      };
    } catch (error) {
      const r2Error = new Error(`获取附件元数据失败: ${error instanceof Error ? error.message : '未知错误'}`) as R2Error;
      r2Error.key = key;
      r2Error.bucket = this.bucketName;
      throw r2Error;
    }
  }

  /**
   * 删除附件
   * @param key 附件存储 key
   * @returns Promise<void>
   */
  async deleteAttachment(key: string): Promise<void> {
    try {
      await this.bucket.delete(key);
      console.log(`附件删除成功: ${key}`);
    } catch (error) {
      const r2Error = new Error(`删除附件失败: ${error instanceof Error ? error.message : '未知错误'}`) as R2Error;
      r2Error.key = key;
      r2Error.bucket = this.bucketName;
      throw r2Error;
    }
  }

  /**
   * 批量删除附件
   * @param keys 附件 key 数组
   * @returns Promise<{ deleted: string[], failed: Array<{ key: string, error: string }> }>
   */
  async deleteAttachmentsBatch(keys: string[]): Promise<{
    deleted: string[],
    failed: Array<{ key: string, error: string }>
  }> {
    const deleted: string[] = [];
    const failed: Array<{ key: string, error: string }> = [];

    console.log(`开始批量删除 ${keys.length} 个附件...`);

    for (const key of keys) {
      try {
        await this.deleteAttachment(key);
        deleted.push(key);
      } catch (error) {
        failed.push({
          key,
          error: error instanceof Error ? error.message : '删除失败'
        });
        console.error(`附件删除失败: ${key}`, error);
      }
    }

    console.log(`批量删除完成: 成功 ${deleted.length}, 失败 ${failed.length}`);
    return { deleted, failed };
  }



  /**
   * 生成附件的存储 key
   * @param filename 文件名
   * @param emailId 邮件 ID
   * @returns string 存储 key
   */
  private generateAttachmentKey(filename: string, emailId: string): string {
    // 清理文件名，移除特殊字符
    const sanitizedFilename = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const timestamp = Date.now();
    const randomId = uuidv4().substring(0, 8);
    
    // 格式: attachments/{emailId}/{timestamp}_{randomId}_{filename}
    return `attachments/${emailId}/${timestamp}_${randomId}_${sanitizedFilename}`;
  }



  /**
   * 获取存储桶使用情况统计
   * @returns Promise<{ objectCount: number, totalSize: number }> 使用情况
   */
  async getBucketStats(): Promise<{ objectCount: number, totalSize: number }> {
    try {
      let objectCount = 0;
      let totalSize = 0;
      let cursor: string | undefined;

      // 分页列出所有对象来计算统计
      do {
        const result = await this.bucket.list({
          limit: 1000,
          cursor
        });

        objectCount += result.objects.length;
        for (const obj of result.objects) {
          totalSize += obj.size;
        }

        cursor = result.truncated ? result.cursor : undefined;
      } while (cursor);

      console.log(`存储桶统计: ${objectCount} 个对象, 总大小 ${(totalSize / 1024 / 1024).toFixed(2)} MB`);
      
      return { objectCount, totalSize };
    } catch (error) {
      console.error('获取存储桶统计失败:', error);
      return { objectCount: 0, totalSize: 0 };
    }
  }



  /**
   * 验证文件类型是否被允许
   * @param contentType MIME 类型
   * @param filename 文件名
   * @returns { allowed: boolean, reason?: string } 验证结果
   */
  static validateFileType(contentType: string, filename: string): { allowed: boolean, reason?: string } {
    // 禁止的 MIME 类型
    const blockedMimeTypes = [
      'application/x-executable',
      'application/x-msdownload',
      'application/x-msdos-program',
      'application/x-winexe',
      'application/x-ms-dos-executable'
    ];

    // 禁止的文件扩展名
    const blockedExtensions = [
      '.exe', '.bat', '.cmd', '.com', '.pif', '.scr', '.vbs', '.js',
      '.jar', '.msi', '.dll', '.sys', '.drv', '.cpl', '.ocx'
    ];

    // 检查 MIME 类型
    if (blockedMimeTypes.includes(contentType.toLowerCase())) {
      return {
        allowed: false,
        reason: `MIME 类型 ${contentType} 不被允许`
      };
    }

    // 检查文件扩展名
    const filenameLower = filename.toLowerCase();
    for (const ext of blockedExtensions) {
      if (filenameLower.endsWith(ext)) {
        return {
          allowed: false,
          reason: `文件扩展名 ${ext} 不被允许`
        };
      }
    }

    return { allowed: true };
  }
}