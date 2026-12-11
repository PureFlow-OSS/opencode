export * as HttpProxy from "./http-proxy.js"

import type { Agent, ProxyAgent } from "undici"

const agents = new Map<string, ProxyAgent>()
const direct: { agent?: Agent } = {}
const configuration: { enabled?: boolean; proxy?: string; bypass?: readonly string[] } = {}
const proxyVariables = ["HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy"]
// The corporate gateway stays internal even before config loads or when its alias changes.
const internalHosts = ["10.53.7.23", "ai.proxy01.ksq.at", "proxy-int.aifactory.at"]

declare const OPENCODE_EXTERNAL_BUILD: boolean | undefined
export const externalBuild = typeof OPENCODE_EXTERNAL_BUILD !== "undefined" && OPENCODE_EXTERNAL_BUILD
declare const OPENCODE_RAITEC_CUSTOMER_BUILD: boolean | undefined
const raitecCustomer = typeof OPENCODE_RAITEC_CUSTOMER_BUILD !== "undefined" && OPENCODE_RAITEC_CUSTOMER_BUILD
export const customerUpdater = raitecCustomer
  ? "https://opencode.aifactory.at/opencode/raitec-customer"
  : externalBuild
    ? "https://opencode.aifactory.at/opencode"
    : undefined
export const externalGateway = "https://proxy.aifactory.at/v1"
export const internalUpdater = "https://opencode.aifactory.at/opencode/internal"

export function updaterBaseUrl(configured?: string) {
  if (customerUpdater) return customerUpdater
  const url = configured?.trim().replace(/\/+$/, "")
  return !url ||
    url === "http://10.53.7.23/opencode" ||
    url === "https://opencode.ai.local.programmierfabrik.at/opencode" ||
    url === "https://opencode.aifactory.at/opencode"
    ? internalUpdater
    : url
}

export function configure(input: {
  use_http_proxy?: boolean
  http_proxy?: string
  aifactory_host?: string
  updater?: string
}) {
  configuration.enabled = externalBuild ? false : input.use_http_proxy
  configuration.proxy = input.http_proxy
  const host = input.aifactory_host || process.env.OPENCODE_AIFACTORY_HOST || "http://10.53.7.23/v1"
  configuration.bypass = [host, updaterBaseUrl(input.updater || process.env.OPENCODE_UPDATE_BASE_URL)]
    .filter((value) => URL.canParse(value))
    .map((value) => new URL(value).hostname)
}

/** Explicit child-process environment overrides; the host environment is never mutated. */
export function environment(): Record<string, string | undefined> {
  if (externalBuild) return { ...Object.fromEntries(proxyVariables.map((key) => [key, undefined])), NO_PROXY: "*", no_proxy: "*" }
  if (configuration.enabled === undefined) return {}
  const bypass = [
    ...new Set(
      [
        ...(process.env.NO_PROXY || "").split(/[,\s]+/),
        ...(process.env.no_proxy || "").split(/[,\s]+/),
        ...(configuration.bypass ?? []),
        ...internalHosts,
        "localhost",
        "127.0.0.1",
        "[::1]",
        "::1",
      ].filter(Boolean),
    ),
  ].join(",")
  return {
    ...(configuration.enabled === false
      ? Object.fromEntries(proxyVariables.map((key) => [key, undefined]))
      : configuration.proxy
        ? Object.fromEntries(proxyVariables.slice(0, 4).map((key) => [key, configuration.proxy]))
        : {}),
    NO_PROXY: configuration.enabled === false ? "*" : bypass,
    no_proxy: configuration.enabled === false ? "*" : bypass,
  }
}

export function proxyFor(input: string | URL) {
  const url = typeof input === "string" ? new URL(input) : input
  if (externalBuild || configuration.enabled === false) return
  const hostname = url.hostname.toLowerCase()
  if (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    internalHosts.includes(hostname) ||
    configuration.bypass?.includes(hostname)
  )
    return
  const bypass = process.env.no_proxy || process.env.NO_PROXY || ""
  if (
    bypass.split(/[,\s]+/).some((entry) => {
      if (entry === "*") return true
      const match = entry.toLowerCase().match(/^(.*?)(?::(\d+))?$/)
      if (!match?.[1]) return false
      if (match[2] && match[2] !== (url.port || (url.protocol === "https:" ? "443" : "80"))) return false
      const host = match[1].replace(/^\*/, "")
      return host.startsWith(".") ? hostname.endsWith(host) || hostname === host.slice(1) : hostname === host
    })
  )
    return
  return (
    configuration.proxy ||
    (url.protocol === "https:"
      ? process.env.https_proxy || process.env.HTTPS_PROXY
      : process.env.http_proxy || process.env.HTTP_PROXY) ||
    process.env.all_proxy ||
    process.env.ALL_PROXY
  )
}

