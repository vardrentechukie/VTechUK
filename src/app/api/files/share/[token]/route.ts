import { cookies } from "next/headers";
import { HttpError } from "@/server/errors";
import { openShare, shareCookie } from "@/server/evidence";
import { callerAddress, route } from "@/server/web";
export const GET = route<{ params: Promise<{ token: string }> }>(async (req, { params }) => {
  const share = await openShare((await params).token, callerAddress(req), (await cookies()).get(shareCookie)?.value, true);
  if (!share?.response) throw new HttpError(404, "This link is not valid, or has expired");
  return share.response;
});
