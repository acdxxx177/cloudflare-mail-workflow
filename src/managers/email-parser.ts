/**
 * 邮件解析器
 * 负责解析原始邮件数据，提取邮件内容、附件等信息
 * 使用 mailparser 库进行邮件解析
 */

import { simpleParser, ParsedMail, Attachment } from 'mailparser';
import { ParsedEmail, ParsedAttachment } from '../types';
import { v4 as uuidv4 } from 'uuid';

/**
 * 邮件解析器类
 * 提供邮件内容解析、附件提取、HTML 清理等功能
 */
export class EmailParser {
  /**
   * 解析原始邮件数据
   * @param rawEmail 原始邮件 Buffer 数据
   * @param folder 邮件所在文件夹
   * @returns Promise<ParsedEmail> 解析后的邮件对象
   */
  static async parseEmail(rawEmail: Buffer, folder: string): Promise<ParsedEmail> {
    try {
      const parsed: ParsedMail = await simpleParser(rawEmail);
      
      // 提取基本邮件信息
      const email: ParsedEmail = {
        messageId: this.extractMessageId(parsed),
        subject: parsed.subject || '',
        from: this.formatAddress(parsed.from),
        to: this.formatAddressList(parsed.to),
        cc: this.formatAddressList(parsed.cc),
        bcc: this.formatAddressList(parsed.bcc),
        date: parsed.date || new Date(),
        textContent: parsed.text || '',
        htmlContent: parsed.html ? this.sanitizeHtml(parsed.html) : undefined,
        headers: this.extractHeaders(parsed.headers),
        attachments: this.extractAttachments(parsed.attachments),
        folder,
        size: rawEmail.length,
        isRead: false,
        isFlagged: false,
        inReplyTo: parsed.inReplyTo || undefined,
        references: parsed.references ? 
          (Array.isArray(parsed.references) ? parsed.references.join(',') : parsed.references) : undefined
      };

      console.log(`解析邮件成功: ${email.messageId}, 主题: ${email.subject}, 附件数: ${email.attachments.length}`);
      
      return email;
    } catch (error) {
      console.error('邮件解析失败:', error);
      throw new Error(`邮件解析失败: ${error instanceof Error ? error.message : '未知错误'}`);
    }
  }

  /**
   * 提取邮件 Message-ID
   * @param parsed 解析后的邮件对象
   * @returns string Message-ID
   */
  private static extractMessageId(parsed: ParsedMail): string {
    if (parsed.messageId) {
      return parsed.messageId;
    }
    
    // 如果没有 Message-ID，生成一个唯一标识
    const timestamp = parsed.date ? parsed.date.getTime() : Date.now();
    const from = parsed.from ? this.formatAddress(parsed.from) : 'unknown';
    const subject = parsed.subject || 'no-subject';
    
    return `generated-${timestamp}-${Buffer.from(from + subject).toString('hex').substring(0, 16)}`;
  }

  /**
   * 格式化单个邮件地址
   * @param address 邮件地址对象或字符串
   * @returns string 格式化后的邮件地址
   */
  private static formatAddress(address: any): string {
    if (!address) return '';
    
    if (typeof address === 'string') {
      return address;
    }
    
    if (address.value && Array.isArray(address.value) && address.value.length > 0) {
      const addr = address.value[0];
      return addr.name ? `${addr.name} <${addr.address}>` : addr.address;
    }
    
    if (address.address) {
      return address.name ? `${address.name} <${address.address}>` : address.address;
    }
    
    return address.toString();
  }

  /**
   * 格式化邮件地址列表
   * @param addressList 邮件地址列表
   * @returns string[] | undefined 格式化后的邮件地址数组
   */
  private static formatAddressList(addressList: any): string[] | undefined {
    if (!addressList) return undefined;
    
    if (typeof addressList === 'string') {
      return [addressList];
    }
    
    if (Array.isArray(addressList)) {
      return addressList.map(addr => this.formatAddress(addr));
    }
    
    if (addressList.value && Array.isArray(addressList.value)) {
      return addressList.value.map((addr: any) => 
        addr.name ? `${addr.name} <${addr.address}>` : addr.address
      );
    }
    
    return [this.formatAddress(addressList)];
  }

