# OpenCode Desktop

The OpenCode Desktop app, built with Electron.

## Development

```bash
bun install
bun dev
```

## Windows CLI command

Automatic CLI command registration is temporarily disabled while investigating installer aborts after extraction. New installers skip creating `bin\opencode.exe` and skip the PowerShell PATH registration/removal hooks. Existing command files and PATH entries are preserved. The bundled `resources\opencode-cli.exe` remains available to the app.

The NSIS include defaults `OPENCODE_REGISTER_CLI` to `0`; defining it as `1` before inclusion restores registration and its uninstall cleanup. When enabled, the installer creates `C:\Entwicklung\OpenCode\bin\opencode.exe` from the bundled signed CLI using a hard link with a copy fallback and registers that directory in the current user's PATH, preserving unrelated entries and their registry string type.

## Update diagnostics

Update settings show transfer percentage, received/total MiB and KiB/s, followed by verification and installer preparation. The update indicator stays visible during checks and transfers. Native differential-download and fallback messages, periodic transfer metrics and preparation phases are written to the desktop profile's logs.

Packaged builds also accept `OpenCode.exe --print-logs` (or `OPENCODE_DESKTOP_CONSOLE=1`) to mirror those logs to an attached console. The normal GUI launch keeps its existing console behavior.

MCP HTTP failure logs include the destination origin, selected `proxyOrigin`, whether `proxyCredentials` are configured, and the backend `runtime`. Proxy usernames/passwords are excluded from these annotations. These fields distinguish an endpoint authentication response from a tunnel failure through a different proxy selection.

Remote MCPs have a **Use proxy** switch under Extensions. The configuration field is `use_http_proxy`; absent or `false` connects directly, including when proxy environment variables are present. Set it to `true` to use the central proxy settings, including their global disable switch and internal gateway bypass. The choice also applies to backend OAuth discovery, token exchange and refresh. The external browser continues to use its own network settings.

On Windows, a proxy 407 during GPT OAuth or a proxy-enabled MCP request can retry through Windows PowerShell's .NET HTTP transport, using Windows network credentials or explicitly configured proxy credentials. The transport streams responses and supports cancellation; credentials and request bodies travel over stdin rather than command arguments. Direct MCPs and internal gateway traffic bypass it. A successful curl connection alone does not verify the app's live proxy authentication.

## Build

For a local corporate Windows installer, run `script/package-desktop-electron-win.ps1` from the repository root. `OPENCODE_ELECTRON_OUTPUT_DIR` selects its output directory (relative to `packages/desktop`, or an absolute path); the default is `dist`. The same resolved directory receives `changelog.md`.

`package:win` explicitly loads `electron-builder.config.ts`, and `package.json` also declares that configuration for direct electron-builder calls. The configured allowlist packages `out/`, selected resources and runtime dependencies; previous `dist-*` releases and the embedded CLI do not belong inside `app.asar`. The CLI is shipped separately as an extra resource.

`bun run build` prepares `resources/` (icons, metainfo and the bundled CLI) and builds the app into `out/`.
`bun run pack` then packages it, unsigned, into `dist/desktop/` at the repository root: a `.app` tarball on macOS,
the unpacked app on Windows, and AppImage/deb/rpm on Linux. The release workflow signs and notarizes afterwards.

```bash
bun run build && bun run pack
```

Both read the same environment as every other release package:

| Variable           | Meaning                                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------------------------- |
| `OPENCODE_CHANNEL` | `dev` (default), `beta`, or `latest`/`prod`. Picks the app identity, icons and bundled CLI.                     |
| `OPENCODE_VERSION` | Version stamped into the app and its packages.                                                                  |
| `OPENCODE_TARGET`  | `darwin-arm64`, `darwin-x64`, `windows-arm64`, `windows-x64`, `linux-x64`, `linux-arm64`. Defaults to the host. |

The CLI is placed outside `app.asar` in the application's resources directory, and packaging fails if it is missing.
`bun run build` uses `packages/cli/dist` when that holds the target's CLI. Otherwise `dev` (and `local`, unset or unrecognized)
downloads the published dev CLI, `beta` downloads the beta CLI, and `prod`/`latest` fail.

`bun dev` is separate from packaging: it uses local renderer/server mode, the dev app identity, and the CLI source by
default. `bun dev --download-server <version>` instead downloads that CLI version for local development.

## Local Windows installer

From the repository root, use PowerShell 7 with Bun, Node.js, and the .NET 10 SDK installed.
Install the workspace dependencies with `bunx --bun bun@1.4.2 install --frozen-lockfile` before the first build:

