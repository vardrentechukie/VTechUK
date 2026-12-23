import { HttpError } from "@/server/errors";
import { openShare } from "@/server/evidence";
import { callerAddress, route } from "@/server/web";
export const GET = route<{ params: Promise<{ token: string }> }>(async (req, { params }) => {
  const share = await openShare((await params).token, callerAddress(req), true);
  if (!share?.file) throw new HttpError(404, "This link is not valid, or has expired");
  return share.file;
});
