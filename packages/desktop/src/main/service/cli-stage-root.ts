import path from "node:path"
import { HttpProxy } from "@opencode/util/http-proxy"

export function cliStageRoot(userData: string) {
  // Corporate Windows policy permits executables only below C:\Entwicklung. Keep channels separate.
  return process.platform === "win32" && !HttpProxy.externalBuild
    ? path.join("C:\\Entwicklung", path.basename(userData), "cli")
    : path.join(userData, "cli")
}
