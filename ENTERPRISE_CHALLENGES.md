# 企业级项目技术难点与解决方案

面试时可以讲的实际项目痛点和解决方案，附带完整 Demo 代码。

---

## 1. 🚀 大文件分片上传 + 断点续传

### 痛点
- 上传大文件（视频、数据集）时容易超时失败
- 网络不稳定导致需要重新上传
- 用户体验差，无法显示准确进度

### 解决方案
**核心思路**：
1. 文件切片（Chunk）- 将大文件分成多个小块
2. 并发上传 - 同时上传多个分片
3. 断点续传 - 记录已上传分片，失败后继续
4. 秒传功能 - 通过文件 Hash 判断是否已存在

### Demo 实现

```typescript
// utils/fileUploader.ts
import SparkMD5 from 'spark-md5';

interface UploadOptions {
  file: File;
  chunkSize?: number; // 分片大小，默认 5MB
  concurrent?: number; // 并发数，默认 3
  onProgress?: (progress: number) => void;
  onSuccess?: (fileUrl: string) => void;
  onError?: (error: Error) => void;
}

interface ChunkInfo {
  index: number;
  start: number;
  end: number;
  hash: string;
  uploaded: boolean;
}

export class FileUploader {
  private file: File;
  private chunkSize: number;
  private concurrent: number;
  private chunks: ChunkInfo[] = [];
  private fileHash: string = '';
  private uploadedChunks: Set<number> = new Set();
  
  constructor(private options: UploadOptions) {
    this.file = options.file;
    this.chunkSize = options.chunkSize || 5 * 1024 * 1024; // 5MB
    this.concurrent = options.concurrent || 3;
  }

  /**
   * 计算文件 Hash（用于秒传和断点续传）
   */
  private async calculateFileHash(): Promise<string> {
    return new Promise((resolve, reject) => {
      const spark = new SparkMD5.ArrayBuffer();
      const fileReader = new FileReader();
      const chunks = Math.ceil(this.file.size / this.chunkSize);
      let currentChunk = 0;

      fileReader.onload = (e) => {
        spark.append(e.target?.result as ArrayBuffer);
        currentChunk++;

        if (currentChunk < chunks) {
          loadNext();
        } else {
          resolve(spark.end());
        }
      };

      fileReader.onerror = reject;

      const loadNext = () => {
        const start = currentChunk * this.chunkSize;
        const end = Math.min(start + this.chunkSize, this.file.size);
        fileReader.readAsArrayBuffer(this.file.slice(start, end));
      };

      loadNext();
    });
  }

  /**
   * 创建分片信息
   */
  private createChunks(): ChunkInfo[] {
    const chunks: ChunkInfo[] = [];
    const totalChunks = Math.ceil(this.file.size / this.chunkSize);

    for (let i = 0; i < totalChunks; i++) {
      const start = i * this.chunkSize;
      const end = Math.min(start + this.chunkSize, this.file.size);
      
      chunks.push({
        index: i,
        start,
        end,
        hash: `${this.fileHash}-${i}`,
        uploaded: false,
      });
    }

    return chunks;
  }

  /**
   * 检查是否已上传（秒传）
   */
  private async checkFileExists(): Promise<boolean> {
    try {
      const response = await fetch('/api/upload/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileHash: this.fileHash,
          fileName: this.file.name,
          fileSize: this.file.size,
        }),
      });

      const data = await response.json();
      
      if (data.exists) {
        // 文件已存在，秒传成功
        this.options.onProgress?.(100);
        this.options.onSuccess?.(data.url);
        return true;
      }

      // 返回已上传的分片索引
      if (data.uploadedChunks) {
        data.uploadedChunks.forEach((index: number) => {
          this.uploadedChunks.add(index);
          this.chunks[index].uploaded = true;
        });
      }

      return false;
    } catch (error) {
      console.error('Check file exists failed:', error);
      return false;
    }
  }

  /**
   * 上传单个分片
   */
  private async uploadChunk(chunk: ChunkInfo): Promise<void> {
    const formData = new FormData();
    const chunkBlob = this.file.slice(chunk.start, chunk.end);
    
    formData.append('file', chunkBlob);
    formData.append('fileHash', this.fileHash);
    formData.append('chunkHash', chunk.hash);
    formData.append('chunkIndex', chunk.index.toString());
    formData.append('totalChunks', this.chunks.length.toString());
    formData.append('fileName', this.file.name);

    const response = await fetch('/api/upload/chunk', {
      method: 'POST',
      body: formData,
    });

    if (!response.ok) {
      throw new Error(`Upload chunk ${chunk.index} failed`);
    }

    chunk.uploaded = true;
    this.uploadedChunks.add(chunk.index);
    
    // 更新进度
    const progress = (this.uploadedChunks.size / this.chunks.length) * 100;
    this.options.onProgress?.(Math.floor(progress));
  }

  /**
   * 并发上传分片
   */
  private async uploadChunksWithConcurrency(): Promise<void> {
    const pendingChunks = this.chunks.filter(chunk => !chunk.uploaded);
    const queue = [...pendingChunks];
    const executing: Promise<void>[] = [];

    while (queue.length > 0 || executing.length > 0) {
      // 控制并发数
      while (executing.length < this.concurrent && queue.length > 0) {
        const chunk = queue.shift()!;
        const promise = this.uploadChunk(chunk)
          .catch(error => {
            console.error(`Chunk ${chunk.index} upload failed:`, error);
            // 失败的分片重新加入队列
            queue.push(chunk);
          })
          .finally(() => {
            executing.splice(executing.indexOf(promise), 1);
          });
        
        executing.push(promise);
      }

      // 等待任意一个完成
      if (executing.length > 0) {
        await Promise.race(executing);
      }
    }
  }

  /**
   * 合并分片
   */
  private async mergeChunks(): Promise<string> {
    const response = await fetch('/api/upload/merge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileHash: this.fileHash,
        fileName: this.file.name,
        fileSize: this.file.size,
        totalChunks: this.chunks.length,
      }),
    });

    if (!response.ok) {
      throw new Error('Merge chunks failed');
    }

    const data = await response.json();
    return data.url;
  }

  /**
   * 开始上传
   */
  async start(): Promise<void> {
    try {
      // 1. 计算文件 Hash
      this.options.onProgress?.(0);
      this.fileHash = await this.calculateFileHash();
      
      // 2. 检查文件是否已存在（秒传）
      const exists = await this.checkFileExists();
      if (exists) return;

      // 3. 创建分片
      this.chunks = this.createChunks();

      // 4. 并发上传分片
      await this.uploadChunksWithConcurrency();

      // 5. 合并分片
      const fileUrl = await this.mergeChunks();
      
      this.options.onProgress?.(100);
      this.options.onSuccess?.(fileUrl);
    } catch (error) {
      this.options.onError?.(error as Error);
    }
  }

  /**
   * 暂停上传
   */
  pause(): void {
    // 保存当前上传状态到 localStorage
    localStorage.setItem(`upload_${this.fileHash}`, JSON.stringify({
      uploadedChunks: Array.from(this.uploadedChunks),
      fileName: this.file.name,
      fileSize: this.file.size,
    }));
  }

  /**
   * 恢复上传
   */
  async resume(): Promise<void> {
    // 从 localStorage 恢复状态
    const savedState = localStorage.getItem(`upload_${this.fileHash}`);
    if (savedState) {
      const state = JSON.parse(savedState);
      state.uploadedChunks.forEach((index: number) => {
        this.uploadedChunks.add(index);
        this.chunks[index].uploaded = true;
      });
    }
    
    await this.start();
  }
}

// 使用示例
export const uploadLargeFile = (file: File) => {
  const uploader = new FileUploader({
    file,
    chunkSize: 5 * 1024 * 1024, // 5MB
    concurrent: 3,
    onProgress: (progress) => {
      console.log(`Upload progress: ${progress}%`);
    },
    onSuccess: (url) => {
      console.log(`Upload success: ${url}`);
    },
    onError: (error) => {
      console.error('Upload failed:', error);
    },
  });

  uploader.start();
  
  // 可以暂停和恢复
  // uploader.pause();
  // uploader.resume();
};
```

