export interface StoredToken {
  platform: string;
  accountId: string;
  tokens: Record<string, unknown>;
  scopes: string[];
}

export interface TokenStore {
  get(platform: string, accountId?: string): Promise<StoredToken | null>;
  save(platform: string, accountId: string, tokens: Record<string, unknown>, scopes: string[]): Promise<void>;
}