  /**
   * 提取邮件头信息
   * @param headers 原始邮件头
   * @returns Record<string, any> 处理后的邮件头
   */
  private static extractHeaders(headers: Map<string, any>): Record<string, any> {
    const headerObj: Record<string, any> = {};
    
    if (!headers) return headerObj;
    
    // 将 Map 转换为普通对象
    for (const [key, value] of headers.entries()) {
      headerObj[key.toLowerCase()] = value;
    }
    
    // 提取重要的头信息
    const importantHeaders = [
      'message-id',
      'date',
      'from',
      'to',
      'cc',
      'bcc',
      'subject',
      'in-reply-to',
      'references',
      'mime-version',
      'content-type',
      'x-mailer',
      'x-priority',
      'return-path',
      'reply-to'
    ];
    
    const filteredHeaders: Record<string, any> = {};
    importantHeaders.forEach(header => {
      if (headerObj[header]) {
        filteredHeaders[header] = headerObj[header];
      }
    });
    
    return filteredHeaders;
  }

  /**
   * 提取附件信息
   * @param attachments mailparser 的附件数组
   * @returns ParsedAttachment[] 处理后的附件数组
   */
  private static extractAttachments(attachments: Attachment[] | undefined): ParsedAttachment[] {
    if (!attachments || !Array.isArray(attachments)) {
      return [];
    }
    
    return attachments
      .filter(attachment => attachment.content && attachment.content.length > 0)
      .map(attachment => {
        const parsedAttachment: ParsedAttachment = {
          filename: attachment.filename || this.generateAttachmentFilename(attachment),
          contentType: attachment.contentType || 'application/octet-stream',
          size: attachment.size || attachment.content.length,
          content: attachment.content,
          contentId: attachment.contentId || undefined,
          disposition: (attachment as any).disposition || undefined
        };
        
        console.log(`提取附件: ${parsedAttachment.filename}, 大小: ${parsedAttachment.size} 字节`);
        
        return parsedAttachment;
      });
  }

  /**
   * 为没有文件名的附件生成文件名
   * @param attachment 附件对象
   * @returns string 生成的文件名
   */
  private static generateAttachmentFilename(attachment: Attachment): string {
    const contentType = attachment.contentType || 'application/octet-stream';
    const extension = this.getExtensionFromContentType(contentType);
    const timestamp = Date.now();
    const randomId = uuidv4().substring(0, 8);
    
    return `attachment_${timestamp}_${randomId}.${extension}`;
  }

  /**
   * 根据 Content-Type 获取文件扩展名
   * @param contentType MIME 类型
   * @returns string 文件扩展名
   */
  private static getExtensionFromContentType(contentType: string): string {
    const mimeMap: Record<string, string> = {
      'text/plain': 'txt',
      'text/html': 'html',
      'text/css': 'css',
      'text/javascript': 'js',
      'application/json': 'json',
      'application/xml': 'xml',
      'application/pdf': 'pdf',
      'application/zip': 'zip',
      'application/x-rar-compressed': 'rar',
      'application/x-7z-compressed': '7z',
      'application/msword': 'doc',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
      'application/vnd.ms-excel': 'xls',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
      'application/vnd.ms-powerpoint': 'ppt',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/gif': 'gif',
      'image/webp': 'webp',
      'image/svg+xml': 'svg',
      'audio/mpeg': 'mp3',
      'audio/wav': 'wav',
      'video/mp4': 'mp4',
      'video/avi': 'avi',
      'video/quicktime': 'mov'
    };
    
    return mimeMap[contentType.toLowerCase()] || 'bin';
  }

