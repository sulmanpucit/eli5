import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { youtube } from '@googleapis/youtube';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import type { TokenStore } from '@eli5/core';
import { ConfigError } from '../config.js';
import type { Logger } from '../logger.js';
import { MissingRefreshTokenError, MissingScopeError, OAuthStateError } from '../security/errors.js';

/** T-01-24: the only scopes ever requested. */
export const YOUTUBE_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
] as const;

const CALLBACK_TIMEOUT_MS = 5 * 60 * 1000;

type Env = Readonly<Record<string, string | undefined>>;

/** Fail fast naming the missing variable (never its value). */
export function requireGoogleOAuthClient(env: Env): { clientId: string; clientSecret: string } {
  const clientId = env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  if (!clientId) throw new ConfigError('GOOGLE_OAUTH_CLIENT_ID is not set (Google Cloud OAuth client, type Desktop app)');
  const clientSecret = env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  if (!clientSecret) throw new ConfigError('GOOGLE_OAUTH_CLIENT_SECRET is not set (Google Cloud OAuth client, type Desktop app)');
  return { clientId, clientSecret };
}

/** Consent URL: offline access (refresh token), forced consent, PKCE S256 and our random state. */
export function buildAuthUrl(oauth: OAuth2Client, { state, codeChallenge }: { state: string; codeChallenge: string }): string {
  return oauth.generateAuthUrl({
    access_type: 'offline',
    prompt: 'consent',
    state,
    scope: [...YOUTUBE_SCOPES],
    code_challenge_method: CodeChallengeMethod.S256,
    code_challenge: codeChallenge,
  });
}

/** T-01-19: verify the callback's state and return the authorization code. */
export function handleCallback(reqUrl: string, expectedState: string): string {
  const q = new URL(reqUrl, 'http://127.0.0.1').searchParams;
  const error = q.get('error');
  if (error) throw new OAuthStateError(`authorization was not granted: ${error.slice(0, 64)}`);
  if (q.get('state') !== expectedState) throw new OAuthStateError('OAuth state mismatch: callback rejected');
  const code = q.get('code');
  if (!code) throw new OAuthStateError('OAuth callback carried no authorization code');
  return code;
}

/**
 * WR-07: the scopes Google actually granted (the token response's space-separated `scope`). With
 * granular consent the user can untick boxes; a missing youtube.upload would otherwise only show up
 * as a 403 on the first daily upload, so every requested scope is required here.
 */
export function grantedYoutubeScopes(tokens: { scope?: unknown }): string[] {
  const granted = typeof tokens.scope === 'string' ? tokens.scope.split(/\s+/).filter(Boolean) : [];
  const missing = YOUTUBE_SCOPES.filter((s) => !granted.includes(s));
  if (missing.length > 0) throw new MissingScopeError(missing);
  return granted;
}

export interface PersistInput {
  tokens: Record<string, unknown>;
  channelId: string;
  tokenStore: TokenStore;
  scopes: string[];
}

/** Pitfall 5: without a refresh_token the daily run cannot refresh, so refuse to store it. */
export async function persistYoutubeTokens({ tokens, channelId, tokenStore, scopes }: PersistInput): Promise<void> {
  if (typeof tokens.refresh_token !== 'string' || tokens.refresh_token === '') throw new MissingRefreshTokenError();
  await tokenStore.save('youtube', channelId, tokens, scopes);
}

export interface RunYoutubeOAuthInput {
  env: Env;
  tokenStore: TokenStore;
  logger: Logger;
  /** Defaults to `open <url>` on macOS unless ELI5_NO_BROWSER is set. */
  openBrowser?: (url: string) => void;
  out?: (line: string) => void;
  err?: (line: string) => void;
}

export interface RunYoutubeOAuthResult {
  channelId: string;
  channelTitle: string;
}

function defaultOpenBrowser(env: Env): (url: string) => void {
  return (url) => {
    if (process.platform !== 'darwin' || env.ELI5_NO_BROWSER) return;
    spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  };
}

/**
 * Wait for the one loopback callback that carries our state, answer it and close the server.
 * IN-06: anything else (favicon, browser preconnect, a stray local request, a missing or wrong
 * state) gets a 404 and the flow keeps waiting; only the timeout or a callback with our state
 * settles it. State is still verified by handleCallback.
 */
export function awaitCallback(server: http.Server, state: string, timeoutMs = CALLBACK_TIMEOUT_MS): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      server.close();
      fn();
    };
    const timer = setTimeout(
      () => finish(() => reject(new OAuthStateError(`timed out after ${Math.round(timeoutMs / 1000)}s waiting for the OAuth callback`))),
      timeoutMs,
    );
    server.on('request', (req, res) => {
      const url = req.url ?? '/';
      const parsed = new URL(url, 'http://127.0.0.1');
      if (settled || parsed.pathname !== '/' || parsed.searchParams.get('state') !== state) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
        return;
      }
      try {
        const code = handleCallback(url, state);
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('Authorized. You can close this tab.');
        finish(() => resolve(code));
      } catch (e) {
        res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' }).end('Authorization failed. Check the terminal.');
        finish(() => reject(e));
      }
    });
  });
}

/**
 * SET-02: one-time, host-only consent. Loopback on 127.0.0.1 (no OOB flow), PKCE S256 and a
 * random state. Stores the encrypted grant keyed by channel id. Never prints tokens.
 */
export async function runYoutubeOAuth({
  env,
  tokenStore,
  logger,
  openBrowser = defaultOpenBrowser(env),
  out = (l) => process.stdout.write(l + '\n'),
  err = (l) => process.stderr.write(l + '\n'),
}: RunYoutubeOAuthInput): Promise<RunYoutubeOAuthResult> {
  const { clientId, clientSecret } = requireGoogleOAuthClient(env);
  const server = http.createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  const redirectUri = `http://127.0.0.1:${port}`;

  const oauth = new OAuth2Client({ clientId, clientSecret, redirectUri });
  const { codeVerifier, codeChallenge } = await oauth.generateCodeVerifierAsync();
  const state = randomBytes(16).toString('hex');
  const url = buildAuthUrl(oauth, { state, codeChallenge: codeChallenge! });
  const callback = awaitCallback(server, state);

  err(`Open this URL in a browser signed in to the channel's Google account:\n\n${url}\n`);
  openBrowser(url);

  const code = await callback;
  const { tokens } = await oauth.getToken({ code, codeVerifier });
  // WR-07: check the granted scopes before any API call (channels.list needs youtube.readonly).
  const scopes = grantedYoutubeScopes(tokens);
  oauth.setCredentials(tokens);

  const yt = youtube({ version: 'v3', auth: oauth });
  const res = await yt.channels.list({ part: ['id', 'snippet'], mine: true });
  const channel = res.data.items?.[0];
  if (!channel?.id) throw new Error('the authorized Google account has no YouTube channel');
  const channelTitle = channel.snippet?.title ?? '(untitled)';

  await persistYoutubeTokens({
    tokens: tokens as Record<string, unknown>,
    channelId: channel.id,
    tokenStore,
    scopes,
  });
  logger.info({ platform: 'youtube', accountId: channel.id }, 'youtube authorized');
  err(`Authorized YouTube channel: ${channelTitle} (${channel.id})`);
  out(JSON.stringify({ authorized: true, channelId: channel.id }));
  return { channelId: channel.id, channelTitle };
}
