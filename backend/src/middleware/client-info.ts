import { Request } from 'express';
import { isIP } from 'node:net';

// What the code knows about the client that made a request: the address it
// came from and the browser it claims to be. Both are bounded (an address and
// 256 characters) and both are read from the request only.
export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

// For the callers that have no request to read (a service called directly by
// a test, a job without an HTTP context).
export const NO_CLIENT: ClientInfo = { ip: null, userAgent: null };

// The single reader of CLIENT_IP_HEADER.
//
// The chain in production is Client -> Cloudflare -> nginx on the host ->
// nginx in the frontend container -> backend, so `req.ip` and the hop count of
// X-Forwarded-For cannot be trusted to name the client: the socket peer is
// the container's proxy, and a hop count silently changes meaning when a
// layer is added. Instead the deployment names the one header the edge sets
// (in production: cf-connecting-ip) and that header is read here, and only
// when it holds a single valid address; anything else falls back to req.ip.
//
// The value is only as trustworthy as the origin: the VPS has to accept
// HTTP/HTTPS from Cloudflare's ranges only, or anyone can reach the origin
// directly and forge the header. That is a firewall rule, not a code check.
export function clientInfo(req: Request): ClientInfo {
  // Read per call: the variable is a deployment setting, and the tests flip
  // it between cases.
  const headerName = process.env.CLIENT_IP_HEADER?.trim();
  const fromHeader = headerName ? req.get(headerName)?.trim() : undefined;

  // A header that carries a list, a name or garbage is not an address: it
  // falls back to the socket peer, so the stored value is always an address.
  const ip = fromHeader && isIP(fromHeader) !== 0 ? fromHeader : (req.ip ?? null);

  const ua = req.get('user-agent');

  return { ip, userAgent: ua ? ua.slice(0, 256) : null };
}