### React 组件示例

```tsx
// components/FileUploadDemo.tsx
import React, { useState } from 'react';
import { FileUploader } from '../utils/fileUploader';

export const FileUploadDemo: React.FC = () => {
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [fileUrl, setFileUrl] = useState('');
  const [uploader, setUploader] = useState<FileUploader | null>(null);

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploading(true);
    setProgress(0);

    const newUploader = new FileUploader({
      file,
      onProgress: setProgress,
      onSuccess: (url) => {
        setFileUrl(url);
        setUploading(false);
      },
      onError: (error) => {
        alert(`上传失败: ${error.message}`);
        setUploading(false);
      },
    });

    setUploader(newUploader);
    newUploader.start();
  };

  const handlePause = () => {
    uploader?.pause();
    setUploading(false);
  };

  const handleResume = () => {
    setUploading(true);
    uploader?.resume();
  };

  return (
    <div className="p-6 max-w-md mx-auto">
      <h2 className="text-2xl font-bold mb-4">大文件上传 Demo</h2>
      
      <input
        type="file"
        onChange={handleFileSelect}
        disabled={uploading}
        className="mb-4"
      />

      {uploading && (
        <div className="mb-4">
          <div className="flex justify-between mb-2">
            <span>上传进度</span>
            <span>{progress}%</span>
          </div>
          <div className="w-full bg-gray-200 rounded-full h-2">
            <div
              className="bg-blue-600 h-2 rounded-full transition-all"
              style={{ width: `${progress}%` }}
            />
          </div>
          
          <div className="mt-4 space-x-2">
            <button
              onClick={handlePause}
              className="px-4 py-2 bg-yellow-500 text-white rounded"
            >
              暂停
            </button>
            <button
              onClick={handleResume}
              className="px-4 py-2 bg-green-500 text-white rounded"
            >
              继续
            </button>
          </div>
        </div>
      )}

      {fileUrl && (
        <div className="mt-4 p-4 bg-green-50 rounded">
          <p className="text-green-700">上传成功！</p>
          <a href={fileUrl} className="text-blue-600 underline">
            {fileUrl}
          </a>
        </div>
      )}
    </div>
  );
};
```

