export interface ParsedCurlTool {
  name: string;
  operationId: string;
  httpMethod: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  baseUrl: string;
  endpointPath: string;
  queryParams: Array<{ name: string; source: string; value?: string; required?: boolean }>;
  headers: Record<string, string>;
  authType: 'none' | 'bearer' | 'api_key_header' | 'basic';
  detectedSecretHint?: string;
  requestBodyTemplate: string;
  inputSchema: Record<string, unknown>;
}

function tokenizeShellArgs(command: string): string[] {
  const cleaned = command.replace(/\\\r?\n/g, ' ').trim();
  const tokens: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escape = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (escape) {
      current += ch;
      escape = false;
      continue;
    }
    if (ch === '\\' && quote !== "'") {
      escape = true;
      continue;
    }
    if ((ch === '"' || ch === "'") && !quote) {
      quote = ch;
      continue;
    }
    if (ch === quote) {
      quote = null;
      continue;
    }
    if (!quote && /\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

export function parseCurlCommand(rawCurl: string): ParsedCurlTool {
  const tokens = tokenizeShellArgs(rawCurl);
  if (tokens.length === 0) {
    throw new Error('Empty cURL command.');
  }

  let method: ParsedCurlTool['httpMethod'] | null = null;
  let rawUrl = '';
  const headers: Record<string, string> = {};
  let body = '';

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (i === 0 && tok.toLowerCase() === 'curl') continue;

    if ((tok === '-X' || tok === '--request') && tokens[i + 1]) {
      const m = tokens[++i].toUpperCase();
      if (m === 'GET' || m === 'POST' || m === 'PUT' || m === 'PATCH' || m === 'DELETE') {
        method = m;
      }
      continue;
    }
    if ((tok === '-H' || tok === '--header') && tokens[i + 1]) {
      const h = tokens[++i];
      const colonIdx = h.indexOf(':');
      if (colonIdx > 0) {
        const key = h.slice(0, colonIdx).trim();
        const val = h.slice(colonIdx + 1).trim();
        headers[key] = val;
      }
      continue;
    }
    if ((tok === '-d' || tok === '--data' || tok === '--data-raw' || tok === '--data-binary') && tokens[i + 1]) {
      body = tokens[++i];
      continue;
    }
    if (tok === '--url' && tokens[i + 1]) {
      rawUrl = tokens[++i];
      continue;
    }
    if (!tok.startsWith('-') && /^https?:\/\//i.test(tok)) {
      rawUrl = tok;
    }
  }

  if (!rawUrl) {
    throw new Error('Could not find an http/https URL in the cURL command.');
  }

  const parsedUrl = new URL(rawUrl);
  if (!method) {
    method = body ? 'POST' : 'GET';
  }

  const queryParams: ParsedCurlTool['queryParams'] = [];
  const schemaProperties: Record<string, unknown> = {};
  const requiredFields: string[] = [];

  parsedUrl.searchParams.forEach((value, key) => {
    queryParams.push({ name: key, source: 'argument', value, required: false });
    schemaProperties[key] = { type: 'string', description: `Query parameter ${key}` };
  });

  let authType: ParsedCurlTool['authType'] = 'none';
  let detectedSecretHint: string | undefined;

  for (const [hk, hv] of Object.entries(headers)) {
    const lower = hk.toLowerCase();
    if (lower === 'authorization') {
      if (hv.toLowerCase().startsWith('bearer ')) {
        authType = 'bearer';
        detectedSecretHint = 'Bearer token detected (store in encrypted credential vault instead of raw header).';
        delete headers[hk];
      } else if (hv.toLowerCase().startsWith('basic ')) {
        authType = 'basic';
        detectedSecretHint = 'Basic auth detected (store in encrypted credential vault).';
        delete headers[hk];
      }
    } else if (lower.includes('api-key') || lower === 'x-api-key') {
      authType = 'api_key_header';
      detectedSecretHint = `API key header "${hk}" detected (store in encrypted credential vault).`;
      headers[hk] = '{{credential}}';
    }
  }

  if (body) {
    try {
      const parsedBody = JSON.parse(body) as Record<string, unknown>;
      if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
        for (const [k, v] of Object.entries(parsedBody)) {
          schemaProperties[k] = {
            type: typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : 'string',
            description: `Body field ${k}`,
          };
        }
      }
    } catch {
      // non-JSON body
    }
  }

  const slug = parsedUrl.pathname
    .replace(/^\/+|\/+$/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .toLowerCase() || 'api_call';

  return {
    name: `${method} ${parsedUrl.hostname}${parsedUrl.pathname}`.slice(0, 80),
    operationId: `${method.toLowerCase()}_${slug}`.slice(0, 60),
    httpMethod: method,
    baseUrl: `${parsedUrl.protocol}//${parsedUrl.host}`,
    endpointPath: parsedUrl.pathname || '/',
    queryParams,
    headers,
    authType,
    detectedSecretHint,
    requestBodyTemplate: body,
    inputSchema: {
      type: 'object',
      properties: schemaProperties,
      required: requiredFields,
    },
  };
}
