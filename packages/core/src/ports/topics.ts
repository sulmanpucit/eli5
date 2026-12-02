export interface Topic {
  id: string;
  question: string;
  category: string;
  source: 'seed' | 'cli' | 'fake';
}

export interface TopicNextInput {
  /** CLI-supplied question (`--topic`). */
  override?: string | null;
  /** D-11: continue the rotation after this category (the previous candidate in this run). */
  afterCategory?: string | null;
  /** Topic ids already tried in this run (e.g. a classifier error left them 'new'). */
  exclude?: readonly string[];
}

export interface TopicSource {
  /** Return the next topic to produce. */
  next(opts: TopicNextInput): Promise<Topic>;
  /** D-14: topics still available (status absent or 'new'). */
  unusedCount(): Promise<number>;
}
