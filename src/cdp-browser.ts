/**
 * CDP 浏览器管理器 - TypeScript 版本
 * 用于通过 Chrome DevTools Protocol 连接和控制真实浏览器
 */

import { Browser, BrowserContext, Page } from "playwright";
import { chromium } from "playwright";
import * as fs from "fs";
import * as path from "path";
import fetch from "node-fetch";
import { BrowserLauncher } from "./browser-launcher";

export interface CDPConfig {
  cdpDebugPort: number;
  customBrowserPath: string;
  saveLoginState: boolean;
  userDataDir: string;
  browserLaunchTimeout: number;
  autoCloseBrowser: boolean;
  headless: boolean;
  debug: boolean;
}

export const DEFAULT_CDP_CONFIG: CDPConfig = {
  cdpDebugPort: 9222,
  customBrowserPath: "",
  saveLoginState: true,
  userDataDir: "./browser_data",
  browserLaunchTimeout: 30,
  autoCloseBrowser: true,
  headless: false,
  debug: false,
};

export class CDPBrowserManager {
  private launcher: BrowserLauncher;
  private browser: Browser | null = null;
  private browserContext: BrowserContext | null = null;
  private debugPort: number | null = null;
  private config: CDPConfig;

  constructor(config: Partial<CDPConfig> = {}) {
    this.launcher = new BrowserLauncher();
    this.config = { ...DEFAULT_CDP_CONFIG, ...config };
  }

  /**
   * 启动浏览器并通过 CDP 连接
   */
  async launchAndConnect(): Promise<{
    browser: Browser;
    context: BrowserContext;
    page: Page;
  }> {
    try {
      // 1. 检测浏览器路径
      const browserPath = await this.getBrowserPath();

      // 2. 获取可用端口
      this.debugPort = await this.launcher.findAvailablePort(this.config.cdpDebugPort);

      // 3. 准备用户数据目录
      let userDataDir: string | undefined;
      if (this.config.saveLoginState) {
        userDataDir = path.resolve(this.config.userDataDir);
        if (!fs.existsSync(userDataDir)) {
          fs.mkdirSync(userDataDir, { recursive: true });
        }
        console.log(`[CDPBrowserManager] 用户数据目录: ${userDataDir}`);
      }

      // 4. 启动浏览器
      this.launcher.launchBrowser(
        browserPath,
        this.debugPort,
        this.config.headless,
        userDataDir
      );

      // 5. 等待浏览器准备就绪
      const ready = await this.launcher.waitForBrowserReady(
        this.debugPort,
        this.config.browserLaunchTimeout
      );
      if (!ready) {
        throw new Error(`浏览器在 ${this.config.browserLaunchTimeout} 秒内未能启动`);
      }

      // 额外等待让 CDP 服务完全启动
      await this.sleep(1000);

      // 6. 通过 CDP 连接
      await this.connectViaCDP();

    // 7. 获取或创建浏览器上下文
    this.browserContext = await this.getOrCreateContext();

    // 8. 获取现有页面或创建新页面
    // CDP 模式下，默认上下文可能已有页面（如 about:blank）
    const pages = this.browserContext.pages();
    let page;
    
    // 尝试找到一个有效的页面
    for (const p of pages) {
      try {
        // 检查页面是否有效（尝试获取 URL）
        await p.url();
        page = p;
        console.log(`[CDPBrowserManager] 使用现有页面 (共 ${pages.length} 个页面)`);
        break;
      } catch {
        // 页面无效，跳过
        console.log(`[CDPBrowserManager] 跳过无效页面`);
      }
    }
    
    if (!page) {
      console.log("[CDPBrowserManager] 创建新页面");
      page = await this.browserContext.newPage();
    }

    return {
      browser: this.browser!,
      context: this.browserContext,
      page,
    };
    } catch (error) {
      console.error(`[CDPBrowserManager] CDP 浏览器启动失败: ${error}`);
      await this.cleanup();
      throw error;
    }
  }

  /**
   * 获取浏览器路径
   */
  private async getBrowserPath(): Promise<string> {
    // 优先使用用户自定义路径
    if (this.config.customBrowserPath && fs.existsSync(this.config.customBrowserPath)) {
      console.log(`[CDPBrowserManager] 使用自定义浏览器路径: ${this.config.customBrowserPath}`);
      return this.config.customBrowserPath;
    }

    // 自动检测浏览器路径
    const browserPaths = this.launcher.detectBrowserPaths();

    if (browserPaths.length === 0) {
      throw new Error(
        "未找到可用的浏览器。请确保已安装 Chrome 或 Edge 浏览器，" +
        "或在配置中设置 customBrowserPath 指定浏览器路径。"
      );
    }

    const browserPath = browserPaths[0];
    const { name, version } = this.launcher.getBrowserInfo(browserPath);

    console.log(`[CDPBrowserManager] 检测到浏览器: ${name} (${version})`);
    console.log(`[CDPBrowserManager] 浏览器路径: ${browserPath}`);

    return browserPath;
  }

