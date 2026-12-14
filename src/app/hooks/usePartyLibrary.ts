'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  ensurePartySource,
  getPartySourceState,
  getServerPartySourceState,
  subscribePartySource,
  type PartySource,
} from '@/app/hooks/party-source';
import { createCloudPartyApi } from '@/lib/cloud-party-api';
import { createCloudPartyRepository } from '@/lib/cloud-party-repository';
import { IndexedDbPartyDocumentStore } from '@/lib/party-indexeddb';
import { readLegacyPartyData } from '@/lib/party-migration';
import { BrowserPartyCommitNotifier } from '@/lib/party-notifications';
import {
  createPartyLibraryRepository,
  SERVER_PARTY_LIBRARY_SNAPSHOT,
  type PartyLibraryRepository,
  type PartyLibrarySnapshot,
  type PartyWriteResult,
} from '@/lib/party-repository';
import type { PartyLibrary } from '@/lib/party';

let browserRepository: PartyLibraryRepository | null = null;

function noopSubscribe(): () => void {
  return () => undefined;
}

function serverSnapshot(): PartyLibrarySnapshot {
  return SERVER_PARTY_LIBRARY_SNAPSHOT;
}

export function getBrowserPartyLibraryRepository(): PartyLibraryRepository | null {
  if (typeof window === 'undefined') return null;
  if (!browserRepository) {
    browserRepository = createPartyLibraryRepository({
      store: new IndexedDbPartyDocumentStore(),
      notifier: new BrowserPartyCommitNotifier(window),
      readLegacy: readLegacyPartyData,
    });
  }
  return browserRepository;
}

const cloudRepositories = new Map<string, PartyLibraryRepository>();

function subscribeToVisibility(refresh: () => void): () => void {
  const onVisible = () => {
    if (document.visibilityState === 'visible') refresh();
  };
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('focus', onVisible);
  return () => {
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('focus', onVisible);
  };
}

/** One repository per campaign, shared by every tool on the page. */
export function getCloudPartyLibraryRepository(campaignId: string): PartyLibraryRepository | null {
  if (typeof window === 'undefined') return null;
  let repository = cloudRepositories.get(campaignId);
  if (!repository) {
    repository = createCloudPartyRepository({
      api: createCloudPartyApi(campaignId),
      subscribeToVisibility,
    });
    cloudRepositories.set(campaignId, repository);
  }
  return repository;
}

function repositoryFor(source: PartySource | null): PartyLibraryRepository | null {
  if (!source) return null;
  return source.kind === 'campaign'
    ? getCloudPartyLibraryRepository(source.campaignId)
    : getBrowserPartyLibraryRepository();
}

export interface PartyLibraryApi extends PartyLibrarySnapshot {
  updateLibrary: (
    transform: (current: PartyLibrary) => PartyLibrary,
  ) => Promise<PartyWriteResult>;
  refreshLibrary: () => Promise<void>;
  retryPartyStorage: () => Promise<void>;
  /** Where the library is stored; null while sign-in is being checked. */
  source: PartySource | null;
}

export function usePartyLibrary(): PartyLibraryApi {
  const sourceState = useSyncExternalStore(
    subscribePartySource,
    getPartySourceState,
    getServerPartySourceState,
  );
  const source = sourceState.phase === 'ready' ? sourceState.source : null;
  const repository = repositoryFor(source);
  const snapshot = useSyncExternalStore(
    repository?.subscribe ?? noopSubscribe,
    repository?.getSnapshot ?? serverSnapshot,
    serverSnapshot,
  );

  useEffect(() => {
    void ensurePartySource();
  }, []);

  useEffect(() => {
    if (repository) void repository.initialize();
  }, [repository]);

  const updateLibrary = useCallback(
    (transform: (current: PartyLibrary) => PartyLibrary) => repository
      ? repository.update(transform)
      : Promise.resolve({
          ok: false,
          error: undefined,
        }),
    [repository],
  );
  const refreshLibrary = useCallback(
    () => repository?.refresh() ?? Promise.resolve(),
    [repository],
  );
  const retryPartyStorage = useCallback(
    () => repository?.retry() ?? Promise.resolve(),
    [repository],
  );

  return {
    ...snapshot,
    updateLibrary,
    refreshLibrary,
    retryPartyStorage,
    source,
  };
}
