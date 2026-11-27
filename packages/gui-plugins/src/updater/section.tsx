import { Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type definition from "./index"
import type en from "./i18n/en"
import type { UpdaterState } from "@opencode/plugin/gui/updater"
import { progressDescription, progressLabel } from "./progress"

/** The one update action the row offers: its label, a description replacing the row's own, and whether it runs now. */
export type UpdatesAction = {
  readonly label: keyof typeof en
  readonly description?: keyof typeof en
  readonly run?: string
}

export default function UpdatesSection(props: {
  action: () => UpdatesAction
  run: () => void
  state?: () => UpdaterState | undefined
  /** Web only: drop the saved copy of the app and load the server's build. */
  reset?: () => void
}) {
  const ctx = usePlugin<typeof definition>()
  const ui = ctx.ui
  const releaseNotes = ctx.stores.releaseNotes
  const downloading = () => {
    const state = props.state?.()
    return state?.status === "downloading" ? state : undefined
  }

  return (
    <ui.SettingsSection title={ctx.t("section.title")}>
      <ui.SettingsRow
        id="settings-release-notes"
        title={ctx.t("releaseNotes.title")}
        description={ctx.t("releaseNotes.description")}
      >
        <ui.Switch
          label={ctx.t("releaseNotes.title")}
          hideLabel
          checked={releaseNotes.value.enabled}
          onChange={(checked) =>
            releaseNotes.update((draft) => {
              draft.enabled = checked
            })
          }
        />
      </ui.SettingsRow>

      <ui.SettingsRow
        id="settings-check-updates"
        title={ctx.t("check.title")}
        description={progressDescription(ctx, props.state?.()) ?? ctx.t(props.action().description ?? "check.description")}
      >
        <ui.Button disabled={!props.action().run} onClick={() => props.run()}>
          {downloading() ? progressLabel(ctx, downloading()) : ctx.t(props.action().label)}
        </ui.Button>
      </ui.SettingsRow>
      <Show when={downloading()}>
        {(state) => <progress max={100} value={state().progress?.percent} aria-label={ctx.t("action.downloading")} />}
      </Show>

      <Show when={props.reset}>
        {(reset) => (
          <ui.SettingsRow
            id="settings-reload-from-server"
            title={ctx.t("web.reset.title")}
            description={ctx.t("web.reset.description")}
          >
            <ui.Button onClick={() => reset()()}>{ctx.t("web.reset.action")}</ui.Button>
          </ui.SettingsRow>
        )}
      </Show>
    </ui.SettingsSection>
  )
}
