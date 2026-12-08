import { z } from 'zod';

export const MAX_RECEIPT_ITEMS = 100;

export const receiptItemSchema = z.object({
  name: z.string().trim().min(1).max(160),
  amount: z
    .string()
    .regex(/^-?\d{1,12}(?:\.\d{1,4})?$/)
    .nullable(),
});

export const receiptFieldsSchema = z.object({
  total: z
    .string()
    .regex(/^\d{1,12}(?:\.\d{1,4})?$/)
    .nullable(),
  description: z.string().trim().min(1).max(160).nullable(),
  items: z.array(receiptItemSchema).max(MAX_RECEIPT_ITEMS).optional(),
});

export const receiptScanResponseSchema = z.object({ receipt: receiptFieldsSchema.nullable() });

export type ReceiptFields = z.infer<typeof receiptFieldsSchema>;
