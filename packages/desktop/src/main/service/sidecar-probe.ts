import { readFileSync } from "node:fs"
import path from "node:path"
import { app } from "electron"
import type { Endpoint } from "@opencode/client/service"
import { CHANNEL } from "../constants"
import { BackgroundServiceEnvironment } from "./background-service-environment"
import { cliBuildID } from "./cli-build"
import { serviceRegistrationFile } from "./service-registration"

// The main thread idles between showing the first window and evaluating the main bundle, waiting
// for the renderer's asset requests. That slot is long enough to find out whether a compatible
// background service is already running, so the renderer's first data request is not the first
// moment anyone asks. The probe only looks; a service that has to be started waits for the layers,
// which set the environment the CLI expects.
let probe: Promise<Endpoint | undefined> | undefined
let buildID: Promise<string | undefined> | undefined

export function startSidecarProbe() {
  if (!app.isPackaged) return
  const version = CHANNEL === "beta" ? undefined : bundledVersion()

  if (version === "") return
  const updater = BackgroundServiceEnvironment.fromProcess()?.OPENCODE_UPDATE_BASE_URL
  buildID = cliBuildID(path.join(process.resourcesPath, process.platform === "win32" ? "opencode-cli.exe" : "opencode-cli"))
    .then((id) => BackgroundServiceEnvironment.serviceBuildID(id, updater))
  probe = import("@opencode/client/service")
    .then(async ({ Service }) => Service.discover({
      version,
      buildID: await buildID,
      file: serviceRegistrationFile({
        state: process.env.XDG_STATE_HOME ?? path.join(app.getPath("home"), ".local", "state"),
        channel: process.env.OPENCODE_DESKTOP_SERVER_CHANNEL ?? import.meta.env.OPENCODE_CLI_CHANNEL ?? "latest",
      }),
    }))
    .catch(() => undefined)
}

/** The probe's result, once: a later connect must not adopt a service that may have exited since boot. */
export async function takeSidecarProbe(expectedBuildID?: string) {
  const result = probe ?? Promise.resolve(undefined)
  probe = undefined
  if (expectedBuildID !== undefined && expectedBuildID !== await buildID?.catch(() => undefined)) return undefined

  return result
}

function bundledVersion() {
  try {
    return readFileSync(path.join(process.resourcesPath, "opencode-cli.version"), "utf8").trim()
  } catch {
    return ""
  }
}