```powershell
$env:KEYVAULT_URL="https://kv-pfh-codesigning.vault.azure.net/"
$env:CERT_ALIAS="digiCert-CodeSigning"
$env:AZURE_CLIENT_ID="<client-id>"
$env:AZURE_CLIENT_SECRET="<client-secret>"
$env:AZURE_TENANT_ID="<tenant-id>"

$env:OPENCODE_CHANNEL="prod"
$env:OPENCODE_UPDATE_BASE_URL="http://localhost/opencode"
$env:OPENCODE_UPDATE_CACHE_DIR="C:/Entwicklung"
$env:OPENCODE_ELECTRON_OUTPUT_DIR="dist-v2.1.2-local-signed"

.\script\package-desktop-electron-win.ps1 -WorkingDirectory .\packages\desktop
```

Install AzureSignTool once with `dotnet tool install --global AzureSignTool` for Key Vault signing.
The script builds the local V2 CLI and desktop, then packages the Windows x64 NSIS installer without publishing.
Signing runs during packaging, before update metadata and checksums are generated. Without signing credentials,
the same command produces an unsigned local package. Incomplete signing credentials fail the build.

The output directory is relative to `packages/desktop` unless an absolute path is supplied. `OPENCODE_VERSION`
can override the package version; the output directory name does not determine it. To reuse an existing local CLI
build, set `OPENCODE_CLI_DIST` to its absolute distribution directory before running the script.

The update base URL and Windows update cache root are embedded in the desktop build. `localhost` refers to the
machine running the installed app; use the reachable corporate update server URL for other machines.
The installer targets `C:\Entwicklung\OpenCode`; keep the update cache outside that installation directory.

## Beta channel

Every push to the `beta` branch publishes OpenCode Beta (`ai.opencode.desktop.beta`) as version `0.0.0-beta-<run>` to
the `beta` update channel. Beta publishes only the desktop app; the CLI and SDK packages ship
from `dev`. Install it from `https://opencode.ai/update/api/beta/desktop/opencode/<asset>`, for example
`opencode-desktop-mac-arm64.dmg` or `opencode-desktop-win-x64.exe`. Installed builds update in place on every platform.

## Startup benchmark

`perf/startup.bench.ts` times a launch with [strobe](https://github.com/anomalyco/strobe), from process spawn to what a
person waits for, in pairs of launches of two builds with an interval per case. Every launch runs in a private home
(its own `%APPDATA%`, XDG folders, database, config and service registration, the developer's `OPENCODE_*`, `OTEL_*`
and `SENTRY_*` environment removed), so it never touches the developer's app, profile or live service.

| Case                            | Launch                                                                              | Ends on      |
| ------------------------------- | ----------------------------------------------------------------------------------- | ------------ |
| launch to Home                  | Profile kept from earlier launches; the service already runs, from the bundled CLI. | Home         |
| launch to a restored tab        | Profile kept; the first launch's onboarding draft is restored.                      | The composer |
| launch to Home, service stopped | Profile kept; the desktop spawns its service.                                       | Home         |
| first launch                    | No profile or GPU shader caches: right after an install, onboarding opens a draft.  | The composer |
| dev start to Home               | `bun dev:desktop` with Vite's caches and `out` deleted.                             | Home         |

```bash
# A returning user's launches of two packaged builds (pack each with OPENCODE_CHANNEL=beta or prod), or two installed
# channels.
strobe bench perf/startup.bench.ts --target desktop --base exe:<old>/OpenCode.exe --head exe:<new>/OpenCode.exe
strobe bench perf/startup.bench.ts --target desktop --base app:opencode --head app:opencode-beta

# The first launch after an install.
strobe bench perf/startup.bench.ts --target install --base app:opencode --head app:opencode-beta

# The dev loop's cold start, dev against this checkout.
strobe bench perf/startup.bench.ts --target dev --base origin/dev --head .
```

strobe runs on Windows, macOS and Linux. Windows measures the most; on macOS a packaged launch needs a build whose bundle
id this account has never run (`packages/app/perf/README.md` lists what each OS gives).

Besides `launch.ready`, each launch reports its milestones as `launch.<name>` in ms since spawn: the main process's own
marks from its log (`entry`, `electron`, `window`, `served`, `bundle`, `logging`, `storage`, `init`, `layers`,
`visible`, `service.starting`, `service.ready`; `src/main/lifecycle/marks.ts`), or each step of the dev command's
output. `launch.painted` and `launch.settled` are when the window's pixels first and last changed, `cpu.work` is the CPU
every process used until ready, and `launch.node.*` is Node's bootstrap timing in builds that accept `--inspect`. The
first launch of each build is discarded, because a new binary pays the antivirus scan. The packaged
returning-user cases keep the GPU shader caches their build compiled in earlier launches, as a person's machine has
them; `first launch` starts each launch without them. `--why always` adds a profiled
launch per build: the main process and the renderer, both from their first statement.

A packaged beta or prod build registers itself as the `opencode://` handler when it starts, even from the bench; the
installed app takes the registration back on its next launch. Those channels run with `HTTPS_PROXY` pointed at a
closed port (`--offline` forces it for dev) so the updater's first check fails fast instead of reaching GitHub.
