/** @jest-environment jsdom */

import { fireEvent, screen, waitFor } from '@testing-library/react';

import { ImportReceipt } from '~/components/AddExpense/ImportReceipt';
import { useAddExpenseStore } from '~/store/addStore';
import { renderWithProviders } from '~/tests/helpers/render';
import { importReceipt, uploadImage } from '~/utils/imageUpload';

jest.mock('~/utils/imageUpload', () => ({
  importReceipt: jest.fn(),
  uploadImage: jest.fn(),
  validateUploadSize: () => true,
}));

const mockScan = jest.mocked(importReceipt);
const mockUpload = jest.mocked(uploadImage);
const revokeObjectURL = jest.fn();

beforeEach(() => {
  mockScan.mockReset();
  mockUpload.mockReset();
  revokeObjectURL.mockClear();
  Object.defineProperties(URL, {
    createObjectURL: { configurable: true, value: () => 'blob:receipt' },
    revokeObjectURL: { configurable: true, value: revokeObjectURL },
  });
});

const selectPhoto = () => {
  const file = new File(['receipt'], 'receipt.png', { type: 'image/png' });
  fireEvent.change(screen.getByLabelText('Scan receipt', { selector: 'input' }), {
    target: { files: [file] },
  });
  return file;
};

describe('ImportReceipt', () => {
  it('discloses the transfer, retries with the same photo, and uploads only on Apply', async () => {
    const payer = { id: 1, name: 'Alice', image: null };
    const friend = { id: 2, name: 'Bob', image: null };
    const { actions } = useAddExpenseStore.getState();
    actions.setPaidBy(payer);
    actions.setParticipants([payer, friend]);
    mockScan.mockResolvedValueOnce('busy').mockResolvedValueOnce({
      description: 'Cafe',
      total: '12.34',
      items: [{ name: 'Lunch', amount: '12.34' }],
    });
    mockUpload.mockResolvedValue('1/receipt.webp');

    renderWithProviders(
      <ImportReceipt onAmount={({ bigIntValue }) => actions.setAmount(bigIntValue)} />,
    );
    const file = selectPhoto();

    expect(screen.getByText(/a copy leaves this SplitPro instance/)).toBeVisible();
    expect(mockScan).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Scan receipt' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry scan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Split by item' }));
    expect(mockScan.mock.calls.map(([photo]) => photo)).toEqual([file, file]);
    expect(mockUpload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Shared by: Everyone'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Alice' }));
    expect(screen.getByRole('button', { name: 'Apply split' })).toBeDisabled();
    expect(screen.getByText(/at least one person other than the payer/)).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.click(screen.getByRole('button', { name: 'Apply receipt' }));
    await waitFor(() => {
      expect(useAddExpenseStore.getState()).toMatchObject({
        fileKey: '1/receipt.webp',
        description: 'Cafe',
        amount: 1234n,
      });
    });
    expect(mockUpload).toHaveBeenCalledTimes(1);
    expect(mockUpload.mock.calls[0]?.[0]).toBe(file);
    expect(useAddExpenseStore.getState().fileUpload).toBeUndefined();
  });

  it('cancels extraction and keeps the existing attachment when review is closed', async () => {
    const { actions } = useAddExpenseStore.getState();
    actions.setFileKey('1/existing.webp');
    mockScan.mockImplementation(
      (_file, signal) =>
        new Promise<null>((resolve) => {
          signal.addEventListener('abort', () => resolve(null), { once: true });
        }),
    );

    renderWithProviders(<ImportReceipt onAmount={jest.fn()} />);
    selectPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Scan receipt' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mockScan.mock.calls[0]?.[1].aborted).toBe(true);
    expect(mockUpload).not.toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:receipt');
    expect(useAddExpenseStore.getState().fileKey).toBe('1/existing.webp');
    expect(useAddExpenseStore.getState().fileUpload).toBeUndefined();
  });

  it('keeps the photo available for retry or manual entry when scans fail', async () => {
    mockScan
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ description: null, total: null, items: [] })
      .mockRejectedValueOnce(new Error('Scan request failed'));

    renderWithProviders(<ImportReceipt onAmount={jest.fn()} />);
    const file = selectPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Scan receipt' }));

    fireEvent.click(await screen.findByRole('button', { name: 'Retry scan' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Retry scan' }));
    expect(await screen.findByRole('button', { name: 'Retry scan' })).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Could not scan receipt');
    expect(mockScan.mock.calls.map(([photo]) => photo)).toEqual([file, file, file]);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    expect(mockUpload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Enter details manually' }));
    expect(screen.getByRole('button', { name: 'Apply receipt' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Retry scan' })).not.toBeInTheDocument();
  });

  it('leaves the draft unchanged after a failed attachment upload', async () => {
    const { actions } = useAddExpenseStore.getState();
    actions.setFileKey('1/existing.webp');
    actions.setDescription('Existing expense');
    mockScan.mockResolvedValue({ description: 'Cafe', total: '12.34' });
    mockUpload
      .mockRejectedValueOnce(new Error('Upload failed'))
      .mockResolvedValue('1/receipt.webp');
    const onAmount = jest.fn();

    renderWithProviders(<ImportReceipt onAmount={onAmount} />);
    selectPhoto();
    fireEvent.click(screen.getByRole('button', { name: 'Scan receipt' }));
    const apply = await screen.findByRole('button', { name: 'Apply receipt' });
    fireEvent.click(apply);
    await waitFor(() => expect(apply).toBeEnabled());

    expect(screen.getByRole('dialog')).toBeVisible();
    expect(useAddExpenseStore.getState()).toMatchObject({
      fileKey: '1/existing.webp',
      description: 'Existing expense',
    });
    expect(onAmount).not.toHaveBeenCalled();

    fireEvent.click(apply);
    await waitFor(() => expect(useAddExpenseStore.getState().fileKey).toBe('1/receipt.webp'));
    expect(onAmount).toHaveBeenCalledWith(expect.objectContaining({ bigIntValue: 1234n }));
  });
});