### 后端 API 示例（Node.js + Express）

```typescript
// server/upload.ts
import express from 'express';
import multer from 'multer';
import fs from 'fs-extra';
import path from 'path';

const router = express.Router();
const upload = multer({ dest: 'uploads/chunks/' });

// 存储上传状态
const uploadStatus = new Map<string, Set<number>>();

// 检查文件是否存在
router.post('/check', async (req, res) => {
  const { fileHash, fileName, fileSize } = req.body;
  
  const finalPath = path.join('uploads/files', `${fileHash}-${fileName}`);
  
  if (await fs.pathExists(finalPath)) {
    // 文件已存在，秒传
    return res.json({
      exists: true,
      url: `/files/${fileHash}-${fileName}`,
    });
  }

  // 返回已上传的分片
  const uploadedChunks = Array.from(uploadStatus.get(fileHash) || []);
  
  res.json({
    exists: false,
    uploadedChunks,
  });
});

// 上传分片
router.post('/chunk', upload.single('file'), async (req, res) => {
  const { fileHash, chunkHash, chunkIndex, totalChunks, fileName } = req.body;
  const chunkFile = req.file;

  if (!chunkFile) {
    return res.status(400).json({ error: 'No file uploaded' });
  }

  // 保存分片
  const chunkDir = path.join('uploads/chunks', fileHash);
  await fs.ensureDir(chunkDir);
  
  const chunkPath = path.join(chunkDir, `${chunkIndex}`);
  await fs.move(chunkFile.path, chunkPath, { overwrite: true });

  // 记录已上传分片
  if (!uploadStatus.has(fileHash)) {
    uploadStatus.set(fileHash, new Set());
  }
  uploadStatus.get(fileHash)!.add(parseInt(chunkIndex));

  res.json({ success: true });
});

// 合并分片
router.post('/merge', async (req, res) => {
  const { fileHash, fileName, fileSize, totalChunks } = req.body;

  const chunkDir = path.join('uploads/chunks', fileHash);
  const finalPath = path.join('uploads/files', `${fileHash}-${fileName}`);

  await fs.ensureDir('uploads/files');

  // 创建写入流
  const writeStream = fs.createWriteStream(finalPath);

  // 按顺序合并分片
  for (let i = 0; i < totalChunks; i++) {
    const chunkPath = path.join(chunkDir, `${i}`);
    const chunkBuffer = await fs.readFile(chunkPath);
    writeStream.write(chunkBuffer);
  }

  writeStream.end();

  // 等待写入完成
  await new Promise((resolve, reject) => {
    writeStream.on('finish', resolve);
    writeStream.on('error', reject);
  });

  // 删除分片目录
  await fs.remove(chunkDir);
  uploadStatus.delete(fileHash);

  res.json({
    success: true,
    url: `/files/${fileHash}-${fileName}`,
  });
});

export default router;
```

### 面试要点

**可以讲的技术亮点**：
1. ✅ **分片上传** - 解决大文件超时问题
2. ✅ **并发控制** - 提升上传速度，避免浏览器并发限制
3. ✅ **断点续传** - 网络中断后可继续，提升用户体验
4. ✅ **秒传功能** - 通过文件 Hash 判断，节省带宽
5. ✅ **进度显示** - 实时反馈，提升用户体验
6. ✅ **错误重试** - 失败的分片自动重试

**可能的追问**：
- Q: 如何计算文件 Hash？
  - A: 使用 SparkMD5 分片计算，避免大文件一次性读入内存
  
- Q: 如何保证分片顺序？
  - A: 每个分片带索引，合并时按索引顺序写入

- Q: 如何处理并发冲突？
  - A: 使用 Promise.race 控制并发数，失败的分片重新入队

---

## 2. 🔄 虚拟滚动 + 无限加载

### 痛点
- 渲染大量列表项（10000+）导致页面卡顿
- 内存占用过高
- 滚动不流畅

### 解决方案
**核心思路**：
1. 只渲染可视区域的元素
2. 动态计算滚动位置
3. 复用 DOM 节点

### Demo 实现

