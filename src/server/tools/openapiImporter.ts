import * as yaml from 'js-yaml';

export interface ImportedOpenApiOperation {
  operationId: string;
  name: string;
  description: string;
  httpMethod: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  baseUrl: string;
  endpointPath: string;
  pathParams: Array<{ name: string; required: boolean }>;
  queryParams: Array<{ name: string; source: string; required: boolean }>;
  inputSchema: Record<string, unknown>;
  recommendedRiskLevel: number;
  requiresApproval: boolean;
}

export function parseOpenApiSpec(rawSpec: string): {
  title: string;
  version: string;
  operations: ImportedOpenApiOperation[];
} {
  let doc: Record<string, unknown>;
  const trimmed = rawSpec.trim();
  if (trimmed.startsWith('{')) {
    doc = JSON.parse(trimmed) as Record<string, unknown>;
  } else {
    doc = yaml.load(trimmed) as Record<string, unknown>;
  }

  if (!doc || typeof doc !== 'object' || !doc.paths) {
    throw new Error('Invalid OpenAPI specification: missing "paths" object.');
  }

  const info = (doc.info || {}) as Record<string, unknown>;
  const servers = (doc.servers || []) as Array<{ url?: string }>;
  const baseUrl = servers[0]?.url?.replace(/\/+$/, '') || 'https://api.example.com';

  const operations: ImportedOpenApiOperation[] = [];
  const paths = doc.paths as Record<string, Record<string, unknown>>;
  const allowedMethods = ['get', 'post', 'put', 'patch', 'delete'];

  for (const [pathStr, pathItem] of Object.entries(paths)) {
    if (!pathItem || typeof pathItem !== 'object') continue;
    const sharedParams = (Array.isArray(pathItem.parameters) ? pathItem.parameters : []) as Array<
      Record<string, unknown>
    >;

    for (const methodKey of allowedMethods) {
      const op = pathItem[methodKey] as Record<string, unknown> | undefined;
      if (!op) continue;

      const httpMethod = methodKey.toUpperCase() as ImportedOpenApiOperation['httpMethod'];
      const opId =
        String(op.operationId || `${methodKey}_${pathStr.replace(/[^a-zA-Z0-9]+/g, '_')}`)
          .replace(/^_+|_+$/g, '')
          .slice(0, 64);

      const opParams = (Array.isArray(op.parameters) ? op.parameters : []) as Array<Record<string, unknown>>;
      const allParams = [...sharedParams, ...opParams];

      const pathParams: ImportedOpenApiOperation['pathParams'] = [];
      const queryParams: ImportedOpenApiOperation['queryParams'] = [];
      const properties: Record<string, unknown> = {};
      const required: string[] = [];

      for (const p of allParams) {
        const pName = String(p.name || '');
        if (!pName) continue;
        const pIn = String(p.in || 'query');
        const isReq = Boolean(p.required);
        const pSchema = (p.schema || { type: 'string' }) as Record<string, unknown>;
        properties[pName] = {
          type: String(pSchema.type || 'string'),
          description: String(p.description || `${pIn} parameter ${pName}`),
        };
        if (isReq) required.push(pName);
        if (pIn === 'path') pathParams.push({ name: pName, required: isReq });
        if (pIn === 'query') queryParams.push({ name: pName, source: 'argument', required: isReq });
      }

      const reqBody = op.requestBody as Record<string, unknown> | undefined;
      const jsonContent = (reqBody?.content as Record<string, Record<string, unknown>> | undefined)?.[
        'application/json'
      ];
      const bodySchema = jsonContent?.schema as Record<string, unknown> | undefined;
      if (bodySchema?.properties && typeof bodySchema.properties === 'object') {
        Object.assign(properties, bodySchema.properties);
        if (Array.isArray(bodySchema.required)) {
          for (const r of bodySchema.required) {
            if (!required.includes(String(r))) required.push(String(r));
          }
        }
      }

      const isMutating = httpMethod !== 'GET';
      const isDelete = httpMethod === 'DELETE';

      operations.push({
        operationId: opId,
        name: String(op.summary || opId),
        description: String(op.description || op.summary || `${httpMethod} ${pathStr}`),
        httpMethod,
        baseUrl,
        endpointPath: pathStr,
        pathParams,
        queryParams,
        inputSchema: {
          type: 'object',
          properties,
          required,
        },
        recommendedRiskLevel: isDelete ? 4 : isMutating ? 3 : 1,
        requiresApproval: isMutating,
      });
    }
  }

  return {
    title: String(info.title || 'Imported OpenAPI Service'),
    version: String(info.version || '1.0.0'),
    operations,
  };
}
