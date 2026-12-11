# OpenCode Updater Server

Hardcoded route base: `opencode`

## Client version observations

The **Client-Versionen** admin tab shows the last reported version, channel, published channel
version and check time for users across Normal, Beta and AI-Gilde. Search by user, version or
channel. Only users whose AI Factory key was resolved by LiteLLM during a version check appear.
The view refreshes every 30 seconds and can also be refreshed manually.

The **Testers** tab shows the last client version reported by each tester, the last check time,
and whether it matches the published version of their Beta or AI-Gilde channel. Paused delivery
is shown separately. Without a report, the version is unknown; a download is never recorded as
a successful installation. The view refreshes every 30 seconds and has a manual refresh button.

Existing Electron clients already send `X-OpenCode-Version` and the AI Factory key to
`/opencode/version`; no client update is required. The backend resolves users through the
existing LiteLLM lookup, including for Normal delivery when tester rules are disabled. Group-based
testers appear under additional observations in the Testers tab.

`UpdaterClientVersions` in the existing persistent `/app/data/feedback.db` stores one latest
observation per resolved user: name, version, channel and UTC timestamp. No API key, IP address
or device identifier is stored. With multiple PCs/keys for the same name, the last received
observation wins; this is not a per-device inventory or a complete version history. The table
is created automatically without changing existing records. Reporting failures do not fail update checks.

`GET /opencode/admin/client-versions` and `GET /opencode/admin/testers/versions` are protected by the same Keycloak admin policy as the other
admin endpoints. Deploy both backend and admin UI to enable the feature; observations start
with checks received after deployment.

## Keycloak login for administration

The admin UI and **every** `/opencode/admin` endpoint require a Keycloak login. By default the exact
claim **`group`** must contain **`opencodeAdmin`**. A string or an array of group names is accepted.
Roles, a `groups` claim, different capitalization, and `/opencodeAdmin` do not grant access with
those defaults. Claim name and exact required group can explicitly be configured as shown below.
Public update feeds, AI Factory key-based rollout selection, provider configuration, changelog,
and public MCP/plugin catalogs continue to work without a browser login.

Configure this confidential OpenID Connect client in Keycloak:

| Setting | Value |
| --- | --- |
| Realm | `RSH` |
| Authority | `https://idp.rrz.co.at/realms/RSH` |
| Client ID | `opencode-admin` |
| Client authentication | On; store its secret only on the server |
| Standard authorization code flow | On |
| PKCE | `S256` |
| Valid redirect URI | `https://opencode-web.ai.local.programmierfabrik.at/opencode/auth/signin-oidc` |
| Valid post-logout redirect URI | `https://opencode-web.ai.local.programmierfabrik.at/opencode/auth/signout-callback-oidc` |
| Group Membership mapper | Token claim name `group`; Full group path **Off**; Add to ID token **On** |

Assign the group mapper to the client/dedicated default scope and add permitted administrators
to `opencodeAdmin`. The authorization decision uses the validated ID token, not a frontend flag.
Access/refresh tokens are not exposed to the SPA. Group changes take effect at the next login;
the session expires no later than the ID token and the configured session limit (default 30 minutes).

Backend environment settings (or the equivalent `AdminAuthentication` section in appsettings):

```text
AdminAuthentication__Authority=https://idp.rrz.co.at/realms/RSH
AdminAuthentication__ClientId=opencode-admin
AdminAuthentication__ClientSecret=<server-side secret>
AdminAuthentication__PublicOrigin=https://opencode-web.ai.local.programmierfabrik.at
AdminAuthentication__GroupClaim=group
AdminAuthentication__RequiredGroup=opencodeAdmin
```

`PublicOrigin` must match the externally visible **admin UI** origin, without a path, query or
credentials. It controls callback URLs behind Caddy/nginx without trusting arbitrary forwarded
headers. Use the UI's same-origin `/opencode/` proxy for authentication and API requests.
The existing public updater hostname need not change.

`docker-compose.keycloak.yml` can be added to an existing Compose deployment. Set the private
`OPENCODE_ADMIN_CLIENT_SECRET` and, if different, `OPENCODE_ADMIN_PUBLIC_ORIGIN` using the template
`keycloak.env.example`. Rebuild/publish **both** backend and admin UI images before deployment.
The overlay preserves the base Compose's Caddy labels and mounted data.

All connection and authorization defaults in that overlay can optionally be overridden by the
deployment's shell environment, `.env`, or `--env-file`:

| Compose variable | Default |
| --- | --- |
| `OPENCODE_ADMIN_AUTHORITY` | `https://idp.rrz.co.at/realms/RSH` (complete realm URL) |
| `OPENCODE_ADMIN_CLIENT_ID` | `opencode-admin` |
| `OPENCODE_ADMIN_CLIENT_SECRET` | Required; no default |
| `OPENCODE_ADMIN_PUBLIC_ORIGIN` | `https://opencode-web.ai.local.programmierfabrik.at` |
| `OPENCODE_ADMIN_GROUP_CLAIM` | `group` |
| `OPENCODE_ADMIN_REQUIRED_GROUP` | `opencodeAdmin` |
| `OPENCODE_ADMIN_SESSION_MINUTES` | `30` (server clamps to 1–480 minutes, bounded by ID token expiry) |

