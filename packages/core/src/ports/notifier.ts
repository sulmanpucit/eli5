/** What kind of owner message an event is (D-14). Drives wording only; the level still drives the icon. */
export type NotifyKind = 'published' | 'scheduled' | 'failure' | 'needs_attention' | 'ramp' | 'heartbeat' | 'token' | 'info';

export interface NotifyEvent {
  level: 'info' | 'warn' | 'error';
  stage: string;
  message: string;
  jobId?: string;
  /** D-14: optional message type (published/scheduled link, failure, needs_attention, ramp, heartbeat, token, info). */
  kind?: 'published' | 'scheduled' | 'failure' | 'needs_attention' | 'ramp' | 'heartbeat' | 'token' | 'info';
  /** D-14: link shown on its own line (for example the YouTube video URL). */
  url?: string;
  /** D-14: ISO time a scheduled video goes public, shown as "Goes live: <iso>". */
  publishAt?: string;
}

export interface Notifier {
  alert(event: NotifyEvent): Promise<void>;
}
