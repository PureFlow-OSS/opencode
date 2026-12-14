import { expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { keycloak } from "./support/keycloak"

// Uses the compile-only dotnet artifact with disposable configuration, feeds and database.
test("publishes durable staged releases without feedback and rolls back failed promotions", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "opencode-release-stages-"))
  const idp = await keycloak()
  const gateway = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const bearer = request.headers.get("authorization")
      const key = bearer?.replace(/^Bearer /, "") ?? new URL(request.url).searchParams.get("key")
      if (bearer && key !== "beta-key" && key !== "gilde-key" && key !== "normal-key")
        return new Response(null, { status: 401 })
      return Response.json({ info: { username: key === "beta-key" ? "beta-user" : key === "normal-key" ? "normal-user" : "gilde-user" } })
    },
  })
  const externalGateway = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const key = request.headers.get("authorization")
      const url = new URL(request.url)
      if (key === "Bearer catalog-key" && url.pathname === "/team/list") return Response.json([
        { team_id: "customer-team", team_alias: "Customer A" },
        { team_id: "other-team", team_alias: "Customer B" },
        { team_id: "raitec-team", team_alias: "Raitec" },
      ])
      if (key === "Bearer catalog-key" && url.pathname === "/v1/models")
        return Response.json({ data: [{ id: url.searchParams.get("team_id") === "other-team" ? "team-b-model" : "customer-model", max_input_tokens: 10000 }] })
      if (key !== "Bearer customer-key" && key !== "Bearer other-team-key" && key !== "Bearer raitec-key") return new Response(null, { status: 401 })
      if (new URL(request.url).pathname === "/v1/models")
        return Response.json({ data: [{ id: "customer-model", max_input_tokens: 10000 }] })
      return Response.json({ info: { team_id: key === "Bearer customer-key" ? "customer-team" : key === "Bearer raitec-key" ? "raitec-team" : "other-team" } })
    },
  })
  const reservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() })
  const base = reservation.url.origin
  reservation.stop(true)
  const file = (name: string) => Bun.file(path.join(directory, name))
  const feed = (channel: string) => `data/feed/${channel}`
  const seed = async (folder: string, version: string) => {
    await mkdir(path.join(directory, folder), { recursive: true })
    await Bun.write(file(`${folder}/latest.yml`), `version: ${version}\npath: installer.exe\n`)
    await Bun.write(file(`${folder}/installer.exe`), `installer-${version}`)
  }
  await seed("feed/beta", "0.9.0")
  await seed("feed/ai-gilde", "0.7.0")
  await seed(feed("ai-gilde"), "0.8.0")
  await seed("feed", "0.6.0")
  const settings = {
    AdminAuthentication: idp.configuration(base),
    Updater: {
      Version: "0.6.0", PublicBaseUrl: base,
      ProviderConfig: {
        model: "customer-model",
        aifactory: { model_visibility: [{ pattern: "hidden", visible: false }] },
        mcp: { private: { type: "remote", url: "http://internal.test/mcp", use_http_proxy: true } },
      },
    },
    UpdaterExternal: { Enabled: true, TeamId: "customer-team", RaitecTeamId: "raitec-team", LiteLLM: { BaseUrl: externalGateway.url.origin, ApiKey: "catalog-key" } },
    UpdaterBeta: {
      Enabled: true,
      Users: ["beta-user"],
      AiGildeUsers: ["gilde-user"],
      LiteLLM: { BaseUrl: gateway.url.origin, ApiKey: "test-admin", KeyInfoPath: "key/info" },
    },
  }
  for (const name of ["appsettings.json", "appsettings.beta.json", "appsettings.ai-gilde.json"])
    await Bun.write(file(name), JSON.stringify(settings))
  await Bun.write(
    file("fixtures.ps1"),
    `
param([string]$Root)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
foreach ($version in @('1.0.0','1.0.1','1.0.2','2.0.0','2.1.0')) {
  $source = Join-Path $Root ('zip-' + $version)
  [System.IO.Directory]::CreateDirectory($source) | Out-Null
  $bytes = [System.Text.Encoding]::UTF8.GetBytes('installer-' + $version)
  [System.IO.File]::WriteAllBytes((Join-Path $source 'installer.exe'), $bytes)
  $hash = [Convert]::ToBase64String([System.Security.Cryptography.SHA512]::HashData($bytes))
  $yaml = "version: $version\nfiles:\n  - url: installer.exe\n    sha512: $hash\n    size: $($bytes.Length)\npath: installer.exe\nsha512: $hash\n"
  [System.IO.File]::WriteAllText((Join-Path $source 'latest.yml'), $yaml)
  if ($version -eq '1.0.2') { [System.IO.File]::Delete((Join-Path $source 'installer.exe')) }
  if ($version -eq '2.1.0') { [System.IO.File]::WriteAllText((Join-Path $source 'opencode-raitec-customer-release'), 'raitec-customer') }
  if ($version -eq '2.0.0') { [System.IO.File]::WriteAllText((Join-Path $source 'opencode-external-release'), 'external') }
  [System.IO.Compression.ZipFile]::CreateFromDirectory($source, (Join-Path $Root ($version + '.zip')))
}
`,
  )
  const zip = Bun.spawn(["pwsh", "-NoProfile", "-File", path.join(directory, "fixtures.ps1"), "-Root", directory], {
    stdout: "pipe",
    stderr: "pipe",
  })
  expect(await zip.exited).toBe(0)
  const start = () => {
    const child = Bun.spawn(
      [
        "dotnet",
        path.resolve(import.meta.dir, "../bin/Debug/net10.0/OpenCode.UpdaterServer.dll"),
        "--contentRoot",
        directory,
        "--urls",
        base,
      ],
      {
        cwd: directory,
        env: { ...process.env, DOTNET_ENVIRONMENT: "Testing", ASPNETCORE_ENVIRONMENT: "Testing" },
        stdout: "pipe",
        stderr: "pipe",
      },
    )
    return { process: child, stdout: new Response(child.stdout).text(), stderr: new Response(child.stderr).text() }
  }
  let server = start()
  const auth: { browser?: Awaited<ReturnType<typeof idp.login>> } = {}
  const request = (route: string, init?: RequestInit) =>
    auth.browser ? auth.browser.request(base + "/opencode" + route, init) : fetch(base + "/opencode" + route, init)
  const headers = (channel: string) => ({
    "X-OpenCode-AiFactory-Api-Key": channel === "beta" ? "beta-key" : channel === "ai-gilde" ? "gilde-key" : "",
  })
  const status = async () => (await request("/admin/releases/status")).json()
  const ready = async () => {
    const deadline = Date.now() + 20000
    while (Date.now() < deadline) {
      if (server.process.exitCode !== null) throw new Error((await server.stderr) + (await server.stdout))
      if (
        await request("/version")
          .then((response) => response.ok)
          .catch(() => false)
      )
        return
      await Bun.sleep(25)
    }
    throw new Error("Isolated updater did not become ready")
  }
  const external = (route: string, key = "customer-key", extra: Record<string, string> = {}) =>
    fetch(base + "/opencode" + route, {
      headers: { Host: "opencode.aifactory.at", "X-OpenCode-AiFactory-Api-Key": key, "X-OpenCode-Version": "1.0.0", ...extra },
      redirect: "manual",
    })
  const download = (apiKey: string, audience = "customer", origin = "https://opencode.aifactory.at") =>
    fetch(base + "/download", {
      method: "POST",
      headers: { Host: "opencode.aifactory.at", Origin: origin },
      body: new URLSearchParams({ apiKey, audience }),
      redirect: "manual",
    })
  const upload = async (version: string, channel = "beta") => {
    const form = new FormData()
    form.set("archive", new File([await file(`${version}.zip`).arrayBuffer()], `${version}.zip`))
    return request(`/admin/releases/upload?channel=${channel}`, { method: "POST", body: form })
  }
  try {
    await ready()
    const publicHost = { Host: "opencode.aifactory.at" }
    const landing = await fetch(base + "/", { headers: publicHost, redirect: "manual" })
    expect(landing.status).toBe(200)
    expect(landing.headers.get("content-type")).toContain("text/html")
    expect(await landing.text()).toContain("<label>API Key")
    const denied = await download("invalid-key")
    expect(denied.status).toBe(403)
    expect(await denied.text()).not.toContain("invalid-key")
    expect((await download("customer-key", "customer", "https://unrelated.example")).status).toBe(403)
    expect((await download("customer-key")).status).toBe(404)
    expect(await (await download("beta-key", "internal")).text()).toBe("installer-0.9.0")
    expect((await download("beta-key", "customer")).status).toBe(403)
    expect((await download("customer-key", "internal")).status).toBe(403)
    expect((await fetch(base + "/", { headers: publicHost, method: "HEAD" })).status).toBe(200)
    expect((await fetch(base + "/", { redirect: "manual" })).headers.get("location")).toBe("/opencode/version")
    auth.browser = await idp.login(base)
    expect(auth.browser.session.status).toBe(200)
    expect(await file(`${feed("beta")}/installer.exe`).text()).toBe("installer-0.9.0")
    expect(await file(`${feed("ai-gilde")}/installer.exe`).text()).toBe("installer-0.8.0")
    expect(await file(`${feed("normal")}/installer.exe`).text()).toBe("installer-0.6.0")
    expect((await upload("1.0.2")).status).toBeGreaterThanOrEqual(400)
    expect(await file(`${feed("beta")}/installer.exe`).text()).toBe("installer-0.9.0")
    expect((await status()).releases).toHaveLength(0)
    const uploaded = await upload("1.0.0")
    expect(uploaded.status).toBe(200)
    const release = await uploaded.json()
    const complete = await request("/feed/installer.exe", { headers: headers("beta") })
    expect(complete.status).toBe(200)
    expect(complete.headers.get("accept-ranges")).toBe("bytes")
    expect(await complete.text()).toBe("installer-1.0.0")
    for (const [range, content, contentRange] of [
      ["bytes=0-3", "inst", "bytes 0-3/15"],
      ["bytes=10-", "1.0.0", "bytes 10-14/15"],
      ["bytes=-5", "1.0.0", "bytes 10-14/15"],
    ]) {
      const partial = await request("/feed/installer.exe", { headers: { ...headers("beta"), range } })
      expect(partial.status).toBe(206)
      expect(partial.headers.get("content-range")).toBe(contentRange)
      expect(await partial.text()).toBe(content)
    }
    const unsatisfied = await request("/feed/installer.exe", {
      headers: { ...headers("beta"), range: "bytes=100-200" },
    })
    expect(unsatisfied.status).toBe(416)
    expect(unsatisfied.headers.get("content-range")).toBe("bytes */15")
    const changed = await request("/feed/installer.exe", {
      headers: { ...headers("beta"), range: "bytes=0-3", "if-range": '"old-release"' },
    })
    expect(changed.status).toBe(200)
    expect(await changed.text()).toBe("installer-1.0.0")
    const db = new Database(path.join(directory, "data/feedback.db"))
    try {
      db.exec(
        "CREATE TRIGGER fail_promotion BEFORE UPDATE OF Channel ON UpdaterReleases BEGIN SELECT RAISE(FAIL, 'promotion test failure'); END",
      )
      expect((await request(`/admin/releases/${release.id}/promote`, { method: "POST" })).status).toBe(500)
      expect(await file(`${feed("ai-gilde")}/installer.exe`).text()).toBe("installer-0.8.0")
      expect((await status()).releases.find((item: { id: string }) => item.id === release.id).channel).toBe("beta")
      db.exec("DROP TRIGGER fail_promotion")
    } finally {
      db.close()
    }
    expect((await request(`/admin/releases/${release.id}/promote`, { method: "POST" })).status).toBe(200)
    const promoted = await status()
    expect(promoted.channels.map((item: { channel: string }) => item.channel)).toEqual(["beta", "ai-gilde", "normal", "external", "raitec-customer"])
    expect(promoted.channels.map((item: { version: string }) => item.version)).toEqual(["1.0.0", "1.0.0", "0.6.0", undefined, undefined])
    expect(promoted.channels.slice(0, 3).every((item: { filesAvailable: boolean }) => item.filesAvailable)).toBe(true)
    expect(promoted.channels[3].filesAvailable).toBe(false)
    expect(await file(`${feed("beta")}/installer.exe`).text()).toBe("installer-1.0.0")
    const newer = await upload("1.0.1")
    expect(newer.status).toBe(200)
    const missing = await newer.json()
    await rm(path.join(directory, feed("beta"), "installer.exe"))
    expect((await request(`/admin/releases/${missing.id}/promote`, { method: "POST" })).status).toBe(409)
    expect((await status()).releases.find((item: { id: string }) => item.id === missing.id).channel).toBe("beta")
    expect((await status()).channels[0]).toMatchObject({ version: "1.0.1", filesAvailable: false })
    expect(await file(`${feed("ai-gilde")}/installer.exe`).text()).toBe("installer-1.0.0")
    expect((await request(`/admin/releases/${release.id}/promote`, { method: "POST" })).status).toBe(200)
    expect(await file(`${feed("normal")}/installer.exe`).text()).toBe("installer-1.0.0")
    expect(await file(`${feed("normal")}/beta/latest.yml`).exists()).toBe(false)
    expect(await file(`${feed("normal")}/ai-gilde/latest.yml`).exists()).toBe(false)
    expect((await external("/admin/releases")).status).toBe(404)
    const internal = "/internal"
    expect((await external(internal + "/admin/releases", "beta-key")).status).toBe(404)
    expect(await (await external(internal + "/version", "beta-key")).text()).toBe("1.0.1")
    expect(await (await external(internal + "/version", "normal-key")).text()).toBe("1.0.0")
    expect(await (await external(internal + "/url", "beta-key")).text()).toBe("https://opencode.aifactory.at/opencode/internal/feed")
    expect((await external(internal + "/feed/latest.yml", "beta-key")).status).toBe(200)
    expect((await external(internal + "/provider-config.json", "normal-key")).status).toBe(200)
    expect((await external(internal + "/mcp-store.json", "normal-key")).status).toBe(200)
    expect((await external(internal + "/feed/latest.yml?beta=legacy", "customer-key", { "X-Forwarded-For": "10.77.1.1" })).status).toBe(401)
    expect((await external(internal + "/provider-config.json", "raitec-key")).status).toBe(401)
    expect(await (await external(internal + "/config", "")).json()).toMatchObject({ version: "1.0.0", deliveryStopped: true })
    expect((await external("/feed/latest.yml", "normal-key")).status).toBe(401)
    expect(await (await external("/version")).text()).toBe("1.0.0")
    expect((await external("/feed/installer.exe")).status).toBe(404)
    expect((await upload("1.0.0", "external")).status).toBe(400)
    expect((await upload("2.0.0")).status).toBe(400)
    const publishedExternal = await upload("2.0.0", "external")
    expect(publishedExternal.status).toBe(200)
    expect((await publishedExternal.json()).channel).toBe("external")
    expect(await (await external("/version")).text()).toBe("2.0.0")
    expect(await (await external("/url")).text()).toBe("https://opencode.aifactory.at/opencode/feed")
    expect(await (await external("/feed/installer.exe")).text()).toBe("installer-2.0.0")
    expect((await external("/feed/installer.exe", "beta-key")).status).toBe(401)
    expect((await external("/feed/latest.yml", "other-team-key")).status).toBe(401)
    expect((await external("/feed/_archives/2.0.0.zip")).status).toBe(404)
    expect(await (await external("/mcp-store.json")).json()).toEqual([])
    expect(await (await external("/plugin-store.json")).json()).toEqual([])
    expect((await request("/admin/provider-settings/sync-external", { method: "POST" })).status).toBe(204)
    const config = await (await external("/provider-config.json")).json()
    expect(config.model).toBe("customer-model")
    expect(config.mcp).toEqual({})
    expect(config.aifactory.model_visibility).toEqual([{ pattern: "hidden", visible: false }])
    const cards = await (await external("/modelcards.json")).json()
    expect(cards.aifactory.models.map((model: { model: string }) => model.model)).toEqual(["customer-model"])
    const raitec = "/raitec-customer"
    expect((await external(raitec + "/admin/releases", "raitec-key")).status).toBe(404)
    expect(await (await external(raitec + "/version", "raitec-key")).text()).toBe("1.0.0")
    expect((await upload("2.0.0", "raitec-customer")).status).toBe(400)
    expect((await upload("2.1.0", "external")).status).toBe(400)
    expect((await upload("2.1.0", "raitec-customer")).status).toBe(200)
    expect(await (await external(raitec + "/version", "raitec-key")).text()).toBe("2.1.0")
    const customerInstaller = await download("customer-key")
    expect(customerInstaller.headers.get("content-disposition")).toContain("attachment; filename=installer.exe")
    expect(customerInstaller.headers.get("cache-control")).toBe("private, no-store")
    expect(await customerInstaller.text()).toBe("installer-2.0.0")
    expect(await (await download("raitec-key")).text()).toBe("installer-2.1.0")
    expect(await (await external("/version")).text()).toBe("2.0.0")
    expect(await (await external(raitec + "/url", "raitec-key")).text()).toBe("https://opencode.aifactory.at/opencode/raitec-customer/feed")
    expect(await (await external(raitec + "/feed/installer.exe", "raitec-key", { range: "bytes=10-" })).text()).toBe("2.1.0")
    expect((await external(raitec + "/feed/installer.exe")).status).toBe(401)
    expect((await external("/feed/installer.exe", "raitec-key")).status).toBe(401)
    expect((await external(raitec + "/feed/opencode-raitec-customer-release", "raitec-key")).status).toBe(404)
    expect((await request("/admin/provider-settings/sync-external?channel=raitec-customer", { method: "POST" })).status).toBe(204)
    expect(await (await external(raitec + "/provider-config.json", "raitec-key")).json()).toMatchObject({ model: "customer-model", mcp: {} })
    expect((await request("/admin/releases/raitec-customer/stop", { method: "POST" })).status).toBe(200)
    expect((await download("raitec-key")).status).toBe(503)
    expect(await (await external(raitec + "/version", "raitec-key")).text()).toBe("1.0.0")
    expect(await (await external("/version")).text()).toBe("2.0.0")
    expect((await external("/admin/external-teams")).status).toBe(404)
    const teams = await (await request("/admin/external-teams")).json()
    expect(teams).toContainEqual({ id: "other-team", name: "Customer B", managed: false })
    const assign = (team: string, channel: string | null) => request(`/admin/external-teams?teamId=${team}`, {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ channel }),
    })
    expect((await assign("other-team", "external")).status).toBe(204)
    expect(await (await external("/version", "other-team-key")).text()).toBe("2.0.0")
    expect((await external(raitec + "/feed/latest.yml", "other-team-key")).status).toBe(401)
    const teamCatalog = await (await request("/admin/modelcards?channel=external&teamId=other-team")).json()
    expect(teamCatalog.aifactory.models.map((model: { model: string }) => model.model)).toEqual(["team-b-model"])
    expect((await request("/admin/provider-settings?channel=raitec-customer&teamId=other-team")).status).toBe(400)
    expect((await request("/admin/provider-settings?channel=external&teamId=other-team", {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: "team-b-model" }),
    })).status).toBe(200)
    expect((await request("/admin/model-settings?channel=external&teamId=other-team&model=team-b-model", {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ context: 8000, visible: true }),
    })).status).toBe(200)
    const teamPolicy = await (await external("/provider-config.json", "other-team-key")).json()
    expect(teamPolicy).toMatchObject({ model: "team-b-model", aifactory: { model_limits: [{ pattern: "team-b-model", context: 8000 }] } })
    const legacyPolicy = await (await external("/provider-config.json")).json()
    expect(legacyPolicy).toMatchObject({ model: "customer-model" })
    expect(legacyPolicy.aifactory.model_limits).toHaveLength(0)
    const syncTeam = (channel: string, team = "") => request(
      `/admin/provider-settings/sync-external?channel=${channel}&source=channel${team ? `&teamId=${team}` : ""}`,
      { method: "POST" },
    )
    expect((await syncTeam("external")).status).toBe(400)
    expect((await syncTeam("raitec-customer", "other-team")).status).toBe(400)
    expect((await syncTeam("external", "customer-team")).status).toBe(400)
    expect((await request("/admin/provider-settings?channel=external", {
      method: "PUT", headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: "customer-model", small_model: "customer-model", title_model: "aifactory/customer-model", compaction_buffer: "30%" }),
    })).status).toBe(200)
    expect((await request("/admin/model-settings?channel=external&model=customer-model", {
      method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ context: 12000, visible: true }),
    })).status).toBe(200)
    const policyHeaders = { "X-OpenCode-Config-Capabilities": "agent-compaction-defaults-v1" }
    const channelPolicy = await (await external("/provider-config.json", "customer-key", policyHeaders)).json()
    expect(channelPolicy).toMatchObject({
      model: "customer-model", small_model: "customer-model",
      agents: { title: { model: "aifactory/customer-model" } }, compaction: { buffer: "30%" },
      aifactory: { model_limits: [{ pattern: "customer-model", context: 12000 }] },
    })
    expect((await syncTeam("external", "other-team")).status).toBe(204)
    expect(await (await external("/provider-config.json", "other-team-key", policyHeaders)).json()).toEqual(channelPolicy)
    expect((await assign("customer-team", null)).status).toBe(204)
    expect((await external("/provider-config.json")).status).toBe(401)
    expect((await request("/admin/releases/external/stop", { method: "POST" })).status).toBe(200)
    expect(await (await external("/version", "other-team-key")).text()).toBe("1.0.0")
    expect((await external("/feed/installer.exe", "other-team-key")).status).toBe(503)
    for (const channel of ["beta", "ai-gilde", "normal"]) {
      expect((await request(`/admin/releases/${channel}/stop`, { method: "POST" })).status).toBe(200)
      const paused = await request("/version", { headers: headers(channel) })
      expect(paused.status).toBe(200)
      expect(await paused.text()).toBe("0.0.0")
      expect(paused.headers.get("cache-control")).toBe("no-store")
      expect(paused.headers.get("X-OpenCode-Delivery-Stopped")).toBe("true")
      const url = await request("/url", { headers: headers(channel) })
      expect(url.status).toBe(200)
      expect(await url.text()).toContain("/opencode/feed")
      expect(await (await request("/config", { headers: headers(channel) })).json()).toMatchObject({
        version: "0.0.0",
        deliveryStopped: true,
      })
      const tauri = await request("/latest.json", { headers: headers(channel) })
      expect(tauri.status).toBe(204)
      expect(await tauri.text()).toBe("")
      const manifest = await request("/feed/latest.yml", {
        headers: { ...headers(channel), "User-Agent": "opencode/latest/2.1.2/desktop" },
      })
      expect(manifest.status).toBe(200)
      expect(await manifest.text()).toBe("version: 2.1.2\nfiles: []\n")
      for (const [extra, expected] of [
        [{ "X-OpenCode-Version": "2.2.2", "User-Agent": "opencode/latest/2.1.2/desktop" }, "2.2.2"],
        [{ "User-Agent": "OpenCode/1.14.37" }, "1.14.37"],
        [{ "X-OpenCode-Version": "invalid", "User-Agent": "opencode/beta/2.2.2-beta.1/desktop" }, "2.2.2-beta.1"],
      ] as const) {
        expect(await (await request("/version", { headers: { ...headers(channel), ...extra } })).text()).toBe(expected)
      }
      expect((await request("/feed/latest.yml", { headers: headers(channel) })).status).toBe(204)
      expect((await request("/feed/installer.exe", { headers: headers(channel) })).status).toBe(503)
      expect((await request("/provider-config.json", { headers: headers(channel) })).status).toBe(200)
    }
    server.process.kill()
    await server.process.exited
    server = start()
    // Readiness stays independent of release delivery state.
    const deadline = Date.now() + 20000
    while (
      !(await request("/admin/releases/status")
        .then((response) => response.ok)
        .catch(() => false))
    ) {
      if (Date.now() > deadline) throw new Error("Restarted updater did not become ready")
      await Bun.sleep(25)
    }
    expect(await (await external("/provider-config.json", "other-team-key", policyHeaders)).json()).toEqual(channelPolicy)
    expect((await external("/provider-config.json")).status).toBe(401)
    expect((await status()).channels.every((item: { stopped: boolean }) => item.stopped)).toBe(true)
    for (const channel of ["beta", "ai-gilde", "normal"])
      expect((await request(`/admin/releases/${channel}/clear`, { method: "POST" })).status).toBe(200)
    expect(await (await request("/version", { headers: headers("ai-gilde") })).text()).toBe("1.0.0")
    expect(await file(`${feed("beta")}/latest.yml`).text()).toContain("1.0.1")
    for (const route of ["/feedback", "/admin/feedback"]) {
      const write = await request(route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "test", message: "test" }),
      })
      expect(write.status).toBe(410)
      expect(write.headers.get("Deprecation")).toBe("true")
      const archive = await request(route)
      expect(archive.status).toBe(200)
      expect(archive.headers.get("Deprecation")).toBe("true")
    }
  } finally {
    server.process.kill()
    await server.process.exited
    gateway.stop(true)
    externalGateway.stop(true)
    idp.close()
    await rm(directory, { recursive: true, force: true })
  }
}, 30000)
