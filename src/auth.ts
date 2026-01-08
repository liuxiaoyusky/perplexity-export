import { Page, BrowserContext } from "playwright";
import * as fs from "fs";
import * as path from "path";

const PERPLEXITY_URL = "https://www.perplexity.ai";
const LOGIN_TIMEOUT = 120_000; // 2 minutes for user to enter code

export interface AuthOptions {
  email: string;
  sessionPath: string;
  debug: boolean;
}

/**
 * Save session state to file
 */
async function saveSession(context: BrowserContext, sessionPath: string): Promise<void> {
  const dir = path.dirname(sessionPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  await context.storageState({ path: sessionPath });
  console.log(`Session saved to ${sessionPath}`);
}

/**
 * Check if already logged in by looking for the main input
 */
export async function isLoggedIn(page: Page): Promise<boolean> {
  try {
    await page.goto(PERPLEXITY_URL, { waitUntil: "networkidle", timeout: 60000 });
    // Wait for page to fully render
    await page.waitForTimeout(5000);
    
    // Check for the main search input (indicates logged in state)
    // Also check that login button is NOT present
    const askInput = await page.$("#ask-input");
    const loginButton = await page.$('button:has-text("Sign up"), button:has-text("Log in")');
    
    const isLoggedInState = askInput !== null && loginButton === null;
    console.log(`[Auth] Login check: askInput=${!!askInput}, loginButton=${!!loginButton}, isLoggedIn=${isLoggedInState}`);
    
    return isLoggedInState;
  } catch (error) {
    console.warn(`[Auth] Login check failed: ${error}`);
    return false;
  }
}

/**
 * Perform login flow with email verification
 */
export async function login(
  page: Page,
  context: BrowserContext,
  options: AuthOptions
): Promise<boolean> {
  const { email, sessionPath, debug } = options;

  console.log("Navigating to Perplexity...");
  await page.goto(PERPLEXITY_URL, { waitUntil: "domcontentloaded" });

  // Try to dismiss cookie banner if present
  try {
    const cookieButton = await page.waitForSelector(
      "button:has-text('Accept All Cookies')",
      { timeout: 3000 }
    );
    if (cookieButton) {
      await cookieButton.click();
      if (debug) console.log("[DEBUG] Dismissed cookie banner");
    }
  } catch {
    // Cookie banner not present, continue
  }

  // Wait for email input
  if (debug) console.log("[DEBUG] Waiting for email input...");
  
  const emailInput = await page.waitForSelector('input[type="email"]', { timeout: 30000 });
  if (!emailInput) {
    throw new Error("Could not find email input field");
  }

  await emailInput.fill(email);
  if (debug) console.log(`[DEBUG] Entered email: ${email}`);

  // Click continue with email button
  const continueButton = await page.waitForSelector("button:has-text('Continue with email')", { timeout: 10000 });
  if (!continueButton) {
    throw new Error("Could not find 'Continue with email' button");
  }
  await continueButton.click();

  // Wait for code input to appear
  if (debug) console.log("[DEBUG] Waiting for verification code input...");
  
  await page.waitForSelector('input[placeholder="Enter Code"]', { timeout: 30000 });

  console.log("\n========================================");
  console.log("📧 Check your email for the verification code");
  console.log("   Enter the code in the browser window");
  console.log(`   You have ${LOGIN_TIMEOUT / 1000} seconds`);
  console.log("========================================\n");

  // Wait for successful login (main input appears)
  try {
    await page.waitForSelector("#ask-input", { timeout: LOGIN_TIMEOUT });
    console.log("✅ Successfully logged in!");
    
    // Save session immediately after successful login
    await saveSession(context, sessionPath);
    
    return true;
  } catch {
    console.error("❌ Login timeout - did not complete within time limit");
    return false;
  }
}

/**
 * Ensure we are logged in, either by restoring session or performing login
 */
export async function ensureLoggedIn(
  page: Page,
  context: BrowserContext,
  options: AuthOptions,
  isNewSession: boolean
): Promise<boolean> {
  // For CDP mode, always check login status first
  console.log("Checking login status...");
  if (await isLoggedIn(page)) {
    console.log("✅ Already logged in (browser session valid)");
    return true;
  }
  
  console.log("⚠️ Not logged in, starting login flow...");
  return login(page, context, options);
}
