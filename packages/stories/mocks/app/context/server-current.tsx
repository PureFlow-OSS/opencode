import { unwrap } from "solid-js/store"
import { mcpStorySDK, mcpStoryState } from "./server-sdk"
import { mcpActivity } from "@/settings/mcp/mcp.fixture"
import { createContext, Show, useContext, type ParentProps } from "solid-js"
import { ServerConnection } from "@/runtime/server/registry"
import { useGlobal, type ServerCtx } from "@/runtime/server/runtime"

// Stories render without a connected server by default: no location has synced integrations or usage limits yet.
const fallbackData = {
  session: {
    get: () => undefined,
    list: () => [],
    form: {
      reply: async () => {},
      cancel: async () => {},
    },
  },
  location: {
    default: () => ({ directory: "/tmp/story" }),
    syncInfo: async () => {},
    agent: {
      list: () => undefined,
      sync: async () => {},
      invalidate: () => {},
    },
    provider: {
      list: () => undefined,
      sync: async () => {},
      invalidate: () => {},
    },
    model: {
      list: () => undefined,
      sync: async () => {},
      invalidate: () => {},
    },
    integration: {
      list: () => undefined,
      sync: async () => {},
      invalidate: () => {},
    },
    mcp: {
      server: {
        list: () => undefined,
        sync: async () => {},
      },
    },
    usage: {
      limits: () => undefined,
      sync: async () => {},
      invalidate: () => {},
    },
  },
}

const fallbackHandoff = {
  get: () => undefined,
  held: () => false,
  forSession: () => ({ set() {}, hold() {}, settle() {}, clear() {} }),
}

type ActiveServerValue = {
  conn: ServerConnection.Any
  key: ServerConnection.Key
  isLocal: boolean
  ctx: ServerCtx
  readonly health: ReturnType<typeof useGlobal>["servers"]["health"][ServerConnection.Key]
}

const mcpData = {
  session: {
    active: () => (mcpActivity.running ? ["session-active"] : []),
    form: {
      reply: async () => {},
      cancel: async () => {},
    },
  },
  location: {
    default: () => ({ directory: "/tmp/story" }),
    syncInfo: async () => {},
    mcp: {
      server: {
        list: () => structuredClone(unwrap(mcpStoryState.runtime)),
        sync: async () => {},
        invalidate: () => {},
      },
      resource: {
        list: () => [],
        sync: async () => {},
        invalidate: () => {},
      },
    },
    skill: {
      list: () => [{ name: "Storybook skill", path: "/skills/storybook" }],
      sync: async () => {},
    },
    integration: {
      list: () => undefined,
      sync: async () => {},
    },
    usage: {
      limits: () => undefined,
      sync: async () => {},
      invalidate: () => {},
    },
  },
}

const mcpStory = { ctx: { data: mcpData, get sdk() { return mcpStorySDK }, handoff: fallbackHandoff } }

const ServerContext = createContext<ActiveServerValue>()

export function useServer() {
  const active = useContext(ServerContext)

  if (active) return active
  if (new URLSearchParams(location.search).get("id") === "settings-mcp--extensions") return mcpStory

  return { ctx: { data: fallbackData, handoff: fallbackHandoff } }
}

export function useData() {
  return useServer().ctx.data
}

export function ServerProvider(props: ParentProps<{ conn?: ServerConnection.Any }>) {
  if (!props.conn) return props.children
  const conn = props.conn

  const global = useGlobal()

  const key = ServerConnection.key(conn)

  const ctx = () => global.serverCtx(key)

  return (
    <Show when={ctx()} keyed>
      {(resolved) => (
        <ServerContext.Provider
          value={{
            conn,
            key,
            isLocal: ServerConnection.local(conn),
            ctx: resolved,
            get health() {
              return global.servers.health[key]
            },
          }}
        >
          {props.children}
        </ServerContext.Provider>
      )}
    </Show>
  )
}
