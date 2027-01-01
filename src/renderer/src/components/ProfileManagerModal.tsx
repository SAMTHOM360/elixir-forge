import { useState } from 'react'
import { Check, Moon, Pencil, Plus, Trash2, X } from 'lucide-react'
import type { AccountProfileDto, BrowserTabDto, UpdateTabInputDto } from '@shared/ipc'
import { GroupBadge, groupTabs } from './GroupBadge'

interface ProfileManagerModalProps {
  tabs: BrowserTabDto[]
  profiles: AccountProfileDto[]
  focusTabId: string | null
  error: string | null
  onCreateProfile: (label: string) => Promise<AccountProfileDto | null>
  onRenameProfile: (profileId: string, label: string) => Promise<boolean>
  onDeleteProfile: (profileId: string) => Promise<void>
  onUpdateTab: (input: UpdateTabInputDto) => Promise<boolean>
  onHibernateTab: (tabId: string) => void
  onCloseTab: (tabId: string) => void
  onClose: () => void
}

const inputClass =
  'min-w-0 rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-forge-text focus:border-forge-accent/60 focus:outline-none'
const buttonClass =
  'flex shrink-0 items-center gap-1 rounded-lg border border-forge-border bg-forge-elevated px-2.5 py-1.5 text-xs text-forge-text hover:border-forge-accent/50 disabled:opacity-40'

