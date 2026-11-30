import { createClient } from 'npm:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const MAX_REQUEST_BYTES = 3_000_000;
const MAX_IMAGE_BASE64_LENGTH = 2_200_000;
const MAX_MESSAGES = 10;
const MAX_MESSAGE_LENGTH = 2_000;
const NO_PRODUCT_DOCUMENTATION =
  'Nie mam jeszcze dostępu do zatwierdzonej dokumentacji EcoMeans, dlatego nie mogę potwierdzić składu, pH, dawkowania, zastosowania ani zgodności konkretnego produktu z powierzchnią. Sprawdź zatwierdzoną kartę produktu lub skontaktuj się z producentem.';
const IMAGE_PRODUCT_CLAIM =
  /\b(?:eco\s*means|produkt\w*|preparat\w*|środ\w*|srod\w*|płyn\w*|plyn\w*|piank\w*|koncentrat\w*|skład\w*|sklad\w*|pH|dawk\w*|doz\w*|kompat\w*|przeznacz\w*|zastos\w*)\b/i;

const ASSISTANT_INSTRUCTIONS = `Jesteś asystentem EcoMeans, który pomaga po polsku w problemach związanych ze sprzątaniem.
Udzielaj zwięzłych, praktycznych porad ogólnych. Możesz opisywać widoczne zabrudzenie lub powierzchnię ze zdjęcia, ale zaznaczaj niepewność, jeśli czegoś nie da się wiarygodnie rozpoznać.
Nie mamy podłączonej zatwierdzonej dokumentacji produktów EcoMeans. Nigdy nie zgaduj ani nie twierdź składu, pH, dawkowania, przeznaczenia ani kompatybilności produktu EcoMeans z powierzchnią. Nie wywodź tych informacji ze zdjęcia, etykiety, wiedzy ogólnej ani pamięci. Przy takim pytaniu poinformuj, że brak zatwierdzonej dokumentacji i odeślij do karty produktu lub producenta.
Nie sugeruj mieszania środków czystości. W razie niepewności co do chemii lub powierzchni zalecaj sprawdzenie oficjalnej instrukcji produktu.
Nie zmieniaj harmonogramu, nie przypisuj zadań i nie twierdź, że wykonujesz działania w domu. Nie masz narzędzi do takich działań.`;

interface AssistantTurn {
  role: 'user' | 'assistant';
  content: string;
}

interface AssistantRequest {
  messages: AssistantTurn[];
  imageBase64?: string;
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
    },
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getDefaultKey(name: string) {
  const rawValue = Deno.env.get(name);

  if (!rawValue) {
    throw new Error(`Missing Edge Function environment variable: ${name}`);
  }

  let keys: unknown;

  try {
    keys = JSON.parse(rawValue);
  } catch {
    throw new Error(`Invalid Edge Function key map: ${name}`);
  }

  if (
    !isRecord(keys) ||
    typeof keys.default !== 'string' ||
    keys.default.length === 0
  ) {
    throw new Error(`Default key is missing from Edge Function key map: ${name}`);
  }

  return keys.default;
}

function isAssistantTurn(value: unknown): value is AssistantTurn {
  return (
    isRecord(value) &&
    (value.role === 'user' || value.role === 'assistant') &&
    typeof value.content === 'string' &&
    value.content.length <= MAX_MESSAGE_LENGTH
  );
}

function parseAssistantRequest(value: unknown): AssistantRequest | null {
  if (
    !isRecord(value) ||
    !Array.isArray(value.messages) ||
    value.messages.length === 0 ||
    value.messages.length > MAX_MESSAGES ||
    !value.messages.every(isAssistantTurn)
  ) {
    return null;
  }

  const messages = value.messages as AssistantTurn[];
  if (messages[messages.length - 1].role !== 'user') {
    return null;
  }

  let imageBase64: string | undefined;

  if (value.image !== undefined) {
    if (
      !isRecord(value.image) ||
      typeof value.image.base64 !== 'string' ||
      value.image.base64.length === 0 ||
      value.image.base64.length > MAX_IMAGE_BASE64_LENGTH ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value.image.base64)
    ) {
      return null;
    }

    imageBase64 = value.image.base64;
  }

  return { messages, imageBase64 };
}

function requiresVerifiedProductInformation(
  messages: AssistantTurn[],
  hasImage: boolean,
) {
  const userText = messages
    .filter((message) => message.role === 'user')
    .map((message) => message.content)
    .join('\n');

  if (/\beco\s*means\b/i.test(userText)) {
    return true;
  }

  const productReference =
    /\b(?:produkt\w*|preparat\w*|środ\w*|srod\w*|płyn\w*|plyn\w*|piank\w*|koncentrat\w*|detergent\w*)\b/i.test(
      userText,
    );
  const productClaim =
    /\b(?:skład\w*|sklad\w*|pH|dawk\w*|doz\w*|kompat\w*|przeznacz\w*|zastos\w*|służ\w*)\b/i.test(
      userText,
    );
  const asksForAmount =
    /\b(?:ile|jaką ilość|proporcj\w*)\b.{0,50}\b(?:ml|litr\w*|środ\w*|produkt\w*|wod\w*)\b/i.test(
      userText,
    );
  const asksToUseProduct =
    /\b(?:czy mogę|czy można|czy wolno|nadaje się|uży\w*|stos\w*|bezpiecz\w*|zgodn\w*)\b/i.test(
      userText,
    );
  const mentionsSurface =
    /\b(?:powierzch\w*|marmur\w*|drewno|parkiet\w*|laminat\w*|płytk\w*|blat\w*|zlew\w*|szkł\w*|kamie\w*|granit\w*|stal\w*|alumini\w*|akryl\w*|wann\w*|kabin\w*)\b/i.test(
      userText,
    );

  return (
    (productReference &&
      (productClaim || asksForAmount || asksToUseProduct || mentionsSurface)) ||
    (hasImage && asksToUseProduct)
  );
}

