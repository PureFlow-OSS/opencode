import { FormsModule } from "@angular/forms"
import { Component, computed, effect, inject, signal } from "@angular/core"
import { injectQuery } from "@tanstack/angular-query-experimental"
import { ApiService, CustomerChannel, ModelLimitsReport, ModelSettings, ProviderSettings } from "./api.service"
import { ChannelPickerComponent } from "./channel-picker.component"

@Component({
  selector: "app-model-status-panel",
  standalone: true,
  imports: [FormsModule, ChannelPickerComponent],
  template: `
    <article class="card">
      <div class="header-row">
        <div>
          <h2>Model Status</h2>
          <p>Änderungen werden direkt in die gewählte Konfigurationsdatei gespeichert.</p>
        </div>
        <div class="header-actions">
          <app-channel-picker [channel]="channel()" [allowAiGilde]="true" [allowExternal]="true" [disabled]="!!promoting() || savingProvider()" (channelChange)="setChannel($event)" />
          @if (customerChannel() && (!teamChoice() || teamId())) {
            <button type="button" class="secondary" (click)="syncPolicy()" [disabled]="savingProvider() || saving() || teamBusy()">
              {{ teamId() ? 'Kanalvorgaben übernehmen' : 'Vorgaben aus Normal übernehmen' }}
            </button>
          }
          <button type="button" class="secondary" (click)="syncModels()" [disabled]="syncingModels() || (!!teamChoice() && !teamId())">{{ syncingModels() ? 'Refreshing…' : 'Fetch models from LiteLLM' }}</button>
          <div class="count-pill">Models: {{ models().length }}</div>
        </div>
      </div>
      @if (error()) {
        <div class="error-state">{{ error() }}</div>
      }
      @if (success()) {
        <div class="success-state">{{ success() }}</div>
      }
      @if (customerChannel()) {
        <div class="global-settings">
          <label>LiteLLM-Team
            <select [value]="teamChoice()" (change)="selectTeam($any($event.target).value)" [disabled]="teamBusy() || savingProvider() || saving()">
              <option value="">Kanalvorgaben</option>
              @for (team of teams.data() ?? []; track team.id) {
                <option [value]="team.id">{{ team.name }} ({{ team.channel ?? 'kein Kanal' }})</option>
              }
            </select>
          </label>
          <button type="button" class="secondary" (click)="teams.refetch()" [disabled]="teams.isFetching()">Teams laden</button>
          @if (teams.isError()) { <p role="alert">{{ teams.error()?.message }}</p> }
          @if (selectedTeam(); as team) {
            <button type="button" (click)="assignTeam()" [disabled]="teamBusy() || savingProvider() || saving() || !!teamId()">Diesem Kanal zuweisen</button>
            @if (team.channel) {
              <button type="button" class="secondary" (click)="assignTeam(true)" [disabled]="teamBusy() || savingProvider() || saving()">Zuweisung entfernen</button>
            }
          }
        </div>
      }
      @if (!teamChoice() || teamId()) {
      <form class="global-settings" #providerForm="ngForm" (ngSubmit)="providerForm.valid && saveProviderSettings()">
        <div>
          <h3>{{ teamId() ? "Modellvorgaben für " + selectedTeam()?.name : customerChannel() ? "Kanalvorgaben" : "Globale Modellvorgaben" }}</h3>
          @if (teamId()) {
            <p>„Kanalvorgaben übernehmen“ ersetzt die Modellvorgaben, Limits und Sichtbarkeitsregeln dieses Teams.</p>
          } @else if (customerChannel()) {
            <p>Teams mit eigener Konfiguration können diese Kanalvorgaben übernehmen.</p>
          } @else {
            <p>Diese Vorgaben gelten im gewählten Kanal, sofern keine lokale Konfiguration sie überschreibt.</p>
          }
        </div>
        <label>Model
          <select [ngModel]="providerDraft().model ?? null" (ngModelChange)="setProviderModel('model', $event)" name="providerModel">
            <option [ngValue]="null">Keine zentrale Vorgabe</option>
            @for (model of models(); track model.model) {
              <option [value]="model.model">{{ model.model }}</option>
            }
          </select>
        </label>
        <label>Small model
          <select [ngModel]="providerDraft().small_model ?? null" (ngModelChange)="setProviderModel('small_model', $event)" name="providerSmallModel">
            <option [ngValue]="null">Keine zentrale Vorgabe</option>
            @for (model of models(); track model.model) {
              <option [value]="model.model">{{ model.model }}</option>
            }
          </select>
        </label>
        <button type="submit" [disabled]="savingProvider() || providerSettings.isPending() || providerSettings.isError() || providerForm.invalid">{{ savingProvider() ? 'Saving…' : 'Vorgaben speichern' }}</button>
        <fieldset class="agent-defaults">
          <legend>Hilfsagenten und Kontextverdichtung</legend>
          <p>Optionale Vorgaben für diesen Kanal. Leere Felder setzen keine zusätzliche Vorgabe; lokale Einstellungen haben Vorrang. Die Übernahme benötigt einen unterstützenden Client ab unserem aktuellen 2.2.5-Build.</p>
          <div class="agent-default-fields">
            <label><span id="title-model-label">Titel-Modell</span>
              <select aria-labelledby="title-model-label" [ngModel]="providerDraft().title_model ?? null" (ngModelChange)="setProviderModel('title_model', $event)" name="titleModel">
                <option [ngValue]="null">Keine zentrale Vorgabe</option>
                @if (providerDraft().title_model && !hasAgentModel(providerDraft().title_model)) {
                  <option [value]="providerDraft().title_model">{{ providerDraft().title_model }} (nicht im Katalog)</option>
                }
                @for (model of models(); track model.model) {
                  <option [value]="agentModel(model.model)">{{ model.model }}</option>
                }
              </select>
            </label>
            <label><span id="compaction-model-label">Compaction-Modell</span>
              <select aria-labelledby="compaction-model-label" [ngModel]="providerDraft().compaction_model ?? null" (ngModelChange)="setProviderModel('compaction_model', $event)" name="compactionModel">
                <option [ngValue]="null">Keine zentrale Vorgabe</option>
                @if (providerDraft().compaction_model && !hasAgentModel(providerDraft().compaction_model)) {
                  <option [value]="providerDraft().compaction_model">{{ providerDraft().compaction_model }} (nicht im Katalog)</option>
                }
                @for (model of models(); track model.model) {
                  <option [value]="agentModel(model.model)">{{ model.model }}</option>
                }
              </select>
            </label>
            <label><span id="compaction-auto-label">Automatisch verdichten</span>
              <select aria-labelledby="compaction-auto-label" [ngModel]="providerDraft().compaction_auto ?? null" (ngModelChange)="setCompactionAuto($event)" name="compactionAuto">
                <option [ngValue]="null">Client-Vorgabe</option>
                <option [ngValue]="true">Ja</option>
                <option [ngValue]="false">Nein</option>
              </select>
            </label>
            <label>Puffer (Tokens oder Prozent)
              <input type="text" [ngModel]="providerDraft().compaction_buffer" (ngModelChange)="setCompactionBuffer($event)" name="compactionBuffer" placeholder="z. B. 30% oder 20000" pattern="(?:[1-9][0-9]?(?:\\.[0-9]+)?%|[0-9]+)" />
            </label>
            <label>Beibehaltene Tokens
              <input type="number" min="0" step="1" [ngModel]="providerDraft().compaction_keep_tokens" (ngModelChange)="setCompactionKeepTokens($event)" name="compactionKeepTokens" placeholder="Client-Vorgabe" />
            </label>
          </div>
        </fieldset>
      </form>
      <section class="cleanup-block">
        <div class="header-row">
          <div>
            <h3>Veraltete Modellregeln</h3>
            <p>Regeln ohne Treffer in der LiteLLM-Modelliste. Entfernen löscht die Regel samt zugehörigem Sichtbarkeits-Eintrag aus der gewählten Konfigurationsdatei. Die Fallback-Regel <code>*</code> wird nie entfernt.</p>
          </div>
          <button type="button" class="secondary" (click)="loadCleanupReport()" [disabled]="cleanupLoading()">{{ cleanupLoading() ? 'Checking…' : 'Check for stale rules' }}</button>
        </div>
        @if (cleanupReport(); as report) {
          @if (staleEntries().length === 0) {
            <div class="empty-state">Keine veralteten Regeln — alle {{ report.limits.length }} Regeln matchen {{ report.model_count }} LiteLLM-Modelle.</div>
          } @else {
            <ul class="cleanup-list">
              @for (entry of staleEntries(); track entry.pattern) {
                <li>
                  <label>
                    <input type="checkbox" [checked]="cleanupSelection().has(entry.pattern)" (change)="toggleCleanup(entry.pattern, $any($event.target).checked)" />
                    <strong>{{ entry.pattern }}</strong>
                    <span>— {{ entry.kinds.join(' + ') }}</span>
                  </label>
                </li>
              }
            </ul>
            <div class="form-actions">
              <button type="button" [disabled]="cleanupRunning() || cleanupSelection().size === 0" (click)="runCleanup()">{{ cleanupRunning() ? 'Removing…' : 'Remove selected (' + cleanupSelection().size + ')' }}</button>
            </div>
          }
        }
      </section>
      @if (models().length === 0) {
        <div class="empty-state">No model cards available yet.</div>
      } @else {
        <div class="cards">
          @for (model of models(); track model.model) {
            <section class="model-card">
              <div class="model-card-top">
                <div class="model-name">
                  <strong>{{ model.model }}</strong>
                  <span>{{ model.config?.pattern || 'All models' }}</span>
                </div>
                <div class="model-card-actions">
                  <button type="button" class="secondary" (click)="syncContext(model.model)" [disabled]="syncingContext() === model.model">{{ syncingContext() === model.model ? 'Syncing…' : 'Sync context' }}</button>
                  @if (channel() === 'ai-gilde' || channel() === 'normal') {
                    <button type="button" class="secondary promote" (click)="promote(model.model)" [disabled]="promoting() === model.model || syncingContext() === model.model">
                      {{ promoting() === model.model ? 'Promoting…' : channel() === 'ai-gilde' ? 'Von Beta übernehmen' : 'Von AI Gilde übernehmen' }}
                    </button>
                  }
                  <button type="button" class="secondary" (click)="edit(model)">Settings</button>
                </div>
              </div>
              @if (editing() === model.model) {
                <form class="settings-form" (ngSubmit)="save(model.model)">
                  <label>Context <input type="number" min="0" [max]="model.liteLLM?.maxInputTokens ?? null" [ngModel]="draft().context" (ngModelChange)="setNumber('context', $event)" name="context" /></label>
                  <label>Output <input type="number" min="0" [ngModel]="draft().output" (ngModelChange)="setNumber('output', $event)" name="output" /></label>
                  <label><input type="checkbox" [ngModel]="draft().temperature" (ngModelChange)="setBoolean('temperature', $event)" name="temperature" /> Temperature</label>
                  <label><input type="checkbox" [ngModel]="draft().reasoning" (ngModelChange)="setBoolean('reasoning', $event)" name="reasoning" /> Thinking</label>
                  @if (draft().reasoning) {
                    <fieldset class="reasoning-settings">
                      <legend>Reasoning levels for users</legend>
                      @for (level of reasoningLevels; track level) {
                        <label><input type="checkbox" [checked]="hasReasoningLevel(level)" (change)="setReasoningLevel(level, $any($event.target).checked)" /> {{ level }}</label>
                      }
                      <label>Default
                        <select [ngModel]="draft().default_reasoning_variant" (ngModelChange)="setDefaultReasoningLevel($event)" name="defaultReasoning" [disabled]="!draft().reasoning_variants?.length">
                          <option [ngValue]="null">Select a default</option>
                          @for (level of draft().reasoning_variants || []; track level) {
                            <option [value]="level">{{ level }}</option>
                          }
                        </select>
                      </label>
                    </fieldset>
                  }
                  <label><input type="checkbox" [ngModel]="draft().document_vision" (ngModelChange)="setBoolean('document_vision', $event)" name="documentVision" /> Document Vision</label>
                  <label><input type="checkbox" [ngModel]="draft().document_vision_native" (ngModelChange)="setBoolean('document_vision_native', $event)" name="documentVisionNative" /> Document Vision Native</label>
                  <label><input type="checkbox" [ngModel]="draft().document_ocr_native_pdf" (ngModelChange)="setBoolean('document_ocr_native_pdf', $event)" name="documentOcrNativePdf" /> Direct PDF OCR (send PDF to OCR model)</label>
                  <label><input type="checkbox" [ngModel]="draft().native_image_vision" (ngModelChange)="setBoolean('native_image_vision', $event)" name="nativeImageVision" /> Native Image Vision</label>
                  <label>Document OCR model
                    <select [ngModel]="draft().document_ocr_model" (ngModelChange)="setText('document_ocr_model', $event)" name="documentOcrModel">
                      <option [ngValue]="null">No OCR model</option>
                      @for (availableModel of models(); track availableModel.model) {
                        <option [value]="availableModel.model">{{ availableModel.model }}</option>
                      }
                    </select>
                  </label>
                  <label>Document Vision model
                    <select [ngModel]="draft().document_vision_model" (ngModelChange)="setText('document_vision_model', $event)" name="documentVisionModel">
                      <option [ngValue]="null">No Vision model</option>
                      @for (availableModel of models(); track availableModel.model) {
                        <option [value]="availableModel.model">{{ availableModel.model }}</option>
                      }
                    </select>
                  </label>
                  <label><input type="checkbox" [ngModel]="draft().visible" (ngModelChange)="setBoolean('visible', $event)" name="visible" /> Visible in OpenCode</label>
                  <label>Input modalities <input [ngModel]="draft().input_modalities?.join(', ')" (ngModelChange)="setModalities('input_modalities', $event)" name="inputModalities" placeholder="text, image" /></label>
                  <label>Output modalities <input [ngModel]="draft().output_modalities?.join(', ')" (ngModelChange)="setModalities('output_modalities', $event)" name="outputModalities" placeholder="text" /></label>
                  <div class="form-actions">
                    <button type="submit" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Save' }}</button>
                    <button type="button" class="secondary" (click)="reset(model.model)" [disabled]="saving()">Remove exact {{ channel() }} override</button>
                  </div>
                </form>
              } @else {
                <div class="meta-grid">
                  <div class="meta-item"><small>Context</small><strong>{{ formatNumber(model.config?.context ?? model.context) }}</strong></div>
                  @if (model.liteLLM?.maxInputTokens) {
                    <div class="meta-item"><small>LiteLLM max input</small><strong>{{ formatNumber(model.liteLLM?.maxInputTokens) }}</strong></div>
                  }
                  <div class="meta-item"><small>Output</small><strong>{{ formatNumber(model.config?.output ?? model.output) }}</strong></div>
                  <div class="meta-item"><small>Thinking</small><strong>{{ formatBoolean(model.config?.reasoning ?? model.reasoning) }}</strong></div>
                  @if ((model.config?.reasoning ?? model.reasoning) && (model.config?.reasoningVariants ?? model.reasoningVariants)?.length) {
                    <div class="meta-item"><small>Reasoning levels</small><strong>{{ (model.config?.reasoningVariants ?? model.reasoningVariants ?? []).join(', ') }}</strong></div>
                    <div class="meta-item"><small>Default reasoning</small><strong>{{ model.config?.defaultReasoningVariant ?? model.defaultReasoningVariant ?? 'n/a' }}</strong></div>
                  }
                  <div class="meta-item"><small>Document Vision</small><strong>{{ formatBoolean(model.config?.documentVision ?? model.documentVision) }}</strong></div>
                  <div class="meta-item"><small>Document Vision Native</small><strong>{{ formatBoolean(model.config?.documentVisionNative ?? model.documentVisionNative) }}</strong></div>
                  <div class="meta-item"><small>Direct PDF OCR</small><strong>{{ formatBoolean(model.config?.documentOcrNativePdf ?? model.documentOcrNativePdf) }}</strong></div>
                  <div class="meta-item"><small>Native Image Vision</small><strong>{{ formatBoolean(model.config?.nativeImageVision ?? model.nativeImageVision) }}</strong></div>
                  <div class="meta-item"><small>Document OCR model</small><strong>{{ model.config?.documentOcrModel ?? model.documentOcrModel ?? 'n/a' }}</strong></div>
                  <div class="meta-item"><small>Document Vision model</small><strong>{{ model.config?.documentVisionModel ?? model.documentVisionModel ?? 'n/a' }}</strong></div>
                  <div class="meta-item"><small>Visible in OpenCode</small><strong>{{ formatBoolean(model.visible) }}</strong></div>
                  <div class="meta-item"><small>Input Cost /1M</small><strong>{{ formatPrice(model.price?.input ?? model.liteLLM?.inputCostPerMillionTokens) }}</strong></div>
                  <div class="meta-item"><small>Output Cost /1M</small><strong>{{ formatPrice(model.price?.output ?? model.liteLLM?.outputCostPerMillionTokens) }}</strong></div>
                  @if (model.modalities?.input?.length || model.modalities?.output?.length) {
                    <div class="meta-item"><small>Modalities</small><strong>{{ (model.modalities?.input || []).join(', ') || 'n/a' }} @if (model.modalities?.output?.length) { → {{ (model.modalities?.output || []).join(', ') }} }</strong></div>
                  }
                </div>
              }
            </section>
          }
        </div>
      }
      }
    </article>
  `,
  styleUrls: ["./model-status-panel.component.css"],
})
export class ModelStatusPanelComponent {
  readonly api = inject(ApiService)
  readonly channel = signal<"beta" | "ai-gilde" | "normal" | "external" | "raitec-customer">("beta")
  readonly customerChannel = computed(() => {
    const channel = this.channel()
    return channel === "external" || channel === "raitec-customer" ? channel : undefined
  })
  readonly teamChoice = signal("")
  readonly teamBusy = signal(false)
  readonly teams = injectQuery(() => ({
    queryKey: ["external-teams"],
    enabled: !!this.customerChannel(),
    queryFn: () => this.api.listExternalTeams(),
  }))
  readonly selectedTeam = computed(() => this.teams.data()?.find((team) => team.id === this.teamChoice()))
  readonly teamId = computed(() => {
    const team = this.selectedTeam()
    return team?.managed && team.channel === this.customerChannel() ? team.id : ""
  })
  readonly editing = signal<string | null>(null)
  readonly draft = signal<ModelSettings>({})
  readonly providerDraft = signal<ProviderSettings>({})
  readonly saving = signal(false)
  readonly savingProvider = signal(false)
  readonly syncingContext = signal<string | null>(null)
  readonly syncingModels = signal(false)
  readonly promoting = signal<string | null>(null)
  readonly error = signal<string | null>(null)
  readonly success = signal<string | null>(null)
  readonly cleanupReport = signal<ModelLimitsReport | null>(null)
  readonly cleanupLoading = signal(false)
  readonly cleanupRunning = signal(false)
  readonly cleanupSelection = signal<Set<string>>(new Set())
  readonly reasoningLevels = ["low", "medium", "high", "xhigh"] as const
  readonly modelCards = injectQuery(() => ({
    queryKey: ["model-cards", this.channel(), this.teamId()],
    queryFn: () => this.api.listModelCards(this.channel(), this.teamId()),
  }))
  readonly providerSettings = injectQuery(() => ({
    queryKey: ["provider-settings", this.channel(), this.teamId()],
    queryFn: () => this.api.getProviderSettings(this.channel(), this.teamId()),
  }))

