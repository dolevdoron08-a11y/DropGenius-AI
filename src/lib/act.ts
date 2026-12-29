import type { z } from "zod";
import type { Ctx } from "./context";
export interface Action<S extends z.ZodType = z.ZodType> { input: S; run: (ctx: Ctx, i: z.infer<S>) => Promise<unknown>; /** Requests per minute. */ rate?: number; admin?: boolean }
export const act = <S extends z.ZodType>(a: Action<S>) => a as unknown as Action;
