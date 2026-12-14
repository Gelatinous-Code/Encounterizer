'use client';

// ─── Where the Party Library lives (CF-3.3) ─────────────────────
// Signed-in DMs on a deployment with CLOUD_PARTIES_ENABLED keep their parties
// in a campaign (D1). Everyone else keeps using the transitional browser
// store. Every party consumer shares this one source through usePartyLibrary.
//
// The remembered choice below is a per-device UI preference (which campaign
// this browser opens), not party data; the server stays authoritative for
// which campaigns the user may read or write.

import { storageLoad, storageSave } from '@/lib/storage';

export type PartyCampaignRole = 'owner' | 'dm' | 'player';

export interface PartyCampaign {
  id: string;
  name: string;
  role: PartyCampaignRole;
}

export type PartySource =
  | { kind: 'browser' }
  | { kind: 'campaign'; campaignId: string; campaignName: string };

export type PartySourceState =
  | { phase: 'checking' }
  | {
      phase: 'ready';
      /** The deployment serves the cloud party API. */
      cloudAvailable: boolean;
      signedIn: boolean;
      /** Campaigns where the user's role can write parties. */
      campaigns: PartyCampaign[];
      source: PartySource;
    };

const PREFERENCE_KEY = 'party-source';
const BROWSER_PREFERENCE = 'browser';
const CHECKING: PartySourceState = Object.freeze({ phase: 'checking' });

let state: PartySourceState = CHECKING;
let detection: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function setState(next: PartySourceState): void {
  state = next;
  emit();
}

function isPreference(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200;
}

export function canWriteParties(role: PartyCampaignRole): boolean {
  return role === 'owner' || role === 'dm';
}

/** Pure selection rule, exported for tests. */
export function chooseSource(
  campaigns: readonly PartyCampaign[],
  preference: string | null,
): PartySource {
  if (preference === BROWSER_PREFERENCE) return { kind: 'browser' };
  const preferred = campaigns.find((campaign) => campaign.id === preference) ?? campaigns[0];
  return preferred
    ? { kind: 'campaign', campaignId: preferred.id, campaignName: preferred.name }
    : { kind: 'browser' };
}

async function readJson<T>(url: string): Promise<{ status: number; body: T | null }> {
  const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
  if (!response.ok) return { status: response.status, body: null };
  return { status: response.status, body: await response.json() as T };
}

async function detect(): Promise<void> {
  const browserOnly = (cloudAvailable: boolean, signedIn: boolean): PartySourceState => ({
    phase: 'ready',
    cloudAvailable,
    signedIn,
    campaigns: [],
    source: { kind: 'browser' },
  });
  try {
    const config = await readJson<{ cloudPartiesEnabled?: boolean }>('/api/v1/auth/config/');
    if (config.body?.cloudPartiesEnabled !== true) {
      setState(browserOnly(false, false));
      return;
    }
    const result = await readJson<{ campaigns: PartyCampaign[] }>('/api/v1/campaigns/');
    if (result.status === 401 || !result.body) {
      setState(browserOnly(true, false));
      return;
    }
    const campaigns = result.body.campaigns
      .filter((campaign) => canWriteParties(campaign.role))
      .map(({ id, name, role }) => ({ id, name, role }));
    setState({
      phase: 'ready',
      cloudAvailable: true,
      signedIn: true,
      campaigns,
      source: chooseSource(campaigns, storageLoad<string | null>(PREFERENCE_KEY, null, isPreference)),
    });
  } catch {
    // No API (offline, or a static host): the browser store keeps working.
    setState(browserOnly(false, false));
  }
}

export function ensurePartySource(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  detection ??= detect();
  return detection;
}

/** Re-check sign-in and campaigns, e.g. after the user signs in elsewhere. */
export function reloadPartySource(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  detection = detect();
  return detection;
}

export function selectPartySource(choice: 'browser' | string): void {
  if (state.phase !== 'ready') return;
  storageSave(PREFERENCE_KEY, choice);
  setState({
    ...state,
    source: choice === BROWSER_PREFERENCE
      ? { kind: 'browser' }
      : chooseSource(state.campaigns, choice),
  });
}

export function subscribePartySource(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getPartySourceState(): PartySourceState {
  return state;
}

export function getServerPartySourceState(): PartySourceState {
  return CHECKING;
}
