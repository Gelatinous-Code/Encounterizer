import { z } from 'zod';
import { apiRoute, jsonResponse } from '@/lib/server/api';
import {
  partyResponse,
  readJsonBody,
  requireCloudPartiesEnabled,
  requireIdempotencyKey,
} from '@/lib/server/party-http';
import { createParty, listParties, partyInputSchema } from '@/lib/server/party-service';
import { requirePrincipal } from '@/lib/server/session';

const idSchema = z.string().uuid();
const ROUTE = '/api/v1/campaigns/:campaignId/parties';

type RouteContext = { params: Promise<{ campaignId: string }> };

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return apiRoute(request, ROUTE, async ({ env }) => {
    requireCloudPartiesEnabled(env);
    const principal = await requirePrincipal(request);
    const campaignId = idSchema.parse((await context.params).campaignId);
    const includeArchived = new URL(request.url).searchParams.get('archived') === 'include';
    const { items, hasMore } = await listParties({
      db: env.DB,
      actorUserId: principal.userId,
      campaignId,
      includeArchived,
    });
    return jsonResponse({ items, page: { nextCursor: null, hasMore } });
  });
}

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  return apiRoute(request, ROUTE, async ({ env, requestId }) => {
    requireCloudPartiesEnabled(env);
    const principal = await requirePrincipal(request);
    const campaignId = idSchema.parse((await context.params).campaignId);
    const idempotencyKey = requireIdempotencyKey(request);
    const input = partyInputSchema.parse(await readJsonBody(request));
    // An exact replay returns the original status and representation.
    const { party, replayed } = await createParty({
      db: env.DB,
      actorUserId: principal.userId,
      campaignId,
      input,
      idempotencyKey,
      requestId,
    });
    return partyResponse(party, { status: 201, location: true, replayed });
  });
}
