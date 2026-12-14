import { COMMAND_ENV_PREFIX, LEGACY_ENV_PREFIX } from "@t3tools/shared/commandEnvAliases";

/** The `T3CODE_<NAME>` that a `LIBRAOS_NEXT_<NAME>` (any case) sets at startup; other names unchanged. */
export function legacyEnvName(name: string): string {
  return name.toUpperCase().startsWith(COMMAND_ENV_PREFIX) &&
    name.length > COMMAND_ENV_PREFIX.length
    ? `${LEGACY_ENV_PREFIX}${name.slice(COMMAND_ENV_PREFIX.length)}`
    : name;
}

/**
 * A setting (`LAN`, `HOST`) in an environment the server has not started on yet, such as
 * `service.env`: `LIBRAOS_NEXT_<NAME>` before `T3CODE_<NAME>`, with the variable that set it.
 */
export function readCommandEnv(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): { readonly variable: string; readonly value: string } | undefined {
  for (const variable of [`${COMMAND_ENV_PREFIX}${name}`, `${LEGACY_ENV_PREFIX}${name}`]) {
    const value = env[variable];
    if (value !== undefined) return { variable, value };
  }
  return undefined;
}

/**
 * Entries to write for `T3CODE_<NAME>` settings: a setting the file already spells
 * `LIBRAOS_NEXT_<NAME>` keeps that spelling, which would otherwise win over the new value.
 */
export function commandEnvEntries(
  current: Readonly<Record<string, string | undefined>>,
  entries: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  const next: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(entries)) {
    const command = key.startsWith(LEGACY_ENV_PREFIX)
      ? `${COMMAND_ENV_PREFIX}${key.slice(LEGACY_ENV_PREFIX.length)}`
      : undefined;
    if (
      command === undefined ||
      current[command] === undefined ||
      Object.hasOwn(entries, command)
    ) {
      next[key] = value;
      continue;
    }
    next[command] = value;
    next[key] = undefined;
  }
  return next;
}
