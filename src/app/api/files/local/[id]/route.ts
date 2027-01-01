import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { inTenant } from "@/server/action";
import { HttpError } from "@/server/errors";
import { requirePrincipal } from "@/server/principal";
import { localFiles, localPath } from "@/server/storage";
import { route } from "@/server/web";
/** Development only: stands in for the intake bucket. */
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  if (!localFiles()) throw new HttpError(404, "Not found");
  const p = await requirePrincipal();
  const { id } = await params;
  const row = await inTenant(p, async ({ db }) => (await db.query("select object_key from evidence where id = $1 and uploaded_by = $2 and status = 'uploading' union all select object_key from document_versions where id = $1 and uploaded_by = $2 and status = 'uploading' union all select object_key from message_files where id = $1 and uploaded_by = $2 and status = 'uploading' union all select object_key from vetting_files where id = $1 and uploaded_by = $2 and status = 'uploading'", [id, p.id])).rows[0]);
  if (!row || !req.body) throw new HttpError(404, "Not found");
  const target = localPath("intake", row.object_key);
  await mkdir(path.dirname(target), { recursive: true });
  await pipeline(Readable.fromWeb(req.body as never), createWriteStream(target));
}, true);
