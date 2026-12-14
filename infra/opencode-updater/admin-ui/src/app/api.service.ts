import { Injectable } from "@angular/core"

export type AdminSession = { userName: string; csrfToken: string }

export type PluginStoreItem = {
  name: string
  package: string
  description?: string | null
  enabled: boolean
  updatedAt?: string
}

type ReleaseRecord = {
  id: string
  version: string
  channel: string
  zipName: string
  zipSha256: string
  zipSize: number
  notes?: string | null
  promoted: boolean
  positiveCount: number
  totalCount: number
  createdAt: string
  promotedAt?: string | null
}

type FeedbackRecord = {
  id: string
  text: string
  category: string
  userName: string
  appVersion?: string | null
  platform?: string | null
  attachments: FeedbackAttachment[]
  createdAt: string
}

type FeedbackAttachment = {
  name: string
  type: string
  dataUrl: string
  image: boolean
}

export type ReleaseChannel = "beta" | "ai-gilde" | "normal" | "external" | "raitec-customer"

export type CustomerChannel = "external" | "raitec-customer"
export type ExternalTeam = { id: string; name: string; channel?: CustomerChannel; managed: boolean }

const teamQuery = (teamId: string) => teamId ? "&teamId=" + encodeURIComponent(teamId) : ""

type ModelChannel = ReleaseChannel

export type ReleaseChannelStatus = {
  channel: ReleaseChannel
  version: string | null
  release: ReleaseRecord | null
  stopped: boolean
  filesAvailable: boolean
}

export type ModelSettingsPromotionResult = {
  promoted: boolean
  copiedLimits: boolean
  copiedVisibility: boolean
}

type ModelCard = {
  model: string
  context?: number | null
  output?: number | null
  temperature?: boolean | null
  reasoning?: boolean | null
  reasoningVariants?: string[] | null
  defaultReasoningVariant?: string | null
  documentVision?: boolean
  documentVisionNative?: boolean
  documentOcrNativePdf?: boolean
  nativeImageVision?: boolean
  documentOcrModel?: string | null
  documentVisionModel?: string | null
  visible?: boolean | null
  price?: { input?: number | null; output?: number | null } | null
  modalities?: { input?: string[]; output?: string[] } | null
  source?: string
  config?: {
    pattern?: string | null
    context?: number | null
    output?: number | null
    temperature?: boolean | null
    reasoning?: boolean | null
    reasoningVariants?: string[] | null
    defaultReasoningVariant?: string | null
    documentVision?: boolean | null
    documentVisionNative?: boolean | null
    documentOcrNativePdf?: boolean | null
    nativeImageVision?: boolean | null
    documentOcrModel?: string | null
    documentVisionModel?: string | null
    modalities?: { input?: string[]; output?: string[] } | null
  } | null
  liteLLM?: {
    name: string
    object?: string | null
    created?: number | null
    ownedBy?: string | null
    mode?: string | null
    provider?: string | null
    providerSpecificEntry?: string | null
    maxInputTokens?: number | null
    maxOutputTokens?: number | null
    inputCostPerMillionTokens?: number | null
    outputCostPerMillionTokens?: number | null
    supportsReasoning?: boolean | null
    modalities?: { input?: string[]; output?: string[] } | null
  } | null
}

type ModelCardsResponse = {
  version: string
  isBeta: boolean
  generatedAt: string
  aifactory?: {
    models?: ModelCard[]
    model_visibility?: Array<{ pattern?: string | null; visible?: boolean | null }>
  } | null
}

export type ModelLimitsReportEntry = {
  pattern: string
  matched_models: string[]
  stale: boolean
  fallback: boolean
}

export type ModelLimitsReport = {
  isBeta: boolean
  model_count: number
  source?: string | null
  synced_at?: string | null
  limits: ModelLimitsReportEntry[]
  visibility: Array<{ pattern: string; visible?: boolean | null; stale: boolean; fallback: boolean }>
}

export type ModelSettings = {
  context?: number | null
  output?: number | null
  temperature?: boolean | null
  reasoning?: boolean | null
  reasoning_variants?: string[] | null
  default_reasoning_variant?: string | null
  document_vision?: boolean | null
  document_vision_native?: boolean | null
  document_ocr_native_pdf?: boolean | null
  native_image_vision?: boolean | null
  document_ocr_model?: string | null
  document_vision_model?: string | null
  visible?: boolean | null
  input_modalities?: string[]
  output_modalities?: string[]
}

