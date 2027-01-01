import { useState } from 'react'
import { Globe, Plus, UserPlus, X } from 'lucide-react'
import type { AccountProfileDto, CreateCustomAdapterInputDto, SiteAdapterDto } from '@shared/ipc'

interface NewTabModalProps {
  adapters: SiteAdapterDto[]
  profiles: AccountProfileDto[]
  busy: boolean
  error: string | null
  onCreateTab: (adapterId: string, label?: string, profileId?: string) => Promise<void>
  onCreateProfile: (label: string) => Promise<AccountProfileDto | null>
  onCreateCustomSite: (
    input: CreateCustomAdapterInputDto,
    label?: string,
    profileId?: string
  ) => Promise<void>
  onManageGroups: () => void
  onClose: () => void
}

function slugifyId(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
}

export default function NewTabModal({
  adapters,
  profiles,
  busy,
  error,
  onCreateTab,
  onCreateProfile,
  onCreateCustomSite,
  onManageGroups,
  onClose
}: NewTabModalProps) {
  const [mode, setMode] = useState<'account' | 'custom'>('account')
  const [selectedAdapterId, setSelectedAdapterId] = useState<string>(adapters[0]?.id ?? 'claude')
  const [selectedProfileId, setSelectedProfileId] = useState<string>(profiles[0]?.id ?? 'g1')
  const [addingProfile, setAddingProfile] = useState<boolean>(false)
  const [newProfileName, setNewProfileName] = useState<string>('')
  const [accountLabel, setAccountLabel] = useState<string>('')

  const [customName, setCustomName] = useState<string>('')
  const [customUrl, setCustomUrl] = useState<string>('https://')
  const [customInputSel, setCustomInputSel] = useState<string>('textarea')
  const [customSendSel, setCustomSendSel] = useState<string>("button[type='submit']")
  const [customRespSel, setCustomRespSel] = useState<string>('main')

  const handleAddProfile = async () => {
    const clean = newProfileName.trim()
    if (!clean) return
    const created = await onCreateProfile(clean)
    if (created) {
      setSelectedProfileId(created.id)
      setNewProfileName('')
      setAddingProfile(false)
    }
  }

  const handleAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!selectedAdapterId) return
    await onCreateTab(selectedAdapterId, accountLabel.trim() || undefined, selectedProfileId || undefined)
  }

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const id = slugifyId(customName) || `custom-${Date.now()}`
    await onCreateCustomSite(
      {
        id,
        name: customName.trim() || 'Custom Web AI',
        url: customUrl.trim(),
        inputSelector: customInputSel,
        sendSelector: customSendSel,
        responseSelector: customRespSel
      },
      customName.trim() || undefined,
      selectedProfileId || undefined
    )
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
      <div className="w-full max-w-md rounded-2xl border border-forge-border bg-forge-panel p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">Add Web-AI Tab</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-forge-elevated hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Mode Switch */}
        <div className="mt-3 grid grid-cols-2 gap-1.5 rounded-lg border border-forge-border bg-forge-bg p-1 text-xs">
          <button
            type="button"
            onClick={() => setMode('account')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
              mode === 'account'
                ? 'bg-forge-elevated font-medium text-indigo-200'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>New Account Tab</span>
          </button>
          <button
            type="button"
            onClick={() => setMode('custom')}
            className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 transition ${
              mode === 'custom'
                ? 'bg-forge-elevated font-medium text-indigo-200'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            <span>Custom AI Site</span>
          </button>
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-[11px] text-rose-200">
            {error}
          </div>
        )}

        {mode === 'account' ? (
          <form onSubmit={(e) => void handleAccountSubmit(e)} className="mt-4 space-y-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-400">Provider Adapter</label>
              <select
                value={selectedAdapterId}
                onChange={(e) => setSelectedAdapterId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-400/50 focus:outline-none"
              >
                {adapters.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.category})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-[11px] font-medium text-slate-400">
                  Group (shared login across its tabs)
                </label>
                <button
                  type="button"
                  onClick={onManageGroups}
                  className="text-[11px] text-indigo-300 hover:text-indigo-200"
                >
                  Rename or delete groups
                </button>
              </div>
              {addingProfile ? (
                <div className="mt-1 flex gap-1.5">
                  <input
                    type="text"
                    value={newProfileName}
                    onChange={(e) => setNewProfileName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        void handleAddProfile()
                      }
                    }}
                    placeholder={`e.g. G${profiles.length + 1}`}
                    className="min-w-0 flex-1 rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400/50 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddProfile()}
                    className="rounded-lg border border-indigo-400/35 bg-indigo-500/20 px-2.5 py-1.5 text-xs text-indigo-100 hover:bg-indigo-500/30"
                  >
                    Add
                  </button>
                  <button
                    type="button"
                    onClick={() => setAddingProfile(false)}
                    className="rounded-lg border border-forge-border bg-forge-elevated px-2.5 py-1.5 text-xs text-slate-300"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="mt-1 flex items-stretch gap-1.5">
                  <select
                    value={selectedProfileId}
                    onChange={(e) => setSelectedProfileId(e.target.value)}
                    className="min-w-0 flex-1 rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-400/50 focus:outline-none"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => setAddingProfile(true)}
                    className="flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-400/35 bg-indigo-500/20 px-3 py-1.5 text-xs font-medium text-indigo-100 hover:bg-indigo-500/30"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add Group</span>
                  </button>
                </div>
              )}
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400">
                Tab Label (optional)
              </label>
              <input
                type="text"
                value={accountLabel}
                onChange={(e) => setAccountLabel(e.target.value)}
                placeholder="e.g. Claude #2 (Personal)"
                className="mt-1 w-full rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400/50 focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-forge-border bg-forge-elevated px-3 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex items-center gap-1.5 rounded-lg bg-indigo-500/25 px-3 py-1.5 text-xs font-medium text-indigo-100 ring-1 ring-indigo-400/35 hover:bg-indigo-500/35 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{busy ? 'Opening...' : 'Open Tab'}</span>
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={(e) => void handleCustomSubmit(e)} className="mt-4 space-y-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-400">Site Name</label>
              <input
                type="text"
                required
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="e.g. DeepSeek, Kimi, Mistral"
                className="mt-1 w-full rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400/50 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-400">URL</label>
              <input
                type="url"
                required
                value={customUrl}
                onChange={(e) => setCustomUrl(e.target.value)}
                placeholder="https://chat.deepseek.com/"
                className="mt-1 w-full rounded-lg border border-forge-border bg-forge-bg px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400/50 focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-[10px] text-slate-500">Input CSS</label>
                <input
                  type="text"
                  value={customInputSel}
                  onChange={(e) => setCustomInputSel(e.target.value)}
                  className="mt-0.5 w-full rounded border border-forge-border bg-forge-bg px-2 py-1 font-mono text-[10px] text-slate-200"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500">Send CSS</label>
                <input
                  type="text"
                  value={customSendSel}
                  onChange={(e) => setCustomSendSel(e.target.value)}
                  className="mt-0.5 w-full rounded border border-forge-border bg-forge-bg px-2 py-1 font-mono text-[10px] text-slate-200"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-500">Response CSS</label>
                <input
                  type="text"
                  value={customRespSel}
                  onChange={(e) => setCustomRespSel(e.target.value)}
                  className="mt-0.5 w-full rounded border border-forge-border bg-forge-bg px-2 py-1 font-mono text-[10px] text-slate-200"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-forge-border bg-forge-elevated px-3 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="flex items-center gap-1.5 rounded-lg bg-indigo-500/25 px-3 py-1.5 text-xs font-medium text-indigo-100 ring-1 ring-indigo-400/35 hover:bg-indigo-500/35 disabled:opacity-40"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>{busy ? 'Saving...' : 'Save & Open'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  )
}
