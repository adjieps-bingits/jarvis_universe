import http from 'k6/http';
import { check, sleep } from 'k6';

export const options = {
  stages: [
    { duration: '30s', target: 10 },
    { duration: '1m', target: 25 },
    { duration: '30s', target: 0 },
  ],
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<1500'],
  },
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:3000';

export function setup() {
  const loginRes = http.post(`${BASE_URL}/api/auth/demo`, JSON.stringify({}), {
    headers: { 'Content-Type': 'application/json' },
  });
  check(loginRes, { 'demo login succeeded': (r) => r.status === 200 });
  const body = loginRes.json();
  return { token: body.token };
}

export default function (data) {
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${data.token}`,
  };

  const health = http.get(`${BASE_URL}/api/v1/health`);
  check(health, { 'health 200': (r) => r.status === 200 });

  const convRes = http.post(
    `${BASE_URL}/api/v1/agents/agent-demo-cs/conversations`,
    JSON.stringify({ channel: 'api', external_user_id: `k6-${__VU}` }),
    { headers }
  );
  check(convRes, { 'conversation created': (r) => r.status === 201 });

  const conv = convRes.json();
  if (conv && conv.id) {
    const msgRes = http.post(
      `${BASE_URL}/api/v1/conversations/${conv.id}/messages`,
      JSON.stringify({
        message: 'Check vehicle B 1234 XYZ status in simulator mode.',
        stream: false,
      }),
      { headers }
    );
    check(msgRes, { 'message completed': (r) => r.status === 200 });
  }

  sleep(1);
}