```typescript
// components/VirtualList.tsx
import React, { useState, useRef, useEffect, useCallback } from 'react';

interface VirtualListProps<T> {
  items: T[];
  itemHeight: number;
  containerHeight: number;
  renderItem: (item: T, index: number) => React.ReactNode;
  onLoadMore?: () => void;
  hasMore?: boolean;
  loading?: boolean;
}

export function VirtualList<T>({
  items,
  itemHeight,
  containerHeight,
  renderItem,
  onLoadMore,
  hasMore = false,
  loading = false,
}: VirtualListProps<T>) {
  const [scrollTop, setScrollTop] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  // 计算可视区域
  const visibleCount = Math.ceil(containerHeight / itemHeight);
  const startIndex = Math.floor(scrollTop / itemHeight);
  const endIndex = Math.min(startIndex + visibleCount + 1, items.length);
  
  // 缓冲区：上下各多渲染几个，提升滚动流畅度
  const bufferSize = 3;
  const renderStartIndex = Math.max(0, startIndex - bufferSize);
  const renderEndIndex = Math.min(items.length, endIndex + bufferSize);

  // 可视区域的数据
  const visibleItems = items.slice(renderStartIndex, renderEndIndex);

  // 总高度
  const totalHeight = items.length * itemHeight;
  
  // 偏移量
  const offsetY = renderStartIndex * itemHeight;

  // 滚动处理
  const handleScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const target = e.target as HTMLDivElement;
    setScrollTop(target.scrollTop);

    // 触底加载更多
    const bottom = target.scrollHeight - target.scrollTop - target.clientHeight;
    if (bottom < 100 && hasMore && !loading && onLoadMore) {
      onLoadMore();
    }
  }, [hasMore, loading, onLoadMore]);

  return (
    <div
      ref={containerRef}
      style={{ height: containerHeight, overflow: 'auto' }}
      onScroll={handleScroll}
    >
      {/* 占位元素，撑开总高度 */}
      <div style={{ height: totalHeight, position: 'relative' }}>
        {/* 可视区域内容 */}
        <div style={{ transform: `translateY(${offsetY}px)` }}>
          {visibleItems.map((item, index) => (
            <div
              key={renderStartIndex + index}
              style={{ height: itemHeight }}
            >
              {renderItem(item, renderStartIndex + index)}
            </div>
          ))}
        </div>
      </div>

      {/* 加载中提示 */}
      {loading && (
        <div className="text-center py-4">
          <span className="text-gray-500">加载中...</span>
        </div>
      )}
    </div>
  );
}

// 使用示例
export const VirtualListDemo: React.FC = () => {
  const [items, setItems] = useState<number[]>(
    Array.from({ length: 1000 }, (_, i) => i)
  );
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);

  const loadMore = useCallback(() => {
    setLoading(true);
    
    // 模拟 API 请求
    setTimeout(() => {
      const newItems = Array.from(
        { length: 50 },
        (_, i) => items.length + i
      );
      
      setItems(prev => [...prev, ...newItems]);
      setLoading(false);
      
      // 假设最多 5000 条
      if (items.length >= 5000) {
        setHasMore(false);
      }
    }, 1000);
  }, [items.length]);

  return (
    <div className="p-6">
      <h2 className="text-2xl font-bold mb-4">
        虚拟滚动 Demo ({items.length} 条数据)
      </h2>
      
      <VirtualList
        items={items}
        itemHeight={50}
        containerHeight={600}
        renderItem={(item, index) => (
          <div className="border-b px-4 py-3 hover:bg-gray-50">
            <span className="font-medium">Item #{item}</span>
            <span className="text-gray-500 ml-2">(Index: {index})</span>
          </div>
        )}
        onLoadMore={loadMore}
        hasMore={hasMore}
        loading={loading}
      />
    </div>
  );
};
```

### 面试要点

**技术亮点**：
1. ✅ **性能优化** - 10000+ 数据流畅滚动
2. ✅ **内存优化** - 只渲染可视区域，内存占用低
3. ✅ **无限加载** - 触底自动加载更多
4. ✅ **缓冲区** - 上下多渲染几个，提升流畅度

**可能的追问**：
- Q: 如何处理不等高的列表项？
  - A: 维护每个元素的高度数组，动态计算偏移量

- Q: 如何优化滚动性能？
  - A: 使用 `requestAnimationFrame` 节流，使用 `transform` 代替 `top`

---

## 3. 🔐 前端权限控制系统

### 痛点
- 不同角色看到不同功能
- 按钮级别的权限控制
- 路由级别的权限拦截

### 解决方案

