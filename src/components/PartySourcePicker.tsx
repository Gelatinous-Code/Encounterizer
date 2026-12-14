'use client';

import Link from 'next/link';
import { Cloud, HardDrive } from 'lucide-react';
import { useEffect, useSyncExternalStore } from 'react';
import {
  getPartySourceState,
  getServerPartySourceState,
  reloadPartySource,
  selectPartySource,
  subscribePartySource,
} from '@/app/hooks/party-source';

const BROWSER_VALUE = 'browser';

/** Chooses whether the Party Library is a campaign's (D1) or this browser's. */
export default function PartySourcePicker({ disabled = false }: { disabled?: boolean }) {
  const state = useSyncExternalStore(
    subscribePartySource,
    getPartySourceState,
    getServerPartySourceState,
  );

  // Sign-in may have happened since another page first checked.
  useEffect(() => {
    void reloadPartySource();
  }, []);

  if (state.phase !== 'ready' || !state.cloudAvailable) return null;

  if (!state.signedIn) {
    return (
      <p className="flex items-center gap-2 text-sm text-[var(--text-2)]">
        <HardDrive size={16} aria-hidden="true" />
        <span>
          Parties are saved in this browser.{' '}
          <Link href="/auth/sign-in?returnTo=%2Fparty%2F" className="underline">Sign in</Link>{' '}
          to keep them in a campaign on every device.
        </span>
      </p>
    );
  }

  const value = state.source.kind === 'campaign' ? state.source.campaignId : BROWSER_VALUE;
  const inCampaign = state.source.kind === 'campaign';

  return (
    <div className="flex flex-col gap-1 text-sm sm:flex-row sm:items-center sm:gap-3">
      <label htmlFor="party-source" className="inline-flex items-center gap-2 font-semibold text-[var(--text-1)]">
        {inCampaign ? <Cloud size={16} aria-hidden="true" /> : <HardDrive size={16} aria-hidden="true" />}
        Parties saved in
      </label>
      <select
        id="party-source"
        className="sm:w-auto"
        value={value}
        disabled={disabled}
        aria-describedby="party-source-hint"
        onChange={(event) => selectPartySource(event.target.value)}
      >
        {state.campaigns.map((campaign) => (
          <option key={campaign.id} value={campaign.id}>Campaign: {campaign.name}</option>
        ))}
        <option value={BROWSER_VALUE}>This browser only</option>
      </select>
      <p id="party-source-hint" className="field-hint">
        {state.campaigns.length === 0 ? (
          <>
            <Link href="/campaigns/" className="underline">Create a campaign</Link> you run to sync parties across devices.
          </>
        ) : inCampaign ? (
          'Synced to your account. Parties kept in this browser stay here until you switch back.'
        ) : (
          'Only on this device. Choose a campaign to sync parties across devices.'
        )}
      </p>
    </div>
  );
}
