// Research ledger only. Equivalence of a replay is checked before generation
// routing. The caller must already have verified identity and fair-play limits.
type Work = { uid: string; world: number; id: string; raw: number };
export class AccountHistory {
  private receipts = new Map<
    string,
    { work: Work; confirmed: number; deferred: number; archive: boolean }
  >();
  lifetime = 0;
  ranked = 0;
  historical = 0;
  constructor(
    readonly owner: string,
    public world: number,
  ) {}
  enterNext() {
    this.world++;
    this.ranked = 0;
  }
  record(authenticated: string, w: Work, verified: number) {
    if (
      authenticated !== this.owner ||
      w.uid !== authenticated ||
      !w.id ||
      !Number.isSafeInteger(w.world) ||
      w.world < 1 ||
      w.world > this.world ||
      !Number.isSafeInteger(w.raw) ||
      w.raw < 1 ||
      w.raw > 1000000
    )
      throw Error('invalid');
    const key = JSON.stringify([w.world, w.id]);
    const saved = this.receipts.get(key);
    if (saved) {
      if (saved.work.raw !== w.raw) throw Error('conflicting replay');
      return saved;
    }
    if (!Number.isSafeInteger(verified) || verified < 0 || verified > w.raw)
      throw Error('invalid allowance');
    const receipt = Object.freeze({
      work: Object.freeze({ ...w }),
      confirmed: verified,
      deferred: w.raw - verified,
      archive: w.world < this.world,
    });
    this.receipts.set(key, receipt);
    this.lifetime += verified;
    if (receipt.archive) this.historical += verified;
    else this.ranked += verified;
    return receipt;
  }
}
