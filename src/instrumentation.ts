export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { enableWal } = await import('./lib/prisma');
    await enableWal();

    if (process.env.ENABLE_WORKER !== 'false') {
      const { startDDNSScheduler } = await import('./lib/scheduler');
      startDDNSScheduler();
    }
  }
}
