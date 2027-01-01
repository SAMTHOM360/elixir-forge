import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  cdpCookiesToElectronDetails,
  chooseBestCdpTarget,
  cookieMatchesHosts,
  detectAuthRedirectUrl,
  extractCookieHostFilter,
  GhostStateRegistry,
  hasAuthenticatedCookies,
  isGoogleEcosystemUrl,
  isGoogleSignInUrl,
  isLoginCompleteOnTarget,
  isPlaygroundAdapter,
  isSessionExpiryWarningDue,
  mapSameSiteToCdp,
  mapSameSiteToElectron,
  sanitizeHeadlessUserAgent,
  sanitizeProfileId,
  serializeElectronCookiesForCdp,
  SESSION_EXPIRY_WARN_MS
} from '../src/core/ghost-cdp'

describe('ghost-cdp helpers', () => {
  it('classifies playground adapters and sanitizes profile directory ids', () => {
    assert.equal(isPlaygroundAdapter('ai-studio'), true)
    assert.equal(isPlaygroundAdapter('groq-playground'), true)
    assert.equal(isPlaygroundAdapter('HF_Playground'), true)
    assert.equal(isPlaygroundAdapter('claude'), false)
    assert.equal(isPlaygroundAdapter('chatgpt'), false)

    assert.equal(sanitizeProfileId('AI Studio #1 / Prod'), 'ai-studio-1-prod')
    assert.equal(sanitizeProfileId('..///..'), 'default')
    assert.equal(sanitizeProfileId('ai-studio-2_ab'), 'ai-studio-2_ab')
  })

  it('computes Google ecosystem cookie hosts for AI Studio and matches domains accurately', () => {
    const hosts = extractCookieHostFilter('https://aistudio.google.com/prompts/new_chat')
    assert.equal(hosts.includes('google.com'), true)
    assert.equal(hosts.includes('aistudio.google.com'), true)
    assert.equal(hosts.includes('googleapis.com'), true)

    assert.equal(cookieMatchesHosts('.google.com', hosts), true)
    assert.equal(cookieMatchesHosts('accounts.google.com', hosts), true)
    assert.equal(cookieMatchesHosts('evilgoogle.com', hosts), false)
    assert.equal(cookieMatchesHosts('.github.com', hosts), false)
    assert.equal(cookieMatchesHosts(undefined, hosts), false)

    const other = extractCookieHostFilter('https://console.groq.com/playground')
    assert.equal(cookieMatchesHosts('.groq.com', other), true)
    assert.equal(cookieMatchesHosts('.google.com', other), false)
  })

  it('maps Electron sameSite values to CDP Network.CookieSameSite', () => {
    assert.equal(mapSameSiteToCdp('strict'), 'Strict')
    assert.equal(mapSameSiteToCdp('lax'), 'Lax')
    assert.equal(mapSameSiteToCdp('no_restriction'), 'None')
    assert.equal(mapSameSiteToCdp('none'), 'None')
    assert.equal(mapSameSiteToCdp('unspecified'), undefined)
    assert.equal(mapSameSiteToCdp(undefined), undefined)
  })

  it('serializes, filters, deduplicates, and normalizes __Host- / __Secure- cookies for CDP', () => {
    const nowSec = 1_750_000_000
    const serialized = serializeElectronCookiesForCdp(
      [
        // Valid Google auth cookie (duplicate older + newer)
        {
          name: 'SID',
          value: 'old',
          domain: '.google.com',
          path: '/',
          secure: true,
          httpOnly: false,
          expirationDate: nowSec + 100
        },
        {
          name: 'SID',
          value: 'fresh',
          domain: '.google.com',
          path: '/',
          secure: true,
          httpOnly: false,
          expirationDate: nowSec + 5000
        },
        // __Host- cookie must use url with no domain and enforce secure + path=/
        {
          name: '__Host-GAPS',
          value: 'gap-token',
          domain: 'accounts.google.com',
          path: '/sub',
          secure: false,
          httpOnly: true,
          session: true
        },
        // __Secure- + sameSite=no_restriction enforces secure=true
        {
          name: '__Secure-1PSID',
          value: 'psid-val',
          domain: '.google.com',
          path: '/',
          secure: false,
          httpOnly: true,
          sameSite: 'no_restriction',
          expirationDate: nowSec + 2000
        },
        // Expired cookie should be dropped
        {
          name: 'EXPIRED',
          value: 'nope',
          domain: '.google.com',
          path: '/',
          expirationDate: nowSec - 10
        },
        // Unrelated third-party cookie should be filtered out
        {
          name: 'OTHER_SITE',
          value: 'secret',
          domain: '.anthropic.com',
          path: '/',
          session: true
        }
      ],
      {
        targetUrl: 'https://aistudio.google.com/prompts/new_chat',
        nowSec
      }
    )

    assert.equal(serialized.length, 3)

    const sid = serialized.find((c) => c.name === 'SID')
    assert.equal(sid?.value, 'fresh')
    assert.equal(sid?.domain, '.google.com')
    assert.equal(sid?.expires, nowSec + 5000)

    const hostGap = serialized.find((c) => c.name === '__Host-GAPS')
    assert.equal(hostGap?.url, 'https://accounts.google.com/')
    assert.equal(hostGap?.domain, undefined)
    assert.equal(hostGap?.path, '/')
    assert.equal(hostGap?.secure, true)
    assert.equal(hostGap?.expires, undefined)

    const psid = serialized.find((c) => c.name === '__Secure-1PSID')
    assert.equal(psid?.secure, true)
    assert.equal(psid?.sameSite, 'None')
  })

  it('detects sign-in and OAuth redirect URLs cleanly', () => {
    const target = 'https://aistudio.google.com/prompts/new_chat'
    assert.equal(detectAuthRedirectUrl(target, target), false)
    assert.equal(
      detectAuthRedirectUrl('https://accounts.google.com/v3/signin/identifier?continue=...', target),
      true
    )
    assert.equal(
      detectAuthRedirectUrl('https://consent.google.com/m?continue=...', target),
      true
    )
    assert.equal(detectAuthRedirectUrl('https://aistudio.google.com/prompts/12345', target), false)
  })

  it('selects the best matching CDP page target', () => {
    const targetUrl = 'https://aistudio.google.com/prompts/new_chat'
    const picked = chooseBestCdpTarget(
      [
        { id: '0', type: 'page', title: 'DevTools', url: 'devtools://devtools/bundled/inspector.html', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/0' },
        { id: '1', type: 'page', title: 'Blank', url: 'about:blank', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/1' },
        { id: '2', type: 'page', title: 'AI Studio', url: 'https://aistudio.google.com/prompts/abc', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/2' }
      ],
      targetUrl
    )
    assert.equal(picked?.id, '2')

    const fallbackBlank = chooseBestCdpTarget(
      [
        { id: '1', type: 'page', title: 'Blank', url: 'about:blank', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/1' }
      ],
      targetUrl
    )
    assert.equal(fallbackBlank?.id, '1')

    const skippedPark = chooseBestCdpTarget(
      [
        { id: 'park-1', type: 'page', title: 'Blank', url: 'about:blank', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/park' },
        { id: 'app-1', type: 'page', title: 'Other', url: 'https://example.com', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/app' }
      ],
      targetUrl,
      new Set(['park-1'])
    )
    assert.equal(skippedPark?.id, 'app-1')
  })

  it('tracks GhostStateRegistry transitions safely with immutable snapshots', () => {
    const registry = new GhostStateRegistry()
    const initial = registry.upsert({
      accountId: 'ai-studio-1',
      adapterId: 'ai-studio',
      label: 'AI Studio',
      state: 'starting'
    })
    initial.state = 'error'
    assert.equal(registry.get('ai-studio-1')?.state, 'starting')

    const ready = registry.patch('ai-studio-1', {
      state: 'ready',
      port: 9333,
      wsUrl: 'ws://127.0.0.1:9333/devtools/page/abc',
      syncedCookieCount: 12
    })
    assert.equal(ready?.state, 'ready')
    assert.equal(ready?.syncedCookieCount, 12)
    assert.equal(registry.list().length, 1)

    assert.equal(registry.remove('ai-studio-1'), true)
    assert.equal(registry.list().length, 0)
    registry.clear()
  })

  it('distinguishes authenticated session cookies from anonymous pre-login cookies and cleans HeadlessChrome UA', () => {
    assert.equal(
      hasAuthenticatedCookies([
        { name: 'NID', value: 'anon', domain: '.google.com' },
        { name: '__Host-GAPS', value: 'prelogin', domain: 'accounts.google.com' },
        { name: '_ga', value: 'ga-id', domain: '.aistudio.google.com' }
      ]),
      false
    )
    assert.equal(
      hasAuthenticatedCookies([
        { name: 'NID', value: 'anon', domain: '.google.com' },
        { name: '__Secure-1PSID', value: 'real-sid', domain: '.google.com' }
      ]),
      true
    )

    assert.equal(
      sanitizeHeadlessUserAgent(
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36'
      ),
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36'
    )
  })

  it('converts CDP cookies back to Electron cookie set details safely', () => {
    const nowSec = 1_750_000_000
    assert.equal(mapSameSiteToElectron('Strict'), 'strict')
    assert.equal(mapSameSiteToElectron('Lax'), 'lax')
    assert.equal(mapSameSiteToElectron('None'), 'no_restriction')
    assert.equal(mapSameSiteToElectron(undefined), undefined)

    const details = cdpCookiesToElectronDetails(
      [
        {
          name: 'sessionKey',
          value: 'sk-ant-123',
          domain: '.claude.ai',
          path: '/',
          secure: true,
          httpOnly: true,
          sameSite: 'None',
          expires: nowSec + 3600
        },
        {
          name: '__Host-csrf',
          value: 'csrf-val',
          url: 'https://claude.ai/',
          path: '/api',
          secure: false,
          httpOnly: true
        },
        {
          name: 'expired',
          value: 'old',
          domain: '.claude.ai',
          expires: nowSec - 10
        },
        {
          name: 'unrelated',
          value: 'nope',
          domain: '.example.com'
        }
      ],
      { targetUrl: 'https://claude.ai/new', nowSec }
    )

    assert.equal(details.length, 2)
    assert.equal(details[0].url, 'https://claude.ai/')
    assert.equal(details[0].domain, '.claude.ai')
    assert.equal(details[0].sameSite, 'no_restriction')
    assert.equal(details[0].expirationDate, nowSec + 3600)
    assert.equal(details[1].name, '__Host-csrf')
    assert.equal(details[1].domain, undefined)
    assert.equal(details[1].path, '/')
    assert.equal(details[1].secure, true)
  })

  it('applies the 15-day session expiry warning only to non-Google services', () => {
    const nowMs = Date.UTC(2027, 0, 20)
    const sixteenDaysAgo = new Date(nowMs - SESSION_EXPIRY_WARN_MS - 1000).toISOString()
    const tenDaysAgo = new Date(nowMs - 10 * 24 * 60 * 60 * 1000).toISOString()
    const oneDayAgo = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString()

    assert.equal(isGoogleEcosystemUrl('https://aistudio.google.com/prompts/new_chat'), true)
    assert.equal(isGoogleEcosystemUrl('https://www.google.com'), true)
    assert.equal(isGoogleEcosystemUrl('https://fonts.gstatic.com'), true)
    assert.equal(isGoogleEcosystemUrl('https://chatgpt.com'), false)
    assert.equal(isGoogleEcosystemUrl('https://claude.ai/new'), false)

    assert.equal(isGoogleSignInUrl('https://accounts.google.com/v3/signin/identifier?continue=...'), true)
    assert.equal(isGoogleSignInUrl('https://accounts.google.com/o/oauth2/v2/auth?client_id=123'), true)
    assert.equal(isGoogleSignInUrl('https://oauth2.googleapis.com/token'), true)
    assert.equal(isGoogleSignInUrl('https://chatgpt.com/'), false)
    assert.equal(isGoogleSignInUrl('https://aistudio.google.com/prompts/new_chat'), false)

    assert.equal(
      isSessionExpiryWarningDue({
        targetUrl: 'https://aistudio.google.com/prompts/new_chat',
        lastVerifiedAt: sixteenDaysAgo,
        nowMs
      }),
      false
    )
    assert.equal(
      isSessionExpiryWarningDue({
        targetUrl: 'https://chatgpt.com/',
        lastVerifiedAt: tenDaysAgo,
        nowMs
      }),
      false
    )
    assert.equal(
      isSessionExpiryWarningDue({
        targetUrl: 'https://chatgpt.com/',
        lastVerifiedAt: sixteenDaysAgo,
        nowMs
      }),
      true
    )
    assert.equal(
      isSessionExpiryWarningDue({
        targetUrl: 'https://chatgpt.com/',
        lastVerifiedAt: sixteenDaysAgo,
        dismissedAt: oneDayAgo,
        nowMs
      }),
      false
    )
  })

  it('detects completed login on target origin accurately', () => {
    const aiStudio = 'https://aistudio.google.com/prompts/new_chat'
    assert.equal(
      isLoginCompleteOnTarget({
        currentUrl: 'https://accounts.google.com/v3/signin/identifier',
        targetUrl: aiStudio,
        cookies: [{ name: 'SID', value: 'sid', domain: '.google.com' }]
      }),
      false
    )
    assert.equal(
      isLoginCompleteOnTarget({
        currentUrl: 'https://aistudio.google.com/prompts/new_chat',
        targetUrl: aiStudio,
        cookies: [{ name: 'NID', value: 'anon', domain: '.google.com' }]
      }),
      false
    )
    assert.equal(
      isLoginCompleteOnTarget({
        currentUrl: 'https://aistudio.google.com/prompts/new_chat',
        targetUrl: aiStudio,
        cookies: [{ name: '__Secure-1PSID', value: 'real', domain: '.google.com' }],
        hasInput: true
      }),
      true
    )
    assert.equal(
      isLoginCompleteOnTarget({
        currentUrl: 'https://custom-ai.example.com/chat',
        targetUrl: 'https://custom-ai.example.com/',
        cookies: [{ name: 'app_session', value: 'abc', domain: '.custom-ai.example.com' }],
        hasInput: true
      }),
      true
    )
  })
})