export type ProviderSettings = {
  model?: string | null
  small_model?: string | null
  title_model?: string | null
  compaction_model?: string | null
  compaction_auto?: boolean | null
  compaction_buffer?: string | number | null
  compaction_keep_tokens?: number | null
}

export type McpConfig = {
  use_http_proxy?: boolean
  type: "local" | "remote"
  enabled?: boolean
  timeout?: number
  environment?: Record<string, string>
  command?: string[]
  url?: string
  headers?: Record<string, string>
  oauth?: { clientId?: string; clientSecret?: string; scope?: string; redirectUri?: string }
  auth?: { type: "pat"; label?: string; description?: string; placeholder?: string; header?: string; prefix?: string }
}

export type McpStoreItem = {
  use_http_proxy?: boolean
  oauthRequired?: boolean
  name: string
  description?: string | null
  url: string
  headerNames: string[]
  headerPlaceholder?: string | null
  enabled: boolean
  updatedAt?: string | null
}

type ReleaseStatus = {
  releases: ReleaseRecord[]
  channels: ReleaseChannelStatus[]
  normalStopped: boolean
  betaUserCount: number
  betaPositiveThreshold: number
  aiGildeUserCount?: number
  aiGildePositiveThreshold?: number
  aiGildeFeedVersion?: string | null
  betaRelease?: ReleaseRecord | null
  normalRelease?: ReleaseRecord | null
  betaFeedVersion?: string | null
  normalFeedVersion?: string | null
}

export type Testers = {
  betaUsers: string[]
  betaGroups: string[]
  aiGildeUsers: string[]
  aiGildeGroups: string[]
}

export type ClientVersions<Channel extends string = ReleaseChannel> = {
  clients: { userName: string; version: string; channel: Channel; lastSeenAt: string }[]
  channels: { channel: Channel; version?: string | null; stopped: boolean }[]
}
export type TesterVersions = ClientVersions<"beta" | "ai-gilde">

export type TesterSearchEntry = {
  userName: string
  currentChannel: "beta" | "ai-gilde" | "none"
}

export type TesterSearchResponse = {
  results: TesterSearchEntry[]
}

@Injectable({ providedIn: "root" })
export class ApiService {
  private authentication?: Promise<AdminSession>

  session() {
    this.authentication ??= globalThis
      .fetch("/opencode/auth/session", { cache: "no-store", credentials: "same-origin" })
      .then((response) => this.authResponse(response))
      .then((response) => this.readJson<AdminSession>(response))
    return this.authentication
  }

  private authResponse(response: Response) {
    if (response.status === 401) {
      window.location.assign("/opencode/auth/login")
      throw new Error("Bitte erneut anmelden.")
    }
    if (response.status === 403) {
      window.location.assign("/opencode/auth/forbidden")
      throw new Error("Keine Berechtigung für die Admin Console.")
    }
    if (response.status === 503) throw new Error("Die Administrator-Anmeldung ist noch nicht verfügbar.")
    return response
  }

  private async request(url: string, init: RequestInit = {}) {
    const session = await this.session()
    const headers = new Headers(init.headers)
    if (!["GET", "HEAD", "OPTIONS"].includes(init.method ?? "GET")) headers.set("X-OpenCode-CSRF", session.csrfToken)
    return this.authResponse(await globalThis.fetch(url, { ...init, headers, credentials: "same-origin" }))
  }

  async readJson<T>(response: Response) {
    if (!response.ok) throw new Error(await response.text())
    return response.json() as Promise<T>
  }

  async listReleases() {
    return this.readJson<ReleaseRecord[]>(await this.request("/opencode/admin/releases", { cache: "no-store" }))
  }

  async listReleaseStatus() {
    return this.readJson<ReleaseStatus>(await this.request("/opencode/admin/releases/status", { cache: "no-store" }))
  }

  async uploadRelease(payload: { archive: File; notes?: string; channel: "beta" | "external" | "raitec-customer" }) {
    const form = new FormData()
    form.set("archive", payload.archive)
    if (payload.notes) form.set("notes", payload.notes)
    return this.readJson<ReleaseRecord>(
      await this.request(`/opencode/admin/releases/upload?channel=${payload.channel}`, { method: "POST", body: form }),
    )
  }

  async promoteRelease(id: string) {
    return this.readJson<ReleaseRecord>(
      await this.request(`/opencode/admin/releases/${id}/promote`, { method: "POST" }),
    )
  }

  async listTesters() {
    return this.readJson<Testers>(await this.request("/opencode/admin/testers", { cache: "no-store" }))
  }