If the existing IdP mapper instead emits full group paths in `groups`, keep that mapping and set:

```dotenv
OPENCODE_ADMIN_GROUP_CLAIM=groups
OPENCODE_ADMIN_REQUIRED_GROUP=/opencodeAdmin
```

The mapper must still include the claim in the **ID token**. The check remains exact: a nested path
such as `/other/opencodeAdmin`, a value without the configured leading slash, and a different claim
name do not grant access. These overrides are configured in the local private env file for the
currently tested RSH mapping; deployment to another server needs the same explicit overrides.

Omitted or empty optional variables use these defaults. These are runtime settings: recreate the
backend with `docker compose ... up -d` after changes; an image rebuild is not needed. Alternatively,
set the corresponding `AdminAuthentication__...` names directly in a custom Compose `environment`
section. The local test overlay intentionally fixes the browser origin to `https://localhost` (port 443).

Copy `keycloak.env.example` to a private file **outside the repository** and set
`OPENCODE_ADMIN_CLIENT_SECRET` to **Clients → opencode-admin → Credentials → Client secret**.
No manually generated bearer token is needed. Keep client authentication and the standard flow
enabled. Start the server deployment with that file (the same environment file is needed on later
Compose recreates):

```sh
docker compose --env-file /private/opencode-keycloak.env \
  -f docker-compose.yml -f docker-compose.keycloak.yml up -d
```

### Local Docker test against the real IdP

Add these additional exact addresses to the **same** Keycloak client; retain its production entries:

- Valid redirect URI: `https://localhost/opencode/auth/signin-oidc`
- Valid post-logout redirect URI: `https://localhost/opencode/auth/signout-callback-oidc`

On the Windows development PC, prepare the local certificate and nginx configuration outside the
repository, using the existing .NET localhost development certificate:

```powershell
$env:OPENCODE_ADMIN_TLS_DIR = ./scripts/prepare-local-keycloak-https.ps1
```

The helper does not modify the certificate trust store. If this machine has no trusted development
certificate yet, trust the localhost development certificate using `dotnet dev-certs https --trust`
before opening the local UI. Keep the exported private key outside the repo and mount it read-only.
Set `OPENCODE_ADMIN_TLS_DIR` to the helper's output directory in the shell or private env file on
subsequent Compose recreates. If the base nginx configuration changes, rerun the helper.

With Compose 2.24.4 or newer (`!override` support), add the local overlay last:

```sh
docker compose --env-file /private/opencode-keycloak.env \
  -f docker-compose.yml -f docker-compose.keycloak.yml \
  -f docker-compose.keycloak-local.yml up -d --build
```

Open `https://localhost` using that exact hostname. Port 443 must be available on the host. The old
`http://localhost:8081` and `https://localhost:8443` addresses redirect to this canonical HTTPS origin,
preserving the request path and query. The local overlay binds both containers to `127.0.0.1`, uses Production mode,
Secure cookies and HTTPS callbacks, and authenticates against the real HTTPS IdP. HTTP loopback
authentication is disabled. **Do not use this local overlay on the server.** The server uses the
public HTTPS admin origin and the production overlay only. An `Invalid parameter: redirect_uri` error
means the selected browser origin's callback is not allowed by the Keycloak client.
Do not leave relative entries such as `/*` with an empty Root URL in the client's allowed redirect
list. Use the complete callback addresses above. A Web origin, if configured, is just
`https://localhost`, without a path wildcard.

Missing or invalid configuration **closes** administration (HTTP 503); it never enables anonymous
admin access and does not prevent public client endpoints from starting. Sessions use HttpOnly
cookies, HTTPS and same-origin CSRF tokens for writes, uploads and logout. The SPA redirects expired
sessions to login; it does not automatically replay failed writes. Session protection keys persist
in `/app/data/admin-auth-keys` inside the existing data volume; preserve that directory on restarts.

Isolated automated HTTP tests explicitly use environment `Testing` and `AllowHttpLoopback: true` with loopback
issuer and UI addresses. HTTP is never enabled by that switch in `Production`. Tests use an isolated
OIDC provider with real RSA-signed tokens and PKCE; there is no authentication bypass for test mode.

Browser support routes: `/opencode/auth/login`, `/session`, `/check`, `/logout` (POST + CSRF),
`/forbidden`, `/error`, plus the OIDC callbacks above. Unauthenticated admin API requests return 401,
insufficient privilege returns 403, and missing/invalid CSRF tokens return 400.

## Plugin Store

