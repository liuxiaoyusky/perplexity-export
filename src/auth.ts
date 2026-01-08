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
 * Login to Perplexity - handles both already logged in and new login cases
 * Follows the original perplexport logic
 */
export async function login(
  page: Page,
  context: BrowserContext,
  options: AuthOptions
): Promise<boolean> {
  const { email, sessionPath, debug } = options;

  console.log("Navigating to Perplexity...");
  await page.goto(PERPLEXITY_URL, { waitUntil: "networkidle", timeout: 60000 });
  
  // Wait for page to render
  await page.waitForTimeout(3000);

  // Try to dismiss cookie banner if present
  try {
    const cookieButton = await page.waitForSelector(
      'button:has-text("Accept All Cookies")',
      { timeout: 3000 }
    );
    if (cookieButton) {
      await cookieButton.click();
      if (debug) console.log("[DEBUG] Dismissed cookie banner");
      await page.waitForTimeout(1000);
    }
  } catch {
    // Cookie banner not present, continue
  }

  // Check login status by looking for both indicators
  const askInput = await page.$("#ask-input");
  const loginButton = await page.$('button:has-text("Sign in"), button:has-text("Log in"), input[type="email"]');
  
  const isLoggedIn = askInput !== null && loginButton === null;
  
  if (debug) {
    console.log(`[Auth] Login check: askInput=${askInput !== null}, loginButton=${loginButton !== null}, isLoggedIn=${isLoggedIn}`);
  }

  if (isLoggedIn) {
    console.log("✅ Already logged in (browser session valid)");
    await saveSession(context, sessionPath);
    return true;
  }

  // Not logged in - look for email input
  if (debug) console.log("[DEBUG] Not logged in, looking for email input...");

  // Wait for email input to appear
  let emailInput;
  try {
    emailInput = await page.waitForSelector('input[type="email"]', { timeout: 10000 });
  } catch {
    // Email input not found, maybe there's a "Sign in" button we need to click first
    if (debug) console.log("[DEBUG] Email input not found, looking for sign in button...");
    
    try {
      const signInButton = await page.waitForSelector(
        'button:has-text("Sign in"), button:has-text("Log in"), a:has-text("Sign in"), a:has-text("Log in")',
        { timeout: 5000 }
      );
      if (signInButton) {
        await signInButton.click();
        await page.waitForTimeout(2000);
        emailInput = await page.waitForSelector('input[type="email"]', { timeout: 10000 });
      }
    } catch {
      console.error("❌ Could not find login form");
      return false;
    }
  }

  if (!emailInput) {
    console.error("❌ Could not find email input");
    return false;
  }

  // Enter email
  await emailInput.fill(email);
  if (debug) console.log(`[DEBUG] Entered email: ${email}`);

  // Click "Continue with email" button
  try {
    const continueButton = await page.waitForSelector(
      'button:has-text("Continue with email")',
      { timeout: 10000 }
    );
    if (continueButton) {
      await continueButton.click();
    }
  } catch {
    console.error("❌ Could not find 'Continue with email' button");
    return false;
  }

  // Wait for code input to appear
  if (debug) console.log("[DEBUG] Waiting for verification code input...");

  try {
    await page.waitForSelector('input[placeholder="Enter Code"]', { timeout: 30000 });
  } catch {
    console.error("❌ Verification code input did not appear");
    return false;
  }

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
 * Ensure we are logged in
 * This is the main entry point - just calls login which handles everything
 */
export async function ensureLoggedIn(
  page: Page,
  context: BrowserContext,
  options: AuthOptions,
  _isNewSession: boolean
): Promise<boolean> {
  return login(page, context, options);
}
