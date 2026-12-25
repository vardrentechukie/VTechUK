import { closeClient } from "@/server/clients";
import { route } from "@/server/web";
export const POST = route(async () => { await closeClient(); }, true);
