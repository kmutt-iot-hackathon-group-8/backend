import { Prisma, PrismaClient } from "@prisma/client";

export const db = new PrismaClient();

export function isDuplicate(error) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}
