import type { Notifier, NotifyEvent } from '@eli5/core';
import type { Logger } from '../../logger.js';

/** Phase 1 notifier: logs the event at its own level. Telegram/Discord come later. */
export function createConsoleNotifier(logger: Logger): Notifier {
  return {
    async alert(event: NotifyEvent): Promise<void> {
      const { level, message, ...rest } = event;
      logger[level]({ notify: true, ...rest }, message);
    },
  };
}