Manage optional plugins in the admin UI's **Plugin Store** tab. Entries contain a unique name, an npm package (optionally pinned to a version or dist-tag), a description and a visibility switch. The store is shared across rollout channels, like the MCP Store.

- Public catalog: `GET /opencode/plugin-store.json` (visible entries only).
- Administration: `GET /opencode/admin/plugin-store`, `PUT /opencode/admin/plugin-store/{name}`, `DELETE /opencode/admin/plugin-store/{name}`.
- Entries persist in `UpdaterPluginStore` inside `/app/data/feedback.db`, using the existing data volume. No Compose change is required.
- OpenCode reads the catalog through its configured updater, with the existing proxy and AI Factory authentication support, and displays it under **Extensions → Plugins**.
- Installation is voluntary and changes the user's global configuration. Version changes retain options and activation order. Removing or hiding a catalog entry does not uninstall existing packages; users can still remove their global installations.
- Plugin changes reload through the existing configuration watcher. The UI asks before applying changes while agent actions are running. Project and managed declarations remain separate from global installation.
- Local removals remain available when the catalog server cannot be reached. Registry package names and versions/dist-tags are supported; local paths and download URLs are rejected.

## Endpoints

Managed MCP definitions and MCP Store entries expose `use_http_proxy`, defaulting to `false`. Both admin forms offer a **Use proxy** checkbox. The public provider configuration and store catalog preserve the value; OpenCode adopts it when installing a store entry. Remote transport and backend OAuth requests stay direct unless explicitly enabled. Existing clients that do not support this field keep their previous routing behavior.

Installer and blockmap responses support single HTTP byte ranges (`206`), unsatisfiable ranges (`416`), and conditional `If-Range` requests. Electron clients must use `useMultipleRangeRequest: false` for this ASP.NET file transport; multipart ranges are not supported. Older clients may still fall back to a complete download. The implementation uses ASP.NET's file results rather than copying the entire file for every request.

- `GET /opencode/version`
- `GET /opencode/url`
- `GET /opencode/config`
- `GET /opencode/modelcards.json`
- `GET /opencode/latest.json`
- `GET /opencode/changelog.md`
- `GET /opencode/provider-config.json`
- `GET /opencode/feed/{asset}`

If client sends `X-OpenCode-AiFactory-Api-Key`, updater can evaluate beta rollout rules from `appsettings.beta.json`.

## Use

1. Edit `appsettings.json`
2. Optionally edit `appsettings.beta.json` for key-based beta rollout
3. Upload a release ZIP through the admin console to publish Beta
4. Use Releases to promote Beta → AI Gilde → Normal manually
5. `Updater.Version` / `appsettings.beta.json -> Updater.Version` are fallback when no matching local `latest.yml` exists
6. Restart container

## Provider config

### Three configuration stages

Model Status offers **Beta → AI Gilde → Normal**. Each stage has its own model
limits, visibility, reasoning levels, and document/OCR/vision policy. The active
AI Factory key selects the stage through the configured tester users/groups;
Beta takes precedence when a key matches both tester lists.

Use **Von Beta übernehmen** on an AI Gilde model, or **Von AI Gilde übernehmen**
on a Normal model, to copy that model's effective settings and visibility once.
The source stage remains unchanged. Later source edits do not propagate until
the button is used again. Matching wildcard rules are materialized for the
selected model, so other models and global model defaults are unaffected.

The API is `POST /opencode/admin/model-settings/promote?model=<id>&channel=ai-gilde|normal`.
Beta has no predecessor. Missing or invalid promotion targets return HTTP 400.

Normal and Beta continue to use `appsettings.json` and `appsettings.beta.json`.
AI Gilde uses a supplied `appsettings.ai-gilde.json` when present; otherwise its
settings are saved in `data/appsettings.ai-gilde.json`, inside the existing Docker
data volume. No new bind mount is required. Existing personal configuration files
are not rewritten by this source change.

### Document and reasoning policy

An AI Factory model's `model_limits` rule controls the document pipeline:

```json
{
  "pattern": "glm5.3",
  "reasoning": true,
  "reasoning_variants": ["low", "medium", "high"],
  "default_reasoning_variant": "medium",
  "document_vision": true,
  "document_vision_native": false,
  "native_image_vision": false,
  "document_ocr_native_pdf": true,
  "document_ocr_model": "GLM-OCR",
  "document_vision_model": "Qwen3-VL-8B"
}
```

`document_vision_native` allows the selected conversation model to receive PDFs
directly. Otherwise PDFs are indexed locally for document search and page-level
recall. `native_image_vision` controls direct image input. The configured OCR and
vision workers handle scanned pages and visual questions; `document_ocr_native_pdf`
allows the OCR worker to receive PDFs directly instead of rendered page images.
Workers can stay hidden in the chat model selector.

Word and Excel are read locally through AnyDoc, with no hosted Firecrawl OCR.
Creating and editing documents remains the responsibility of connected MCP tools.

