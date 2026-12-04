import { expect, test } from "bun:test"
import { BackgroundServiceEnvironment } from "./background-service-environment"

test("passes the desktop updater URL to newly spawned CLI services", () => {
  expect(
    BackgroundServiceEnvironment.make({
      runtime: " https://runtime.example/opencode/ ",
      embedded: "https://embedded.example/opencode",
    }),
  ).toEqual({ OPENCODE_UPDATE_BASE_URL: "https://runtime.example/opencode/" })

  expect(
    BackgroundServiceEnvironment.make({ embedded: " https://embedded.example/opencode " }),
  ).toEqual({ OPENCODE_UPDATE_BASE_URL: "https://embedded.example/opencode" })
})

test("omits the updater variable when neither runtime nor build supplies a URL", () => {
  expect(BackgroundServiceEnvironment.make({ runtime: " ", embedded: " " })).toBeUndefined()
  expect(BackgroundServiceEnvironment.make({})).toBeUndefined()
})

test("prefers the runtime environment over the embedded updater URL", () => {
  const previous = process.env.OPENCODE_UPDATE_BASE_URL

  try {
    process.env.OPENCODE_UPDATE_BASE_URL = "https://runtime.example/opencode"
    expect(BackgroundServiceEnvironment.fromProcess()).toEqual({
      OPENCODE_UPDATE_BASE_URL: "https://runtime.example/opencode",
    })
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_UPDATE_BASE_URL
    else process.env.OPENCODE_UPDATE_BASE_URL = previous
  }
})

test("identifies a service by the bundled CLI and its updater URL", () => {
  const local = BackgroundServiceEnvironment.serviceBuildID("cli", "http://127.0.0.1/opencode")

  expect(local).not.toBe(BackgroundServiceEnvironment.serviceBuildID("cli", "https://updater.example/opencode"))
  expect(local).not.toBe(BackgroundServiceEnvironment.serviceBuildID("other-cli", "http://127.0.0.1/opencode"))
  expect(local).toBe(BackgroundServiceEnvironment.serviceBuildID("cli", "http://127.0.0.1/opencode/"))
  expect(BackgroundServiceEnvironment.serviceBuildID("cli", undefined)).toBe("cli")
  expect(BackgroundServiceEnvironment.serviceBuildID(undefined, "http://127.0.0.1/opencode")).toBeUndefined()
})
