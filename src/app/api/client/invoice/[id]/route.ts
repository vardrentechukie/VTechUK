import { clientFile } from "@/server/clients";
import { pdfResponse, route } from "@/server/web";
/** Not signed in (or the session has run out): send the person to the sign-in page rather than a raw error. */
export const GET = route<{ params: Promise<{ id: string }> }>(async (_req, { params }) => {
  const f = await clientFile((await params).id);
  // A relative address: behind the load balancer req.url is the container's own address, not the one the customer used.
  if (!f) return new Response(null, { status: 303, headers: { Location: "/client" } });
  return pdfResponse(f.name, f.bytes);
});