To verify configuration promotion without touching Docker or personal data:

```powershell
dotnet build --no-restore
bun test ./tests/model-config.test.ts
```

The HTTP regression test launches a temporary server with disposable configuration,
SQLite data, and a local fake LiteLLM endpoint, then stops only that test process.

The updater can also serve provider-side rollout config for the desktop app.

Set `ProviderConfig.model` to provision the default model. Local or project config can still override it with `model`.
Set `ProviderConfig.small_model` to provision the default small model.
Set `ProviderConfig.aifactory.model_visibility` to override default visibility for AI Factory models in the client.

Requests may include `X-OpenCode-AiFactory-Api-Key`. When `UpdaterBeta.Enabled` is `true`, server calls LiteLLM `key/info`, collects common group fields like `groups`, `group`, `team_id`, `team_alias`, `team`, and `tags`, plus user-like fields such as `username`, `display_name`, `key_alias`, and `key_name`, and serves `appsettings.beta.json` when any configured `UpdaterBeta.Groups` or `UpdaterBeta.Users` value matches.

`/opencode/url` and `/opencode/config` return a feed URL with a short-lived hashed `beta` token for matched beta users so downstream feed requests stay on beta config without exposing raw API keys.

Local feed layout (inside the existing Docker data volume):

- normal: `data/feed/normal/`
- AI Gilde: `data/feed/ai-gilde/`
- beta: `data/feed/beta/`

Each stage contains its own `latest.yml`, installer, optional `latest.json`, and
`changelog.md`. Startup migrates the legacy `feed/`, `feed/beta/`, and
`feed/ai-gilde/` directories only when the corresponding durable stage does not
already exist. Existing durable stages are never overwritten by migration.

### Existing Electron clients (1.14.37/1.14.38)

The corporate Windows builds named `opencode-electron-win-x64.exe` already use
Electron, from `packages/desktop-electron` in the dev branch. They consume
`/config` (or `/version` and `/url`), followed by `feed/latest.yml` and its
referenced installer. The newer `opencode-desktop-win-x64.exe` filename is
resolved from that manifest and does not require an alias or Tauri migration.
Keep the existing app identity, Windows signing publisher and corporate install
directory when building the new installer.

Upload the new signed EXE, its `.blockmap`, `latest.yml` and `changelog.md` as
usual, then promote Beta → AI Gilde → Normal for the intended users. The old
Electron client's AI Factory key selects the rollout stage, and the feed token
keeps subsequent downloads in that stage. `sha512` checks installer integrity;
it is not the Authenticode signature. These Electron clients need neither a
Tauri key nor `latest.json`. The separately maintained Tauri package under the
old `packages/desktop` path uses a different update protocol.

The later 1.18.29 Electron updater in `feat/merge-upstream-dev-v18` has an
inverted version gate: its comparison returns positive for a newer server
version, but its `>= 0` branch reports no update. That build can therefore report
`up-to-date` for 2.1.2 before contacting the installer feed. This is a client-side
bug; those installations need a manual installer upgrade once. The current v2
client accepts a positive comparison, with regression coverage for
1.18.29 → 2.1.2. Do not falsify the feed version to bypass the old client check.

Release mutations are serialized. Uploads and promotions validate a staged copy
before publishing; a failed database update restores the previous target feed.
Promotion retains the source stage's files. Missing package files are reported
explicitly, with the database version still visible in the admin console.

The Releases page offers manual promotion without feedback approval gates, plus
Stop and Resume for each stage. `POST /opencode/admin/releases/{channel}/stop`
and `/clear` persist delivery state. A stopped stage returns successful no-update
responses: `/version` and `/config` report the installed version from the
`X-OpenCode-Version` header or OpenCode User-Agent, falling back to `0.0.0` for
older clients without version information. `/url` stays valid; `/config` also
sets `deliveryStopped: true`. Tauri's `/latest.json` returns HTTP 204. Electron
manifests return the client's own version and an empty file list when known,
preventing a downgrade offer even with `allowDowngrade`; otherwise they return
HTTP 204. Paused responses have `Cache-Control: no-store` and
`X-OpenCode-Delivery-Stopped: true`. Actual release assets stay blocked with
HTTP 503; model configuration and MCP services remain available. Missing files
otherwise return HTTP 404.

Feedback is deprecated: `/opencode/feedback` and `/opencode/admin/feedback`
return `Deprecation: true`. Historical GET requests remain available; new writes
return HTTP 410. Existing feedback records are retained, and feedback navigation
and positive approval requirements are removed from the admin UI.

Run `dotnet build --no-restore` followed by `bun test ./tests/releases.test.ts`
from this directory to check migration, promotion rollback, stage delivery stops,
restart persistence, and feedback deprecation using disposable local data.

`GET /opencode/changelog.md` returns markdown changelog from matching feed directory using same stable/beta resolution as update files.