  /**
   * 获取浏览器的 WebSocket 连接 URL
   */
  private async getBrowserWebSocketUrl(): Promise<string> {
    if (!this.debugPort) {
      throw new Error("调试端口未设置");
    }

    try {
      const response = await fetch(`http://localhost:${this.debugPort}/json/version`, {
        timeout: 10000,
      } as any);

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}: ${await response.text()}`);
      }

      const data = await response.json() as { webSocketDebuggerUrl?: string };
      const wsUrl = data.webSocketDebuggerUrl;

      if (!wsUrl) {
        throw new Error("未找到 webSocketDebuggerUrl");
      }

      if (this.config.debug) {
        console.log(`[CDPBrowserManager] 获取到浏览器 WebSocket URL: ${wsUrl}`);
      }

      return wsUrl;
    } catch (error) {
      console.error(`[CDPBrowserManager] 获取 WebSocket URL 失败: ${error}`);
      throw error;
    }
  }

  /**
   * 通过 CDP 连接到浏览器
   */
  private async connectViaCDP(): Promise<void> {
    const wsUrl = await this.getBrowserWebSocketUrl();
    console.log(`[CDPBrowserManager] 正在通过 CDP 连接到浏览器...`);

    this.browser = await chromium.connectOverCDP(wsUrl);

    if (this.browser.isConnected()) {
      console.log("[CDPBrowserManager] 成功连接到浏览器");
      console.log(`[CDPBrowserManager] 浏览器上下文数量: ${this.browser.contexts().length}`);
    } else {
      throw new Error("CDP 连接失败");
    }
  }

  /**
   * 获取或创建浏览器上下文
   * CDP 模式下使用默认上下文（保持登录状态）
   */
  private async getOrCreateContext(): Promise<BrowserContext> {
    if (!this.browser) {
      throw new Error("浏览器未连接");
    }

    const contexts = this.browser.contexts();

    if (contexts.length > 0) {
      // CDP 模式下使用第一个上下文（通常是默认上下文，保留用户登录状态）
      console.log("[CDPBrowserManager] 使用浏览器默认上下文");
      this.browserContext = contexts[0];
      return this.browserContext;
    }

    // 如果没有现有上下文，创建一个新的
    console.log("[CDPBrowserManager] 创建新的浏览器上下文");
    this.browserContext = await this.browser.newContext({
      viewport: { width: 1920, height: 1080 },
    });
    return this.browserContext;
  }

  /**
   * 添加反检测脚本
   */
  async addStealthScript(scriptPath: string): Promise<void> {
    if (!this.browserContext) {
      console.warn("[CDPBrowserManager] 浏览器上下文未创建，无法添加脚本");
      return;
    }

    if (!fs.existsSync(scriptPath)) {
      console.warn(`[CDPBrowserManager] 脚本文件不存在: ${scriptPath}`);
      return;
    }

    try {
      const script = fs.readFileSync(scriptPath, "utf-8");
      await this.browserContext.addInitScript(script);
      console.log(`[CDPBrowserManager] 已添加反检测脚本: ${scriptPath}`);
    } catch (error) {
      console.warn(`[CDPBrowserManager] 添加反检测脚本失败: ${error}`);
    }
  }

  /**
   * 保存当前会话状态
   */
  async saveSession(sessionPath: string): Promise<void> {
    if (!this.browserContext) {
      console.warn("[CDPBrowserManager] 浏览器上下文未创建，无法保存会话");
      return;
    }

    try {
      const dir = path.dirname(sessionPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      await this.browserContext.storageState({ path: sessionPath });
      console.log(`[CDPBrowserManager] 会话已保存到: ${sessionPath}`);
    } catch (error) {
      console.warn(`[CDPBrowserManager] 保存会话失败: ${error}`);
    }
  }

  /**
   * 清理资源
   * 注意：CDP 模式下不关闭默认上下文，只断开连接
   */
  async cleanup(): Promise<void> {
    try {
      // CDP 模式下，不关闭默认上下文（会导致整个浏览器出问题）
      // 只需要断开 Playwright 的连接
      this.browserContext = null;

      // 断开浏览器连接（不会关闭浏览器本身）
      if (this.browser) {
        try {
          // 使用 disconnect 而不是 close，避免关闭浏览器
          if (this.config.autoCloseBrowser) {
            await this.browser.close();
            console.log("[CDPBrowserManager] 浏览器连接已断开并关闭浏览器");
          } else {
            // 只断开连接，不关闭浏览器
            console.log("[CDPBrowserManager] 断开浏览器连接（浏览器保持运行）");
          }
        } catch (error) {
          // 忽略断开连接时的错误
          if (this.config.debug) {
            console.warn(`[CDPBrowserManager] 断开连接时出错: ${error}`);
          }
        }
        this.browser = null;
      }

      // 关闭浏览器进程（如果配置了自动关闭）
      if (this.config.autoCloseBrowser) {
        this.launcher.cleanup();
      } else {
        console.log("[CDPBrowserManager] 浏览器进程保持运行");
      }
    } catch (error) {
      console.error(`[CDPBrowserManager] 清理资源时出错: ${error}`);
    }
  }

  /**
   * 检查是否已连接
   */
  isConnected(): boolean {
    return this.browser !== null && this.browser.isConnected();
  }

  /**
   * 获取浏览器上下文
   */
  getContext(): BrowserContext | null {
    return this.browserContext;
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
