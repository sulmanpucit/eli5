import type { Notifier, NotifyEvent } from '@eli5/core';

/**
 * D-13: console first (always logged), then Telegram when configured. T-04-02-03: a failure on
 * either side is swallowed so an alert can never crash a publish run.
 */
export function createCompositeNotifier(consoleNotifier: Notifier, telegram: Notifier | null): Notifier {
  return {
    async alert(event: NotifyEvent): Promise<void> {
      try {
        await consoleNotifier.alert(event);
      } catch {
        // console logging must not stop the Telegram send
      }
      if (!telegram) return;
      try {
        await telegram.alert(event);
      } catch {
        // never throw out of alert()
      }
    },
  };
}