  async clientVersions() {
    return this.readJson<ClientVersions>(await this.request("/opencode/admin/client-versions", { cache: "no-store" }))
  }

  async testerVersions() {
    return this.readJson<TesterVersions>(await this.request("/opencode/admin/testers/versions", { cache: "no-store" }))
  }

  async searchTesters(term: string) {
    return this.readJson<TesterSearchResponse>(
      await this.request(`/opencode/admin/testers/search?q=${encodeURIComponent(term)}`, { cache: "no-store" }),
    )
  }

  async saveTesters(testers: Testers) {
    return this.readJson<Testers>(
      await this.request("/opencode/admin/testers", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(testers),
      }),
    )
  }

  async stopReleaseChannel(channel: ReleaseChannel) {
    return this.readJson<unknown>(
      await this.request(`/opencode/admin/releases/${encodeURIComponent(channel)}/stop`, { method: "POST" }),
    )
  }

  async clearReleaseChannel(channel: ReleaseChannel) {
    return this.readJson<unknown>(
      await this.request(`/opencode/admin/releases/${encodeURIComponent(channel)}/clear`, { method: "POST" }),
    )
  }

  async listFeedback() {
    const items = await this.readJson<
      Array<{
        id: number
        text: string
        category: string
        beta_sentiment: string | null
        user_name: string | null
        app_version: string | null
        platform: string | null
        attachments: string | null
        created_at: string
      }>
    >(await this.request("/opencode/feedback", { cache: "no-store" }))

    return items.map((item) => ({
      id: String(item.id),
      text: item.text,
      category: item.category.trim().toLowerCase(),
      betaSentiment: item.beta_sentiment?.trim().toLowerCase() ?? null,
      userName: item.user_name?.trim() || "",
      appVersion: item.app_version,
      platform: item.platform,
      attachments: parseFeedbackAttachments(item.attachments),
      createdAt: item.created_at,
    }))
  }

  async createFeedback(payload: {
    channel: string
    releaseId?: string
    userName?: string
    userEmail?: string
    rating: string
    message: string
  }) {
    return fetch("/opencode/admin/feedback", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
  }

  async listExternalTeams() {
    return this.readJson<ExternalTeam[]>(await this.request("/opencode/admin/external-teams", { cache: "no-store" }))
  }

  async assignExternalTeam(teamId: string, channel: CustomerChannel | null) {
    const response = await this.request(`/opencode/admin/external-teams?teamId=${encodeURIComponent(teamId)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ channel }),
    })
    if (!response.ok) throw new Error(await response.text())
  }

  async listModelCards(channel: ModelChannel = "normal", teamId = "") {
    return this.readJson<ModelCardsResponse>(
      await this.request(`/opencode/admin/modelcards?channel=${channel}${teamQuery(teamId)}`, { cache: "no-store" }),
    )
  }

  async getModelLimitsReport(channel: ModelChannel, teamId = "") {
    return this.readJson<ModelLimitsReport>(
      await this.request(`/opencode/admin/model-limits/report?channel=${channel}${teamQuery(teamId)}`, { cache: "no-store" }),
    )
  }

  async cleanupModelLimits(channel: ModelChannel, patterns: string[], teamId = "") {
    return this.readJson<{ channel: string; removed: number; patterns: string[] }>(
      await this.request(`/opencode/admin/model-limits/cleanup?channel=${channel}${teamQuery(teamId)}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ patterns }),
      }),
    )
  }

  async syncExternalPolicy(channel: "external" | "raitec-customer", teamId = "") {
    const source = teamId ? "&source=channel" : ""
    const response = await this.request(`/opencode/admin/provider-settings/sync-external?channel=${channel}${teamQuery(teamId)}${source}`, { method: "POST" })
    if (!response.ok) throw new Error(await response.text())
  }

  async syncModelCards(channel: ModelChannel, teamId = "") {
    return this.readJson<{ synced: boolean; source?: string | null; synced_at?: string | null; count: number }>(
      await this.request(`/opencode/admin/modelcards/sync?channel=${channel}${teamQuery(teamId)}`, { method: "POST" }),
    )
  }

  async saveModelSettings(model: string, channel: ModelChannel, settings: ModelSettings, teamId = "") {
    return this.readJson<ModelSettings>(
      await this.request(`/opencode/admin/model-settings?channel=${channel}${teamQuery(teamId)}&model=${encodeURIComponent(model)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(settings),
      }),
    )
  }

  async syncModelContext(model: string, channel: ModelChannel, teamId = "") {
    return this.readJson<{ context: number }>(
      await this.request(
        `/opencode/admin/model-settings/sync-context?channel=${channel}${teamQuery(teamId)}&model=${encodeURIComponent(model)}`,
        {
          method: "POST",
        },
      ),
    )
  }

  async resetModelSettings(model: string, channel: ModelChannel, teamId = "") {
    const response = await this.request(
      `/opencode/admin/model-settings?channel=${channel}${teamQuery(teamId)}&model=${encodeURIComponent(model)}`,
      { method: "DELETE" },
    )
    if (response.status === 404) throw new Error(`No exact ${channel} override exists for ${model}`)
    if (!response.ok) throw new Error(await response.text())
  }

  async promoteModelSettings(model: string, channel: "ai-gilde" | "normal") {
    return this.readJson<ModelSettingsPromotionResult>(
      await this.request(
        `/opencode/admin/model-settings/promote?model=${encodeURIComponent(model)}&channel=${channel}`,
        {
          method: "POST",
        },
      ),
    )
  }

  async getProviderSettings(channel: ModelChannel, teamId = "") {
    return this.readJson<ProviderSettings>(
      await this.request(`/opencode/admin/provider-settings?channel=${channel}${teamQuery(teamId)}`, { cache: "no-store" }),
    )
  }

  async saveProviderSettings(channel: ModelChannel, settings: ProviderSettings, teamId = "") {
    return this.readJson<ProviderSettings>(
      await this.request(`/opencode/admin/provider-settings?channel=${channel}${teamQuery(teamId)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(settings),
      }),
    )
  }

  async listMcps(channel: "normal" | "beta" | "external" | "raitec-customer") {
    return this.readJson<Record<string, McpConfig>>(await this.request(`/opencode/admin/mcp?channel=${channel}`))
  }

  async saveMcp(channel: "normal" | "beta" | "external" | "raitec-customer", name: string, config: McpConfig) {
    return this.readJson<{ name: string; config: McpConfig }>(
      await this.request(`/opencode/admin/mcp/${encodeURIComponent(name)}?channel=${channel}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(config),
      }),
    )
  }

  async deleteMcp(channel: "normal" | "beta" | "external" | "raitec-customer", name: string) {
    const response = await this.request(`/opencode/admin/mcp/${encodeURIComponent(name)}?channel=${channel}`, {
      method: "DELETE",
    })
    if (!response.ok) throw new Error(await response.text())
  }

  async listMcpStore() {
    return this.readJson<McpStoreItem[]>(await this.request("/opencode/admin/mcp-store", { cache: "no-store" }))
  }

  async listPluginStore() {
    return this.readJson<PluginStoreItem[]>(await this.request("/opencode/admin/plugin-store", { cache: "no-store" }))
  }

  async savePluginStoreItem(name: string, item: PluginStoreItem) {
    return this.readJson<{ name: string }>(
      await this.request(`/opencode/admin/plugin-store/${encodeURIComponent(name)}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(item),
      }),
    )
  }

  async deletePluginStoreItem(name: string) {
    const response = await this.request(`/opencode/admin/plugin-store/${encodeURIComponent(name)}`, {
      method: "DELETE",
    })
    if (!response.ok) throw new Error(await response.text())
  }

  async saveMcpStoreItem(name: string, item: Omit<McpStoreItem, "updatedAt">) {
    const response = await this.request(`/opencode/admin/mcp-store/${encodeURIComponent(name)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(item),
    })
    if (!response.ok) throw new Error(await response.text())
    return this.readJson<{ name: string; item: McpStoreItem }>(response)
  }

  async deleteMcpStoreItem(name: string) {
    const response = await this.request(`/opencode/admin/mcp-store/${encodeURIComponent(name)}`, { method: "DELETE" })
    if (!response.ok) throw new Error(await response.text())
  }
}

function parseFeedbackAttachments(value: string | null): FeedbackAttachment[] {
  if (!value) return []
  try {
    const attachments: unknown = JSON.parse(value)
    if (!Array.isArray(attachments)) return []
    return attachments.flatMap((attachment) => {
      if (!attachment || typeof attachment !== "object") return []
      const value = attachment as { name?: unknown; type?: unknown; data?: unknown }
      if (typeof value.name !== "string" || typeof value.type !== "string" || typeof value.data !== "string") return []
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value.data)) return []
      return [
        {
          name: value.name,
          type: value.type,
          dataUrl: `data:${value.type};base64,${value.data}`,
          image: value.type.startsWith("image/"),
        },
      ]
    })
  } catch {
    return []
  }
}
