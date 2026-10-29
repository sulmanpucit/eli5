export interface Topic {
  id: string;
  question: string;
  category: string;
  source: 'seed' | 'cli' | 'fake';
}

export interface TopicSource {
  /** Return the next topic to produce. `override` is a CLI-supplied question (`--topic`). */
  next(opts: { override?: string | null }): Promise<Topic>;
}
