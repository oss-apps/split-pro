import type { NextApiRequest, NextApiResponse } from 'next';

import { env } from '~/env';
import handler from '~/pages/api/healthz';

jest.mock('~/env', () => ({ env: {} as { NEXT_PUBLIC_APP_VERSION?: string } }));

// `env` is the mock from above; the real one is read-only.
const mockEnv = env as { NEXT_PUBLIC_APP_VERSION?: string };

const createMockRes = () => {
  const res = {} as NextApiResponse;
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn().mockReturnValue(res);
  return res;
};

describe('/api/healthz', () => {
  afterEach(() => {
    delete mockEnv.NEXT_PUBLIC_APP_VERSION;
  });

  describe('GET requests', () => {
    it('responds with 200 ok for GET requests', () => {
      const req = { method: 'GET' } as NextApiRequest;
      const res = createMockRes();

      handler(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ status: 'ok' });
    });

    it('includes the app version when the build provides one', () => {
      mockEnv.NEXT_PUBLIC_APP_VERSION = 'v2.2.0';
      const req = { method: 'GET' } as NextApiRequest;
      const res = createMockRes();

      handler(req, res);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({ status: 'ok', version: 'v2.2.0' });
    });
  });

  describe('method validation', () => {
    it('rejects non-GET methods', () => {
      const req = { method: 'POST' } as NextApiRequest;
      const res = createMockRes();

      handler(req, res);

      expect(res.status).toHaveBeenCalledWith(405);
      expect((res.setHeader as jest.Mock).mock.calls).toContainEqual(['Allow', 'GET']);
    });
  });
});
