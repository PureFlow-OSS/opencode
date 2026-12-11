export * as BackgroundServiceEnvironment from "./background-service-environment"

import { createHash } from "node:crypto"
import { HttpProxy } from "@opencode/util/http-proxy"

declare const OPENCODE_UPDATE_BASE_URL: string | undefined

export function make(input: { readonly runtime?: string; readonly embedded?: string }) {
  const updater = input.runtime?.trim() || input.embedded?.trim()

  return updater ? { OPENCODE_UPDATE_BASE_URL: updater } : undefined
}

// A running CLI keeps the updater URL it received when it was spawned.
export function serviceBuildID(buildID: string | undefined, updater: string | undefined) {
  if (!buildID || !updater) return buildID
  return createHash("sha256").update(JSON.stringify([buildID, updater.replace(/\/+$/, "")])).digest("hex")
}

export function fromProcess() {
  const settings = make({
    runtime: process.env.OPENCODE_UPDATE_BASE_URL,
    // SAFETY: the build replaces this string constant, while direct source tests have no binding to read.
    // eslint-disable-next-line anti-slop/no-runtime-typeof
    embedded: typeof OPENCODE_UPDATE_BASE_URL === "string" ? OPENCODE_UPDATE_BASE_URL : undefined,
  })
  return { OPENCODE_UPDATE_BASE_URL: HttpProxy.updaterBaseUrl(settings?.OPENCODE_UPDATE_BASE_URL) }
}