  /**
   * 清理和安全化 HTML 内容
   * @param html 原始 HTML 内容
   * @returns string 清理后的 HTML 内容
   */
  private static sanitizeHtml(html: string): string {
    if (!html) return '';
    
    // 基本的 HTML 清理，移除潜在的危险元素和属性
    let cleaned = html
      // 移除 script 标签
      .replace(/<script[^>]*>.*?<\/script>/gsi, '')
      // 移除 link 标签（外部样式表）
      .replace(/<link[^>]*>/gsi, '')
      // 移除 style 标签中的表达式
      .replace(/<style[^>]*>.*?<\/style>/gsi, '')
      // 移除事件处理器属性
      .replace(/\s+on\w+\s*=\s*"[^"]*"/gsi, '')
      .replace(/\s+on\w+\s*=\s*'[^']*'/gsi, '')
      // 移除 javascript: 协议
      .replace(/javascript\s*:/gsi, '')
      // 移除 data: 协议（除了图片）
      .replace(/data\s*:(?!image)/gsi, '');
    
    // 限制 HTML 长度，防止过大的内容
    const maxLength = 1024 * 1024; // 1MB
    if (cleaned.length > maxLength) {
      cleaned = cleaned.substring(0, maxLength) + '...[内容已截断]';
      console.warn(`HTML 内容过长，已截断至 ${maxLength} 字符`);
    }
    
    return cleaned;
  }

  /**
   * 验证附件是否安全
   * @param attachment 附件对象
   * @param maxSizeMB 最大文件大小限制（MB）
   * @returns { valid: boolean, reason?: string } 验证结果
   */
  static validateAttachment(attachment: ParsedAttachment, maxSizeMB: number = 10): { valid: boolean, reason?: string } {
    // 检查文件大小
    const maxBytes = maxSizeMB * 1024 * 1024;
    if (attachment.size > maxBytes) {
      return {
        valid: false,
        reason: `附件 ${attachment.filename} 超过大小限制 ${maxSizeMB}MB`
      };
    }
    
    // 检查危险文件类型
    const dangerousExtensions = [
      '.exe', '.bat', '.cmd', '.com', '.pif', '.scr', '.vbs', '.js',
      '.jar', '.msi', '.dll', '.sys', '.drv', '.cpl', '.ocx'
    ];
    
    const filename = attachment.filename.toLowerCase();
    for (const ext of dangerousExtensions) {
      if (filename.endsWith(ext)) {
        return {
          valid: false,
          reason: `附件 ${attachment.filename} 为潜在危险文件类型`
        };
      }
    }
    
    // 检查 MIME 类型
    const dangerousMimeTypes = [
      'application/x-executable',
      'application/x-msdownload',
      'application/x-msdos-program',
      'application/x-winexe'
    ];
    
    if (dangerousMimeTypes.includes(attachment.contentType.toLowerCase())) {
      return {
        valid: false,
        reason: `附件 ${attachment.filename} MIME 类型不安全`
      };
    }
    
    return { valid: true };
  }

  /**
   * 提取邮件中的链接
   * @param email 解析后的邮件对象
   * @returns string[] 链接数组
   */
  static extractLinks(email: ParsedEmail): string[] {
    const links: string[] = [];
    const urlRegex = /https?:\/\/[^\s<>"']+/gi;
    
    // 从文本内容中提取链接
    if (email.textContent) {
      const textLinks = email.textContent.match(urlRegex) || [];
      links.push(...textLinks);
    }
    
    // 从 HTML 内容中提取链接
    if (email.htmlContent) {
      const htmlLinks = email.htmlContent.match(urlRegex) || [];
      links.push(...htmlLinks);
      
      // 从 href 属性中提取链接
      const hrefRegex = /href\s*=\s*["']([^"']+)["']/gi;
      let match;
      while ((match = hrefRegex.exec(email.htmlContent)) !== null) {
        if (match[1].startsWith('http')) {
          links.push(match[1]);
        }
      }
    }
    
    // 去重并返回
    return [...new Set(links)];
  }

  /**
   * 计算邮件的哈希值（用于去重）
   * @param email 解析后的邮件对象
   * @returns string 邮件哈希值
   */
  static calculateEmailHash(email: ParsedEmail): string {
    const content = [
      email.messageId,
      email.from,
      email.subject || '',
      email.date.getTime().toString(),
      email.textContent || '',
      (email.to || []).join(','),
      (email.cc || []).join(',')
    ].join('|');
    
    // 简单的哈希计算（生产环境建议使用更强的哈希算法）
    let hash = 0;
    for (let i = 0; i < content.length; i++) {
      const char = content.charCodeAt(i);
      hash = ((hash << 5) - hash) + char;
      hash = hash & hash; // 转换为 32 位整数
    }
    
    return Math.abs(hash).toString(16);
  }
}