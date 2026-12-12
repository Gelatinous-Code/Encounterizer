import 'server-only';

export type AuditInput = {
  actorUserId: string;
  campaignId: string;
  eventType: string;
  targetId?: string;
  requestId: string;
  /** Metadata only: never names, notes, or other campaign content. */
  metadata?: Record<string, string>;
};

export function auditStatement(db: D1Database, input: AuditInput): D1PreparedStatement {
  return db.prepare(
    `INSERT INTO securityAuditEvent
       (id, actorUserId, campaignId, eventType, targetId,
        occurredAt, requestId, metadataJson)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  ).bind(
    crypto.randomUUID(),
    input.actorUserId,
    input.campaignId,
    input.eventType,
    input.targetId ?? null,
    Date.now(),
    input.requestId,
    JSON.stringify(input.metadata ?? {}),
  );
}
