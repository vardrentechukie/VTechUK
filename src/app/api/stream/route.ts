import { listen } from "@/server/live";
import { requirePrincipal } from "@/server/principal";
import { route } from "@/server/web";

export const dynamic = "force-dynamic";
/** Tells an open screen that something in its organisation changed. Closes after 25 minutes so the browser reconnects and is checked again. */
export const GET = route(async (req) => {
  const p = await requirePrincipal();
  const encoder = new TextEncoder();
  let stop = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const write = (text: string) => { try { controller.enqueue(encoder.encode(text)); } catch { stop(); } };
      const off = listen(p.organisationId, (topic) => write(`data: ${topic}\n\n`));
      const beat = setInterval(() => write(": still here\n\n"), 20_000);
      const end = setTimeout(() => stop(), 25 * 60_000);
      stop = () => { off(); clearInterval(beat); clearTimeout(end); stop = () => {}; try { controller.close(); } catch { /* already closed */ } };
      req.signal.addEventListener("abort", () => stop());
      write("retry: 3000\ndata: hello\n\n");
    },
    cancel() { stop(); },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-store, no-transform", "x-accel-buffering": "no" } });
});
