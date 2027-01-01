import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  buildLegacyTabPartition,
  buildProfileGhostDirName,
  buildProfilePartition,
  createDefaultProfiles,
  isPartitionSharedByOtherTab,
  normalizeProfilesList,
  renameProfileInList,
  resolveGhostProfileKey,
  resolveTabPartition,
  sanitizeAccountProfileId
} from '../src/core/account-profiles'

describe('account-profiles shared session mapping', () => {
  it('sanitizes profile IDs and builds shared Electron partitions and Ghost Chrome dirs', () => {
    assert.equal(sanitizeAccountProfileId('G1'), 'g1')
    assert.equal(sanitizeAccountProfileId('Work / Account #2'), 'work-account-2')
    assert.equal(sanitizeAccountProfileId('   '), 'g1')

    assert.equal(buildProfilePartition('G1'), 'persist:elixir-profile-g1')
    assert.equal(buildProfilePartition('G2 (Alt)'), 'persist:elixir-profile-g2-alt')
    assert.equal(buildProfileGhostDirName('G1'), 'profile-g1')
    assert.equal(buildLegacyTabPartition('claude-1'), 'persist:elixir-claude-1')
  })

  it('maps multiple services bound to the same profile to one shared Electron partition and Ghost dir', () => {
    const profiles = [
      ...createDefaultProfiles('2026-12-31T00:00:00.000Z'),
      {
        id: 'g2',
        label: 'G2',
        partition: buildProfilePartition('g2'),
        createdAt: '2026-12-31T00:00:00.000Z'
      }
    ]

    const aiStudioPartition = resolveTabPartition({ id: 'ai-studio-1', profileId: 'g1' }, profiles)
    const claudePartition = resolveTabPartition({ id: 'claude-1', profileId: 'g1' }, profiles)
    const chatgptPartition = resolveTabPartition({ id: 'chatgpt-1', profileId: 'g1' }, profiles)
    const g2Partition = resolveTabPartition({ id: 'ai-studio-2', profileId: 'g2' }, profiles)

    assert.equal(aiStudioPartition, 'persist:elixir-profile-g1')
    assert.equal(claudePartition, aiStudioPartition)
    assert.equal(chatgptPartition, aiStudioPartition)
    assert.equal(g2Partition, 'persist:elixir-profile-g2')

    assert.equal(resolveGhostProfileKey({ accountId: 'ai-studio-1', profileId: 'g1' }), 'profile-g1')
    assert.equal(
      resolveGhostProfileKey({ accountId: 'groq-playground-1', profileId: 'g1' }),
      'profile-g1'
    )
    assert.equal(resolveGhostProfileKey({ accountId: 'ai-studio-2', profileId: 'g2' }), 'profile-g2')
  })

  it('preserves legacy per-tab partitions and Ghost dirs when profileId is absent', () => {
    const profiles = createDefaultProfiles('2026-12-31T00:00:00.000Z')

    assert.equal(
      resolveTabPartition({ id: 'claude-1', partition: 'persist:elixir-claude-1' }, profiles),
      'persist:elixir-claude-1'
    )
    assert.equal(resolveTabPartition({ id: 'custom-9' }, profiles), 'persist:elixir-custom-9')
    assert.equal(resolveGhostProfileKey({ accountId: 'ai-studio-1' }), 'ai-studio-1')
  })

  it('normalizes and deduplicates persisted profiles.json entries safely', () => {
    const normalized = normalizeProfilesList([
      { id: 'G1', label: 'G1' },
      { id: 'g1', label: 'Duplicate G1' },
      { id: 'G2 Work', label: 'G2 Work', partition: 'persist:elixir-profile-g2-work' },
      null,
      { label: 'Missing ID' }
    ])

    assert.equal(normalized.length, 2)
    assert.equal(normalized[0]?.id, 'g1')
    assert.equal(normalized[0]?.partition, 'persist:elixir-profile-g1')
    assert.equal(normalized[1]?.id, 'g2-work')
    assert.equal(normalized[1]?.partition, 'persist:elixir-profile-g2-work')
  })

  it('renames a profile without touching its id or partition', () => {
    const profiles = createDefaultProfiles('2026-12-31T00:00:00.000Z')
    const renamed = renameProfileInList(profiles, 'g1', '  G1 (Work)  ')

    assert.equal(renamed[0]?.label, 'G1 (Work)')
    assert.equal(renamed[0]?.id, 'g1')
    assert.equal(renamed[0]?.partition, 'persist:elixir-profile-g1')
    assert.equal(profiles[0]?.label, 'G1')
    assert.throws(() => renameProfileInList(profiles, 'g1', '   '))
    assert.throws(() => renameProfileInList(profiles, 'missing', 'X'))
  })

  it('renames a profile without touching its id or partition', () => {
    const profiles = createDefaultProfiles('2026-12-31T00:00:00.000Z')
    const renamed = renameProfileInList(profiles, 'g1', '  G1 (Work)  ')

    assert.equal(renamed[0]?.label, 'G1 (Work)')
    assert.equal(renamed[0]?.id, 'g1')
    assert.equal(renamed[0]?.partition, 'persist:elixir-profile-g1')
    assert.equal(profiles[0]?.label, 'G1')
    assert.throws(() => renameProfileInList(profiles, 'g1', '   '))
    assert.throws(() => renameProfileInList(profiles, 'missing', 'X'))
  })

  it('renames a profile without touching its id or partition', () => {
    const profiles = createDefaultProfiles('2026-12-31T00:00:00.000Z')
    const renamed = renameProfileInList(profiles, 'g1', '  G1 (Work)  ')

    assert.equal(renamed[0]?.label, 'G1 (Work)')
    assert.equal(renamed[0]?.id, 'g1')
    assert.equal(renamed[0]?.partition, 'persist:elixir-profile-g1')
    assert.equal(profiles[0]?.label, 'G1')
    assert.throws(() => renameProfileInList(profiles, 'g1', '   '))
    assert.throws(() => renameProfileInList(profiles, 'missing', 'X'))
  })

  it('detects whether a partition is shared with another open tab', () => {
    const tabs = [
      { id: 'ai-studio-1', partition: 'persist:elixir-profile-g1' },
      { id: 'claude-1', partition: 'persist:elixir-profile-g1' },
      { id: 'qwen-1', partition: 'persist:elixir-profile-g2' }
    ]
    assert.equal(isPartitionSharedByOtherTab('persist:elixir-profile-g1', 'ai-studio-1', tabs), true)
    assert.equal(isPartitionSharedByOtherTab('persist:elixir-profile-g2', 'qwen-1', tabs), false)
  })

  it('preserves group-level cdpAuthEstablishedAt when normalizing profiles', () => {
    const ts = '2027-01-01T10:00:00.000Z'
    const normalized = normalizeProfilesList([
      { id: 'g2', label: 'G2', partition: 'persist:elixir-profile-g2', createdAt: ts, cdpAuthEstablishedAt: ts },
      { id: 'g3', label: 'G3', partition: 'persist:elixir-profile-g3', createdAt: ts }
    ])
    assert.equal(normalized[0]?.cdpAuthEstablishedAt, ts)
    assert.equal(normalized[1]?.cdpAuthEstablishedAt, undefined)
  })
})