## Beta rollout

The updater only switches a request to beta when all of these are true:

1. `UpdaterBeta.Enabled` is `true`
2. `UpdaterBeta.Groups` or `UpdaterBeta.Users` contains at least one match rule
3. `UpdaterBeta.LiteLLM.BaseUrl` is configured
4. Request contains the configured header, usually `X-OpenCode-AiFactory-Api-Key`
5. `GET {LiteLLM.BaseUrl}{KeyInfoPath}` returns `2xx`
6. At least one configured group or user matches a value found in LiteLLM `key/info`

Important behavior:

- `appsettings.json` stays the stable config
- `appsettings.beta.json` is only used for requests that match beta rollout
- each stage serves its own `Updater.ProviderConfig`; model rules are not inherited from another stage
- copy tested model settings explicitly using the per-model promotion buttons
- if `data/feed/beta/latest.yml` exists, beta users get that version first
- if `data/feed/beta/latest.yml` does not exist, beta users fall back to `appsettings.beta.json -> Updater.Version`
- if `UpdaterBeta.LiteLLM.ApiKey` is set, updater calls LiteLLM with that management key in `x-litellm-api-key` and passes the user key as `?key=<user-key>`
- if `UpdaterBeta.LiteLLM.ApiKey` is empty, updater uses the user key itself in `x-litellm-api-key`
- URLs in JSON must be quoted strings

### Matching logic

The updater walks the LiteLLM `key/info` JSON recursively and collects string values from these field names:

- `group`
- `groups`
- `team_id`
- `team_alias`
- `team`
- `tags`

It also collects user-like string values from:

- `user`
- `users`
- `username`
- `user_name`
- `display_name`
- `key_alias`
- `key_name`

Matching is case-insensitive.

- `UpdaterBeta.Groups` should contain the exact group or tag names that LiteLLM returns for the API key
- `UpdaterBeta.Users` should contain the exact user names you want to allow
- for `key_alias`, updater also accepts the part before `" - "`, so `Klaus Scheiböck` matches `Klaus Scheiböck - DEV`

### Minimal working setup

Stable config in `appsettings.json`:

```json
{
  "Updater": {
    "Version": "1.14.31",
    "PublicBaseUrl": "http://opencode.pfcicd.local.programmierfabrik.at",
    "Motd": {
      "text": "RRZ AI Factory",
      "enabled": true
    }
  }
}
```

Beta config in `appsettings.beta.json`:

```json
{
  "Updater": {
    "Version": "1.14.38",
    "PublicBaseUrl": "http://opencode.pfcicd.local.programmierfabrik.at",
    "Motd": {
      "text": "RRZ AI Factory",
      "enabled": true
    }
  },
  "UpdaterBeta": {
    "Enabled": true,
    "HeaderName": "X-OpenCode-AiFactory-Api-Key",
    "Groups": [],
    "Users": ["Klaus Scheiböck"],
    "LiteLLM": {
      "BaseUrl": "http://10.53.7.23",
      "KeyInfoPath": "/key/info",
      "ApiKey": "sk-management-key"
    }
  }
}
```

With that setup:

- users without the header stay on stable
- users with a non-matching key stay on stable
- users with a matching key switch to beta and receive version `1.14.38` unless `data/feed/beta/latest.yml` overrides it

This setup is useful when normal user keys are not allowed to call LiteLLM management routes directly. In that case the updater uses `LiteLLM.ApiKey` for `/key/info` and checks the end-user key passed in the updater header via `?key=<user-key>`.

Example `appsettings.beta.json`:

```json
{
  "Updater": {
    "Version": "1.14.99",
    "ProviderConfig": {
      "model": "aifactory/Qwen3.6-35B-A3B-FP8",
      "aifactory": {
        "model_visibility": [
          {
            "pattern": "all-team-models",
            "visible": true
          }
        ]
      }
    }
  },
  "UpdaterBeta": {
    "Enabled": true,
    "HeaderName": "X-OpenCode-AiFactory-Api-Key",
    "Groups": ["desktop-beta", "early-access"],
    "Users": ["Klaus Scheiböck"],
    "LiteLLM": {
      "BaseUrl": "https://litellm.example.com",
      "KeyInfoPath": "/key/info",
      "ApiKey": "sk-management-key"
    }
  }
}
```

Only AI Factory key is forwarded by client-side rollout fetches. Other provider keys are ignored.

### Troubleshooting

If beta does not activate, check these first:

1. `PublicBaseUrl` and `LiteLLM.BaseUrl` are valid JSON strings with quotes
2. client really sends the header named in `UpdaterBeta.HeaderName`
3. LiteLLM `key/info` is reachable from the updater container
4. LiteLLM `key/info` returns one of your expected values in `group`, `groups`, `team_id`, `team_alias`, `team`, `tags`, `username`, `display_name`, `key_alias`, or `key_name`
5. `UpdaterBeta.Groups` or `UpdaterBeta.Users` contains that value exactly, apart from letter case
6. `appsettings.beta.json` is mounted into the container and the service was restarted after the change

