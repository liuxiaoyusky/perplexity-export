/**
 * 浏览器启动器 - TypeScript 版本
 * 用于检测和启动用户的 Chrome/Edge 浏览器
 * 支持 Windows、macOS 和 Linux 系统
 */

import { spawn, ChildProcess, execSync } from "child_process";
import * as fs from "fs";
import * as net from "net";
import * as os from "os";
import * as path from "path";

export class BrowserLauncher {
  private system: NodeJS.Platform;
  public browserProcess: ChildProcess | null = null;

  constructor() {
    this.system = os.platform();
  }

  /**
   * 检测系统中可用的浏览器路径
   */
  detectBrowserPaths(): string[] {
    const paths: string[] = [];
    let possiblePaths: string[] = [];

    if (this.system === "win32") {
      const programFiles = process.env["PROGRAMFILES"] || "C:\\Program Files";
      const programFilesX86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
      const localAppData = process.env["LOCALAPPDATA"] || "";

      possiblePaths = [
        // Chrome 路径
        path.join(programFiles, "Google\\Chrome\\Application\\chrome.exe"),
        path.join(programFilesX86, "Google\\Chrome\\Application\\chrome.exe"),
        path.join(localAppData, "Google\\Chrome\\Application\\chrome.exe"),
        // Edge 路径
        path.join(programFiles, "Microsoft\\Edge\\Application\\msedge.exe"),
        path.join(programFilesX86, "Microsoft\\Edge\\Application\\msedge.exe"),
      ];
    } else if (this.system === "darwin") {
      possiblePaths = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary",
      ];
    } else {
      // Linux
      possiblePaths = [
        "/usr/bin/google-chrome",
        "/usr/bin/google-chrome-stable",
        "/usr/bin/chromium-browser",
        "/usr/bin/chromium",
        "/snap/bin/chromium",
        "/usr/bin/microsoft-edge",
        "/usr/bin/microsoft-edge-stable",
      ];
    }

    for (const browserPath of possiblePaths) {
      try {
        if (fs.existsSync(browserPath)) {
          paths.push(browserPath);
        }
      } catch {
        // 忽略访问错误
      }
    }

    return paths;
  }

  /**
   * 查找可用的端口
   */
  async findAvailablePort(startPort: number = 9222): Promise<number> {
    let port = startPort;
    const maxAttempts = 100;

    while (port < startPort + maxAttempts) {
      const available = await this.isPortAvailable(port);
      if (available) {
        return port;
      }
      port++;
    }

    throw new Error(`无法找到可用端口，已尝试 ${startPort} 到 ${port - 1}`);
  }

  private isPortAvailable(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const server = net.createServer();
      server.once("error", () => resolve(false));
      server.once("listening", () => {
        server.close();
        resolve(true);
      });
      server.listen(port, "localhost");
    });
  }

  /**
   * 启动浏览器进程
   */
  launchBrowser(
    browserPath: string,
    debugPort: number,
    headless: boolean = false,
    userDataDir?: string
  ): ChildProcess {
    const args: string[] = [
      `--remote-debugging-port=${debugPort}`,
      "--remote-debugging-address=127.0.0.1",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-features=TranslateUI",
      "--disable-ipc-flooding-protection",
      "--disable-hang-monitor",
      "--disable-prompt-on-repost",
      "--disable-sync",
      "--disable-dev-shm-usage",
      // 🔥 关键反检测参数
      "--disable-blink-features=AutomationControlled",
      "--disable-infobars",
    ];

    if (headless) {
      args.push("--headless=new", "--disable-gpu");
    } else {
      args.push("--start-maximized");
    }

    if (userDataDir) {
      args.push(`--user-data-dir=${userDataDir}`);
    }

    console.log(`[BrowserLauncher] 启动浏览器: ${browserPath}`);
    console.log(`[BrowserLauncher] 调试端口: ${debugPort}`);
    console.log(`[BrowserLauncher] 无头模式: ${headless}`);
    if (userDataDir) {
      console.log(`[BrowserLauncher] 用户数据目录: ${userDataDir}`);
    }

    const process = spawn(browserPath, args, {
      detached: true,
      stdio: "ignore",
      windowsHide: false,
    });

    process.unref();
    this.browserProcess = process;

    return process;
  }

  /**
   * 等待浏览器准备就绪
   */
  async waitForBrowserReady(debugPort: number, timeout: number = 30): Promise<boolean> {
    console.log(`[BrowserLauncher] 等待浏览器在端口 ${debugPort} 上准备就绪...`);

    const startTime = Date.now();
    const timeoutMs = timeout * 1000;

    while (Date.now() - startTime < timeoutMs) {
      const ready = await this.testConnection(debugPort);
      if (ready) {
        console.log(`[BrowserLauncher] 浏览器已在端口 ${debugPort} 上准备就绪`);
        return true;
      }
      await this.sleep(500);
    }

    console.error(`[BrowserLauncher] 浏览器在 ${timeout} 秒内未能准备就绪`);
    return false;
  }

  private testConnection(port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const socket = new net.Socket();
      socket.setTimeout(1000);

      socket.on("connect", () => {
        socket.destroy();
        resolve(true);
      });

      socket.on("error", () => {
        socket.destroy();
        resolve(false);
      });

      socket.on("timeout", () => {
        socket.destroy();
        resolve(false);
      });

      socket.connect(port, "localhost");
    });
  }

  /**
   * 获取浏览器信息
   */
  getBrowserInfo(browserPath: string): { name: string; version: string } {
    let name = "Unknown Browser";
    let version = "Unknown Version";

    const lowerPath = browserPath.toLowerCase();
    if (lowerPath.includes("chrome")) {
      name = "Google Chrome";
    } else if (lowerPath.includes("edge") || lowerPath.includes("msedge")) {
      name = "Microsoft Edge";
    } else if (lowerPath.includes("chromium")) {
      name = "Chromium";
    }

    try {
      const output = execSync(`"${browserPath}" --version`, {
        encoding: "utf-8",
        timeout: 5000,
      });
      version = output.trim();
    } catch {
      // 忽略版本获取错误
    }

    return { name, version };
  }

  /**
   * 清理资源，关闭浏览器进程
   */
  cleanup(): void {
    if (!this.browserProcess) {
      return;
    }

    console.log("[BrowserLauncher] 正在关闭浏览器进程...");

    try {
      if (this.system === "win32") {
        // Windows: 使用 taskkill 强制结束进程树
        try {
          execSync(`taskkill /F /T /PID ${this.browserProcess.pid}`, {
            stdio: "ignore",
          });
        } catch {
          // 进程可能已退出
        }
      } else {
        // Unix: 发送 SIGTERM
        if (this.browserProcess.pid) {
          try {
            process.kill(-this.browserProcess.pid, "SIGTERM");
          } catch {
            // 进程可能已退出
          }
        }
      }
      console.log("[BrowserLauncher] 浏览器进程已关闭");
    } catch (e) {
      console.warn(`[BrowserLauncher] 关闭浏览器进程时出错: ${e}`);
    } finally {
      this.browserProcess = null;
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
