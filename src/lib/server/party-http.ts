import 'server-only';

import type { AppEnv } from '@/lib/server/env';
import { jsonResponse } from '@/lib/server/api';
import { ApiProblem } from '@/lib/server/problem';
import { partyEtag, type CloudParty } from '@/lib/server/party-service';

/** Party documents are small; this bounds parsing work per request. */
export const PARTY_BODY_LIMIT_BYTES = 256 * 1024;

const IF_MATCH_PATTERN = /^(?:W\/)?"([^":]+):(\d{1,15})"$/;

/**
 * CF-3 ships dark: the routes behave as if they do not exist until an
 * environment sets CLOUD_PARTIES_ENABLED="true". The Cloud Party UI reads the
 * same flag, so both switch on together in a reviewed rollout change.
 */
export function requireCloudPartiesEnabled(env: AppEnv): void {
  if (env.CLOUD_PARTIES_ENABLED !== 'true') {
    throw new ApiProblem(404, 'NOT_FOUND', 'Not found.');
  }
}

export async function readJsonBody(request: Request): Promise<unknown> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > PARTY_BODY_LIMIT_BYTES) throw payloadTooLarge();
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().startsWith('application/json')) {
    throw new ApiProblem(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the party as application/json.');
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > PARTY_BODY_LIMIT_BYTES) throw payloadTooLarge();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ApiProblem(400, 'MALFORMED_JSON', 'The request body is not valid JSON.');
  }
}

/** Returns the revision named by a required `If-Match: W/"<partyId>:<revision>"`. */
export function requireIfMatch(request: Request, partyId: string): number {
  const header = request.headers.get('if-match');
  if (!header) {
    throw new ApiProblem(
      428,
      'PRECONDITION_REQUIRED',
      'Send If-Match with the party ETag you last read.',
    );
  }
  const match = IF_MATCH_PATTERN.exec(header.trim());
  if (!match) {
    throw new ApiProblem(400, 'IF_MATCH_INVALID', 'If-Match must be a party ETag such as W/"<id>:<revision>".');
  }
  if (match[1] !== partyId) {
    throw new ApiProblem(412, 'REVISION_CONFLICT', 'If-Match names a different party.');
  }
  return Number(match[2]);
}

export function requireIdempotencyKey(request: Request): string {
  const key = request.headers.get('idempotency-key');
  if (!key) {
    throw new ApiProblem(
      428,
      'IDEMPOTENCY_KEY_REQUIRED',
      'Send an Idempotency-Key header so a retried create cannot duplicate the party.',
    );
  }
  return key;
}

export function partyResponse(
  party: CloudParty,
  options: { status?: number; location?: boolean; replayed?: boolean } = {},
): Response {
  const headers: Record<string, string> = { etag: partyEtag(party.id, party.revision) };
  // Lets a client tell "created now" from "this key already created it", e.g.
  // so an import undo never deletes a party an earlier import made.
  if (options.replayed) headers['idempotent-replayed'] = 'true';
  if (options.location) {
    headers.location = `/api/v1/campaigns/${party.campaignId}/parties/${party.id}`;
  }
  return jsonResponse({ party }, { status: options.status ?? 200, headers });
}

function payloadTooLarge(): ApiProblem {
  return new ApiProblem(413, 'PAYLOAD_TOO_LARGE', 'The party is too large to save.');
}