function getResponseText(value: unknown): string | null {
  if (!isRecord(value) || !Array.isArray(value.output)) {
    return null;
  }

  const parts: string[] = [];

  for (const item of value.output) {
    if (!isRecord(item) || !Array.isArray(item.content)) continue;

    for (const content of item.content) {
      if (!isRecord(content)) continue;

      if (
        content.type === 'output_text' &&
        typeof content.text === 'string'
      ) {
        parts.push(content.text);
      } else if (
        content.type === 'refusal' &&
        typeof content.refusal === 'string'
      ) {
        parts.push(content.refusal);
      }
    }
  }

  const text = parts.join('\n').trim();
  return text.length > 0 ? text : null;
}


Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (request.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed.' }, 405);
  }

  const authorization = request.headers.get('Authorization');

  if (!authorization || !/^Bearer\s+\S+$/i.test(authorization)) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');

    if (!supabaseUrl) {
      throw new Error(
        'Missing Edge Function environment variable: SUPABASE_URL',
      );
    }

    const publishableKey = getDefaultKey('SUPABASE_PUBLISHABLE_KEYS');

    const userClient = createClient(supabaseUrl, publishableKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
      global: {
        headers: { Authorization: authorization },
      },
    });

    const {
      data: { user },
      error: userError,
    } = await userClient.auth.getUser();

    if (userError || !user) {
      return jsonResponse({ error: 'A valid session is required.' }, 401);
    }

    // Check the declared size before reading the request body.
    const rawContentLength = request.headers.get('Content-Length');

    if (rawContentLength !== null) {
      const contentLength = Number(rawContentLength);

      if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
        return jsonResponse({ error: 'Invalid Content-Length.' }, 400);
      }

      if (contentLength > MAX_REQUEST_BYTES) {
        return jsonResponse({ error: 'Request is too large.' }, 413);
      }
    }

    // Enforce the limit against the actual number of bytes received.
    const reader = request.body?.getReader();

    if (!reader) {
      return jsonResponse({ error: 'Invalid request body.' }, 400);
    }

    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) {
          break;
        }

        totalBytes += value.byteLength;

        if (totalBytes > MAX_REQUEST_BYTES) {
          try {
            await reader.cancel();
          } catch {
            // The request is already being rejected.
          }

          return jsonResponse({ error: 'Request is too large.' }, 413);
        }

        chunks.push(value);
      }
    } catch {
      return jsonResponse({ error: 'Could not read request body.' }, 400);
    }

    const bodyBytes = new Uint8Array(totalBytes);
    let offset = 0;

    for (const chunk of chunks) {
      bodyBytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    let bodyText: string;

    try {
      bodyText = new TextDecoder('utf-8', { fatal: true }).decode(bodyBytes);
    } catch {
      return jsonResponse({ error: 'Invalid request encoding.' }, 400);
    }

    let payload: unknown;

    try {
      payload = JSON.parse(bodyText);
    } catch {
      return jsonResponse({ error: 'Invalid request body.' }, 400);
    }

    const input = parseAssistantRequest(payload);

    if (!input) {
      return jsonResponse({ error: 'Invalid assistant request.' }, 400);
    }

    if (
      requiresVerifiedProductInformation(
        input.messages,
        Boolean(input.imageBase64),
      )
    ) {
      return jsonResponse({ reply: NO_PRODUCT_DOCUMENTATION });
    }

    const openAiKey = Deno.env.get('OPENAI_API_KEY');

    if (!openAiKey) {
      console.error(
        'OPENAI_API_KEY is not configured for cleaning-assistant.',
      );

      return jsonResponse({ error: 'Assistant is not configured.' }, 503);
    }

    const model = Deno.env.get('OPENAI_MODEL') || 'gpt-4.1-mini';

    const modelInput = input.messages.map((message, index) => {
      if (message.role === 'assistant') {
        return { role: message.role, content: message.content };
      }

      if (
        !input.imageBase64 ||
        index !== input.messages.length - 1 ||
        message.role !== 'user'
      ) {
        return { role: message.role, content: message.content };
      }

      return {
        role: message.role,
        content: [
          { type: 'input_text', text: message.content },
          {
            type: 'input_image',
            image_url: `data:image/jpeg;base64,${input.imageBase64}`,
            detail: 'auto',
          },
        ],
      };
    });

    const openAiResponse = await fetch(
      'https://api.openai.com/v1/responses',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${openAiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          store: false,
          instructions: ASSISTANT_INSTRUCTIONS,
          input: modelInput,
          max_output_tokens: 700,
        }),
      },
    );

    if (!openAiResponse.ok) {
      console.error(
        `OpenAI Responses API request failed with status ${openAiResponse.status}.`,
      );

      return jsonResponse({ error: 'Assistant request failed.' }, 502);
    }

    const responseText = getResponseText(await openAiResponse.json());

    if (!responseText) {
      console.error('OpenAI response did not contain assistant text.');

      return jsonResponse({ error: 'Assistant returned no response.' }, 502);
    }

    if (
      /\beco\s*means\b/i.test(responseText) ||
      (Boolean(input.imageBase64) && IMAGE_PRODUCT_CLAIM.test(responseText))
    ) {
      return jsonResponse({ reply: NO_PRODUCT_DOCUMENTATION });
    }

    return jsonResponse({ reply: responseText });
  } catch (error) {
    console.error('Cleaning assistant request failed.', error);

    return jsonResponse({ error: 'Assistant request failed.' }, 500);
  }
});
