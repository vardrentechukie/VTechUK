import { sendShareCode } from "@/server/evidence";
import { callerAddress, route } from "@/server/web";
export const POST = route<{ params: Promise<{ token: string }> }>(async (req, { params }) => sendShareCode((await params).token, callerAddress(req)), true);
