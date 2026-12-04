import { execFile, spawn } from "node:child_process"
import { promisify } from "node:util"
import { app, autoUpdater } from "electron"
import { copyFileSync, mkdirSync, mkdtempSync } from "node:fs"
import path from "node:path"
import { HttpProxy } from "@opencode/util/http-proxy"
import electronUpdater from "electron-updater"
import { Effect } from "effect"
import { fetchCorporateUpdate, isUpdateNewer, type CorporateSettings } from "./corporate"
import { updateAppAdapter, updateCacheDirectory } from "./cache"
import { windowsUpdater } from "./client"
import { downloadUpdate } from "./download"
import type { Platform } from "./machine"

const restartTimeout = 10_000

const execFileAsync = promisify(execFile)

const unpackTimeout = 120_000

const windowsInstallDirectory = "C:/Entwicklung/OpenCode"

const corporateWindows = process.platform === "win32" && !HttpProxy.externalBuild
const updateClient = corporateWindows ? windowsUpdateClient() : electronUpdater.autoUpdater

type WindowsInstaller = {
  current?: string
}

function windowsUpdateClient() {
  const cacheDirectory = updateCacheDirectory({
    platform: process.platform,
    installDirectory: windowsInstallDirectory,
  })

  if (!cacheDirectory) return electronUpdater.autoUpdater

  return windowsUpdater(
    updateAppAdapter({
      cacheDirectory,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
      version: app.getVersion(),
      name: app.getName(),
      isPackaged: app.isPackaged,
      userDataPath: app.getPath("userData"),
      whenReady: () => app.whenReady(),
      relaunch: () => app.relaunch(),
      quit: () => app.quit(),
      onQuit: (handler) => app.once("quit", (_event, exitCode) => handler(exitCode)),
    }),
    (installer) => {
      const child = spawnWindowsHelper(installer, true)
      child.on("error", (error) => updateClient.logger?.error(error))
      child.unref()
      return child.pid !== undefined
    },
  )
}

export type DesktopPlatform = Platform & {
  /** Updates whether a downloaded update installs automatically when the app quits. */
  readonly setInstallOnQuit: (enabled: boolean) => void
  /** macOS only: true once Squirrel.Mac has staged an update for the next quit. */
  readonly isPendingQuitInstall: () => boolean
}