Helpful checks:

```powershell
curl http://localhost:8080/opencode/version
curl -H "X-OpenCode-AiFactory-Api-Key: <key>" http://localhost:8080/opencode/version
curl -H "Authorization: Bearer <key>" http://opencode.pfcicd.local.programmierfabrik.at/key/info
curl -H "Authorization: Bearer <admin-key>" "http://10.53.7.23/key/info?key=<user-key>"
```

Expected result:

- first call returns stable version
- second call returns beta version only when the key matches `UpdaterBeta.Groups` or `UpdaterBeta.Users`

## Full sample config

This is a complete example with:

- RRZ AI Factory model rollout rules
- managed MCP servers
- PAT auth metadata for a managed DevOps MCP

```json
{
  "Updater": {
    "Version": "1.14.33",
    "PublicBaseUrl": "http://10.53.7.23",
    "Motd": {
      "text": "RRZ AI Factory",
      "enabled": true
    },
    "ProviderConfig": {
      "model": "aifactory/Qwen3.6-35B-A3B-FP8",
      "aifactory": {
        "model_visibility": [
          {
            "pattern": "all-team-models",
            "visible": true
          }
        ],
        "model_limits": [
          {
            "pattern": "qwen*",
            "context": 200000,
            "output": 32000,
            "temperature": true,
            "reasoning": false,
            "modalities": {
              "input": ["text", "image", "pdf"],
              "output": ["text"]
            }
          },
          {
            "pattern": "*",
            "context": 60000,
            "output": 32000,
            "temperature": true
          }
        ]
      },
      "mcp": {
        "rrz-docs": {
          "type": "remote",
          "url": "http://10.53.7.23/mcp/docs",
          "enabled": true
        },
        "rrz-devops": {
          "type": "remote",
          "url": "http://10.53.7.23/mcp/devops",
          "enabled": true,
          "auth": {
            "type": "pat",
            "label": "DevOps PAT",
            "description": "Enter your personal access token for the RRZ DevOps MCP.",
            "placeholder": "Personal access token",
            "header": "Authorization",
            "prefix": "Bearer "
          }
        }
      }
    }
  },
  "Logging": {
    "LogLevel": {
      "Default": "Information",
      "Microsoft.AspNetCore": "Warning"
    }
  },
  "AllowedHosts": "*"
}
```

## Desktop config

`/opencode/config` returns the update version, feed URL, and the desktop boot MOTD:

```json
{
  "version": "1.14.33",
  "url": "http://10.53.7.23/opencode/feed",
  "motd": {
    "text": "RRZ AI Factory",
    "enabled": true
  }
}
```

If `Updater.Motd` is not configured, the server defaults to `RRZ AI Factory`. Set `Updater.Motd.enabled` to `false` to hide it.

## Model cards

`/opencode/modelcards.json` returns a consolidated model-card payload for the currently active rollout.

The **Model Status** page edits context, output, temperature, reasoning levels, modalities, and document policy in the selected stage. Saving creates an exact model rule; resetting removes that rule so the selected stage's wildcard rule or client defaults apply. Use the promotion button to adopt settings from the predecessor stage.

The response includes:

- `version`
- `isBeta`
- `generatedAt`
- `modelCount`
- `models`
- `providerConfig`

Each entry in `models` is derived from `Updater.ProviderConfig.aifactory.model_limits` and contains:

- `model`
- `pattern`
- `context`
- `output`
- `temperature`
- `reasoning`
- `modalities`
- `price`
- `source`

`price` is currently `null` and is reserved for later LiteLLM-enriched pricing data, so the endpoint contract can stay stable when pricing sync is added.

## Model rollout example

Example `appsettings.json`:

```json
{
  "Updater": {
    "ProviderConfig": {
      "aifactory": {
        "model_visibility": [
          {
            "pattern": "all-proxy-models",
            "visible": true
          }
        ],
        "model_limits": [
          {
            "pattern": "qwen*",
            "context": 200000,
            "output": 32000,
            "temperature": true,
            "reasoning": false
          },
          {
            "pattern": "*",
            "context": 60000,
            "output": 32000,
            "temperature": true
          }
        ]
      }
    }
  }
}
```

Rules are ordered. First match wins. `*` acts as fallback.

Client default hides AI Factory models matching `*embedding*`, `all-proxy-models`, and `all-team-models`. `model_visibility` can override that per pattern. Last matching visibility rule wins.

Supported per-rule overrides:

- `context`
- `output`
- `temperature`
- `reasoning`
- `modalities.input`
- `modalities.output`

## Model visibility example

Example `appsettings.json`:

