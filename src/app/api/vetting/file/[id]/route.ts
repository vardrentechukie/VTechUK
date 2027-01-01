import { createWriteStream } from "node:fs";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { localUploadKey } from "@/server/candidate";
import { HttpError } from "@/server/errors";
import { localFiles, localPath } from "@/server/storage";
import { route } from "@/server/web";
/** Development only: stands in for the intake bucket for files sent from a vetting page. */
export const PUT = route<{ params: Promise<{ id: string }> }>(async (req, { params }) => {
  if (!localFiles()) throw new HttpError(404, "Not found");
  const key = await localUploadKey(req.headers.get("x-vetting-token") ?? "", (await params).id);
  if (!key || !req.body) throw new HttpError(404, "Not found");
  const target = localPath("intake", key);
  await mkdir(path.dirname(target), { recursive: true });
  await pipeline(Readable.fromWeb(req.body as never), createWriteStream(target));
}, true);
