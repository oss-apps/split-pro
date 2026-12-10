import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { type NextApiRequest, type NextApiResponse } from 'next';
import sharp from 'sharp';

import { scanReceipt } from '~/server/receiptScan';
import { handleUpload } from '~/server/upload';
import { getUploadDir } from '~/server/uploads';

jest.mock('~/env', () => ({
  env: {
    RECEIPT_MODEL_URL: 'http://127.0.0.1:11434/v1',
    RECEIPT_MODEL_NAME: 'receipt-model',
    UPLOAD_MAX_FILE_SIZE_MB: 10,
  },
}));

jest.mock('~/server/uploads', () => ({ getUploadDir: jest.fn() }));

const makeImage = () =>
  sharp({ create: { width: 10, height: 20, channels: 3, background: 'white' } })
    .png()
    .toBuffer();

const mockCompletion = (total: string, items?: unknown[]) =>
  jest.spyOn(globalThis, 'fetch').mockResolvedValue(
    Response.json({
      choices: [
        { message: { content: JSON.stringify({ total, description: 'RECEIPT SHOP', items }) } },
      ],
    }),
  );

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

describe('scanReceipt', () => {
  it('drops an invalid total and keeps the merchant suggestion', async () => {
    mockCompletion('not an amount');

    await expect(scanReceipt(await makeImage())).resolves.toEqual({
      total: null,
      description: 'RECEIPT SHOP',
    });
  });

  it('sends a JPEG to the configured model', async () => {
    const fetch = mockCompletion('12.34');

    await expect(scanReceipt(await makeImage())).resolves.toEqual({
      total: '12.34',
      description: 'RECEIPT SHOP',
    });

    const body = fetch.mock.calls[0]?.[1]?.body;
    assert('string' === typeof body);
    expect(JSON.parse(body).messages[1].content[1]).toEqual({
      type: 'image_url',
      image_url: { url: expect.stringMatching(/^data:image\/jpeg;base64,\/9j\//) },
    });
  });

  it('keeps discounts and unreadable prices while dropping invalid item names', async () => {
    mockCompletion('12.34', [
      { name: 'Coffee', amount: '13.34' },
      { name: 'Discount', amount: '-1.00' },
      { name: 'Cake', amount: 'unreadable' },
      { name: '', amount: '3' },
    ]);

    await expect(scanReceipt(await makeImage())).resolves.toMatchObject({
      items: [
        { name: 'Coffee', amount: '13.34' },
        { name: 'Discount', amount: '-1.00' },
        { name: 'Cake', amount: null },
      ],
    });
  });

  it('returns no suggestions when the endpoint rejects the image', async () => {
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(null, { status: 400 }));
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(scanReceipt(await makeImage())).resolves.toBeNull();

    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe('receipt scan upload', () => {
  const startScan = (image: Buffer) => {
    const body = Buffer.concat([
      Buffer.from(
        '--receipt\r\nContent-Disposition: form-data; name="file"; filename="receipt.png"\r\n' +
          'Content-Type: image/png\r\n\r\n',
      ),
      image,
      Buffer.from('\r\n--receipt--\r\n'),
    ]);
    const request = Object.assign(Readable.from([body]), {
      headers: {
        'content-type': 'multipart/form-data; boundary=receipt',
        'content-length': String(body.length),
        'x-splitpro-scan-receipt': '1',
      },
    });
    const response = Object.assign(new EventEmitter(), {
      status: jest.fn().mockReturnThis(),
      json: jest.fn(),
    });
    const done = handleUpload(
      request as unknown as NextApiRequest,
      response as unknown as NextApiResponse,
      1,
    );
    return { response, done };
  };

  it('returns suggestions without writing an attachment', async () => {
    mockCompletion('12.34');
    const { response, done } = startScan(await makeImage());
    await done;

    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.json).toHaveBeenCalledWith({
      receipt: { total: '12.34', description: 'RECEIPT SHOP' },
    });
    expect(getUploadDir).not.toHaveBeenCalled();
    expect(response.listenerCount('close')).toBe(0);
  });

  it('reports a busy scan and cancels the provider request on disconnect', async () => {
    const fetch = mockCompletion('12.34');
    const started = new Promise<AbortSignal>((resolve) => {
      fetch.mockImplementationOnce(async (_url, options) => {
        const signal = options?.signal;
        assert(signal);
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Scan canceled')), {
            once: true,
          });
          resolve(signal);
        });
      });
    });

    const image = await makeImage();
    const first = startScan(image);
    const signal = await started;
    const second = startScan(image);
    await second.done;
    expect(second.response.status).toHaveBeenCalledWith(503);

    first.response.emit('close');
    await first.done;
    expect(signal.aborted).toBe(true);
    expect(first.response.json).not.toHaveBeenCalled();
    expect(getUploadDir).not.toHaveBeenCalled();
    await expect(scanReceipt(image)).resolves.toMatchObject({ total: '12.34' });
  });
});
