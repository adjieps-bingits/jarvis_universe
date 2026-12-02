import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCurlCommand } from './curlParser';

test('safely parses POST cURL with Authorization bearer header and JSON body', () => {
  const parsed = parseCurlCommand(
    `curl -X POST "https://api.example.com/v1/orders?env=prod" -H "Authorization: Bearer secret-tok" -H "Content-Type: application/json" -d '{"orderId":"ORD-1","amount":125}'`
  );
  assert.equal(parsed.httpMethod, 'POST');
  assert.equal(parsed.baseUrl, 'https://api.example.com');
  assert.equal(parsed.endpointPath, '/v1/orders');
  assert.equal(parsed.authType, 'bearer');
  assert.equal(parsed.headers['Authorization'], undefined);
  assert.ok(parsed.queryParams.some((q) => q.name === 'env'));
  assert.ok((parsed.inputSchema as { properties: Record<string, unknown> }).properties.orderId);
});
