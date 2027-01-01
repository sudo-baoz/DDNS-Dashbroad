/** Friday 25 December 2026, 10:24 UTC: the moment every demo screen shows. */
const NOW = Date.UTC(2026, 11, 25, 10, 24, 30);

/** Loaded with `node --require` for the demo app only: Date stands still, timers keep running. */
if (process.env.FREEZE_CLOCK === 'true') {
  const RealDate = Date;
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [NOW]));
    }
    static now() {
      return NOW;
    }
    // Next.js wraps Date and copies own properties only
    static parse = RealDate.parse;
    static UTC = RealDate.UTC;
  };
}

module.exports = { NOW };
