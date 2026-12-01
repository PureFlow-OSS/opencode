import type { AppAdapter } from "electron-updater/out/AppAdapter.js"
import { ElectronHttpExecutor } from "electron-updater/out/electronHttpExecutor.js"
import type { InstallOptions } from "electron-updater/out/BaseUpdater.js"
import { NsisUpdater } from "electron-updater"

class WindowsUpdater extends NsisUpdater {
  constructor(adapter: AppAdapter, private readonly installOnQuit?: (installer: string) => boolean) {
    super(null, adapter)
  }

  protected override doInstall(options: InstallOptions) {
    if (options.isSilent && !options.isForceRunAfter && this.installOnQuit)
      return this.installerPath ? this.installOnQuit(this.installerPath) : false
    return super.doInstall(options)
  }

  // Supplying a custom AppAdapter leaves electron-updater's httpExecutor null, so both update checks and downloads
  // need this explicit Electron-backed executor.
  httpExecutor = new ElectronHttpExecutor((authInfo, callback) => this.emit("login", authInfo, callback))
}

export function windowsUpdater(adapter: AppAdapter, installOnQuit?: (installer: string) => boolean) {
  return new WindowsUpdater(adapter, installOnQuit)
}
