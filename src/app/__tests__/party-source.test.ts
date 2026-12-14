import { describe, expect, it } from 'vitest';
import { canWriteParties, chooseSource, type PartyCampaign } from '@/app/hooks/party-source';

const campaigns: PartyCampaign[] = [
  { id: 'c1', name: 'Saltmarsh', role: 'owner' },
  { id: 'c2', name: 'Phandelver', role: 'dm' },
];

describe('party source selection', () => {
  it('defaults a signed-in DM to their first campaign', () => {
    expect(chooseSource(campaigns, null)).toEqual({ kind: 'campaign', campaignId: 'c1', campaignName: 'Saltmarsh' });
  });

  it('honours a remembered campaign or browser choice', () => {
    expect(chooseSource(campaigns, 'c2')).toMatchObject({ campaignId: 'c2' });
    expect(chooseSource(campaigns, 'browser')).toEqual({ kind: 'browser' });
  });

  it('falls back when the remembered campaign is gone', () => {
    expect(chooseSource(campaigns, 'deleted')).toMatchObject({ campaignId: 'c1' });
    expect(chooseSource([], 'deleted')).toEqual({ kind: 'browser' });
  });

  it('only offers campaigns whose role can write parties', () => {
    expect(canWriteParties('owner')).toBe(true);
    expect(canWriteParties('dm')).toBe(true);
    expect(canWriteParties('player')).toBe(false);
  });
});