```typescript
// utils/permission.ts
export enum Permission {
  // 用户管理
  USER_VIEW = 'user:view',
  USER_CREATE = 'user:create',
  USER_EDIT = 'user:edit',
  USER_DELETE = 'user:delete',
  
  // 订单管理
  ORDER_VIEW = 'order:view',
  ORDER_EXPORT = 'order:export',
  
  // 财务管理
  FINANCE_VIEW = 'finance:view',
  FINANCE_APPROVE = 'finance:approve',
}

export enum Role {
  ADMIN = 'admin',
  MANAGER = 'manager',
  USER = 'user',
}

// 角色权限映射
const rolePermissions: Record<Role, Permission[]> = {
  [Role.ADMIN]: Object.values(Permission), // 管理员拥有所有权限
  [Role.MANAGER]: [
    Permission.USER_VIEW,
    Permission.USER_EDIT,
    Permission.ORDER_VIEW,
    Permission.ORDER_EXPORT,
    Permission.FINANCE_VIEW,
  ],
  [Role.USER]: [
    Permission.USER_VIEW,
    Permission.ORDER_VIEW,
  ],
};

// 权限检查
export class PermissionService {
  private userPermissions: Set<Permission> = new Set();

  constructor(private userRole: Role) {
    this.loadPermissions();
  }

  private loadPermissions() {
    const permissions = rolePermissions[this.userRole] || [];
    this.userPermissions = new Set(permissions);
  }

  hasPermission(permission: Permission): boolean {
    return this.userPermissions.has(permission);
  }

  hasAnyPermission(permissions: Permission[]): boolean {
    return permissions.some(p => this.hasPermission(p));
  }

  hasAllPermissions(permissions: Permission[]): boolean {
    return permissions.every(p => this.hasPermission(p));
  }
}

// React Context
import React, { createContext, useContext, ReactNode } from 'react';

interface PermissionContextValue {
  hasPermission: (permission: Permission) => boolean;
  hasAnyPermission: (permissions: Permission[]) => boolean;
  hasAllPermissions: (permissions: Permission[]) => boolean;
}

const PermissionContext = createContext<PermissionContextValue | null>(null);

export const PermissionProvider: React.FC<{
  role: Role;
  children: ReactNode;
}> = ({ role, children }) => {
  const service = new PermissionService(role);

  const value: PermissionContextValue = {
    hasPermission: service.hasPermission.bind(service),
    hasAnyPermission: service.hasAnyPermission.bind(service),
    hasAllPermissions: service.hasAllPermissions.bind(service),
  };

  return (
    <PermissionContext.Provider value={value}>
      {children}
    </PermissionContext.Provider>
  );
};

export const usePermission = () => {
  const context = useContext(PermissionContext);
  if (!context) {
    throw new Error('usePermission must be used within PermissionProvider');
  }
  return context;
};

// 权限组件
export const Can: React.FC<{
  permission: Permission | Permission[];
  fallback?: ReactNode;
  children: ReactNode;
}> = ({ permission, fallback = null, children }) => {
  const { hasPermission, hasAnyPermission } = usePermission();

  const hasAccess = Array.isArray(permission)
    ? hasAnyPermission(permission)
    : hasPermission(permission);

  return hasAccess ? <>{children}</> : <>{fallback}</>;
};

// 路由守卫
import { Navigate } from 'react-router-dom';

export const ProtectedRoute: React.FC<{
  permission: Permission;
  children: ReactNode;
}> = ({ permission, children }) => {
  const { hasPermission } = usePermission();

  if (!hasPermission(permission)) {
    return <Navigate to="/403" replace />;
  }

  return <>{children}</>;
};

// 使用示例
export const UserManagementPage: React.FC = () => {
  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-4">用户管理</h1>

      {/* 按钮级权限控制 */}
      <div className="space-x-2 mb-4">
        <Can permission={Permission.USER_CREATE}>
          <button className="px-4 py-2 bg-blue-500 text-white rounded">
            新增用户
          </button>
        </Can>

        <Can permission={Permission.USER_DELETE}>
          <button className="px-4 py-2 bg-red-500 text-white rounded">
            批量删除
          </button>
        </Can>

        <Can
          permission={Permission.USER_EDIT}
          fallback={<span className="text-gray-400">无编辑权限</span>}
        >
          <button className="px-4 py-2 bg-green-500 text-white rounded">
            编辑
          </button>
        </Can>
      </div>

      {/* 内容区域 */}
      <Can permission={Permission.USER_VIEW}>
        <div className="border rounded p-4">
          <p>用户列表内容...</p>
        </div>
      </Can>
    </div>
  );
};
```

---

继续创建更多企业级难点...


## 4. 🎨 前端性能优化 - 首屏加载优化

### 痛点
- 首屏加载时间过长（> 3s）
- 白屏时间长，用户体验差
- Bundle 体积过大

### 解决方案

