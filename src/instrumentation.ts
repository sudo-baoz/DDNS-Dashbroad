export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { requireEncryptionKey } = await import('../scripts/encryption-key.cjs');
    const { requireAdminPassword } = await import('./lib/session');
    try {
      requireEncryptionKey();
      requireAdminPassword();
    } catch (err: any) {
      // Next.js only logs an error thrown here and then hangs, so stop the process
      console.error(`[PulseDNS] Not starting: ${err.message}`);
      process.exit(1);
    }
    const { enableWal } = await import('./lib/prisma');
    await enableWal();

    if (process.env.ENABLE_WORKER !== 'false') {
      const { startDDNSScheduler } = await import('./lib/scheduler');
      startDDNSScheduler();
    }
  }
}
