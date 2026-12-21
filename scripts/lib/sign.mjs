// How the runner signs a request to the dashboard. The dashboard repo has the
// matching check, and both repos test against the same worked example.
//
//   canonical = METHOD \n path-with-query \n timestamp \n nonce \n sha256(body)
//   signature = hex(HMAC-SHA256(secret, canonical))
//
// The path is the route inside the app, for example /api/ingest, without the
// folder the app is mounted under.

import { createHash, createHmac } from 'node:crypto';

export const HEADER_TIMESTAMP = 'X-Runner-Timestamp';
export const HEADER_NONCE = 'X-Runner-Nonce';
export const HEADER_SIGNATURE = 'X-Runner-Signature';

export function canonicalString(method, pathWithQuery, timestamp, nonce, body) {
  const bodyHash = createHash('sha256').update(body, 'utf8').digest('hex');
  return [String(method).toUpperCase(), pathWithQuery, timestamp, nonce, bodyHash].join('\n');
}

export function sign(secret, method, pathWithQuery, timestamp, nonce, body) {
  return createHmac('sha256', secret).update(canonicalString(method, pathWithQuery, timestamp, nonce, body), 'utf8').digest('hex');
}

export function signedHeaders(secret, method, pathWithQuery, body, timestamp, nonce) {
  return {
    [HEADER_TIMESTAMP]: timestamp,
    [HEADER_NONCE]: nonce,
    [HEADER_SIGNATURE]: sign(secret, method, pathWithQuery, timestamp, nonce, body),
  };
}