```json
{
  "Updater": {
    "ProviderConfig": {
      "aifactory": {
        "model_visibility": [
          {
            "pattern": "*embedding*",
            "visible": false
          },
          {
            "pattern": "all-proxy-models",
            "visible": false
          },
          {
            "pattern": "all-team-models",
            "visible": false
          },
          {
            "pattern": "all-team-models",
            "visible": true
          }
        ]
      }
    }
  }
}
```

Useful for hiding embedding or aggregate models by default, while selectively re-enabling individual patterns from server config.

You can also push managed MCP servers:

```json
{
  "Updater": {
    "ProviderConfig": {
      "mcp": {
        "rrz-docs": {
          "type": "remote",
          "url": "http://10.53.7.23/mcp/docs",
          "enabled": true
        },
        "rrz-devops": {
          "type": "remote",
          "url": "http://10.53.7.23/mcp/devops",
          "enabled": true,
          "auth": {
            "type": "pat",
            "label": "DevOps PAT",
            "description": "Enter your personal access token for the RRZ DevOps MCP.",
            "placeholder": "Personal access token",
            "header": "Authorization",
            "prefix": "Bearer "
          }
        }
      }
    }
  }
}
```

These MCP entries are runtime-managed by the updater feed. Local user config can still define its own MCP servers and will override pushed ones with the same name.

For local development or alternate deployments, the desktop and server code derive the provider config feed from `OPENCODE_UPDATE_BASE_URL`. When packaging the Electron desktop app, set this env before the `../opencode` server build runs so the bundled sidecar picks it up.

Supported managed MCP auth metadata:

- `auth.type = "pat"`
- `auth.label`
- `auth.description`
- `auth.placeholder`
- `auth.header`
- `auth.prefix`

## Env var example

If you want to override a small part without replacing the full JSON file:

```powershell
$env:Updater__Version = "1.14.29"
$env:Updater__Motd__text = "RRZ AI Factory"
$env:Updater__Motd__enabled = "true"
$env:Updater__ProviderConfig__aifactory__model_visibility__0__pattern = "all-team-models"
$env:Updater__ProviderConfig__aifactory__model_visibility__0__visible = "true"
$env:Updater__ProviderConfig__aifactory__model_limits__0__pattern = "qwen*"
$env:Updater__ProviderConfig__aifactory__model_limits__0__context = "200000"
$env:Updater__ProviderConfig__aifactory__model_limits__1__pattern = "*"
$env:Updater__ProviderConfig__aifactory__model_limits__1__context = "60000"
$env:Updater__ProviderConfig__mcp__rrz-devops__type = "remote"
$env:Updater__ProviderConfig__mcp__rrz-devops__url = "http://10.53.7.23/mcp/devops"
$env:Updater__ProviderConfig__mcp__rrz-devops__auth__type = "pat"
$env:Updater__ProviderConfig__mcp__rrz-devops__auth__label = "DevOps PAT"
$env:Updater__ProviderConfig__mcp__rrz-devops__auth__header = "Authorization"
$env:Updater__ProviderConfig__mcp__rrz-devops__auth__prefix = "Bearer "
```

Container image CI publishes to:

`ghcr.io/<owner>/opencode-updater`

Optional env overrides:

- `Updater__Version`
- `Updater__Motd__text`
- `Updater__Motd__enabled`
- `Updater__PublicBaseUrl`
- `Updater__ProviderConfig__aifactory__model_limits__0__pattern`
- `Updater__ProviderConfig__aifactory__model_limits__0__context`

## Optional agent and compaction defaults

Under **Model Status → Globale Modellvorgaben → Hilfsagenten und Kontextverdichtung**, each channel independently configures the title model, compaction model, automatic compaction, free context buffer and retained tokens. Models are selected from the AI Factory catalog and saved as `aifactory/<model-id>`, including model IDs that contain another slash. Empty fields remove the central override. Explicit `false` and `0` remain meaningful values.

The existing authenticated `GET`/`PUT /opencode/admin/provider-settings?channel=beta|ai-gilde|normal` accepts `title_model`, `compaction_model`, `compaction_auto`, `compaction_buffer` and `compaction_keep_tokens` alongside `model` and `small_model`. PUT replaces these optional defaults; omitted/null helper fields clear them. Other settings in the channel file, including model policy and additional agent properties, are preserved. Model-policy promotion does not implicitly promote channel-wide defaults.

The generated `provider-config.json` uses OpenCode's native shape:

```json
{
  "agents": {
    "title": { "model": "aifactory/glm-5.3-flash" },
    "compaction": { "model": "aifactory/glm-5.3-flash" }
  },
  "compaction": {
    "auto": true,
    "buffer": "30%",
    "keep": { "tokens": 15000 }
  }
}
```

Token buffers are JSON integers; percentages are strings from `1%` up to but excluding `100%`, including decimals such as `12.5%`. Local configuration still takes precedence over the central document. The settings do not alter the chat's selected model.

