import { groupRouter } from '~/server/api/routers/group';
import { createTRPCRouter } from '~/server/api/trpc';

import { bankTransactionsRouter } from './routers/bankTransactions';
import { expenseRouter } from './routers/expense';
import { participantGroupRouter } from './routers/participantGroup';
import { settlementRouter } from './routers/settlement';
import { userRouter } from './routers/user';

/**
 * This is the primary router for your server.
 *
 * All routers added in /api/routers should be manually added here.
 */
export const appRouter = createTRPCRouter({
  group: groupRouter,
  user: userRouter,
  bankTransactions: bankTransactionsRouter,
  expense: expenseRouter,
  participantGroup: participantGroupRouter,
  settlement: settlementRouter,
});

// Export type definition of API
export type AppRouter = typeof appRouter;
