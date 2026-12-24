import { adminRouter } from "./router/admin";
import { chatRouter } from "./router/chat";
import { courierRouter } from "./router/courier";
import { kitchenRouter } from "./router/kitchen";
import { meRouter } from "./router/me";
import { orderRouter } from "./router/order";
import { restaurantRouter } from "./router/restaurant";
import { createCallerFactory, createTRPCRouter } from "./trpc";

export const appRouter = createTRPCRouter({
  me: meRouter,
  restaurant: restaurantRouter,
  order: orderRouter,
  kitchen: kitchenRouter,
  courier: courierRouter,
  admin: adminRouter,
  chat: chatRouter,
});

export const createCaller = createCallerFactory(appRouter);

// export type definition of API
export type AppRouter = typeof appRouter;