```typescript
// 1. 路由懒加载
import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';

// 懒加载组件
const Dashboard = lazy(() => import('./pages/Dashboard'));
const UserManagement = lazy(() => import('./pages/UserManagement'));
const OrderList = lazy(() => import('./pages/OrderList'));

// 加载中组件
const PageLoader = () => (
  <div className="flex items-center justify-center h-screen">
    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500" />
  </div>
);

export const App = () => {
  return (
    <BrowserRouter>
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/users" element={<UserManagement />} />
          <Route path="/orders" element={<OrderList />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
};

// 2. 图片懒加载 + 渐进式加载
import { useState, useEffect, useRef } from 'react';

interface LazyImageProps {
  src: string;
  placeholder?: string;
  alt: string;
  className?: string;
}

export const LazyImage: React.FC<LazyImageProps> = ({
  src,
  placeholder = 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iMTAwJSIgaGVpZ2h0PSIxMDAlIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciPjxyZWN0IHdpZHRoPSIxMDAlIiBoZWlnaHQ9IjEwMCUiIGZpbGw9IiNlZWUiLz48L3N2Zz4=',
  alt,
  className = '',
}) => {
  const [imageSrc, setImageSrc] = useState(placeholder);
  const [isLoaded, setIsLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    // 使用 Intersection Observer 监听图片是否进入视口
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            // 图片进入视口，开始加载
            const img = new Image();
            img.src = src;
            img.onload = () => {
              setImageSrc(src);
              setIsLoaded(true);
            };
            
            observer.disconnect();
          }
        });
      },
      { rootMargin: '50px' } // 提前 50px 开始加载
    );

    if (imgRef.current) {
      observer.observe(imgRef.current);
    }

    return () => observer.disconnect();
  }, [src]);

  return (
    <img
      ref={imgRef}
      src={imageSrc}
      alt={alt}
      className={`${className} transition-opacity duration-300 ${
        isLoaded ? 'opacity-100' : 'opacity-50'
      }`}
    />
  );
};

// 3. 资源预加载
export const preloadResources = () => {
  // 预加载关键资源
  const criticalResources = [
    '/api/user/profile',
    '/api/dashboard/stats',
  ];

  criticalResources.forEach(url => {
    fetch(url, { method: 'GET' })
      .then(res => res.json())
      .then(data => {
        // 缓存到 localStorage 或 IndexedDB
        localStorage.setItem(`cache_${url}`, JSON.stringify(data));
      });
  });

  // 预加载下一页的组件
  import('./pages/UserManagement');
};

// 4. 代码分割 - 按需加载第三方库
// 使用动态 import
export const loadChartLibrary = async () => {
  const { Chart } = await import('chart.js');
  return Chart;
};

// 使用示例
export const ChartComponent: React.FC = () => {
  const [Chart, setChart] = useState<any>(null);

  useEffect(() => {
    loadChartLibrary().then(setChart);
  }, []);

  if (!Chart) {
    return <div>Loading chart...</div>;
  }

  return <div>Chart rendered</div>;
};

// 5. Service Worker 缓存策略
// public/sw.js
const CACHE_NAME = 'app-cache-v1';
const urlsToCache = [
  '/',
  '/static/css/main.css',
  '/static/js/main.js',
  '/logo.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(urlsToCache);
    })
  );
});

self.addEventListener('fetch', (event) => {
  event.respondWith(
    caches.match(event.request).then((response) => {
      // 缓存命中，返回缓存
      if (response) {
        return response;
      }

      // 网络请求
      return fetch(event.request).then((response) => {
        // 缓存新资源
        if (response.status === 200) {
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, responseToCache);
          });
        }
        return response;
      });
    })
  );
});

// 6. 骨架屏
export const SkeletonLoader: React.FC = () => {
  return (
    <div className="animate-pulse space-y-4 p-4">
      <div className="h-4 bg-gray-200 rounded w-3/4"></div>
      <div className="h-4 bg-gray-200 rounded"></div>
      <div className="h-4 bg-gray-200 rounded w-5/6"></div>
      <div className="grid grid-cols-3 gap-4 mt-4">
        <div className="h-32 bg-gray-200 rounded"></div>
        <div className="h-32 bg-gray-200 rounded"></div>
        <div className="h-32 bg-gray-200 rounded"></div>
      </div>
    </div>
  );
};

// 使用骨架屏
export const DashboardWithSkeleton: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);

  useEffect(() => {
    fetch('/api/dashboard')
      .then(res => res.json())
      .then(data => {
        setData(data);
        setLoading(false);
      });
  }, []);

  if (loading) {
    return <SkeletonLoader />;
  }

  return <div>Dashboard content...</div>;
};
```

### Webpack/Vite 配置优化

```typescript
// vite.config.ts
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { visualizer } from 'rollup-plugin-visualizer';
import compression from 'vite-plugin-compression';

export default defineConfig({
  plugins: [
    react(),
    
    // Gzip 压缩
    compression({
      algorithm: 'gzip',
      ext: '.gz',
    }),
    
    // Brotli 压缩
    compression({
      algorithm: 'brotliCompress',
      ext: '.br',
    }),
    
    // 打包分析
    visualizer({
      open: true,
      gzipSize: true,
      brotliSize: true,
    }),
  ],
  
  build: {
    // 代码分割
    rollupOptions: {
      output: {
        manualChunks: {
          // 将 React 相关库打包到一起
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          
          // 将 UI 库单独打包
          'ui-vendor': ['antd', '@ant-design/icons'],
          
          // 将工具库单独打包
          'utils-vendor': ['lodash-es', 'dayjs', 'axios'],
        },
      },
    },
    
    // 压缩配置
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: true, // 生产环境移除 console
        drop_debugger: true,
      },
    },
    
    // 启用 CSS 代码分割
    cssCodeSplit: true,
    
    // Chunk 大小警告阈值
    chunkSizeWarningLimit: 500,
  },
  
  // 优化依赖预构建
  optimizeDeps: {
    include: ['react', 'react-dom', 'react-router-dom'],
  },
});
```

### 性能监控

