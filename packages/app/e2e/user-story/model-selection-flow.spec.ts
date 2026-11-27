import { expect, test } from "@playwright/test"
import { project, provider, sessionHref } from "../utils/app"
import { mockOpenCodeServer } from "../utils/mock-server"
import { expectAppVisible } from "../utils/waits"
import { openSession } from "../utils/workspace"

const directory = "C:/OpenCode/NewProject"

test("creates a session in a new project and selects its model", async ({ page }) => {
  // An empty draft must remain usable when the file viewer is unavailable.
  await page.route(/(?:\/_assets\/file-(?!icon-)[^/]+\.js|\/session-ui\/src\/components\/file\.tsx)(?:\?|$)/, (route) =>
    route.abort(),
  )
  const created = project({ id: "proj_model_selection_flow", directory, name: "NewProject" })
  // The server knows no project until the user adds this one.
  const projects: unknown[] = []
  await mockOpenCodeServer(page, {
    directory,
    project: created,
    projects: () => projects,
    // The picker answers with the platform's separators; the server resolves them to its own.
    onLocationGet: (requested) => {
      if (requested.replaceAll("\\", "/") === directory && !projects.includes(created)) projects.push(created)
    },
    provider: () => ({
      all: [
        {
          id: "openai",
          name: "OpenAI",
          models: {
            "free-model": {
              id: "free-model",
              name: "Free Model",
              cost: { input: 0, output: 0 },
              limit: { context: 200_000 },
            },
          },
        },
        {
          id: "aifactory",
          name: "RRZ AI Factory",
          models: {
            "go-model-1": {
              id: "go-model-1",
              name: "Go Model 1",
              cost: { input: 1, output: 1 },
              limit: { context: 200_000 },
            },
          },
        },
        {
          id: "anthropic",
          name: "Anthropic",
          models: { "blocked-model": { id: "blocked-model", name: "Blocked Model", limit: { context: 200_000 } } },
        },
        {
          id: "github-copilot",
          name: "GitHub Copilot",
          models: { "copilot-model": { id: "copilot-model", name: "Copilot Model", limit: { context: 200_000 } } },
        },
      ],
      connected: ["openai", "aifactory", "anthropic", "github-copilot"],
      default: { providerID: "openai", modelID: "free-model" },
    }),
    integrations: [
      { id: "anthropic", name: "Anthropic", methods: [{ type: "key", label: "API key" }], connections: [] },
      { id: "openai", name: "OpenAI", methods: [{ type: "key", label: "API key" }], connections: [] },
      { id: "aifactory", name: "RRZ AI Factory", methods: [{ type: "key", label: "API key" }], connections: [] },
      {
        id: "github-copilot",
        name: "GitHub Copilot",
        methods: [{ type: "oauth", label: "GitHub Copilot" }],
        connections: [],
      },
    ],
    sessions: [],
    pageMessages: () => ({ items: [] }),
    // Listings are requested by absolute path and returned relative to the stable Location.
    fileList: (path) => (path === "C:/OpenCode" ? [{ path: "./", type: "directory", ignored: false }] : []),
  })
  await page.addInitScript(() => {
    localStorage.setItem(
      "opencode.global.dat:model",
      JSON.stringify({
        user: [
          { providerID: "openai", modelID: "free-model", visibility: "show" },
          { providerID: "aifactory", modelID: "go-model-1", visibility: "show" },
          { providerID: "anthropic", modelID: "blocked-model", visibility: "show" },
          { providerID: "github-copilot", modelID: "copilot-model", visibility: "show" },
        ],
        recent: [
          { providerID: "anthropic", modelID: "blocked-model" },
          { providerID: "aifactory", modelID: "go-model-1" },
        ],
        variant: {},
      }),
    )
  })

  await page.goto("/")
  const addProject = page.locator('[data-action="home-add-project-row"]')
  await expectAppVisible(addProject)
  await addProject.click()
  const picker = page.getByRole("dialog", { name: "Open project", exact: true })
  await expect(picker.getByRole("combobox")).toHaveValue("")

  const listing = page.waitForRequest((request) => {
    const url = new URL(request.url())

    return url.pathname === "/api/fs/list" && url.searchParams.get("path") === "C:/OpenCode"
  })

  await picker
    .getByRole("navigation", { name: "Folder path", exact: true })
    .getByRole("button", { name: "OpenCode", exact: true })
    .click()
  expect(new URL((await listing).url()).searchParams.get("location[directory]")).toBe(directory)
  const directoryItem = picker.getByRole("treeitem", { name: "NewProject", exact: true })
  await expect(directoryItem).toBeVisible()
  await directoryItem.click()
  await expect(directoryItem).toHaveAttribute("aria-selected", "true")
  const selectFolder = picker.getByRole("button", { name: "Select folder", exact: true })
  await expect(selectFolder).toBeEnabled()
  await selectFolder.click()
  await expect(picker).toBeHidden()

  await page.locator('[data-action="home-new-session"]').click()
  await expectAppVisible(page.locator('[data-component="composer"]'))

  const modelControl = page.locator('[data-action="composer-model"]')
  await expect(modelControl).toContainText("Go Model 1")
  await modelControl.click()
  const modelSearch = page.getByPlaceholder("Search models", { exact: true })
  await expect(modelSearch).toBeFocused()
  await expect(page.locator("[data-option-key]").first()).toHaveAttribute("data-option-key", "aifactory:go-model-1")
  await expect(page.getByText("Blocked Model", { exact: true })).toHaveCount(0)
  await expect(page.locator('[data-option-key="github-copilot:copilot-model"]')).toBeVisible()
  await modelSearch.press("ArrowDown")
  await modelSearch.press("Enter")
  await expect(modelControl).toContainText("Free Model")

  await modelControl.click()
  await expect(modelSearch).toBeFocused()
  await modelSearch.press("ArrowUp")
  await modelSearch.press("Enter")

  await expect(modelControl).toContainText("Go Model 1")

  await modelControl.click()
  await page.locator('[data-option-key="github-copilot:copilot-model"]').click()
  await expect(modelControl).toContainText("Copilot Model")

  await page.goto("/settings")
  const settings = page.getByTestId("settings-screen")
  await settings.getByRole("tab", { name: "Providers", exact: true }).click()
  await expect(settings.getByText("Anthropic", { exact: true })).toHaveCount(0)
  await settings.getByRole("button", { name: "Show more providers", exact: true }).click()
  const connections = page.getByRole("dialog", { name: "Connect provider", exact: true })
  await expect(connections.locator("[data-provider-id]")).toHaveCount(3)
  expect(
    await connections
      .locator("[data-provider-id]")
      .evaluateAll((items) => items.map((item) => item.getAttribute("data-provider-id"))),
  ).toEqual(["aifactory", "openai", "github-copilot"])
  await expect(connections.locator('[data-provider-id="_custom"]')).toHaveCount(0)
})

