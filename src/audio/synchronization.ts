export type SyncTrigger =
  | 'manual' | 'first_session' | 'auto' | 'offline_return' | 'background' | 'network_recovery';

// Project only validated, still-current "ok" results from submitDigBatch.
export interface Receipt {
  submissionId: string;
  acceptedRawPower: number;
  acceptedDeltaMeters: number;
  alreadyApplied: boolean;
}

export interface SyncOutcome {
  receipts: readonly Receipt[];
  failed?: boolean;
  breakthrough?: boolean;
}

export type SyncOperation = Readonly<{ trigger: SyncTrigger }>;

export class SyncPolicy {
  private current?: SyncOperation;
  private readonly seen = new Set<string>();

  begin(trigger: SyncTrigger): SyncOperation {
    // Object identity also fences callbacks from another engine or owner.
    return this.current = Object.freeze({ trigger });
  }

  invalidate() {
    this.current = undefined;
  }

  finish(operation: SyncOperation, outcome: SyncOutcome) {
    if (!this.current || this.current !== operation) return;
    this.invalidate();
    let confirmed = false;
    for (const receipt of outcome.receipts) {
      const { submissionId, acceptedRawPower, acceptedDeltaMeters, alreadyApplied } = receipt;
      if (!submissionId || this.seen.has(submissionId)) continue;
      // Remember even suppressed confirmations. Beyond this window, the
      // server's alreadyApplied bit remains authoritative on every retry.
      this.seen.add(submissionId);
      if (this.seen.size > 128) this.seen.delete(this.seen.values().next().value!);
      if (alreadyApplied === false && Number.isSafeInteger(acceptedDeltaMeters) &&
          acceptedDeltaMeters > 0 && Number.isSafeInteger(acceptedRawPower) && acceptedRawPower > 0) {
        confirmed = true;
      }
    }
    const manual = operation.trigger === 'manual';
    if (operation.trigger === 'background' || outcome.breakthrough) return;
    if (confirmed) return { id: 'sync_success', offsetDb: manual ? 0 : -8 } as const;
    if (manual && outcome.failed) return { id: 'sync_unavailable', offsetDb: 0 } as const;
  }
}
