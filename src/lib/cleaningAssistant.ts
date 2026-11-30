import { supabase } from '@/lib/supabase';

export type AssistantRole = 'user' | 'assistant';

export interface AssistantTurn {
  role: AssistantRole;
  content: string;
}

interface AssistantResponse {
  reply: string;
}

function isAssistantResponse(value: unknown): value is AssistantResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    'reply' in value &&
    typeof value.reply === 'string' &&
    value.reply.trim().length > 0
  );
}

export async function askCleaningAssistant(
  messages: AssistantTurn[],
  imageBase64?: string,
): Promise<string> {
  const { data, error } = await supabase.functions.invoke<unknown>(
    'cleaning-assistant',
    {
      body: {
        messages,
        ...(imageBase64 ? { image: { base64: imageBase64 } } : {}),
      },
    },
  );

  if (error) {
    throw error;
  }

  if (!isAssistantResponse(data)) {
    throw new Error('Asystent zwrócił odpowiedź w nieprawidłowym formacie.');
  }

  return data.reply;
}
