import dns from 'node:dns/promises';
import net from 'node:net';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata',
  '169.254.169.254',
]);

export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.replace(/^\[|\]$/g, '').toLowerCase();

  if (cleaned === '::1' || cleaned === '::' || cleaned.startsWith('::ffff:')) {
    const v4Part = cleaned.startsWith('::ffff:') ? cleaned.slice(7) : '';
    if (!v4Part) return true;
    return isPrivateOrReservedIp(v4Part);
  }

  if (net.isIPv6(cleaned)) {
    // fc00::/7 unique local, fe80::/10 link local, ff00::/8 multicast
    if (cleaned.startsWith('fc') || cleaned.startsWith('fd') || cleaned.startsWith('fe8') || cleaned.startsWith('fe9') || cleaned.startsWith('fea') || cleaned.startsWith('feb')) {
      return true;
    }
    return false;
  }

  if (!net.isIPv4(cleaned)) return false;
  const parts = cleaned.split('.').map((n) => Number.parseInt(n, 10));
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return true;

  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // multicast/reserved

  return false;
}

export interface UrlValidationOptions {
  allowedDomains?: string[];
  allowPrivateConnector?: boolean;
  skipDnsLookup?: boolean;
}

export interface UrlValidationResult {
  valid: boolean;
  parsedUrl?: URL;
  error?: string;
}

export async function validateExternalUrl(
  rawUrl: string,
  options: UrlValidationOptions = {}
): Promise<UrlValidationResult> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, error: 'Invalid URL format.' };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: `Unsupported URL protocol "${parsed.protocol}". Only http and https are allowed.` };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, error: 'Embedded credentials in URLs are not permitted.' };
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) {
    return { valid: false, error: 'URL hostname is missing.' };
  }

  if (!options.allowPrivateConnector) {
    if (BLOCKED_HOSTNAMES.has(hostname) || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
      return { valid: false, error: `Destination host "${hostname}" is blocked by SSRF policy.` };
    }

    if (net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
      return { valid: false, error: `Private or loopback IP address "${hostname}" is blocked by SSRF policy.` };
    }

    if (!options.skipDnsLookup && !net.isIP(hostname)) {
      try {
        const records = await dns.lookup(hostname, { all: true });
        for (const rec of records) {
          if (isPrivateOrReservedIp(rec.address)) {
            return {
              valid: false,
              error: `Destination host "${hostname}" resolves to a private or reserved IP address and is blocked.`,
            };
          }
        }
      } catch {
        return { valid: false, error: `DNS resolution failed for host "${hostname}".` };
      }
    }
  }

  if (options.allowedDomains && options.allowedDomains.length > 0) {
    const matched = options.allowedDomains.some((domain) => {
      const clean = domain.toLowerCase().trim();
      return hostname === clean || hostname.endsWith(`.${clean}`);
    });
    if (!matched) {
      return {
        valid: false,
        error: `Destination host "${hostname}" is not in the configured domain allowlist.`,
      };
    }
  }

  return { valid: true, parsedUrl: parsed };
}
