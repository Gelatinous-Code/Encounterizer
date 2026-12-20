'use client';

// CF-3.5 temporary import panel. Delete this component (and
// src/lib/party-cloud-import.ts) once browser parties are retired.

import { ChevronDown, HardDriveUpload, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { getCloudPartyLibraryRepository } from '@/app/hooks/usePartyLibrary';
import { createCloudPartyApi } from '@/lib/cloud-party-api';
import {
  importBrowserParties,
  planBrowserImport,
  undoBrowserImport,
  type ImportCandidate,
  type ImportedParty,
} from '@/lib/party-cloud-import';
import { IndexedDbPartyDocumentStore } from '@/lib/party-indexeddb';
import { readLegacyPartyData } from '@/lib/party-migration';

type Phase =
  | { kind: 'idle' }
  | { kind: 'reading' }
  | { kind: 'preview'; candidates: ImportCandidate[] }
  | { kind: 'importing' }
  | { kind: 'done'; imported: ImportedParty[]; error: string | null }
  | { kind: 'undoing' }
  | { kind: 'undone'; message: string };

function heroes(count: number): string {
  return `${count} hero${count === 1 ? '' : 'es'}`;
}

async function readBrowserDocument(): Promise<unknown> {
  const store = new IndexedDbPartyDocumentStore();
  try {
    return await store.read();
  } finally {
    store.close();
  }
}

export default function PartyBrowserImport({
  campaignId,
  campaignName,
}: {
  campaignId: string;
  campaignName: string;
}) {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const busy = phase.kind === 'reading' || phase.kind === 'importing' || phase.kind === 'undoing';

  async function refreshLibrary(): Promise<void> {
    await getCloudPartyLibraryRepository(campaignId)?.refresh();
  }

  async function preview(): Promise<void> {
    setError('');
    setPhase({ kind: 'reading' });
    try {
      const plan = planBrowserImport(await readBrowserDocument(), readLegacyPartyData);
      if (!plan.ok) {
        setError(plan.message);
        setPhase({ kind: 'idle' });
        return;
      }
      setSelected(new Set(plan.candidates.filter((c) => c.selectedByDefault).map((c) => c.party.id)));
      setPhase({ kind: 'preview', candidates: plan.candidates });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Browser parties could not be read.');
      setPhase({ kind: 'idle' });
    }
  }

  async function runImport(candidates: ImportCandidate[]): Promise<void> {
    const parties = candidates.filter((c) => selected.has(c.party.id)).map((c) => c.party);
    setPhase({ kind: 'importing' });
    const result = await importBrowserParties(createCloudPartyApi(campaignId), campaignId, parties);
    await refreshLibrary();
    setPhase({
      kind: 'done',
      imported: result.imported,
      error: result.error
        ? `Stopped at “${result.failedPartyName}”: ${result.error.message}`
        : null,
    });
  }

  async function undo(imported: ImportedParty[]): Promise<void> {
    setPhase({ kind: 'undoing' });
    const result = await undoBrowserImport(createCloudPartyApi(campaignId), imported);
    await refreshLibrary();
    const parts = [`Removed ${result.removed.length} imported part${result.removed.length === 1 ? 'y' : 'ies'}.`];
    if (result.kept.length > 0) {
      parts.push(`Kept ${result.kept.map((entry) => `“${entry.name}”`).join(', ')} because ${result.kept.length === 1 ? 'it was' : 'they were'} changed after the import or could not be removed.`);
    }
    setPhase({ kind: 'undone', message: parts.join(' ') });
  }

  return (
    <details className="disclosure-panel disclosure-panel-flush">
      <summary id="party-import-summary">
        <span className="disclosure-summary-copy">
          <HardDriveUpload size={18} aria-hidden="true" />
          <span>
            <strong>Bring parties from this browser</strong>
            <small>Copy parties saved on this device into {campaignName}. The browser copies stay untouched.</small>
          </span>
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <div className="space-y-3 p-3 text-sm" aria-live="polite">
        {error && <p role="alert" className="field-error">{error}</p>}

        {(phase.kind === 'idle' || phase.kind === 'reading') && (
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => void preview()}>
            {phase.kind === 'reading' ? 'Reading this browser…' : 'Show parties in this browser'}
          </button>
        )}

        {phase.kind === 'preview' && (
          phase.candidates.length === 0 ? (
            <p>This browser has no saved parties to import.</p>
          ) : (
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault();
                void runImport(phase.candidates);
              }}
            >
              <fieldset className="space-y-2">
                <legend className="font-semibold">Choose parties to copy into {campaignName}</legend>
                {phase.candidates.map(({ party }) => (
                  <label key={party.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={selected.has(party.id)}
                      onChange={(event) => setSelected((current) => {
                        const next = new Set(current);
                        if (event.target.checked) next.add(party.id);
                        else next.delete(party.id);
                        return next;
                      })}
                    />
                    <span>
                      {party.name} · {heroes(party.members.length)}
                      {party.archivedAt !== undefined ? ' · archived' : ''}
                    </span>
                  </label>
                ))}
              </fieldset>
              <p className="field-hint">
                Importing the same unchanged party twice does not make a duplicate. You can undo this import right after it finishes.
              </p>
              <button type="submit" className="btn-primary" disabled={selected.size === 0}>
                Import {selected.size} part{selected.size === 1 ? 'y' : 'ies'}
              </button>
            </form>
          )
        )}

        {phase.kind === 'importing' && <p>Importing into {campaignName}…</p>}
        {phase.kind === 'undoing' && <p>Undoing the import…</p>}

        {phase.kind === 'done' && (
          <div className="space-y-2">
            {phase.error && <p role="alert" className="field-error">{phase.error}</p>}
            <p>
              {phase.imported.length === 0
                ? 'Nothing was imported.'
                : `Imported ${phase.imported.map((entry) => `“${entry.party.name}”`).join(', ')} into ${campaignName}.`}
              {phase.imported.some((entry) => entry.alreadyImported)
                ? ' Parties that were already imported earlier were left as they are.'
                : ''}
            </p>
            {phase.imported.some((entry) => !entry.alreadyImported) && (
              <button type="button" className="btn-ghost" onClick={() => void undo(phase.imported)}>
                <RotateCcw size={16} aria-hidden="true" />
                Undo this import
              </button>
            )}
          </div>
        )}

        {phase.kind === 'undone' && <p>{phase.message}</p>}
      </div>
    </details>
  );
}