export const fetch: typeof globalThis.fetch = Object.assign(
  (input: Parameters<typeof globalThis.fetch>[0], init?: Parameters<typeof globalThis.fetch>[1]) =>
    request(input, init, proxyFor(input instanceof Request ? input.url : input.toString())),
  { preconnect },
)

/** Bypass configured and inherited proxies for this request without changing other concurrent requests. */
export const fetchDirect: typeof globalThis.fetch = Object.assign(
  (input: Parameters<typeof globalThis.fetch>[0], init?: Parameters<typeof globalThis.fetch>[1]) =>
    request(input, init),
  { preconnect },
)

/** Retry a proxy-authentication rejection through Windows authentication for model, OAuth and MCP requests. */
export const fetchAuthenticated: typeof globalThis.fetch = Object.assign(
  async (input: Parameters<typeof globalThis.fetch>[0], init?: Parameters<typeof globalThis.fetch>[1]) => {
    if (externalBuild) return fetchDirect(input, init)
    const proxy = proxyFor(input instanceof Request ? input.url : input.toString())
    if (process.platform !== "win32" || !process.versions.bun || !proxy) return fetch(input, init)
    const original = input instanceof Request ? new Request(input, init) : new Request(input.toString(), init)
    // Preserve encoded model bodies, OAuth forms and MCP JSON after CONNECT is rejected before reaching the origin.
    const body = original.body ? await original.arrayBuffer() : undefined
    original.signal.throwIfAborted()
    const options = {
      ...init,
      method: original.method,
      headers: original.headers,
      body,
      signal: original.signal,
      redirect: original.redirect,
    }
    try {
      const response = await request(original.url, options, proxy)
      if (response.status !== 407) return response
      await response.body?.cancel()
    } catch (error) {
      if (!(error instanceof Error) || !error.message.includes("407") || !error.message.toLowerCase().includes("proxy"))
        throw error
    }
    original.signal.throwIfAborted()
    const { HttpProxyWindows } = await import("./http-proxy-windows.js")
    return HttpProxyWindows.fetch(proxy, original.url, options)
  },
  { preconnect },
)

async function request(
  input: Parameters<typeof globalThis.fetch>[0],
  init?: Parameters<typeof globalThis.fetch>[1],
  proxy?: string,
) {
  if (process.versions.bun && proxy) {
    const url = new URL(proxy)
    const authorization =
      url.username || url.password
        ? `Basic ${Buffer.from(`${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`).toString("base64")}`
        : undefined
    url.username = ""
    url.password = ""
    const options = { ...init }
    // Send credentials explicitly: Bun can fail to connect when the proxy URL contains only a username.
    Object.defineProperty(options, "proxy", {
      value: authorization ? { url: url.toString(), headers: { "Proxy-Authorization": authorization } } : proxy,
      enumerable: true,
    })
    return globalThis.fetch(input, options)
  }
  if (process.versions.bun && !proxyVariables.some((key) => process.env[key])) return globalThis.fetch(input, init)
  // The explicit entrypoint avoids Bun's built-in "undici" shim, which delegates back to global fetch.
  const { Agent, ProxyAgent, fetch } = await import("undici/index.js")
  if (proxy && !agents.has(proxy)) agents.set(proxy, new ProxyAgent(proxy))
  if (!proxy && !direct.agent) direct.agent = new Agent()
  const options = { ...init }
  Object.defineProperty(options, "duplex", { value: "half", enumerable: true })
  const request = input instanceof Request ? new Request(input, options) : new Request(input.toString(), options)
  // Keep fetch and dispatcher from the same undici version: Node's bundled fetch can use an older handler API.
  // A direct dispatcher also bypasses Bun 1.4.2's inherited proxy environment without mutating process.env.
  const response = await fetch(request.url, {
    method: request.method,
    headers: Object.fromEntries(request.headers),
    body: request.body,
    signal: request.signal,
    redirect: request.redirect,
    duplex: "half",
    dispatcher: proxy ? agents.get(proxy) : direct.agent,
  })
  const result = new Response(response.body as ReadableStream<Uint8Array> | null, {
    status: response.status,
    statusText: response.statusText,
    headers: Array.from(response.headers),
  })
  Object.defineProperties(result, { url: { value: response.url }, redirected: { value: response.redirected } })
  return result
}

function preconnect(url: string | URL, options?: { dns?: boolean; tcp?: boolean; http?: boolean; https?: boolean }) {
  const runtimeFetch = globalThis.fetch
  if ("preconnect" in runtimeFetch && typeof runtimeFetch.preconnect === "function")
    runtimeFetch.preconnect(url, options)
}
