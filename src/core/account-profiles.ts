import { sanitizeProfileId } from './ghost-cdp'

export interface AccountProfileRecord {
  id: string
  label: string
  partition: string
  createdAt: string
  /** ISO timestamp recorded once a group completes a trusted official Chrome (CDP) login. */
  cdpAuthEstablishedAt?: string
}

export const DEFAULT_PROFILE_ID = 'g1'
export const DEFAULT_PROFILE_LABEL = 'G1'
export const PROFILE_PARTITION_PREFIX = 'persist:elixir-profile-'
export const LEGACY_PARTITION_PREFIX = 'persist:elixir-'

/** Sanitizes a profile name or id into a safe cross-OS profile identifier. */
export function sanitizeAccountProfileId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return cleaned || DEFAULT_PROFILE_ID
}

/** Builds the shared Electron session partition name for an account profile. */
export function buildProfilePartition(profileId: string): string {
  return `${PROFILE_PARTITION_PREFIX}${sanitizeAccountProfileId(profileId)}`
}

/** Builds the shared Ghost Chrome user-data-dir folder name for an account profile. */
export function buildProfileGhostDirName(profileId: string): string {
  return `profile-${sanitizeAccountProfileId(profileId)}`
}

/** Builds a legacy per-tab Electron session partition name. */
export function buildLegacyTabPartition(tabId: string): string {
  return `${LEGACY_PARTITION_PREFIX}${tabId}`
}

/** Creates the default starter profile list when no profiles.json exists yet. */
export function createDefaultProfiles(nowIso = new Date().toISOString()): AccountProfileRecord[] {
  return [
    {
      id: DEFAULT_PROFILE_ID,
      label: DEFAULT_PROFILE_LABEL,
      partition: buildProfilePartition(DEFAULT_PROFILE_ID),
      createdAt: nowIso
    }
  ]
}

/** Returns a new list with one profile relabelled. `id` and `partition` never change, so logins survive. */
export function renameProfileInList(
  profiles: AccountProfileRecord[],
  profileId: string,
  label: string
): AccountProfileRecord[] {
  const clean = label.trim().slice(0, 40)
  if (!clean) throw new Error('Group name cannot be empty.')
  if (!profiles.some((p) => p.id === profileId)) {
    throw new Error(`Account profile not found: "${profileId}"`)
  }
  const lower = clean.toLowerCase()
  if (profiles.some((p) => p.id !== profileId && p.label.toLowerCase() === lower)) {
    throw new Error(`A group named "${clean}" already exists.`)
  }
  return profiles.map((p) => (p.id === profileId ? { ...p, label: clean } : p))
}

/** Safely validates and deduplicates a persisted profiles.json payload. */
export function normalizeProfilesList(raw: unknown): AccountProfileRecord[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const result: AccountProfileRecord[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const obj = item as Partial<AccountProfileRecord>
    const rawId = typeof obj.id === 'string' ? obj.id : ''
    if (!rawId.trim()) continue
    const id = sanitizeAccountProfileId(rawId)
    if (seen.has(id)) continue
    seen.add(id)
    const label =
      typeof obj.label === 'string' && obj.label.trim().length > 0
        ? obj.label.trim().slice(0, 40)
        : id.toUpperCase()
    const partition =
      typeof obj.partition === 'string' && obj.partition.startsWith(PROFILE_PARTITION_PREFIX)
        ? obj.partition
        : buildProfilePartition(id)
    const createdAt =
      typeof obj.createdAt === 'string' && obj.createdAt.trim().length > 0
        ? obj.createdAt
        : new Date().toISOString()
    const cdpAuthEstablishedAt =
      typeof obj.cdpAuthEstablishedAt === 'string' && obj.cdpAuthEstablishedAt.trim().length > 0
        ? obj.cdpAuthEstablishedAt
        : undefined
    result.push({
      id,
      label,
      partition,
      createdAt,
      ...(cdpAuthEstablishedAt ? { cdpAuthEstablishedAt } : {})
    })
  }
  return result
}

/**
 * Resolves the effective Electron session partition for a tab record.
 * - If tab.profileId matches an existing profile, uses that profile's shared partition.
 * - Else preserves any existing tab.partition (backwards compatibility for legacy logins).
 * - Else falls back to legacy per-tab partition.
 */
export function resolveTabPartition(
  tab: { id: string; profileId?: string; partition?: string },
  profiles: AccountProfileRecord[]
): string {
  if (tab.profileId) {
    const match = profiles.find((p) => p.id === tab.profileId)
    if (match) return match.partition
  }
  if (tab.partition && tab.partition.trim().length > 0) {
    return tab.partition
  }
  return buildLegacyTabPartition(tab.id)
}

/**
 * Resolves the Ghost Chrome profile directory key.
 * Tabs bound to a shared account profile share ONE Chrome user-data-dir.
 * Legacy tabs without a profileId keep their isolated per-tab directory.
 */
export function resolveGhostProfileKey(input: { accountId: string; profileId?: string }): string {
  if (input.profileId && input.profileId.trim().length > 0) {
    return buildProfileGhostDirName(input.profileId)
  }
  return sanitizeProfileId(input.accountId)
}

/** Returns true if any other tab besides excludeTabId uses the same Electron partition. */
export function isPartitionSharedByOtherTab(
  partition: string,
  excludeTabId: string,
  tabs: Array<{ id: string; partition: string }>
): boolean {
  return tabs.some((t) => t.id !== excludeTabId && t.partition === partition)
}