export const make = Effect.fn("Updater.platform")(function* (input: {
  readonly channel: string
  readonly currentVersion: string
  readonly corporateSettings: () => Promise<CorporateSettings>
  readonly installOnQuit: boolean
  readonly onQuitPendingChanged?: () => void
  readonly apiKey: () => Promise<string | undefined>
}) {
  const userAgent = `opencode/${input.channel === "prod" ? "latest" : input.channel}/${app.getVersion()}/desktop`
  const requestHeaders = { "User-Agent": userAgent, "X-OpenCode-Version": input.currentVersion }
  const windowsInstaller: WindowsInstaller = {}

  const runFork = Effect.runForkWith(yield* Effect.context())

  const quitState = {
    installOnQuit: input.installOnQuit,
    downloading: false,
    // macOS only: tracks whether electron-updater has a zip ready on its local Squirrel proxy and whether
    // Squirrel.Mac has already fetched it (which arms Squirrel's automatic install-on-quit).
    macDownloadId: 0,
    macDownloaded: false,
    squirrelStaged: false,
    squirrelStaging: false,
  }

  updateClient.logger = {
    info: (...args) => runFork(Effect.logInfo(...args)),
    warn: (...args) => runFork(Effect.logWarning(...args)),
    error: (...args) => runFork(Effect.logError(...args)),
    debug: (...args) => runFork(Effect.logDebug(...args)),
  }
  updateClient.channel = "latest"
  updateClient.requestHeaders = requestHeaders
  updateClient.allowPrerelease = false
  updateClient.allowDowngrade = true
  updateClient.autoDownload = false
  updateClient.autoInstallOnAppQuit = input.installOnQuit
  yield* Effect.logInfo("auto updater configured", {
    channel: updateClient.channel,
    allowPrerelease: updateClient.allowPrerelease,
    allowDowngrade: updateClient.allowDowngrade,
    autoInstallOnAppQuit: updateClient.autoInstallOnAppQuit,
    currentVersion: input.currentVersion,
  })

  const setSquirrelStaged = (staged: boolean) => {
    if (quitState.squirrelStaged === staged) return
    quitState.squirrelStaged = staged
    input.onQuitPendingChanged?.()
  }

  const stageMacWithSquirrel = () => {
    if (
      process.platform !== "darwin" ||
      !quitState.macDownloaded ||
      quitState.squirrelStaged ||
      quitState.squirrelStaging
    )
      return

    const id = quitState.macDownloadId
    quitState.squirrelStaging = true

    const cleanup = () => {
      autoUpdater.removeListener("update-downloaded", complete)
      updateClient.removeListener("error", fail)
    }

    const complete = () => {
      cleanup()

      if (id !== quitState.macDownloadId) return
      quitState.squirrelStaging = false
      setSquirrelStaged(true)
    }

    const fail = (error: Error) => {
      cleanup()

      if (id !== quitState.macDownloadId) return
      quitState.squirrelStaging = false
      runFork(Effect.logWarning("failed to stage update for quit on macOS", { message: error.message }))
    }

    autoUpdater.once("update-downloaded", complete)
    updateClient.once("error", fail)
    autoUpdater.checkForUpdates()
  }

  const setInstallOnQuit = (enabled: boolean) => {
    quitState.installOnQuit = enabled

    if (!quitState.downloading) updateClient.autoInstallOnAppQuit = enabled
    runFork(Effect.logInfo("auto install on quit updated", { enabled }))

    if (enabled) stageMacWithSquirrel()
  }

  const stageUpdate = (stageOptions: Parameters<Platform["stageUpdate"]>[0]) => {
    if (process.platform !== "darwin")
      return Effect.tryPromise({
        try: async () => {
          // Only the NSIS cache goes stale: macOS refreshes its cached zip with every download and AppImage reads the
          // blockmap embedded in the running file. An emulated x64 install updates to the ARM64 installer, which cannot
          // be patched from the cached x64 one.
          updateClient.disableDifferentialDownload =
            process.platform === "win32" && (!stageOptions.differential || app.runningUnderARM64Translation)
          // BaseUpdater registers its one-time app quit listener inside downloadUpdate() only when
          // autoInstallOnAppQuit is true, and re-checks autoInstallOnAppQuit inside that listener at quit time.
          // Keeping it true across the download lets toggling the setting on later install an already-staged update.
          quitState.downloading = true
          updateClient.autoInstallOnAppQuit = true

          try {
            await updateClient.netSession.setProxy({ mode: "direct" })
            const files = await downloadUpdate(updateClient, stageOptions.onProgress, (message, data) =>
              runFork(Effect.logInfo(message, data)),
            )
            if (corporateWindows) {
              if (!files[0]) throw new Error("Windows updater did not download an installer")
              windowsInstaller.current = files[0]
            }
            return files
          } finally {
            quitState.downloading = false
            updateClient.autoInstallOnAppQuit = quitState.installOnQuit
          }
        },
        catch: (error) => error,
      }).pipe(Effect.flatMap((files) => {
        if (!corporateWindows) return Effect.void
        stageOptions.onProgress({ phase: "unpack" })
        return unpackInstaller(files)
      }))

    const downloadId = ++quitState.macDownloadId
    quitState.macDownloaded = false
    quitState.squirrelStaging = false
    setSquirrelStaged(false)

    if (!quitState.installOnQuit)
      return Effect.tryPromise({
        try: async () => {
          quitState.downloading = true
          updateClient.autoInstallOnAppQuit = false

          try {
            await updateClient.downloadUpdate()
          } finally {
            quitState.downloading = false
            updateClient.autoInstallOnAppQuit = quitState.installOnQuit
          }

          if (downloadId !== quitState.macDownloadId) return
          quitState.macDownloaded = true

          if (quitState.installOnQuit) stageMacWithSquirrel()
        },
        catch: (error) => error,
      })

    return Effect.callback<void, Error>((resume) => {
      const cleanup = () => {
        autoUpdater.removeListener("update-downloaded", complete)
        updateClient.removeListener("error", fail)
        quitState.downloading = false
        updateClient.autoInstallOnAppQuit = quitState.installOnQuit
      }

      const complete = () => {
        cleanup()

        if (downloadId === quitState.macDownloadId) {
          quitState.macDownloaded = true
          setSquirrelStaged(true)
        }

        resume(Effect.void)
      }

      const fail = (error: Error) => {
        cleanup()
        resume(Effect.fail(error))
      }

      quitState.downloading = true
      updateClient.autoInstallOnAppQuit = true
      autoUpdater.once("update-downloaded", complete)
      updateClient.once("error", fail)
      void updateClient.downloadUpdate().catch(fail)

      return Effect.sync(cleanup)
    })
  }

  const installAndRestart = Effect.suspend(() => {
    if (process.platform === "win32" && !corporateWindows)
      return Effect.sync(() => updateClient.quitAndInstall(false, true))
    if (corporateWindows) {
      const installer = windowsInstaller.current
      if (!installer) return Effect.fail(new Error("Windows update is not staged"))
      return Effect.tryPromise({ try: () => startWindowsHelper(installer), catch: (error) => error })
    }

    // When install-on-quit is off on macOS, Squirrel.Mac has not extracted and verified the update yet,
    // so quitAndInstall() runs that step before emitting before-quit-for-update.
    const timeout = process.platform === "darwin" && !quitState.squirrelStaged ? unpackTimeout : restartTimeout

    return Effect.callback<void, Error>((resume) => {
      const cleanup = () => {
        autoUpdater.removeListener("before-quit-for-update", started)
        updateClient.removeListener("error", fail)
      }

      const started = () => {
        cleanup()
        resume(Effect.void)
      }

      const fail = (error: Error) => {
        cleanup()
        resume(Effect.fail(error))
      }

      autoUpdater.once("before-quit-for-update", started)
      updateClient.once("error", fail)

      // If Squirrel has neither staged nor started staging (e.g. setting off, or an earlier stageMacWithSquirrel()
      // failed while autoInstallOnAppQuit stayed true), MacUpdater.quitAndInstall() only calls
      // nativeUpdater.checkForUpdates() when autoInstallOnAppQuit is false.
      const forceSquirrelCheck =
        process.platform === "darwin" && !quitState.squirrelStaged && !quitState.squirrelStaging

      if (forceSquirrelCheck) updateClient.autoInstallOnAppQuit = false

      try {
        updateClient.quitAndInstall()
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)))
      } finally {
        if (forceSquirrelCheck) updateClient.autoInstallOnAppQuit = quitState.installOnQuit
      }

      return Effect.sync(cleanup)
    }).pipe(
      Effect.timeoutOrElse({
        duration: timeout,
        orElse: () =>
          Effect.logError("update restart did not start").pipe(
            Effect.andThen(Effect.fail(new Error("Update restart did not start"))),
          ),
      }),
    )
  })

  return {
    checkForUpdate: Effect.tryPromise({
      try: async () => {
        const apiKey = await input.apiKey()
        const settings = await input.corporateSettings()
        HttpProxy.configure(settings)
        const corporate = await fetchCorporateUpdate(settings, { apiKey, currentVersion: input.currentVersion })

        if (!isUpdateNewer(input.currentVersion, corporate.version)) return undefined
        updateClient.setFeedURL({ provider: "generic", url: corporate.url, useMultipleRangeRequest: false })
        updateClient.requestHeaders = apiKey
          ? { ...requestHeaders, "X-OpenCode-AiFactory-Api-Key": apiKey }
          : requestHeaders
        await updateClient.netSession.setProxy({ mode: "direct" })

        const result = await updateClient.checkForUpdates()

        if (!result)
          throw new Error(
            `Corporate update metadata does not match feed ${corporate.url}: expected ${corporate.version}, got none`,
          )

        // Delivery can pause between the version preflight and the native manifest request.
        if (!isUpdateNewer(input.currentVersion, result.updateInfo.version)) return undefined

        if (result.updateInfo.version !== corporate.version)
          throw new Error(
            `Corporate update metadata does not match feed ${corporate.url}: expected ${corporate.version}, got ${result?.updateInfo.version ?? "none"}`,
          )

        const files = result.updateInfo.files
        // electron-updater picks the installer whose name contains process.arch, which emulation on Windows ARM64
        // reports as x64. downloadUpdate() reads this same list, so keeping only the ARM64 installer moves the install
        // to the native build. macOS needs nothing here: electron-updater already prefers arm64 under Rosetta.
        const native = files.filter((file) => file.url.includes("arm64"))

        if (process.platform === "win32" && app.runningUnderARM64Translation && native.length > 0) {
          files.splice(0, files.length, ...native)
          runFork(
            Effect.logInfo("updating emulated x64 install to native ARM64", { urls: native.map((file) => file.url) }),
          )
        }

        return { mode: "restart", version: result.updateInfo.version } as const
      },
      catch: (error) => error,
    }),
    stageUpdate,
    installAndRestart,
    setInstallOnQuit,
    isPendingQuitInstall: () => quitState.squirrelStaged,
  } satisfies DesktopPlatform
})

