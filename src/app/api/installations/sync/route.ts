import { z } from "zod";
import {
  parseOptionalJsonBody,
  validateWithSchema,
  withApiHandler,
} from "@/lib/api/handler";
import { requireAuthSession } from "@/lib/auth/session";
import { syncUserInstallationsAndRepos } from "@/lib/github/sync-service";

const syncBodySchema = z
  .object({
    installationId: z.coerce.number().int().positive().optional(),
  })
  .strict();

export const POST = withApiHandler(async (req, ctx) => {
  const session = await requireAuthSession(req);
  ctx.ids.user_id = session.user.id;

  const rawBody = await parseOptionalJsonBody(req);
  const body = validateWithSchema(syncBodySchema, rawBody);

  const result = await syncUserInstallationsAndRepos(
    session.user.id,
    body.installationId,
  );

  return {
    status: 200,
    message: "GitHub installations and eligible repositories synchronized.",
    data: result,
  };
});
