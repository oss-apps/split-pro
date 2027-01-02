import type { NextApiRequest, NextApiResponse } from 'next';

import { env } from '~/env';

/**
 * Liveness check. Deliberately does not touch the database (or any other external
 * dependency) - an orchestrator restarting this process would not fix a database
 * outage, and could cause cascading restarts across all replicas at once. See
 * `/api/readyz` for a database-aware check suitable for readiness/traffic routing.
 *
 * When the build knows its release version (`NEXT_PUBLIC_APP_VERSION`, set by the official
 * Docker image) it is included, so monitoring tools can read the running version without
 * scraping the frontend bundle.
 */
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  if ('GET' !== req.method) {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ status: 'error', message: 'Method not allowed' });
  }

  const version = env.NEXT_PUBLIC_APP_VERSION;
  return res.status(200).json(version ? { status: 'ok', version } : { status: 'ok' });
}
