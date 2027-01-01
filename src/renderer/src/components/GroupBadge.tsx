import type { AccountProfileDto, BrowserTabDto } from '@shared/ipc'

const GROUP_COLORS = [
  'border-indigo-400/40 bg-indigo-500/15 text-indigo-300',
  'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  'border-amber-500/40 bg-amber-500/15 text-amber-300',
  'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
  'border-rose-500/40 bg-rose-500/15 text-rose-300'
]

/** Color is derived from the stable profile id, so it survives renames and deletions. */
function groupColor(profileId: string): string {
  let sum = 0
  for (const ch of profileId) sum += ch.charCodeAt(0)
  return GROUP_COLORS[sum % GROUP_COLORS.length]
}

export function GroupBadge({ profile }: { profile: AccountProfileDto | null }) {
  const label = profile?.label ?? 'G1'
  const color = groupColor(profile?.id ?? 'g1')
  return (
    <span
      className={`inline-block max-w-[96px] shrink-0 truncate rounded border px-1 py-0.5 font-mono text-[9px] font-semibold ${color}`}
      title={`Group: ${label}`}
    >
      {label}
    </span>
  )
}

export interface TabGroup {
  profile: AccountProfileDto | null
  tabs: BrowserTabDto[]
}

/** Buckets tabs by profile in profile order; any unmatched tabs attach to the primary group (Group 1). */
export function groupTabs(tabs: BrowserTabDto[], profiles: AccountProfileDto[]): TabGroup[] {
  const primaryId = profiles[0]?.id
  return profiles.map((profile) => ({
    profile,
    tabs: tabs.filter(
      (t) => t.profileId === profile.id || (profile.id === primaryId && !profiles.some((p) => p.id === t.profileId))
    )
  }))
}
