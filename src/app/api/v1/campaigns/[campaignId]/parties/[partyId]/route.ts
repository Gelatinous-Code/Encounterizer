import { z } from 'zod';
import { apiRoute } from '@/lib/server/api';
import {
  partyResponse,
  readJsonBody,
  requireCloudPartiesEnabled,
  requireIfMatch,
} from '@/lib/server/party-http';
import {
  deleteParty,
  getParty,
  partyInputSchema,
  updateParty,
} from '@/lib/server/party-service';
import { requirePrincipal } from '@/lib/server/session';

const paramsSchema = z.object({
  campaignId: z.string().uuid(),
  partyId: z.string().uuid(),
});
const ROUTE = '/api/v1/campaigns/:campaignId/parties/:partyId';

type RouteContext = { params: Promise<{ campaignId: string; partyId: string }> };

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  return apiRoute(request, ROUTE, async ({ env }) => {
    requireCloudPartiesEnabled(env);
    const principal = await requirePrincipal(request);
    const { campaignId, partyId } = paramsSchema.parse(await context.params);
    const party = await getParty({ db: env.DB, actorUserId: principal.userId, campaignId, partyId });
    return partyResponse(party);
  });
}

export async function PUT(request: Request, context: RouteContext): Promise<Response> {
  return apiRoute(request, ROUTE, async ({ env, requestId }) => {
    requireCloudPartiesEnabled(env);
    const principal = await requirePrincipal(request);
    const { campaignId, partyId } = paramsSchema.parse(await context.params);
    const expectedRevision = requireIfMatch(request, partyId);
    const input = partyInputSchema.parse(await readJsonBody(request));
    const party = await updateParty({
      db: env.DB,
      actorUserId: principal.userId,
      campaignId,
      partyId,
      expectedRevision,
      input,
      requestId,
    });
    return partyResponse(party);
  });
}

export async function DELETE(request: Request, context: RouteContext): Promise<Response> {
  return apiRoute(request, ROUTE, async ({ env, requestId }) => {
    requireCloudPartiesEnabled(env);
    const principal = await requirePrincipal(request);
    const { campaignId, partyId } = paramsSchema.parse(await context.params);
    const expectedRevision = requireIfMatch(request, partyId);
    await deleteParty({
      db: env.DB,
      actorUserId: principal.userId,
      campaignId,
      partyId,
      expectedRevision,
      requestId,
    });
    return new Response(null, { status: 204 });
  });
}