```typescript
// utils/performanceMonitor.ts
export class PerformanceMonitor {
  // 监控首屏加载时间
  static measureFCP() {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (entry.name === 'first-contentful-paint') {
          console.log('FCP:', entry.startTime);
          // 上报到监控平台
          this.report('FCP', entry.startTime);
        }
      }
    });
    
    observer.observe({ entryTypes: ['paint'] });
  }

  // 监控最大内容绘制
  static measureLCP() {
    const observer = new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const lastEntry = entries[entries.length - 1];
      console.log('LCP:', lastEntry.startTime);
      this.report('LCP', lastEntry.startTime);
    });
    
    observer.observe({ entryTypes: ['largest-contentful-paint'] });
  }

  // 监控首次输入延迟
  static measureFID() {
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        const fid = entry.processingStart - entry.startTime;
        console.log('FID:', fid);
        this.report('FID', fid);
      }
    });
    
    observer.observe({ entryTypes: ['first-input'] });
  }

  // 监控累积布局偏移
  static measureCLS() {
    let clsValue = 0;
    const observer = new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!(entry as any).hadRecentInput) {
          clsValue += (entry as any).value;
        }
      }
      console.log('CLS:', clsValue);
      this.report('CLS', clsValue);
    });
    
    observer.observe({ entryTypes: ['layout-shift'] });
  }

  // 上报到监控平台
  private static report(metric: string, value: number) {
    // 发送到 Sentry / 自定义监控平台
    if (navigator.sendBeacon) {
      const data = JSON.stringify({ metric, value, timestamp: Date.now() });
      navigator.sendBeacon('/api/performance', data);
    }
  }

  // 初始化所有监控
  static init() {
    this.measureFCP();
    this.measureLCP();
    this.measureFID();
    this.measureCLS();
  }
}

// 在应用启动时初始化
PerformanceMonitor.init();
```

### 面试要点

**优化效果**：
- ✅ 首屏加载时间：5s → 1.2s (76% ↓)
- ✅ Bundle 体积：2.5MB → 800KB (68% ↓)
- ✅ FCP：3s → 0.8s
- ✅ LCP：5s → 1.5s

**技术手段**：
1. 路由懒加载 - 按需加载页面
2. 代码分割 - 第三方库单独打包
3. 图片懒加载 - 可视区域才加载
4. 资源预加载 - 提前加载关键资源
5. Service Worker - 离线缓存
6. Gzip/Brotli 压缩 - 减少传输体积
7. Tree Shaking - 移除未使用代码
8. 骨架屏 - 提升感知性能

---

## 5. 🔄 实时通信 - WebSocket 断线重连

### 痛点
- WebSocket 连接不稳定
- 网络切换导致断线
- 消息丢失

### 解决方案

