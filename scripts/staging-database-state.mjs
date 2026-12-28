import { createHash } from "node:crypto";

export const LEGACY_PUBLIC_TABLES = Object.freeze([
  "app_users",
  "audit_logs",
  "client_projects",
  "crm_account_relationships",
  "crm_accounts",
  "crm_contacts",
  "crm_notes",
  "divisions",
  "permissions",
  "role_permissions",
  "roles",
  "user_roles",
]);

const identifier = (value) => `"${String(value).replaceAll('"', '""')}"`;

export async function captureDatabaseState(client) {
  const schemas = (await client.query(
    `SELECT schema_name FROM information_schema.schemata
      WHERE schema_name <> 'information_schema' AND left(schema_name, 3) <> 'pg_'
      ORDER BY schema_name`,
  )).rows.map((row) => row.schema_name);

  const schemaOwners = (await client.query(
    `SELECT n.nspname AS schema, pg_get_userbyid(n.nspowner) AS owner, n.nspacl::text AS acl
       FROM pg_namespace n
      WHERE n.nspname <> 'information_schema' AND left(n.nspname, 3) <> 'pg_'
      ORDER BY n.nspname`,
  )).rows;

  const tables = (await client.query(
    `SELECT n.nspname AS schema, c.relname AS name, c.relkind AS kind,
            pg_get_userbyid(c.relowner) AS owner,
            c.relrowsecurity AS rls_enabled,
            c.relforcerowsecurity AS rls_forced,
            c.relacl::text AS acl
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public', 'auth', 'drizzle')
        AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      ORDER BY n.nspname, c.relname`,
  )).rows;

  const columns = (await client.query(
    `SELECT n.nspname AS schema, c.relname AS table_name, a.attnum AS ordinal,
            a.attname AS name, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type,
            NOT a.attnotnull AS nullable, pg_get_expr(d.adbin, d.adrelid) AS default,
            a.attidentity AS identity, a.attgenerated AS generated
       FROM pg_attribute a
       JOIN pg_class c ON c.oid = a.attrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       LEFT JOIN pg_attrdef d ON d.adrelid = c.oid AND d.adnum = a.attnum
      WHERE n.nspname IN ('public', 'auth', 'drizzle')
        AND c.relkind IN ('r', 'p') AND a.attnum > 0 AND NOT a.attisdropped
      ORDER BY n.nspname, c.relname, a.attnum`,
  )).rows;

  const constraints = (await client.query(
    `SELECT n.nspname AS schema, c.relname AS table_name, con.conname AS name,
            con.contype AS type, con.convalidated AS validated,
            pg_get_constraintdef(con.oid, true) AS definition
       FROM pg_constraint con
       JOIN pg_class c ON c.oid = con.conrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname IN ('public', 'auth', 'drizzle')
      ORDER BY n.nspname, c.relname, con.conname`,
  )).rows;

  const indexes = (await client.query(
    `SELECT schemaname AS schema, tablename AS table_name,
            indexname AS name, indexdef AS definition
       FROM pg_indexes WHERE schemaname IN ('public', 'auth', 'drizzle')
      ORDER BY schemaname, tablename, indexname`,
  )).rows;

  const policies = (await client.query(
    `SELECT schemaname AS schema, tablename AS table_name, policyname AS name,
            permissive, roles, cmd, qual, with_check
       FROM pg_policies WHERE schemaname IN ('public', 'auth', 'drizzle')
      ORDER BY schemaname, tablename, policyname`,
  )).rows;

  const authNonTableObjects = (await client.query(
    `SELECT n.nspname AS schema, 'routine' AS kind, p.proname AS name,
            pg_get_function_identity_arguments(p.oid) AS identity
       FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'auth'
     UNION ALL
     SELECT n.nspname AS schema, 'type' AS kind, t.typname AS name, t.typtype::text AS identity
       FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'auth' AND t.typrelid = 0 AND t.typelem = 0 AND t.typtype IN ('d', 'e', 'r', 'm')
     UNION ALL
     SELECT n.nspname AS schema, 'trigger' AS kind, t.tgname AS name, c.relname AS identity
       FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'auth' AND NOT t.tgisinternal
     UNION ALL
     SELECT n.nspname AS schema, 'operator' AS kind, o.oprname AS name,
            format_type(o.oprleft, NULL) || ',' || format_type(o.oprright, NULL) AS identity
       FROM pg_operator o JOIN pg_namespace n ON n.oid = o.oprnamespace
      WHERE n.nspname = 'auth'
     UNION ALL
     SELECT n.nspname AS schema, 'collation' AS kind, c.collname AS name, c.collprovider::text AS identity
       FROM pg_collation c JOIN pg_namespace n ON n.oid = c.collnamespace
      WHERE n.nspname = 'auth'
     UNION ALL
     SELECT n.nspname AS schema, 'conversion' AS kind, c.conname AS name, c.conproc::text AS identity
       FROM pg_conversion c JOIN pg_namespace n ON n.oid = c.connamespace
      WHERE n.nspname = 'auth'
     UNION ALL
     SELECT n.nspname AS schema, 'operator-class' AS kind, o.opcname AS name, o.opcmethod::text AS identity
       FROM pg_opclass o JOIN pg_namespace n ON n.oid = o.opcnamespace
      WHERE n.nspname = 'auth'
     UNION ALL
     SELECT n.nspname AS schema, 'operator-family' AS kind, o.opfname AS name, o.opfmethod::text AS identity
       FROM pg_opfamily o JOIN pg_namespace n ON n.oid = o.opfnamespace
      WHERE n.nspname = 'auth'
     UNION ALL
     SELECT n.nspname AS schema, 'text-search-config' AS kind, o.cfgname AS name, o.cfgparser::text AS identity
       FROM pg_ts_config o JOIN pg_namespace n ON n.oid = o.cfgnamespace
      WHERE n.nspname = 'auth'
     UNION ALL
     SELECT n.nspname AS schema, 'text-search-dictionary' AS kind, o.dictname AS name, o.dicttemplate::text AS identity
       FROM pg_ts_dict o JOIN pg_namespace n ON n.oid = o.dictnamespace
      WHERE n.nspname = 'auth'
     UNION ALL
     SELECT n.nspname AS schema, 'text-search-parser' AS kind, o.prsname AS name, o.prsstart::text AS identity
       FROM pg_ts_parser o JOIN pg_namespace n ON n.oid = o.prsnamespace
      WHERE n.nspname = 'auth'
     UNION ALL
     SELECT n.nspname AS schema, 'text-search-template' AS kind, o.tmplname AS name, o.tmplinit::text AS identity
       FROM pg_ts_template o JOIN pg_namespace n ON n.oid = o.tmplnamespace
      WHERE n.nspname = 'auth'
      ORDER BY schema, kind, name, identity`,
  )).rows;

  const roleAttributes = (await client.query(
    `SELECT rolname, rolsuper, rolinherit, rolcreaterole, rolcreatedb,
            rolcanlogin, rolreplication, rolbypassrls, rolconnlimit
       FROM pg_roles ORDER BY rolname`,
  )).rows;

  const databasePrivileges = (await client.query(
    `SELECT d.datname AS database, pg_get_userbyid(d.datdba) AS owner,
            d.datacl::text AS acl, r.rolname AS grantee,
            has_database_privilege(r.rolname, d.oid, 'CONNECT') AS connect,
            has_database_privilege(r.rolname, d.oid, 'CREATE') AS create,
            has_database_privilege(r.rolname, d.oid, 'TEMPORARY') AS temporary
       FROM pg_database d CROSS JOIN pg_roles r
      WHERE d.datname = current_database()
        AND r.rolname IN ('oeg_app', 'oeg_office_app', current_user, 'neondb_owner')
      ORDER BY r.rolname`,
  )).rows;

  const memberships = (await client.query(
    `SELECT parent.rolname AS granted_role, member.rolname AS member_role,
            grantor.rolname AS grantor, m.admin_option,
            m.inherit_option, m.set_option
       FROM pg_auth_members m
       JOIN pg_roles parent ON parent.oid = m.roleid
       JOIN pg_roles member ON member.oid = m.member
       JOIN pg_roles grantor ON grantor.oid = m.grantor
      ORDER BY parent.rolname, member.rolname, grantor.rolname`,
  )).rows;

  const schemaPrivileges = (await client.query(
    `SELECT n.nspname AS schema, r.rolname AS grantee,
            has_schema_privilege(r.rolname, n.oid, 'USAGE') AS usage,
            has_schema_privilege(r.rolname, n.oid, 'CREATE') AS create
       FROM pg_namespace n CROSS JOIN pg_roles r
      WHERE n.nspname IN ('public', 'auth', 'drizzle')
        AND r.rolname IN ('oeg_app', 'oeg_office_app', current_user, 'neondb_owner')
      ORDER BY n.nspname, r.rolname`,
  )).rows;

  const tablePrivileges = (await client.query(
    `SELECT n.nspname AS schema, c.relname AS table_name, r.rolname AS grantee,
            has_table_privilege(r.rolname, c.oid, 'SELECT') AS select,
            has_table_privilege(r.rolname, c.oid, 'INSERT') AS insert,
            has_table_privilege(r.rolname, c.oid, 'UPDATE') AS update,
            has_table_privilege(r.rolname, c.oid, 'DELETE') AS delete,
            has_table_privilege(r.rolname, c.oid, 'TRUNCATE') AS truncate,
            has_table_privilege(r.rolname, c.oid, 'REFERENCES') AS references,
            has_table_privilege(r.rolname, c.oid, 'TRIGGER') AS trigger,
              EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
                       WHERE (CASE WHEN acl.grantee = 0 THEN true ELSE pg_has_role(r.oid, acl.grantee, 'USAGE') END)
                         AND acl.privilege_type = 'SELECT' AND acl.is_grantable) AS select_grantable,
              EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
                       WHERE (CASE WHEN acl.grantee = 0 THEN true ELSE pg_has_role(r.oid, acl.grantee, 'USAGE') END)
                         AND acl.privilege_type = 'INSERT' AND acl.is_grantable) AS insert_grantable,
              EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
                       WHERE (CASE WHEN acl.grantee = 0 THEN true ELSE pg_has_role(r.oid, acl.grantee, 'USAGE') END)
                         AND acl.privilege_type = 'UPDATE' AND acl.is_grantable) AS update_grantable,
              EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
                       WHERE (CASE WHEN acl.grantee = 0 THEN true ELSE pg_has_role(r.oid, acl.grantee, 'USAGE') END)
                         AND acl.privilege_type = 'DELETE' AND acl.is_grantable) AS delete_grantable,
              EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
                       WHERE (CASE WHEN acl.grantee = 0 THEN true ELSE pg_has_role(r.oid, acl.grantee, 'USAGE') END)
                         AND acl.privilege_type = 'TRUNCATE' AND acl.is_grantable) AS truncate_grantable,
              EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
                       WHERE (CASE WHEN acl.grantee = 0 THEN true ELSE pg_has_role(r.oid, acl.grantee, 'USAGE') END)
                         AND acl.privilege_type = 'REFERENCES' AND acl.is_grantable) AS references_grantable,
              EXISTS (SELECT 1 FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
                       WHERE (CASE WHEN acl.grantee = 0 THEN true ELSE pg_has_role(r.oid, acl.grantee, 'USAGE') END)
                         AND acl.privilege_type = 'TRIGGER' AND acl.is_grantable) AS trigger_grantable
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       CROSS JOIN pg_roles r
      WHERE n.nspname IN ('public', 'auth', 'drizzle')
        AND c.relkind IN ('r', 'p')
        AND r.rolname IN ('oeg_app', 'oeg_office_app', current_user, 'neondb_owner')
      ORDER BY n.nspname, c.relname, r.rolname`,
  )).rows;

  const defaultPrivileges = (await client.query(
    `SELECT owner.rolname AS owner_role, n.nspname AS schema,
            d.defaclobjtype AS object_type, d.defaclacl::text AS acl
       FROM pg_default_acl d
       JOIN pg_roles owner ON owner.oid = d.defaclrole
       LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
      ORDER BY owner.rolname, n.nspname, d.defaclobjtype`,
  )).rows;

  const sequences = (await client.query(
    `SELECT sn.nspname AS schema, s.relname AS name,
            pg_get_userbyid(s.relowner) AS owner,
            tn.nspname AS owned_table_schema, t.relname AS owned_table,
            a.attname AS owned_column, s.relacl::text AS acl
       FROM pg_class s JOIN pg_namespace sn ON sn.oid = s.relnamespace
       LEFT JOIN pg_depend dep ON dep.classid = 'pg_class'::regclass
          AND dep.objid = s.oid AND dep.refclassid = 'pg_class'::regclass
          AND dep.deptype IN ('a', 'i')
       LEFT JOIN pg_class t ON t.oid = dep.refobjid
       LEFT JOIN pg_namespace tn ON tn.oid = t.relnamespace
       LEFT JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = dep.refobjsubid
      WHERE s.relkind = 'S' AND sn.nspname IN ('public', 'auth', 'drizzle')
      ORDER BY sn.nspname, s.relname`,
  )).rows;

  const sequencePrivileges = (await client.query(
    `SELECT sn.nspname AS schema, s.relname AS name, r.rolname AS grantee,
            has_sequence_privilege(r.rolname, s.oid, 'USAGE') AS usage,
            has_sequence_privilege(r.rolname, s.oid, 'SELECT') AS select,
            has_sequence_privilege(r.rolname, s.oid, 'UPDATE') AS update,
            EXISTS (SELECT 1 FROM aclexplode(COALESCE(s.relacl, acldefault('S', s.relowner))) acl
                     WHERE acl.grantee = r.oid AND acl.privilege_type = 'USAGE' AND acl.is_grantable) AS usage_grantable,
            EXISTS (SELECT 1 FROM aclexplode(COALESCE(s.relacl, acldefault('S', s.relowner))) acl
                     WHERE acl.grantee = r.oid AND acl.privilege_type = 'SELECT' AND acl.is_grantable) AS select_grantable,
            EXISTS (SELECT 1 FROM aclexplode(COALESCE(s.relacl, acldefault('S', s.relowner))) acl
                     WHERE acl.grantee = r.oid AND acl.privilege_type = 'UPDATE' AND acl.is_grantable) AS update_grantable
       FROM pg_class s JOIN pg_namespace sn ON sn.oid = s.relnamespace
       CROSS JOIN pg_roles r
      WHERE s.relkind = 'S' AND sn.nspname IN ('public', 'auth', 'drizzle')
        AND r.rolname IN ('oeg_app', 'oeg_office_app', current_user, 'neondb_owner')
      ORDER BY sn.nspname, s.relname, r.rolname`,
  )).rows;

  const ledgerRelation = (await client.query(
    `SELECT to_regclass('drizzle.__drizzle_migrations')::text AS relation`,
  )).rows[0]?.relation ?? null;
  let migrationLedger = null;
  if (ledgerRelation) {
    migrationLedger = (await client.query(
      `SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id`,
    )).rows;
  }

  const publicTables = tables.filter((table) => table.schema === "public" && table.kind === "r");
  const publicTableCounts = {};
  const publicRowFingerprints = {};
  for (const table of publicTables) {
    const tableName = `${table.schema}.${table.name}`;
    const count = (await client.query(
      `SELECT count(*)::text AS count FROM ${identifier(table.schema)}.${identifier(table.name)}`,
    )).rows[0].count;
    publicTableCounts[table.name] = count;

    const primaryKey = constraints.find(
      (constraint) => constraint.schema === table.schema &&
        constraint.table_name === table.name && constraint.type === "p",
    );
    const pkColumns = primaryKey
      ? (primaryKey.definition.match(/\((.+)\)/)?.[1] ?? "").split(",").map((part) => part.trim().replaceAll('"', ""))
      : [];
    const order = pkColumns.length
      ? `ORDER BY ${pkColumns.map(identifier).join(", ")}`
      : `ORDER BY to_jsonb(t)::text`;
    const excluded = ["organization_id", "project_type", "priority", "progress"];
    const projected = `to_jsonb(t) - ARRAY[${excluded.map((name) => `'${name}'`).join(",")}]::text[]`;
    const fingerprintValue = (await client.query(
      `SELECT coalesce(jsonb_agg(${projected} ${order})::text, '[]') AS rows
         FROM ${identifier(table.schema)}.${identifier(table.name)} t`,
    )).rows[0].rows;
    publicRowFingerprints[tableName] = createHash("sha256").update(fingerprintValue).digest("hex");
  }

  const rbacRecords = {};
  for (const name of ["roles", "permissions", "role_permissions"]) {
    if (!publicTables.some((table) => table.name === name)) {
      rbacRecords[name] = null;
      continue;
    }
    rbacRecords[name] = (await client.query(
      `SELECT to_jsonb(t)::text AS value FROM public.${identifier(name)} t ORDER BY to_jsonb(t)::text`,
    )).rows.map((row) => row.value);
  }

  const observed = {
    schemas,
    schemaOwners,
    tables,
    columns,
    constraints,
    indexes,
    policies,
    authNonTableObjects,
    roleAttributes,
    databasePrivileges,
    memberships,
    schemaPrivileges,
    tablePrivileges,
    defaultPrivileges,
    sequences,
    sequencePrivileges,
    migrationLedger,
    publicTableCounts,
    publicRowFingerprints,
    rbacRecords,
  };
  observed.rbacSha256 = createHash("sha256")
    .update(JSON.stringify(rbacRecords))
    .digest("hex");

  const authTableNames = ["accounts", "invitations", "members", "organizations", "sessions", "users", "verifications"];
  const authSchemaPresent = schemas.includes("auth");
  const authTableCounts = {};
  const authRowFingerprints = {};
  let authBootstrap = null;
  if (authSchemaPresent) {
    for (const table of authTableNames) {
      authTableCounts[table] = (await client.query(
        `SELECT count(*)::text AS count FROM auth.${identifier(table)}`,
      )).rows[0].count;
    }
    const fingerprintQueries = {
      users: `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id)::text, '[]') AS rows FROM auth.users t`,
      organizations: `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id)::text, '[]') AS rows FROM auth.organizations t`,
      members: `SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY t.id)::text, '[]') AS rows FROM auth.members t`,
      sessions: `SELECT coalesce(jsonb_agg(jsonb_build_object(
                    'id', t.id, 'expires_at', t.expires_at, 'token_fingerprint', md5(t.token),
                    'created_at', t.created_at, 'updated_at', t.updated_at, 'ip_address', t.ip_address,
                    'user_agent', t.user_agent, 'user_id', t.user_id,
                    'active_organization_id', t.active_organization_id) ORDER BY t.id)::text, '[]') AS rows
                  FROM auth.sessions t`,
    };
    for (const [table, query] of Object.entries(fingerprintQueries)) {
      const rowSet = (await client.query(query)).rows[0].rows;
      authRowFingerprints[table] = createHash("sha256").update(rowSet).digest("hex");
    }
    authBootstrap = (await client.query(
      `SELECT
         (SELECT count(*)::text FROM auth.users WHERE email = $1) AS owner_users,
         (SELECT count(*)::text FROM auth.organizations WHERE slug = $2) AS organizations,
         (SELECT count(*)::text
            FROM auth.members m
            JOIN auth.users u ON u.id = m.user_id
            JOIN auth.organizations o ON o.id = m.organization_id
           WHERE u.email = $1 AND o.slug = $2 AND m.role = 'owner') AS owner_memberships,
         (SELECT count(*)::text
            FROM auth.sessions s JOIN auth.users u ON u.id = s.user_id
           WHERE u.email = $1) AS owner_sessions,
         (SELECT count(*)::text
            FROM auth.accounts a JOIN auth.users u ON u.id = a.user_id
           WHERE u.email = $1 AND a.password IS NOT NULL) AS owner_password_credentials`,
      ["oneaglewingsgroup@gmail.com", "oeg-office"],
    )).rows[0];
  }
  observed.authTableCounts = authTableCounts;
  observed.authRowFingerprints = authRowFingerprints;
  observed.authBootstrap = authBootstrap;
  return observed;
}