  readonly models = () => this.modelCards.data()?.aifactory?.models ?? []

  constructor() {
    effect(() => {
      const settings = this.providerSettings.data()
      if (settings) this.providerDraft.set(settings)
    })
  }

  setChannel(channel: "beta" | "ai-gilde" | "normal" | "external" | "raitec-customer") {
    if (this.promoting() || this.savingProvider() || this.saving() || this.teamBusy()) return
    if (this.channel() === channel) return
    this.channel.set(channel)
    this.selectTeam("")
  }

  selectTeam(id: string) {
    this.teamChoice.set(id)
    this.editing.set(null)
    this.error.set(null)
    this.success.set(null)
    this.cleanupReport.set(null)
    this.cleanupSelection.set(new Set())
  }

  async assignTeam(remove = false) {
    const channel: CustomerChannel | undefined = this.customerChannel()
    const team = this.selectedTeam()
    if (!channel || !team || this.teamBusy()) return
    this.teamBusy.set(true)
    this.error.set(null)
    this.success.set(null)
    try {
      await this.api.assignExternalTeam(team.id, remove ? null : channel)
      await this.teams.refetch()
      this.editing.set(null)
      this.cleanupReport.set(null)
      this.cleanupSelection.set(new Set())
      this.success.set(remove ? "Teamzuweisung entfernt." : "Team diesem Kanal zugewiesen.")
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : "Teamzuweisung fehlgeschlagen.")
    } finally {
      this.teamBusy.set(false)
    }
  }

  readonly staleEntries = () => {
    const report = this.cleanupReport()
    if (!report) return []
    const entries = new Map<string, { pattern: string; kinds: string[] }>()
    for (const limit of report.limits) {
      if (!limit.stale) continue
      entries.set(limit.pattern, { pattern: limit.pattern, kinds: ["Modellregel"] })
    }
    for (const visibility of report.visibility) {
      if (!visibility.stale) continue
      const existing = entries.get(visibility.pattern)
      if (existing) existing.kinds.push("Sichtbarkeit")
      else entries.set(visibility.pattern, { pattern: visibility.pattern, kinds: ["Sichtbarkeit"] })
    }
    return [...entries.values()]
  }

  async syncPolicy() {
    const channel = this.customerChannel()
    const teamId = this.teamId()
    if (!channel || (this.teamChoice() && !teamId)) return
    this.savingProvider.set(true)
    this.error.set(null)
    this.success.set(null)
    try {
      await this.api.syncExternalPolicy(channel, teamId)
      this.editing.set(null)
      this.cleanupReport.set(null)
      this.cleanupSelection.set(new Set())
      const [settings] = await Promise.all([this.providerSettings.refetch(), this.modelCards.refetch()])
      if (settings.data) this.providerDraft.set(settings.data)
      this.success.set(teamId ? "Kanalvorgaben für das ausgewählte Team übernommen." : "Modellvorgaben aus Normal übernommen.")
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : "Modellvorgaben konnten nicht übernommen werden.")
    } finally {
      this.savingProvider.set(false)
    }
  }

  async syncModels() {
    this.syncingModels.set(true)
    this.error.set(null)
    this.success.set(null)
    try {
      const result = await this.api.syncModelCards(this.channel(), this.teamId())
      if (!result.synced) {
        this.error.set("Sync konnte nicht ausgeführt werden — LiteLLM ist nicht konfiguriert oder ein laufender Sync blockiert")
        return
      }
      await this.modelCards.refetch()
      this.success.set(`${result.count} Modelle von LiteLLM geladen (${result.source})`)
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : "Could not sync models from LiteLLM")
    } finally {
      this.syncingModels.set(false)
    }
  }

  async loadCleanupReport() {
    this.cleanupLoading.set(true)
    this.error.set(null)
    this.success.set(null)
    try {
      const report = await this.api.getModelLimitsReport(this.channel(), this.teamId())
      this.cleanupReport.set(report)
      this.cleanupSelection.set(new Set(this.staleEntries().map((entry) => entry.pattern)))
    } catch (error) {
      this.cleanupReport.set(null)
      this.error.set(error instanceof Error ? error.message : "Could not load model limits report")
    } finally {
      this.cleanupLoading.set(false)
    }
  }

  toggleCleanup(pattern: string, checked: boolean) {
    this.cleanupSelection.update((selection) => {
      const next = new Set(selection)
      if (checked) next.add(pattern)
      else next.delete(pattern)
      return next
    })
  }

  async runCleanup() {
    const patterns = [...this.cleanupSelection()]
    if (patterns.length === 0) return
    this.cleanupRunning.set(true)
    this.error.set(null)
    this.success.set(null)
    try {
      const result = await this.api.cleanupModelLimits(this.channel(), patterns, this.teamId())
      this.cleanupReport.set(null)
      this.cleanupSelection.set(new Set())
      await this.modelCards.refetch()
      this.success.set(`${result.removed} Modellregel(n) aus ${this.configFile()} entfernt`)
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : "Could not remove stale model rules")
    } finally {
      this.cleanupRunning.set(false)
    }
  }

  agentModel(model: string) {
    return model.startsWith("aifactory/") ? model : `aifactory/${model}`
  }

  hasAgentModel(model: string | null | undefined) {
    return this.models().some((item) => this.agentModel(item.model) === model)
  }

  setProviderModel(key: "model" | "small_model" | "title_model" | "compaction_model", value: string | null) {
    this.providerDraft.update((settings) => ({ ...settings, [key]: value }))
  }

  setCompactionAuto(value: boolean | null) {
    this.providerDraft.update((settings) => ({ ...settings, compaction_auto: value }))
  }

  setCompactionBuffer(value: string) {
    this.providerDraft.update((settings) => ({ ...settings, compaction_buffer: value.trim() || null }))
  }

  setCompactionKeepTokens(value: number | null) {
    this.providerDraft.update((settings) => ({ ...settings, compaction_keep_tokens: value }))
  }

  async saveProviderSettings() {
    this.savingProvider.set(true)
    this.error.set(null)
    this.success.set(null)
    try {
      await this.api.saveProviderSettings(this.channel(), this.providerDraft(), this.teamId())
      await this.providerSettings.refetch()
      this.success.set(`Vorgaben in ${this.configFile()} gespeichert`)
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : "Could not save global model settings")
    } finally {
      this.savingProvider.set(false)
    }
  }

  edit(model: { model: string; context?: number | null; output?: number | null; temperature?: boolean | null; reasoning?: boolean | null; reasoningVariants?: string[] | null; defaultReasoningVariant?: string | null; documentVision?: boolean; documentVisionNative?: boolean; documentOcrNativePdf?: boolean; nativeImageVision?: boolean; documentOcrModel?: string | null; documentVisionModel?: string | null; visible?: boolean | null; modalities?: { input?: string[]; output?: string[] } | null; liteLLM?: { maxInputTokens?: number | null } | null; config?: { context?: number | null; output?: number | null; temperature?: boolean | null; reasoning?: boolean | null; reasoningVariants?: string[] | null; defaultReasoningVariant?: string | null; documentVision?: boolean | null; documentVisionNative?: boolean | null; documentOcrNativePdf?: boolean | null; nativeImageVision?: boolean | null; documentOcrModel?: string | null; documentVisionModel?: string | null; modalities?: { input?: string[]; output?: string[] } | null } | null }) {
    this.editing.set(model.model)
    this.draft.set({
      context: model.config?.context ?? model.context ?? null,
      output: model.config?.output ?? model.output ?? null,
      temperature: model.config?.temperature ?? model.temperature ?? null,
      reasoning: model.config?.reasoning ?? model.reasoning ?? null,
      reasoning_variants: model.config?.reasoningVariants ?? model.reasoningVariants ?? [],
      default_reasoning_variant: model.config?.defaultReasoningVariant ?? model.defaultReasoningVariant ?? null,
      document_vision: model.config?.documentVision ?? model.documentVision ?? false,
      document_vision_native: model.config?.documentVisionNative ?? model.documentVisionNative ?? false,
      document_ocr_native_pdf: model.config?.documentOcrNativePdf ?? model.documentOcrNativePdf ?? false,
      native_image_vision: model.config?.nativeImageVision ?? model.nativeImageVision ?? false,
      document_ocr_model: model.config?.documentOcrModel ?? model.documentOcrModel ?? null,
      document_vision_model: model.config?.documentVisionModel ?? model.documentVisionModel ?? null,
      visible: model.visible ?? true,
      input_modalities: model.modalities?.input ?? model.config?.modalities?.input ?? [],
      output_modalities: model.modalities?.output ?? model.config?.modalities?.output ?? [],
    })
  }

  async syncContext(model: string) {
    this.syncingContext.set(model)
    this.error.set(null)
    this.success.set(null)
    try {
      const result = await this.api.syncModelContext(model, this.channel(), this.teamId())
      await this.modelCards.refetch()
      this.success.set(`Synced ${model} context to ${this.formatNumber(result.context)} from LiteLLM`)
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : "Could not sync context from LiteLLM")
    } finally {
      this.syncingContext.set(null)
    }
  }

  async promote(model: string) {
    const channel = this.channel()
    if (channel !== "ai-gilde" && channel !== "normal") return
    this.promoting.set(model)
    this.error.set(null)
    this.success.set(null)
    try {
      const result = await this.api.promoteModelSettings(model, channel)
      if (!result.promoted) {
        this.error.set(`Keine Regel für ${model} in ${channel === "ai-gilde" ? "Beta" : "AI Gilde"} gefunden — Promotion nicht möglich`)
        return
      }
      this.editing.set(null)
      await this.modelCards.refetch()
      this.success.set(`${model} wurde nach ${channel === "ai-gilde" ? "AI Gilde" : "Normal"} übernommen`)
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : `Could not promote ${model} to ${channel === "ai-gilde" ? "AI Gilde" : "Normal"}`)
    } finally {
      this.promoting.set(null)
    }
  }

  setNumber(key: "context" | "output", value: string) {
    this.draft.update((draft) => ({ ...draft, [key]: value === "" ? null : Number(value) }))
  }

  setText(key: "document_ocr_model" | "document_vision_model", value: string) {
    this.draft.update((draft) => ({ ...draft, [key]: value.trim() || null }))
  }

  setBoolean(key: "temperature" | "reasoning" | "document_vision" | "document_vision_native" | "document_ocr_native_pdf" | "native_image_vision" | "visible", value: boolean) {
    this.draft.update((draft) => key === "reasoning" && !value ? { ...draft, reasoning: value, reasoning_variants: [], default_reasoning_variant: null } : { ...draft, [key]: value })
  }

  hasReasoningLevel(level: string) {
    return this.draft().reasoning_variants?.includes(level) ?? false
  }

  setReasoningLevel(level: string, enabled: boolean) {
    this.draft.update((draft) => {
      const reasoning_variants = enabled ? [...new Set([...(draft.reasoning_variants ?? []), level])] : (draft.reasoning_variants ?? []).filter((item) => item !== level)
      return { ...draft, reasoning_variants, default_reasoning_variant: reasoning_variants.includes(draft.default_reasoning_variant ?? "") ? draft.default_reasoning_variant : reasoning_variants[0] ?? null }
    })
  }

  setDefaultReasoningLevel(value: string | null) {
    this.draft.update((draft) => ({ ...draft, default_reasoning_variant: value || null }))
  }

  setModalities(key: "input_modalities" | "output_modalities", value: string) {
    this.draft.update((draft) => ({ ...draft, [key]: value.split(",").map((item) => item.trim()).filter(Boolean) }))
  }

  async save(model: string) {
    this.saving.set(true)
    this.error.set(null)
    this.success.set(null)
    try {
      await this.api.saveModelSettings(model, this.channel(), this.draft(), this.teamId())
      this.editing.set(null)
      await this.modelCards.refetch()
      this.success.set(`Saved ${model} to ${this.configFile()}`)
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : "Could not save model settings")
    } finally {
      this.saving.set(false)
    }
  }

  async reset(model: string) {
    this.saving.set(true)
    this.error.set(null)
    this.success.set(null)
    try {
      await this.api.resetModelSettings(model, this.channel(), this.teamId())
      this.editing.set(null)
      await this.modelCards.refetch()
      this.success.set(`Removed the exact ${this.channel()} override for ${model}`)
    } catch (error) {
      this.error.set(error instanceof Error ? error.message : `Could not reset ${this.channelLabel()} settings`)
    } finally {
      this.saving.set(false)
    }
  }

  formatNumber(value?: number | null) {
    if (value === undefined || value === null) return "n/a"
    return new Intl.NumberFormat("de-DE").format(value)
  }

  configFile() {
    return `appsettings${this.channel() === "normal" ? "" : "." + this.channel()}.json`
  }

  channelLabel() {
    if (this.channel() === "raitec-customer") return "Raitec-Kunde"
    if (this.channel() === "external") return "Extern"
    return this.channel() === "ai-gilde" ? "AI Gilde" : this.channel() === "normal" ? "Normal" : "Beta"
  }

  formatBoolean(value?: boolean | null) {
    if (value === undefined || value === null) return "n/a"
    return value ? "yes" : "no"
  }

  formatPrice(value?: number | null) {
    if (value === undefined || value === null) return "n/a"
    return new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
  }
}
