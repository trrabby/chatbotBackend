import { PrismaClient } from "@prisma/client";
// Single Prisma client for the chatbot's OWN database only.
export const prisma = new PrismaClient();
