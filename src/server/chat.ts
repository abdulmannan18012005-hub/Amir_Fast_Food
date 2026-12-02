import { createServerFn } from '@tanstack/react-start';
import type { ChatRequestPayload, ChatResponsePayload } from './chatEngine';

export { invalidateAmirBotMenuCache } from './botCacheSignal';

export const chatWithAmirBot = createServerFn({ method: 'POST' })
  .validator((d: ChatRequestPayload) => d)
  .handler(async ({ data }): Promise<ChatResponsePayload> => {
    const [{ getClientIp }, { handleAmirBotChatRequest }] = await Promise.all([
      import('./auth'),
      import('./chatEngine'),
    ]);
    const ip = getClientIp();
    return handleAmirBotChatRequest(data, { clientIp: ip });
  });