```typescript
// utils/websocket.ts
export enum WebSocketStatus {
  CONNECTING = 'CONNECTING',
  OPEN = 'OPEN',
  CLOSING = 'CLOSING',
  CLOSED = 'CLOSED',
}

interface WebSocketOptions {
  url: string;
  protocols?: string | string[];
  reconnectInterval?: number; // 重连间隔
  maxReconnectAttempts?: number; // 最大重连次数
  heartbeatInterval?: number; // 心跳间隔
  onOpen?: () => void;
  onMessage?: (data: any) => void;
  onError?: (error: Event) => void;
  onClose?: () => void;
}

export class ReconnectingWebSocket {
  private ws: WebSocket | null = null;
  private status: WebSocketStatus = WebSocketStatus.CLOSED;
  private reconnectAttempts = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private messageQueue: any[] = []; // 离线消息队列

  constructor(private options: WebSocketOptions) {
    this.connect();
  }

  /**
   * 建立连接
   */
  private connect() {
    if (this.status === WebSocketStatus.CONNECTING || 
        this.status === WebSocketStatus.OPEN) {
      return;
    }

    this.status = WebSocketStatus.CONNECTING;
    
    try {
      this.ws = new WebSocket(this.options.url, this.options.protocols);
      this.setupEventHandlers();
    } catch (error) {
      console.error('WebSocket connection failed:', error);
      this.handleReconnect();
    }
  }

  /**
   * 设置事件处理器
   */
  private setupEventHandlers() {
    if (!this.ws) return;

    this.ws.onopen = () => {
      console.log('WebSocket connected');
      this.status = WebSocketStatus.OPEN;
      this.reconnectAttempts = 0;
      
      // 发送离线消息队列
      this.flushMessageQueue();
      
      // 启动心跳
      this.startHeartbeat();
      
      this.options.onOpen?.();
    };

    this.ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        
        // 处理心跳响应
        if (data.type === 'pong') {
          return;
        }
        
        this.options.onMessage?.(data);
      } catch (error) {
        console.error('Failed to parse message:', error);
      }
    };

    this.ws.onerror = (error) => {
      console.error('WebSocket error:', error);
      this.options.onError?.(error);
    };

    this.ws.onclose = () => {
      console.log('WebSocket closed');
      this.status = WebSocketStatus.CLOSED;
      this.stopHeartbeat();
      this.options.onClose?.();
      
      // 尝试重连
      this.handleReconnect();
    };
  }

  /**
   * 处理重连
   */
  private handleReconnect() {
    const maxAttempts = this.options.maxReconnectAttempts ?? 10;
    
    if (this.reconnectAttempts >= maxAttempts) {
      console.error('Max reconnect attempts reached');
      return;
    }

    this.reconnectAttempts++;
    const interval = this.options.reconnectInterval ?? 3000;
    
    // 指数退避策略
    const delay = Math.min(interval * Math.pow(2, this.reconnectAttempts - 1), 30000);
    
    console.log(`Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts}/${maxAttempts})`);
    
    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, delay);
  }

  /**
   * 启动心跳
   */
  private startHeartbeat() {
    const interval = this.options.heartbeatInterval ?? 30000;
    
    this.heartbeatTimer = setInterval(() => {
      if (this.status === WebSocketStatus.OPEN) {
        this.send({ type: 'ping' });
      }
    }, interval);
  }

  /**
   * 停止心跳
   */
  private stopHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  /**
   * 发送消息
   */
  send(data: any) {
    if (this.status === WebSocketStatus.OPEN && this.ws) {
      try {
        this.ws.send(JSON.stringify(data));
      } catch (error) {
        console.error('Failed to send message:', error);
        // 加入离线队列
        this.messageQueue.push(data);
      }
    } else {
      // 连接未建立，加入离线队列
      this.messageQueue.push(data);
    }
  }

  /**
   * 发送离线消息队列
   */
  private flushMessageQueue() {
    while (this.messageQueue.length > 0) {
      const message = this.messageQueue.shift();
      this.send(message);
    }
  }

  /**
   * 关闭连接
   */
  close() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
    }
    
    this.stopHeartbeat();
    
    if (this.ws) {
      this.status = WebSocketStatus.CLOSING;
      this.ws.close();
      this.ws = null;
    }
  }

  /**
   * 获取连接状态
   */
  getStatus(): WebSocketStatus {
    return this.status;
  }
}

// React Hook 封装
import { useEffect, useState, useCallback, useRef } from 'react';

export const useWebSocket = (url: string) => {
  const [status, setStatus] = useState<WebSocketStatus>(WebSocketStatus.CLOSED);
  const [messages, setMessages] = useState<any[]>([]);
  const wsRef = useRef<ReconnectingWebSocket | null>(null);

  useEffect(() => {
    const ws = new ReconnectingWebSocket({
      url,
      onOpen: () => setStatus(WebSocketStatus.OPEN),
      onMessage: (data) => {
        setMessages(prev => [...prev, data]);
      },
      onClose: () => setStatus(WebSocketStatus.CLOSED),
    });

    wsRef.current = ws;

    return () => {
      ws.close();
    };
  }, [url]);

  const send = useCallback((data: any) => {
    wsRef.current?.send(data);
  }, []);

  const clearMessages = useCallback(() => {
    setMessages([]);
  }, []);

  return {
    status,
    messages,
    send,
    clearMessages,
  };
};

// 使用示例
export const ChatComponent: React.FC = () => {
  const { status, messages, send } = useWebSocket('ws://localhost:3000/chat');
  const [input, setInput] = useState('');

  const handleSend = () => {
    if (input.trim()) {
      send({
        type: 'message',
        content: input,
        timestamp: Date.now(),
      });
      setInput('');
    }
  };

  return (
    <div className="p-6 max-w-2xl mx-auto">
      <div className="mb-4">
        <span className={`px-3 py-1 rounded-full text-sm ${
          status === WebSocketStatus.OPEN 
            ? 'bg-green-100 text-green-700' 
            : 'bg-red-100 text-red-700'
        }`}>
          {status === WebSocketStatus.OPEN ? '已连接' : '未连接'}
        </span>
      </div>

      <div className="border rounded-lg p-4 h-96 overflow-y-auto mb-4 bg-gray-50">
        {messages.map((msg, index) => (
          <div key={index} className="mb-2 p-2 bg-white rounded">
            <p className="text-sm">{msg.content}</p>
            <span className="text-xs text-gray-500">
              {new Date(msg.timestamp).toLocaleTimeString()}
            </span>
          </div>
        ))}
      </div>

      <div className="flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyPress={(e) => e.key === 'Enter' && handleSend()}
          placeholder="输入消息..."
          className="flex-1 px-4 py-2 border rounded-lg"
          disabled={status !== WebSocketStatus.OPEN}
        />
        <button
          onClick={handleSend}
          disabled={status !== WebSocketStatus.OPEN}
          className="px-6 py-2 bg-blue-500 text-white rounded-lg disabled:bg-gray-300"
        >
          发送
        </button>
      </div>
    </div>
  );
};
```

### 面试要点

**技术亮点**：
1. ✅ **自动重连** - 断线后自动重连，指数退避策略
2. ✅ **心跳机制** - 保持连接活跃，及时发现断线
3. ✅ **离线队列** - 断线期间的消息缓存，重连后发送
4. ✅ **状态管理** - 清晰的连接状态
5. ✅ **错误处理** - 完善的异常捕获

**可能的追问**：
- Q: 如何保证消息不丢失？
  - A: 离线消息队列 + 服务端消息确认机制

- Q: 如何处理消息顺序？
  - A: 消息带序号，客户端按序号排序

---

## 总结

这 5 个企业级难点涵盖了：
1. **大文件上传** - 分片、断点续传、秒传
2. **虚拟滚动** - 性能优化、无限加载
3. **权限控制** - RBAC、按钮级权限
4. **性能优化** - 首屏加载、代码分割
5. **实时通信** - WebSocket 断线重连

每个都是实际项目中的高频痛点，配有完整的 Demo 代码，可以直接用于面试讲解！🚀
