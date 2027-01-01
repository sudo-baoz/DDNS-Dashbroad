// Shared by the server (src/lib/prisma.ts) and the scripts, which the Docker image runs without src/
const { PrismaBetterSqlite3 } = require('@prisma/adapter-better-sqlite3');
const { PrismaClient } = require('@prisma/client');
const { sqliteFile } = require('./datasource-url.cjs');

/**
 * The adapter runs everything on one connection, so a query sent while another request has a
 * transaction open would become part of it, and be lost without an error if that one rolls back.
 * Here such a query waits until the transaction has ended.
 */
class IsolatedSqlite extends PrismaBetterSqlite3 {
  async connect() {
    const adapter = await super.connect();
    /** @type {Promise<void> | null} */
    let open = null; // settles when the current transaction ends

    for (const method of /** @type {const} */ (['queryRaw', 'executeRaw', 'executeScript'])) {
      const run = /** @type {(arg: any) => Promise<any>} */ (adapter[method].bind(adapter));
      adapter[method] = async (/** @type {any} */ arg) => {
        while (open) await open;
        return run(arg);
      };
    }

    const start = adapter.startTransaction.bind(adapter);
    adapter.startTransaction = async (level) => {
      while (open) await open;
      /** @type {() => void} */
      let end = () => {};
      open = new Promise((resolve) => {
        end = () => {
          open = null;
          resolve();
        };
      });
      try {
        const tx = await start(level);
        for (const method of /** @type {const} */ (['commit', 'rollback'])) {
          const finish = tx[method].bind(tx);
          tx[method] = () => finish().finally(end);
        }
        return tx;
      } catch (err) {
        end();
        throw err;
      }
    };
    return adapter;
  }
}

/**
 * @param {string} url a file: URL; parameters of older releases such as connection_limit are ignored
 * @param {{ log?: ('warn' | 'error')[] }} [options]
 */
function createPrismaClient(url, options) {
  // Dates are stored as milliseconds, as by every earlier release; the adapter's default is text
  const adapter = new IsolatedSqlite({ url: sqliteFile(url) }, { timestampFormat: 'unixepoch-ms' });
  return new PrismaClient({ ...options, adapter });
}

module.exports = { createPrismaClient };
