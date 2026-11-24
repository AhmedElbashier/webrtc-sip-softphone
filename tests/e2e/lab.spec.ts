import { execSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";

// Lets the tests run docker through sudo on machines where that is needed (DOCKER="sudo docker").
const DOCKER = process.env.DOCKER ?? "docker";
const fsCli = (cmd: string) =>
  execSync(`${DOCKER} compose exec -T freeswitch fs_cli -x "${cmd}"`, { encoding: "utf8" });

async function openPhone(page: Page, user: string) {
  await page.goto(`/?user=${user}&autoconnect`);
  await expect(page.getByTestId("reg-status")).toHaveText("Registered", { timeout: 15_000 });
}

async function waitForMedia(page: Page, minPackets = 50) {
  await expect
    .poll(async () => Number((await page.getByTestId("stats").getAttribute("data-packets-received")) ?? 0), {
      timeout: 15_000,
      message: "remote audio packets received",
    })
    .toBeGreaterThan(minPackets);
}

test.afterEach(async ({ page }) => {
  await page.evaluate(() => window.softphone?.hangup()).catch(() => undefined);
});

test("registers over WebSocket and gets audio back from the echo extension", async ({ page }) => {
  await openPhone(page, "1001");
  await page.getByTestId("target").fill("9196");
  await page.getByTestId("call").click();

  await expect(page.getByTestId("call-phase")).toHaveText("In call", { timeout: 15_000 });
  await waitForMedia(page);
  if (process.env.SCREENSHOTS) await page.screenshot({ path: "docs/screenshots/echo-call.png" });

  await page.getByTestId("hangup").click();
  await expect(page.getByTestId("call-phase")).toContainText("Call ended");
});

test("navigates the IVR with DTMF: pressing 1 transfers to the echo test", async ({ page }) => {
  await openPhone(page, "1001");
  await page.getByTestId("target").fill("5000");
  await page.getByTestId("call").click();
  await expect(page.getByTestId("call-phase")).toHaveText("In call", { timeout: 15_000 });
  await waitForMedia(page, 25); // the IVR prompt is playing

  await page.locator("[data-key='1']").click();
  await expect(page.getByTestId("dtmf-sent")).toHaveText("DTMF: 1");

  // FreeSWITCH is now running the "echo" application on this call.
  await expect
    .poll(() => fsCli("show channels as json"), { timeout: 15_000, message: "FreeSWITCH channel application" })
    .toMatch(/"application":\s*"echo"/);
  if (process.env.SCREENSHOTS) await page.screenshot({ path: "docs/screenshots/ivr-dtmf.png" });
});

test("two browser softphones call each other through Kamailio", async ({ browser }) => {
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const a = await ctxA.newPage();
  const b = await ctxB.newPage();
  await openPhone(a, "1001");
  await openPhone(b, "1002");

  await a.getByTestId("target").fill("1002");
  await a.getByTestId("call").click();

  await expect(b.getByTestId("call-phase")).toHaveText("Incoming call", { timeout: 15_000 });
  await expect(b.getByTestId("call-remote")).toContainText("1001");
  if (process.env.SCREENSHOTS) await b.screenshot({ path: "docs/screenshots/incoming-call.png" });
  await b.getByTestId("answer").click();

  await expect(a.getByTestId("call-phase")).toHaveText("In call", { timeout: 15_000 });
  await expect(b.getByTestId("call-phase")).toHaveText("In call");
  await waitForMedia(a);
  await waitForMedia(b);

  await b.getByTestId("hold").click();
  await expect(b.getByTestId("hold")).toHaveText("Resume");
  await b.getByTestId("hold").click();

  await a.getByTestId("hangup").click();
  await expect(b.getByTestId("call-phase")).toContainText("Call ended", { timeout: 10_000 });
  await ctxA.close();
  await ctxB.close();
});

test("rejects a call to an unknown user with 404", async ({ page }) => {
  await openPhone(page, "1001");
  await page.getByTestId("target").fill("7777");
  await page.getByTestId("call").click();
  await expect(page.getByTestId("call-phase")).toContainText(/Call ended · (Not Found|User Not Found)/i, { timeout: 15_000 });
});
