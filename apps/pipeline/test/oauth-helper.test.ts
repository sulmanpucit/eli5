import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { OAuth2Client } from 'google-auth-library';
import type { TokenStore } from '@eli5/core';
import { describe, expect, it, vi } from 'vitest';
import {
  YOUTUBE_SCOPES,
  awaitCallback,
  buildAuthUrl,
  grantedYoutubeScopes,
  handleCallback,
  persistYoutubeTokens,
  requireGoogleOAuthClient,
} from '../src/oauth/youtube-helper.js';
import { MissingRefreshTokenError, MissingScopeError, OAuthStateError } from '../src/security/errors.js';
import { ConfigError } from '../src/config.js';

function memoryStore(): TokenStore & { save: ReturnType<typeof vi.fn> } {
  return { get: vi.fn(async () => null), save: vi.fn(async () => undefined) };
}

describe('YouTube OAuth helper (SET-02)', () => {
  it('1: handleCallback returns the code for a matching state and rejects anything else', () => {
    expect(handleCallback('/?code=4%2Fabc&state=s123', 's123')).toBe('4/abc');
    expect(() => handleCallback('/?code=abc&state=other', 's123')).toThrow(OAuthStateError);
    expect(() => handleCallback('/?code=abc', 's123')).toThrow(OAuthStateError);
    expect(() => handleCallback('/?error=access_denied&state=s123', 's123')).toThrow(/access_denied/);
    expect(() => handleCallback('/?state=s123', 's123')).toThrow(OAuthStateError);
  });

  it('2: tokens without a refresh_token throw MissingRefreshTokenError with recovery steps', async () => {
    const store = memoryStore();
    const p = persistYoutubeTokens({ tokens: { access_token: 'a' }, channelId: 'UC1', tokenStore: store, scopes: [...YOUTUBE_SCOPES] });
    await expect(p).rejects.toBeInstanceOf(MissingRefreshTokenError);
    await expect(p).rejects.toThrow(/myaccount\.google\.com\/permissions/);
    expect(store.save).not.toHaveBeenCalled();
  });

  it('3: tokens with a refresh_token are saved under youtube/<channelId>', async () => {
    const store = memoryStore();
    const tokens = { access_token: 'a', refresh_token: 'r', expiry_date: 1 };
    await persistYoutubeTokens({ tokens, channelId: 'UC1', tokenStore: store, scopes: [...YOUTUBE_SCOPES] });
    expect(store.save).toHaveBeenCalledWith('youtube', 'UC1', tokens, [...YOUTUBE_SCOPES]);
  });

  it('4: the auth URL is offline + consent + PKCE S256 + state + loopback redirect + exactly two scopes', async () => {
    const oauth = new OAuth2Client({ clientId: 'dummy.apps.googleusercontent.com', clientSecret: 'dummy', redirectUri: 'http://127.0.0.1:54321' });
    const { codeChallenge } = await oauth.generateCodeVerifierAsync();
    const url = new URL(buildAuthUrl(oauth, { state: 'st-1', codeChallenge: codeChallenge! }));
    const q = url.searchParams;
    expect(q.get('access_type')).toBe('offline');
    expect(q.get('prompt')).toBe('consent');
    expect(q.get('code_challenge_method')).toBe('S256');
    expect(q.get('code_challenge')).toBe(codeChallenge);
    expect(q.get('state')).toBe('st-1');
    expect(q.get('redirect_uri')?.startsWith('http://127.0.0.1:')).toBe(true);
    expect(q.get('scope')?.split(' ').sort()).toEqual([
      'https://www.googleapis.com/auth/youtube.readonly',
      'https://www.googleapis.com/auth/youtube.upload',
    ]);
  });

  it('WR-07: grantedYoutubeScopes returns the scopes Google actually granted', () => {
    const both = YOUTUBE_SCOPES.join(' ');
    expect(grantedYoutubeScopes({ scope: both })).toEqual([...YOUTUBE_SCOPES]);
    // Extra granted scopes are kept as reported.
    expect(grantedYoutubeScopes({ scope: `openid ${both}` })).toEqual(['openid', ...YOUTUBE_SCOPES]);
  });

  it('WR-07: an unticked youtube.upload (or readonly) scope fails clearly, naming the scope', () => {
    const uploadOnly = 'https://www.googleapis.com/auth/youtube.upload';
    const readonlyOnly = 'https://www.googleapis.com/auth/youtube.readonly';
    expect(() => grantedYoutubeScopes({ scope: readonlyOnly })).toThrow(MissingScopeError);
    expect(() => grantedYoutubeScopes({ scope: readonlyOnly })).toThrow(/youtube\.upload/);
    expect(() => grantedYoutubeScopes({ scope: readonlyOnly })).toThrow(/tick every/);
    expect(() => grantedYoutubeScopes({ scope: uploadOnly })).toThrow(/youtube\.readonly/);
    expect(() => grantedYoutubeScopes({})).toThrow(MissingScopeError);
  });

  async function loopback(): Promise<{ server: http.Server; base: string }> {
    const server = http.createServer();
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    return { server, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  }

  it('IN-06: stray loopback requests (other path, no or wrong state) are ignored, not fatal', async () => {
    const { server, base } = await loopback();
    try {
      const code = awaitCallback(server, 'st-1', 5000);
      for (const p of ['/favicon.ico', '/', '/?code=x', '/?error=access_denied', '/?state=wrong&code=x']) {
        expect((await fetch(base + p)).status, p).toBe(404);
      }
      const ok = await fetch(`${base}/?state=st-1&code=4%2Fabc`);
      expect(ok.status).toBe(200);
      await expect(code).resolves.toBe('4/abc');
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it('IN-06: a denial carrying the expected state still fails the flow', async () => {
    const { server, base } = await loopback();
    try {
      const code = awaitCallback(server, 'st-1', 5000);
      const settled = expect(code).rejects.toThrow(/access_denied/);
      expect((await fetch(`${base}/?state=st-1&error=access_denied`)).status).toBe(400);
      await settled;
    } finally {
      server.closeAllConnections();
      server.close();
    }
  });

  it('requireGoogleOAuthClient names the missing variable only', () => {
    expect(() => requireGoogleOAuthClient({ GOOGLE_OAUTH_CLIENT_SECRET: 'x' })).toThrow(ConfigError);
    expect(() => requireGoogleOAuthClient({ GOOGLE_OAUTH_CLIENT_SECRET: 'x' })).toThrow(/GOOGLE_OAUTH_CLIENT_ID/);
    expect(() => requireGoogleOAuthClient({ GOOGLE_OAUTH_CLIENT_ID: 'x' })).toThrow(/GOOGLE_OAUTH_CLIENT_SECRET/);
    expect(requireGoogleOAuthClient({ GOOGLE_OAUTH_CLIENT_ID: 'i', GOOGLE_OAUTH_CLIENT_SECRET: 's' })).toEqual({
      clientId: 'i',
      clientSecret: 's',
    });
  });
});