// The NSIS installer unpacks the update beside the install directory while the app keeps running, so the
// install after the restart moves one directory into place instead of decompressing the whole app. When this
// fails, the restart still installs the update, only slower.
function unpackInstaller(files: string[]) {
  const installer = files.find((file) => file.endsWith(".exe"))

  if (process.platform !== "win32" || !app.isPackaged || !installer) return Effect.void

  return Effect.tryPromise((signal) =>
    execFileAsync(installer, ["--stage"], { windowsHide: true, timeout: unpackTimeout, signal }),
  ).pipe(
    Effect.andThen(Effect.logInfo("update unpacked before restart", { installer })),
    Effect.catch((error) =>
      Effect.logWarning("update not unpacked before restart", {
        installer,
        message: error.cause instanceof Error ? error.cause.message : String(error.cause),
      }),
    ),
  )
}
/** Starts a temporary copy of the packaged helper, outside the directory it must clean before installing. */
function spawnWindowsHelper(installer: string, silent: boolean) {
  const helper = path.join(process.resourcesPath, "updater-helper", "OpenCode.UpdaterHelper.exe")
  const cache = updateCacheDirectory({ platform: "win32", installDirectory: windowsInstallDirectory })

  if (!cache) throw new Error("Windows update cache is unavailable")

  mkdirSync(cache, { recursive: true })
  const directory = mkdtempSync(path.join(cache, "opencode-updater-"))
  const stagedHelper = path.join(directory, "OpenCode.UpdaterHelper.exe")

  copyFileSync(helper, stagedHelper)

  return spawn(
    stagedHelper,
    ["--parent-pid", String(process.pid), "--installer-path", installer, "--install-dir", windowsInstallDirectory, "--silent", String(silent)],
    { detached: true, stdio: "ignore", windowsHide: true },
  )

}

async function startWindowsHelper(installer: string) {
  const child = spawnWindowsHelper(installer, false)
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve)
    child.once("error", reject)
  })
  child.unref()
  app.quit()
}
