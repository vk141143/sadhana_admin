export function defaultSupabaseKey(
  name: 'SUPABASE_PUBLISHABLE_KEYS' | 'SUPABASE_SECRET_KEYS',
): string {
  const raw = Deno.env.get(name);
  if (!raw) throw new Error(`${name} is unavailable.`);
  let keys: unknown;
  try {
    keys = JSON.parse(raw);
  } catch {
    throw new Error(`${name} is invalid.`);
  }
  if (typeof keys !== 'object' || keys === null || Array.isArray(keys)) {
    throw new Error(`${name} is invalid.`);
  }
  const key = (keys as Record<string, unknown>).default;
  if (typeof key !== 'string' || !key) throw new Error(`${name} has no default key.`);
  return key;
}
