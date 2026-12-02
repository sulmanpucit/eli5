/** The stored OAuth grant is missing, revoked or expired. Recovery is a human re-authorization. */
export class ReauthRequiredError extends Error {
  override name = 'ReauthRequiredError';
  constructor(platform = 'youtube', detail = 'no valid OAuth token') {
    super(`${platform}: ${detail}; run \`pnpm eli5 oauth ${platform}\` on the host to re-authorize`);
  }
}

/** The loopback OAuth callback did not carry the state we issued, or carried an error. */
export class OAuthStateError extends Error {
  override name = 'OAuthStateError';
}

/** Google returned no refresh_token, so the pipeline could not refresh access unattended. */
export class MissingRefreshTokenError extends Error {
  override name = 'MissingRefreshTokenError';
  constructor() {
    super(
      'Google returned no refresh_token. Revoke this app at https://myaccount.google.com/permissions and re-run `pnpm eli5 oauth youtube`.',
    );
  }
}

/** WR-07: Google's granular consent let the user untick a scope the pipeline needs. */
export class MissingScopeError extends Error {
  override name = 'MissingScopeError';
  constructor(missing: readonly string[]) {
    super(
      `scope not granted: ${missing.join(', ')}. Re-run \`pnpm eli5 oauth youtube\` and tick every box on the consent screen.`,
    );
  }
}