function GroupHeader({
  profile,
  count,
  canDelete,
  onRename,
  onDelete
}: {
  profile: AccountProfileDto | null
  count: number
  canDelete: boolean
  onRename: (profileId: string, label: string) => Promise<boolean>
  onDelete: (profileId: string) => Promise<void>
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const countLabel = `${count} tab${count === 1 ? '' : 's'}`

  const save = async () => {
    if (!profile || draft === null) return
    if (await onRename(profile.id, draft)) setDraft(null)
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        {profile && draft !== null ? (
          <form
            className="flex min-w-0 flex-1 gap-1.5"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <input
              autoFocus
              value={draft}
              maxLength={40}
              onChange={(e) => setDraft(e.target.value)}
              className={`${inputClass} flex-1`}
              aria-label="Group name"
            />
            <button type="submit" className={buttonClass}>
              <Check className="h-3.5 w-3.5" />
              <span>Save</span>
            </button>
            <button type="button" onClick={() => setDraft(null)} className={buttonClass}>
              Cancel
            </button>
          </form>
        ) : (
          <>
            <div className="flex min-w-0 items-center gap-2">
              <GroupBadge profile={profile} />
              <span className="text-[11px] text-forge-muted">{countLabel}</span>
            </div>
            {profile && (
              <div className="flex gap-1.5">
                <button type="button" onClick={() => setDraft(profile.label)} className={buttonClass}>
                  <Pencil className="h-3 w-3" />
                  <span>Rename</span>
                </button>
                <button
                  type="button"
                  disabled={!canDelete}
                  onClick={() => setConfirming(true)}
                  className={buttonClass}
                  title={canDelete ? 'Delete group' : 'The last group cannot be deleted'}
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Delete</span>
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {profile && confirming && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 p-2 text-[11px] text-rose-300">
          <span>
            Delete {profile.label}? Its {countLabel}, saved cookies, and Chrome profile data will be
            permanently deleted.
          </span>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => void onDelete(profile.id)} className={buttonClass}>
              Delete group
            </button>
            <button type="button" onClick={() => setConfirming(false)} className={buttonClass}>
              Keep
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

function TabRow({
  tab,
  profiles,
  focused,
  onUpdate,
  onHibernate,
  onClose
}: {
  tab: BrowserTabDto
  profiles: AccountProfileDto[]
  focused: boolean
  onUpdate: (input: UpdateTabInputDto) => Promise<boolean>
  onHibernate: (tabId: string) => void
  onClose: (tabId: string) => void
}) {
  const currentProfileId = profiles.some((p) => p.id === tab.profileId)
    ? (tab.profileId ?? profiles[0]?.id ?? 'g1')
    : (profiles[0]?.id ?? 'g1')
  const [label, setLabel] = useState(tab.label)
  const [profileId, setProfileId] = useState(currentProfileId)
  const moved = profileId !== currentProfileId
  const dirty = moved || label.trim() !== tab.label

  return (
    <form
      className={`space-y-1 rounded-lg p-1 ${focused ? 'ring-1 ring-forge-accent/60' : ''}`}
      onSubmit={(e) => {
        e.preventDefault()
        if (!dirty || !label.trim()) return
        void onUpdate({ tabId: tab.id, label, profileId: moved ? profileId : undefined })
      }}
    >
      <div className="flex items-center gap-1.5">
        <input
          autoFocus={focused}
          value={label}
          maxLength={60}
          onChange={(e) => setLabel(e.target.value)}
          className={`${inputClass} flex-1`}
          aria-label="Tab label"
        />
        <select
          value={profileId}
          onChange={(e) => setProfileId(e.target.value)}
          className={`${inputClass} w-32`}
          aria-label="Tab group"
        >
          {profiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <button type="submit" disabled={!dirty || !label.trim()} className={buttonClass}>
          Save
        </button>
        <button
          type="button"
          disabled={tab.status === 'hibernated'}
          onClick={() => onHibernate(tab.id)}
          className={buttonClass}
          title="Sleep tab"
        >
          <Moon className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={() => onClose(tab.id)} className={buttonClass} title="Close tab">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
      {moved && (
        <p className="px-1 text-[10px] text-amber-300">
          Moving switches this tab to that group's login and puts it to sleep.
        </p>
      )}
    </form>
  )
}

export default function ProfileManagerModal({
  tabs,
  profiles,
  focusTabId,
  error,
  onCreateProfile,
  onRenameProfile,
  onDeleteProfile,
  onUpdateTab,
  onHibernateTab,
  onCloseTab,
  onClose
}: ProfileManagerModalProps) {
  const [newName, setNewName] = useState('')

  const addGroup = async () => {
    if (!newName.trim()) return
    if (await onCreateProfile(newName.trim())) setNewName('')
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="flex max-h-full w-full max-w-2xl flex-col rounded-2xl border border-forge-border bg-forge-panel p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-forge-text">Groups &amp; Tabs</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-forge-muted hover:bg-forge-elevated hover:text-forge-text"
            title="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          className="mt-3 flex gap-1.5"
          onSubmit={(e) => {
            e.preventDefault()
            void addGroup()
          }}
        >
          <input
            value={newName}
            maxLength={40}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={`New group name, e.g. G${profiles.length + 1}`}
            className={`${inputClass} flex-1`}
          />
          <button type="submit" disabled={!newName.trim()} className={buttonClass}>
            <Plus className="h-3.5 w-3.5" />
            <span>Add Group</span>
          </button>
        </form>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-300">
            {error}
          </div>
        )}

        <div className="mt-3 min-h-0 space-y-3 overflow-y-auto">
          {groupTabs(tabs, profiles).map((group) => (
            <section
              key={group.profile?.id ?? 'legacy'}
              className="space-y-2 rounded-xl border border-forge-border p-3"
            >
              <GroupHeader
                profile={group.profile}
                count={group.tabs.length}
                canDelete={profiles.length > 1}
                onRename={onRenameProfile}
                onDelete={onDeleteProfile}
              />
              {group.tabs.map((tab) => (
                <TabRow
                  key={`${tab.id}:${tab.label}:${tab.profileId ?? ''}`}
                  tab={tab}
                  profiles={profiles}
                  focused={tab.id === focusTabId}
                  onUpdate={onUpdateTab}
                  onHibernate={onHibernateTab}
                  onClose={onCloseTab}
                />
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
