export interface NotifyEvent {
  level: 'info' | 'warn' | 'error';
  stage: string;
  message: string;
  jobId?: string;
}

export interface Notifier {
  alert(event: NotifyEvent): Promise<void>;
}
