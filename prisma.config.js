// The Prisma CLI no longer reads .env by itself. Variables that are already set win.
require('@next/env').loadEnvConfig(process.cwd(), false, { info() {}, error: console.error });

module.exports = {
  schema: 'prisma/schema.prisma',
  datasource: { url: process.env.DATABASE_URL ?? '' }, // empty while building: "generate" needs none
};
