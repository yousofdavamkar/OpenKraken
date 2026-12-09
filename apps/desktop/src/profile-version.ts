/** Returns the declared integer version when a profile file was written by a newer schema. */
export function detectUnsupportedFutureVersion(
  parsed: unknown,
  maxSupportedVersion: number,
  field: 'version' | 'schemaVersion' = 'version',
): number | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const candidate = (parsed as Record<string, unknown>)[field];
  if (
    typeof candidate === 'number' &&
    Number.isInteger(candidate) &&
    candidate > maxSupportedVersion
  )
    return candidate;
  return null;
}