test("restores each existing session's model and variant when switching tabs", async ({ page }) => {
  const sessions = ["A", "B"].map((name) => ({
    id: `ses_model_${name}`,
    title: `Model ${name}`,
    model: { id: `model-${name}`, providerID: "openai", variant: "balanced" },
  }))

  await openSession(page, {
    name: "ModelSelection",
    sessions,
    provider: {
      all: [
        {
          ...provider(
            ...sessions.map((session) => ({
              id: session.model.id,
              name: session.title,
              variants: { balanced: {}, high: {} },
            })),
          ).all[0],
          id: "openai",
          name: "OpenAI",
        },
      ],
      connected: ["openai"],
      default: { providerID: "openai", modelID: "model-A" },
    },
  })

  const hrefA = sessionHref(sessions[0]!.id)
  const hrefB = sessionHref(sessions[1]!.id)
  const composer = page.locator('[data-component="composer"]')
  const modelControl = composer.locator('[data-action="composer-model"]')
  const variant = composer.getByRole("button", { name: "Choose model variant", exact: true })
  await expect(modelControl).toHaveText("Model A")
  await expect(variant).toHaveText("balanced")
  await variant.click()
  await page.getByRole("menuitemradio", { name: "high", exact: true }).click()
  await expect(variant).toHaveText("high")

  await page.locator(`[data-titlebar-tab-link][href="${hrefB}"]`).click()
  await expect(page).toHaveURL(hrefB)
  await expect(modelControl).toHaveText("Model B")
  await expect(variant).toHaveText("balanced")
  await variant.click()
  await page.getByRole("menuitemradio", { name: "high", exact: true }).click()
  await expect(variant).toHaveText("high")

  // A new draft starts from the current session's non-default model and chosen variant.
  await page.getByRole("button", { name: "New session", exact: true }).click()
  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(modelControl).toHaveText("Model B")
  await expect(variant).toHaveText("high")

  await page.locator(`[data-titlebar-tab-link][href="${hrefA}"]`).click()
  await expect(page).toHaveURL(hrefA)
  await expect(modelControl).toHaveText("Model A")
  await expect(variant).toHaveText("high")
})

test("keeps a variant picked in another directory's session with that session across a reload", async ({ page }) => {
  // The session view stays mounted while its tabs switch between sessions in different directories.
  const sessions = [
    { name: "Home", directory: "C:/OpenCode/ModelHome" },
    { name: "Away", directory: "C:/OpenCode/ModelAway" },
  ].map((item) => ({
    id: `ses_model_${item.name.toLowerCase()}`,
    title: `${item.name} session`,
    directory: item.directory,
    model: { id: `model-${item.name.toLowerCase()}`, providerID: "opencode", variant: "balanced" },
  }))

  await openSession(page, {
    name: "ModelHome",
    sessions,
    provider: provider(
      ...sessions.map((session) => ({
        id: session.model.id,
        name: session.title,
        variants: { balanced: {}, high: {} },
      })),
    ),
  })

  const [home, away] = sessions.map((session) => sessionHref(session.id))
  const composer = page.locator('[data-component="composer"]')
  const modelControl = composer.locator('[data-action="composer-model"]')
  const variant = composer.getByRole("button", { name: "Choose model variant", exact: true })
  await expect(modelControl).toHaveText("Home session")
  await page.locator(`[data-titlebar-tab-link][href="${away}"]`).click()
  await expect(page).toHaveURL(away!)
  await expect(modelControl).toHaveText("Away session")
  await expect(variant).toHaveText("balanced")
  await variant.click()
  await page.getByRole("menuitemradio", { name: "high", exact: true }).click()
  await expect(variant).toHaveText("high")

  await page.reload()
  await expect(modelControl).toHaveText("Away session")
  await expect(variant).toHaveText("high")

  await page.locator(`[data-titlebar-tab-link][href="${home}"]`).click()
  await expect(page).toHaveURL(home!)
  await expect(modelControl).toHaveText("Home session")
  await expect(variant).toHaveText("balanced")
})
