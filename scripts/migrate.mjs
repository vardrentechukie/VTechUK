// Applies sql/*.sql in order, each once, in a transaction. Run as the owner (OWNER_DATABASE_URL), never as the application.
// If APP_DB_PASSWORD or PLATFORM_DB_PASSWORD is set, it also sets that role's login password. The roles are created here, in SQL,
// because users created with `gcloud sql users create` join cloudsqlsuperuser and could create roles and databases.
import { readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import pg from "pg";

const url = process.env.OWNER_DATABASE_URL;
if (!url) { console.error("Set OWNER_DATABASE_URL to the owner role."); process.exit(1); }
const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("select pg_advisory_lock(727274)");
  await client.query("create table if not exists schema_migrations (name text primary key, sha256 text not null, applied_at timestamptz not null default now())");
  const dir = new URL("../sql/", import.meta.url);
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(new URL(name, dir), "utf8");
    const sha = createHash("sha256").update(sql).digest("hex");
    const { rows } = await client.query("select sha256 from schema_migrations where name = $1", [name]);
    if (rows[0]) {
      if (rows[0].sha256 !== sha) throw new Error(`${name} was changed after it was applied. Add a new migration instead.`);
      continue;
    }
    await client.query("begin");
    await client.query(sql);
    await client.query("insert into schema_migrations (name, sha256) values ($1, $2)", [name, sha]);
    await client.query("commit");
    console.log(`applied ${name}`);
  }
  for (const [role, password] of [["vardren_app", process.env.APP_DB_PASSWORD], ["vardren_platform", process.env.PLATFORM_DB_PASSWORD]]) {
    if (password) await client.query(`alter role ${role} login password ${client.escapeLiteral(password)}`);
  }
  if (process.env.FIRST_PLATFORM_ADMIN) {
    await client.query("insert into platform_admins (email) values (lower($1)) on conflict do nothing", [process.env.FIRST_PLATFORM_ADMIN]);
  }
  // For Vardren staff who lost their phone and their recovery codes. They still need their password, and set a new app up at the next sign-in.
  if (process.env.RESET_PLATFORM_MFA) {
    const who = process.env.RESET_PLATFORM_MFA.toLowerCase(), done = await client.query("update platform_logins set totp_secret = null, totp_on_at = null, recovery = '{}' where email = $1", [who]);
    await client.query("delete from platform_sessions where email = $1", [who]);
    await client.query("insert into platform_audit (actor, action, detail) values ('database owner', 'mfa.reset', $1)", [JSON.stringify({ email: who, found: done.rowCount })]);
  }
  console.log("schema is up to date");
} catch (error) {
  await client.query("rollback").catch(() => {});
  console.error(error);
  process.exitCode = 1;
} finally {
  await client.end();
}
