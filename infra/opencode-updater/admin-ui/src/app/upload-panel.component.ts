import { Component, effect, inject, signal } from "@angular/core"
import { injectMutation, injectQuery, injectQueryClient } from "@tanstack/angular-query-experimental"
import { ApiService, ReleaseChannel, ReleaseChannelStatus } from "./api.service"

@Component({
  selector: "app-upload-panel",
  standalone: true,
  template: `
    <article class="card">
      <h2>Release upload</h2>
      <p>Publish a build ZIP to the selected feed. The version is read from <code>latest.yml</code> inside the archive.</p>
      <div class="status-row">
        @for (channel of channels(); track channel.channel) {
          <section class="status-box">
            <span>{{ channelLabel(channel.channel) }}</span>
            <strong>{{ channel.version ?? channel.release?.version ?? "No release yet" }}</strong>
            <small>{{ deliveryText(channel) }}</small>
          </section>
        }
      </div>
      <form class="form" (submit)="submit($event)">
        <label>
          Release channel
          <select name="channel" [disabled]="uploading()">
            <option value="beta">Beta</option>
            <option value="external">External (customer build)</option>
            <option value="raitec-customer">Raitec-Kunde</option>
          </select>
        </label>
        <label>
          ZIP file
          <input name="archive" type="file" accept=".zip,application/zip" [disabled]="uploading()" />
        </label>
        <label>
          Notes
          <textarea name="notes" rows="4" placeholder="Describe what this build changes" [disabled]="uploading()"></textarea>
        </label>
        <button type="submit" [disabled]="uploading()">
          @if (uploading()) {
            Publishing…
          } @else {
            Publish release
          }
        </button>
      </form>
      @if (statusText()) {
        <p class="status-text" role="status">{{ statusText() }}</p>
      }
      @if (queryError()) {
        <p class="status-text error" role="alert">Release status unavailable: {{ queryError() }}</p>
      }
      @if (statusError()) {
        <p class="status-text error" role="alert">{{ statusError() }}</p>
      }
    </article>
  `,
  styleUrl: "./upload-panel.component.css",
})
export class UploadPanelComponent {
  readonly api = inject(ApiService)
  readonly queryClient = injectQueryClient()
  readonly statusQuery = injectQuery(() => ({
    queryKey: ["release-status"],
    queryFn: () => this.api.listReleaseStatus(),
  }))
  readonly uploadMutation = injectMutation(() => ({
    mutationFn: (payload: { archive: File; notes?: string; channel: "beta" | "external" | "raitec-customer" }) => this.api.uploadRelease(payload),
  }))
  readonly statusText = signal("")
  readonly statusError = signal("")
  readonly queryError = signal("")

  constructor() {
    effect(() => {
      if (this.statusQuery.isError()) {
        const error = this.statusQuery.error()
        this.queryError.set(error instanceof Error ? error.message : error ? String(error) : "Unknown error")
        return
      }
      if (this.statusQuery.isSuccess()) this.queryError.set("")
    })
  }

  channels() {
    return this.statusQuery.data()?.channels ?? []
  }

  uploading() {
    return this.uploadMutation.isPending()
  }

  channelLabel(channel: ReleaseChannel) {
    if (channel === "ai-gilde") return "AI-Gilde"
    if (channel === "beta") return "Beta"
    if (channel === "external") return "External"
    if (channel === "raitec-customer") return "Raitec-Kunde"
    return "Normal"
  }

  deliveryText(channel: ReleaseChannelStatus) {
    if (!channel.filesAvailable) return "Missing package files"
    return channel.stopped ? "Delivery stopped" : "Delivery active"
  }

  submit(event: SubmitEvent) {
    event.preventDefault()
    const form = event.currentTarget as HTMLFormElement
    const archive = form.elements.namedItem("archive") as HTMLInputElement
    const file = archive.files?.[0]
    if (!file || this.uploading()) return
    const selected = (form.elements.namedItem("channel") as HTMLSelectElement).value
    const channel = selected === "external" || selected === "raitec-customer" ? selected : "beta"
    const notes = (form.elements.namedItem("notes") as HTMLTextAreaElement).value
    this.statusText.set("Uploading…")
    this.statusError.set("")
    void this.uploadMutation
      .mutateAsync({ archive: file, notes, channel })
      .then(async (release) => {
        await this.queryClient.invalidateQueries({ queryKey: ["release-status"] })
        this.statusText.set(`Uploaded ${release.version} to ${channel} feed`)
        form.reset()
      })
      .catch((error) => {
        this.statusError.set(error instanceof Error ? error.message : String(error))
        this.statusText.set("Upload failed")
      })
  }
}
