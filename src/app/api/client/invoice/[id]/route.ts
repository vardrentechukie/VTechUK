import { clientFile } from "@/server/clients";
import { pdfResponse, route } from "@/server/web";
/** Not signed in (or the session has run out): send the person to the sign-in page rather than a raw error. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  const f = await clientFile((await params).id);
  if (!f) return Response.redirect(new URL("/client", req.url), 303);
  return pdfResponse(f.name, f.bytes);
});
