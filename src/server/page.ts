import "server-only";
import { notFound } from "next/navigation";
import { HttpError } from "./errors";
/** Pages show the same "not found" whether something is missing or off limits. */
export async function orNotFound<T>(work: Promise<T>): Promise<T> {
  try { return await work; } catch (error) {
    if ((error instanceof HttpError && [403, 404].includes(error.status)) || (error as { code?: string }).code === "22P02") notFound();
    throw error;
  }
}
