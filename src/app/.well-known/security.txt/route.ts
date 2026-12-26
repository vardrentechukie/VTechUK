import { published } from "@/server/vardren";
export const dynamic = "force-dynamic";
/** Where someone who finds a weakness should write. */
export async function GET() { const c = await published(), to = c && (c.support_email || c.privacy_email); return to ? new Response(`Contact: mailto:${to}\nExpires: ${new Date(Date.now() + 180 * 86_400_000).toISOString()}\nPreferred-Languages: en\n`, { headers: { "content-type": "text/plain; charset=utf-8" } }) : new Response("Not found", { status: 404 }); }
