import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { chromium, expect } from "@playwright/test"

if (process.platform !== "win32" || process.env.GITHUB_ACTIONS !== "true" || process.env.RUNNER_ENVIRONMENT !== "github-hosted")
  throw new Error("Run this test on a disposable GitHub-hosted Windows runner.")

const [assets, currentVersion, nextVersion] = process.argv.slice(2)
if (!assets || !currentVersion || !nextVersion || Bun.semver.order(currentVersion, nextVersion) !== -1)
  throw new Error("Usage: bun windows-updater-smoke.ts <update-assets> <installed-version> <new-version>")

const destination = "C:/Entwicklung/OpenCode"
const exe = path.join(destination, "OpenCode Beta.exe")
const installerName = "opencode-desktop-win-x64.exe"
const debugPort = 9223
const metadata = Bun.file(path.join(assets, "latest.yml"))
const installer = Bun.file(path.join(assets, installerName))
expect(await Bun.file(exe).exists(), "Baseline installer must run first").toBe(true)
expect(await installer.exists(), "Target installer must exist").toBe(true)
expect(await metadata.text()).toContain("version: " + nextVersion)

const profile = await mkdtemp(path.join(tmpdir(), "opencode-updater-smoke-"))
await mkdir(path.join(profile, "desktop"))
await writeFile(path.join(profile, "desktop", "opencode.settings"), JSON.stringify({ firstLaunchOnboardingComplete: true }))
const seen = new Set<string>()
const feed = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 60,
  fetch(request) {
    const route = new URL(request.url).pathname
    if (request.headers.get("X-OpenCode-Version") === currentVersion) seen.add(route)
    if (route === "/opencode/version") return new Response(nextVersion)
    if (route === "/opencode/url") return new Response(new URL("/opencode/feed/", feed.url).href)
    if (route === "/opencode/provider-config.json") return Response.json({})
    if (route === "/opencode/feed/latest.yml") return new Response(metadata)
    if (route === "/opencode/feed/" + installerName) {
      seen.add(route)
      return new Response(installer)
    }
    return new Response(null, { status: 404 })
  },
})

const logs = await readdir(tmpdir())
const app = Bun.spawn([exe, "--print-logs", "--lang=en-US"], {
  env: {
    ...process.env,
    OPENCODE_UPDATE_BASE_URL: new URL("/opencode", feed.url).href,
    OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT: String(debugPort),
    OPENCODE_DESKTOP_TEST_ROOT: profile,
  },
  stdout: Bun.file(path.join(profile, "desktop.log")),
  stderr: Bun.file(path.join(profile, "desktop-errors.log")),
})

async function recentHelperLogs() {
  const names = (await readdir(tmpdir())).filter(
    (name) => name.startsWith("opencode-installer-") && name.endsWith(".log") && !logs.includes(name),
  )
  return (await Promise.all(names.map((name) => readFile(path.join(tmpdir(), name), "utf8")))).join("\n")
}

try {
  const endpoint = "http://127.0.0.1:" + debugPort
  await expect.poll(async () => (await fetch(endpoint + "/json/version").catch(() => undefined))?.ok, {
    message: "Packaged Beta opened its loopback debugging port",
    timeout: 120_000,
  }).toBe(true)
  const browser = await chromium.connectOverCDP(endpoint)
  let page = browser.contexts()[0].pages().find((item) => item.url().startsWith("oc://renderer/"))
  await expect.poll(() => {
    page = browser.contexts()[0].pages().find((item) => item.url().startsWith("oc://renderer/"))
    return !!page
  }, { timeout: 60_000 }).toBe(true)
  if (!page) throw new Error("No OpenCode renderer")
  const settings = page.getByText("Check for updates", { exact: true })
  await expect.poll(async () => {
    if (await settings.isVisible()) return true
    await page.keyboard.press("Control+Comma")
    return await settings.isVisible()
  }, { timeout: 120_000 }).toBe(true)

  const check = page.getByRole("button", { name: "Check now", exact: true })
  const apply = page.getByRole("button", { name: "Install and restart", exact: true })
  if (await check.isEnabled({ timeout: 10_000 }).catch(() => false)) await check.click()

  await expect(apply).toBeEnabled({ timeout: 360_000 })
  for (const route of ["/opencode/version", "/opencode/url", "/opencode/feed/latest.yml", "/opencode/feed/" + installerName])
    expect(seen.has(route), "Feed received " + route).toBe(true)
  const staged = (await readdir(path.dirname(destination))).filter((name) => name.startsWith("OpenCode.update-"))
  expect(staged).toHaveLength(1)
  const stagedCli = path.join(path.dirname(destination), staged[0], "resources", "opencode-cli.exe")
  const version = Bun.spawnSync([stagedCli, "--version"])
  expect(version.exitCode).toBe(0)
  expect(version.stdout.toString().trim()).toMatch(new RegExp("^(?:opencode v)?" + nextVersion.replaceAll(".", "\\.") + "$"))
  console.log("Desktop downloaded and staged " + nextVersion)

  await apply.click({ noWaitAfter: true })
  await expect.poll(recentHelperLogs, { timeout: 120_000 }).toContain("installer start command sent")
  console.log("Desktop exited and the update helper started the downloaded installer")
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  feed.stop(true)
  if (app.exitCode === null) app.kill()
  for (const name of ["desktop.log", "desktop-errors.log"]) {
    const file = Bun.file(path.join(profile, name))
    if (await file.exists()) console.log((await file.text()).split("\n").slice(-48).join("\n"))
  }
  console.log(await recentHelperLogs())
}

// The interactive installer belongs to the disposable runner after the handoff.
// Finish even if the CDP transport still has pending handles after Electron exits.
process.exit(Number(process.exitCode ?? 0))