**Client compatibility:** Our updated 2.2.5 client advertises `X-OpenCode-Config-Capabilities: agent-compaction-defaults-v1` while fetching central configuration. Only these requests receive `agents` and `compaction`; older clients and ordinary curl/browser requests receive the previous provider document. This avoids invalidating older clients' strict schemas. The AI Factory key still selects Beta/AI Gilde/Normal as before, and responses are private/non-cacheable. Both the updated updater and a newly built supporting client are required; changing a release version alone does not enable the feature.

## Local fake feed

Build Electron package first, then:

```powershell
bun ./scripts/sync-local-feed.ts 1.14.29
docker build -t opencode-updater-local .
docker run -d --name opencode-updater-test -p 8080:8080 `
  -e Updater__Version=1.14.29 `
  -e Updater__PublicBaseUrl=http://127.0.0.1:8080 `
  opencode-updater-local
```

If file exists in matching feed directory, server serves local file directly.

If `data/feed/normal/latest.yml` exists and contains a `version:` line, stable `/opencode/version` uses that value first.

If `data/feed/beta/latest.yml` exists and contains a `version:` line, matched beta users use that value first.

`Updater.Version` is fallback for stable when no local stable `latest.yml` can be read. `appsettings.beta.json -> Updater.Version` is fallback for beta when no local beta `latest.yml` can be read.

`/opencode/url` returns:

`http://10.53.7.23/opencode/feed`

That feed serves Electron updater metadata and assets from local feed files only.

## External customer stage

- Keep the Admin UI and the existing internal update hostname on the internal network. Use the `updater-external` images for the backend and Admin UI, then add `docker-compose.external.yml` to the server's Compose stack. Its Caddy label uses the external `caddy` network from the server deployment. Set public DNS and allow Caddy to obtain a valid certificate for `opencode.aifactory.at`. The external virtual host only serves client endpoints and preserves the public Host header to the updater.
- Set `OPENCODE_EXTERNAL_LITELLM_TEAM_ID` to the customer's LiteLLM team ID if the public LiteLLM instance serves other customers. If left empty, any valid virtual key on that LiteLLM instance can receive the external release. Customer keys must be able to call `GET /key/info` for themselves and `GET /v1/models`. The optional `OPENCODE_EXTERNAL_LITELLM_CATALOG_KEY` is a server secret used solely to populate the external model catalog in the Admin UI.
- Under **Model Status → Extern**, use **Vorgaben aus Normal übernehmen** to copy model, small model, title and compaction defaults, model limits and visibility. Review model IDs against the customer's LiteLLM catalog. Manage customer MCP connections under **MCP → Extern**. Their proxy option is off. The two internal stores are absent from the customer build.
- Build the initial Windows installer from `customer-port` with `pwsh -File script/package-desktop-electron-win.ps1 -External` and the normal signing environment. Set `OPENCODE_EXTERNAL_WINDOWS_PUBLISHER` to the signing certificate subject CN so the client can verify the publisher on future updates. The build uses a fresh customer CLI and defaults to `packages/desktop/dist-external`. Distribute the initial installer through your customer delivery channel. Later, publish the generated ZIP under **ZIP Upload → External (customer build)**. The upload is the release action. Internal ZIPs cannot be uploaded to External, and internal promotions never publish a customer release. Use **Releases → External** to pause or resume delivery.
- The customer installer defaults to Program Files and allows choosing a different directory. It uses standard NSIS updates and a separate application identity. The customer build uses `https://opencode.aifactory.at/opencode` and `https://proxy.aifactory.at/v1`. Internal clients default to `https://proxy-int.aifactory.at/v1` and fall back to the internal IP when discovery fails at the transport layer.

## Raitec customer stage

- Deploy the backend and Admin UI images from `raitec-customer` with the same `docker-compose.external.yml` overlay. Set `OPENCODE_RAITEC_LITELLM_TEAM_ID` to the Raitec customer's team ID on the public LiteLLM. This channel stays closed until a team ID is configured. Use a distinct team ID for the existing external customer.
- This edition keeps the corporate Windows installer, update helper, executable paths under `C:\Entwicklung` and enterprise proxy support. It uses `https://proxy.aifactory.at/v1` for AI Factory and `https://opencode.aifactory.at/opencode/raitec-customer` for updates. Internal MCP and plugin catalogs are unavailable on the public host. Customer-specific MCPs can be configured under **MCP → Raitec-Kunde**.
- Build with `pwsh -File script/package-desktop-electron-win.ps1 -RaitecCustomer` and the existing corporate signing settings. The default output is `packages/desktop/dist-raitec-customer`. Publish its ZIP under **ZIP Upload → Raitec-Kunde**. Use **Releases → Raitec-Kunde** to pause or resume delivery and **Model Status → Raitec-Kunde** to copy model policy from Normal. Because this edition keeps the corporate Windows application ID and install path, its installer updates an existing corporate installation in place.
