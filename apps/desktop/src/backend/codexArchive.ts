import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";

/** Read by the server's Codex installer (CodexInstallation.ts). */
const CODEX_ARCHIVE_ENV = "LIBRAOS_NEXT_CODEX_ARCHIVE";

/** The backend's environment for the Codex package this app carries; empty when it carries none. */
export const codexArchiveEnv = Effect.fn("desktop.codexArchive.env")(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;
  if (!environment.isPackaged) return {};
  const archive = environment.path.join(environment.resourcesPath, "codex", "codex-package.tar.gz");
  const carried = yield* fileSystem.exists(archive).pipe(Effect.orElseSucceed(() => false));
  return carried ? { [CODEX_ARCHIVE_ENV]: archive } : {};
});
