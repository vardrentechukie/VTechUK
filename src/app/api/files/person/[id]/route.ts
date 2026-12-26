import { requirePrincipal } from "@/server/principal";
import { personCopy } from "@/server/privacy";
import { route } from "@/server/web";
export const GET = route<{ params: Promise<{ id: string }> }>(async (_, { params }) => personCopy(await requirePrincipal(), (await params).id));
