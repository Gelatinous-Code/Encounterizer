import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

type WranglerVars = { vars?: Record<string, string> };
type WranglerConfig = WranglerVars & { env?: Record<string, WranglerVars> };

const config = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../wrangler.jsonc', import.meta.url)), 'utf8'),
) as WranglerConfig;

// CF-3 ships dark. A separate, reviewed change turns staging and production on
// after CF-2 is active in production (#274).
describe('cloud party rollout gate', () => {
  it.each(['production', 'staging'])('keeps the party API off in %s', (name) => {
    expect(config.env?.[name]?.vars?.CLOUD_PARTIES_ENABLED).toBeUndefined();
  });

  it('keeps the party API off in the shared preview worker', () => {
    expect(config.vars?.CLOUD_PARTIES_ENABLED).toBeUndefined();
  });

  it('turns the party API on for local development', () => {
    expect(config.env?.local?.vars?.CLOUD_PARTIES_ENABLED).toBe('true');
  });
});
