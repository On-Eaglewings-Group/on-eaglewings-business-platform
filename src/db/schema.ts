import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import { organizations } from "./auth-schema";

export const appUsers = pgTable(
  "app_users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    authProvider: varchar("auth_provider", { length: 40 }),
    authSubject: varchar("auth_subject", { length: 255 }),
    email: varchar("email", { length: 320 }),
    displayName: varchar("display_name", { length: 160 }).notNull(),
    status: varchar("status", { length: 20 }).default("invited").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "app_users_auth_identity_check",
      sql`(${table.authProvider} IS NULL AND ${table.authSubject} IS NULL) OR (${table.authProvider} IS NOT NULL AND ${table.authSubject} IS NOT NULL)`,
    ),
    check(
      "app_users_status_check",
      sql`${table.status}::text = ANY (ARRAY['invited', 'active', 'disabled']::text[])`,
    ),
    uniqueIndex("app_users_auth_identity_uidx")
      .on(table.authProvider, table.authSubject)
      .where(sql`${table.authProvider} IS NOT NULL AND ${table.authSubject} IS NOT NULL`),
    uniqueIndex("app_users_email_lower_uidx")
      .on(sql`lower(${table.email})`)
      .where(sql`${table.email} IS NOT NULL`),
  ],
);

export const divisions = pgTable(
  "divisions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    name: varchar("name", { length: 120 }).notNull(),
    slug: varchar("slug", { length: 140 }).notNull(),
    description: text("description"),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("divisions_name_not_blank", sql`length(TRIM(BOTH FROM ${table.name})) > 0`),
    check(
      "divisions_organization_id_required_check",
      sql`${table.organizationId} IS NOT NULL`,
    ),
    check(
      "divisions_slug_format",
      sql`${table.slug}::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'`,
    ),
    unique("divisions_slug_key").on(table.slug),
    unique("divisions_id_organization_id_unique").on(
      table.id,
      table.organizationId,
    ),
    index().on(table.organizationId),
  ],
);

export const roles = pgTable(
  "roles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roleKey: varchar("role_key", { length: 40 }).notNull(),
    name: varchar("name", { length: 80 }).notNull(),
    description: text("description"),
    isSystemRole: boolean("is_system_role").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [unique("roles_role_key_key").on(table.roleKey)],
);

export const permissions = pgTable(
  "permissions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    permissionKey: varchar("permission_key", { length: 100 }).notNull(),
    description: text("description").notNull(),
  },
  (table) => [unique("permissions_permission_key_key").on(table.permissionKey)],
);

export const crmAccounts = pgTable(
  "crm_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    accountType: varchar("account_type", { length: 20 }).notNull(),
    name: varchar("name", { length: 200 }).notNull(),
    legalName: varchar("legal_name", { length: 240 }),
    email: varchar("email", { length: 320 }),
    telephone: varchar("telephone", { length: 50 }),
    websiteUrl: text("website_url"),
    linkedinUrl: text("linkedin_url"),
    countryCode: char("country_code", { length: 2 }),
    region: varchar("region", { length: 120 }),
    city: varchar("city", { length: 120 }),
    address: text("address"),
    accountStatus: varchar("account_status", { length: 20 }).default("prospect").notNull(),
    leadSource: varchar("lead_source", { length: 100 }),
    identifiedNeed: text("identified_need"),
    proposedSolution: text("proposed_solution"),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "crm_accounts_organization_id_required_check",
      sql`${table.organizationId} IS NOT NULL`,
    ),
    check(
      "crm_accounts_country_code_check",
      sql`${table.countryCode} IS NULL OR ${table.countryCode} ~ '^[A-Z]{2}$'`,
    ),
    check(
      "crm_accounts_name_not_blank",
      sql`length(TRIM(BOTH FROM ${table.name})) > 0`,
    ),
    check(
      "crm_accounts_status_check",
      sql`${table.accountStatus}::text = ANY (ARRAY['prospect', 'active', 'inactive', 'archived']::text[])`,
    ),
    check(
      "crm_accounts_type_check",
      sql`${table.accountType}::text = ANY (ARRAY['individual', 'business']::text[])`,
    ),
    index("crm_accounts_name_idx").on(sql`lower(${table.name})`),
    index("crm_accounts_status_idx").on(table.accountStatus),
    unique("crm_accounts_id_organization_id_unique").on(
      table.id,
      table.organizationId,
    ),
    index().on(table.organizationId),
  ],
);

export const crmContacts = pgTable(
  "crm_contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => crmAccounts.id, { onDelete: "cascade" }),
    firstName: varchar("first_name", { length: 100 }).notNull(),
    lastName: varchar("last_name", { length: 100 }),
    jobTitle: varchar("job_title", { length: 120 }),
    email: varchar("email", { length: 320 }),
    telephone: varchar("telephone", { length: 50 }),
    linkedinUrl: text("linkedin_url"),
    isPrimary: boolean("is_primary").default(false).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "crm_contacts_organization_id_required_check",
      sql`${table.organizationId} IS NOT NULL`,
    ),
    check(
      "crm_contacts_first_name_not_blank",
      sql`length(TRIM(BOTH FROM ${table.firstName})) > 0`,
    ),
    foreignKey({
      name: "crm_contacts_account_organization_fk",
      columns: [table.accountId, table.organizationId],
      foreignColumns: [crmAccounts.id, crmAccounts.organizationId],
    }).onDelete("cascade"),
    index("crm_contacts_account_idx").on(table.accountId),
    uniqueIndex("crm_contacts_one_primary_per_account_uidx")
      .on(table.accountId)
      .where(sql`${table.isPrimary} = true`),
    index().on(table.organizationId),
  ],
);

export const crmNotes = pgTable(
  "crm_notes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => crmAccounts.id, { onDelete: "cascade" }),
    note: text("note").notNull(),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "crm_notes_organization_id_required_check",
      sql`${table.organizationId} IS NOT NULL`,
    ),
    check("crm_notes_not_blank", sql`length(TRIM(BOTH FROM ${table.note})) > 0`),
    foreignKey({
      name: "crm_notes_account_organization_fk",
      columns: [table.accountId, table.organizationId],
      foreignColumns: [crmAccounts.id, crmAccounts.organizationId],
    }).onDelete("cascade"),
    index("crm_notes_account_created_idx").on(
      table.accountId,
      sql`${table.createdAt} DESC`,
    ),
    index().on(table.organizationId),
  ],
);

export const crmAccountRelationships = pgTable(
  "crm_account_relationships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    accountId: uuid("account_id")
      .notNull()
      .references(() => crmAccounts.id, { onDelete: "cascade" }),
    relationshipType: varchar("relationship_type", { length: 30 }).notNull(),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "crm_account_relationships_organization_id_required_check",
      sql`${table.organizationId} IS NOT NULL`,
    ),
    check(
      "crm_relationship_type_check",
      sql`${table.relationshipType}::text = ANY (ARRAY['customer', 'supplier', 'partner', 'investor', 'strategic_relationship', 'other']::text[])`,
    ),
    foreignKey({
      name: "crm_account_relationships_account_organization_fk",
      columns: [table.accountId, table.organizationId],
      foreignColumns: [crmAccounts.id, crmAccounts.organizationId],
    }).onDelete("cascade"),
    unique("crm_account_relationship_unique").on(
      table.accountId,
      table.relationshipType,
    ),
    index().on(table.organizationId),
  ],
);

export const opportunities = pgTable(
  "opportunities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull().references(() => organizations.id, {
      onDelete: "restrict",
    }),
    accountId: uuid("account_id").references(() => crmAccounts.id, {
      onDelete: "set null",
    }),
    divisionId: uuid("division_id").references(() => divisions.id, {
      onDelete: "set null",
    }),
    title: varchar("title", { length: 200 }).notNull(),
    value: numeric("value"),
    actualRevenue: numeric("actual_revenue", { precision: 14, scale: 2 }),
    currency: char("currency", { length: 3 }),
    stage: varchar("stage", { length: 50 }).notNull().default("Prospecting"),
    probability: numeric("probability", { precision: 5, scale: 2 }).default("0"),
    expectedCloseDate: date("expected_close_date"),
    source: varchar("source", { length: 100 }),
    ownerId: uuid("owner_id").references(() => appUsers.id, { onDelete: "set null" }),
    nextAction: text("next_action"),
    followUpDate: timestamp("follow_up_date", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("opportunities_title_not_blank", sql`length(TRIM(BOTH FROM ${table.title})) > 0`),
    check("opportunities_value_check", sql`${table.value} IS NULL OR ${table.value} >= 0::numeric`),
    check("opportunities_actual_revenue_check", sql`${table.actualRevenue} IS NULL OR ${table.actualRevenue} >= 0::numeric`),
    check("opportunities_currency_check", sql`${table.currency} IS NULL OR ${table.currency} ~ '^[A-Z]{3}$'`),
    check("opportunities_stage_check", sql`${table.stage}::text = ANY (ARRAY['Prospecting', 'Qualification', 'Proposal', 'Negotiation', 'Closed Won', 'Closed Lost']::text[])`),
    check("opportunities_organization_id_required_check", sql`${table.organizationId} IS NOT NULL`),
    foreignKey({
      name: "opportunities_account_organization_fk",
      columns: [table.accountId, table.organizationId],
      foreignColumns: [crmAccounts.id, crmAccounts.organizationId],
    }),
    foreignKey({
      name: "opportunities_division_organization_fk",
      columns: [table.divisionId, table.organizationId],
      foreignColumns: [divisions.id, divisions.organizationId],
    }),
    unique("opportunities_id_organization_id_unique").on(table.id, table.organizationId),
    index().on(table.organizationId),
    index().on(table.accountId),
    index().on(table.divisionId),
  ]
);

export const clientProjects = pgTable(
  "client_projects",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    projectType: varchar("project_type", { length: 20 }).notNull().default("client"),
    clientAccountId: uuid("client_account_id").references(() => crmAccounts.id, { onDelete: "restrict" }),
    responsibleDivisionId: uuid("responsible_division_id").references(() => divisions.id, {
      onDelete: "set null",
    }),
    projectName: varchar("project_name", { length: 200 }).notNull(),
    clientBrandName: varchar("client_brand_name", { length: 200 }),
    description: text("description"),
    serviceCategory: varchar("service_category", { length: 100 }),
    status: varchar("status", { length: 20 }).default("planning").notNull(),
    priority: varchar("priority", { length: 20 }).default("Normal").notNull(),
    progress: integer("progress").default(0).notNull(),
    startDate: date("start_date", { mode: "date" }),
    targetEndDate: date("target_end_date", { mode: "date" }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    contractValue: numeric("contract_value", { precision: 14, scale: 2 }),
    actualExpense: numeric("actual_expense", { precision: 14, scale: 2 }),
    currency: char("currency", { length: 3 }),
    createdBy: uuid("created_by").references(() => appUsers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "client_projects_organization_id_required_check",
      sql`${table.organizationId} IS NOT NULL`,
    ),
    check(
      "client_projects_project_type_check",
      sql`${table.projectType} IN ('client', 'internal')`,
    ),
    check(
      "client_projects_project_type_account_check",
      sql`(${table.projectType} = 'client' AND ${table.clientAccountId} IS NOT NULL) OR (${table.projectType} = 'internal' AND ${table.clientAccountId} IS NULL AND ${table.responsibleDivisionId} IS NOT NULL)`,
    ),
    check(
      "client_projects_priority_check",
      sql`${table.priority} IN ('Urgent', 'High', 'Normal', 'Low')`,
    ),
    check(
      "client_projects_progress_check",
      sql`${table.progress} BETWEEN 0 AND 100`,
    ),
    check(
      "client_projects_actual_expense_check",
      sql`${table.actualExpense} IS NULL OR ${table.actualExpense} >= 0::numeric`,
    ),
    check(
      "client_projects_currency_check",
      sql`${table.currency} IS NULL OR ${table.currency} ~ '^[A-Z]{3}$'`,
    ),
    check(
      "client_projects_dates_check",
      sql`${table.targetEndDate} IS NULL OR ${table.startDate} IS NULL OR ${table.targetEndDate} >= ${table.startDate}`,
    ),
    check(
      "client_projects_name_not_blank",
      sql`length(TRIM(BOTH FROM ${table.projectName})) > 0`,
    ),
    check(
      "client_projects_status_check",
      sql`${table.status}::text = ANY (ARRAY['planning', 'active', 'on_hold', 'completed', 'cancelled']::text[])`,
    ),
    check(
      "client_projects_value_check",
      sql`${table.contractValue} IS NULL OR ${table.contractValue} >= 0::numeric`,
    ),
    foreignKey({
      name: "client_projects_account_organization_fk",
      columns: [table.clientAccountId, table.organizationId],
      foreignColumns: [crmAccounts.id, crmAccounts.organizationId],
    }).onDelete("restrict"),
    foreignKey({
      name: "client_projects_division_organization_fk",
      columns: [table.responsibleDivisionId, table.organizationId],
      foreignColumns: [divisions.id, divisions.organizationId],
    }),
    index("client_projects_client_idx").on(table.clientAccountId),
    index("client_projects_division_idx").on(table.responsibleDivisionId),
    index("client_projects_status_idx").on(table.status),
    index("client_projects_project_type_idx").on(table.projectType),
    index().on(table.organizationId),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: bigint("id", { mode: "number" })
      .primaryKey()
      .generatedAlwaysAsIdentity({ name: "audit_logs_id_seq" }),
    organizationId: text("organization_id").references(() => organizations.id, {
      onDelete: "restrict",
    }),
    actorUserId: uuid("actor_user_id").references(() => appUsers.id, { onDelete: "set null" }),
    action: varchar("action", { length: 100 }).notNull(),
    entityType: varchar("entity_type", { length: 100 }).notNull(),
    entityId: text("entity_id"),
    details: jsonb("details").notNull().default(sql`'{}'::jsonb`),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "audit_logs_organization_id_required_check",
      sql`${table.organizationId} IS NOT NULL`,
    ),
    index("audit_logs_created_idx").on(sql`${table.createdAt} DESC`),
    index("audit_logs_entity_idx").on(table.entityType, table.entityId),
    index().on(table.organizationId),
  ],
);

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permissionId: uuid("permission_id")
      .notNull()
      .references(() => permissions.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.roleId, table.permissionId] })],
);

export const followUps = pgTable(
  "follow_ups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    organizationId: text("organization_id").notNull().references(() => organizations.id, {
      onDelete: "restrict",
    }),
    accountId: uuid("account_id").references(() => crmAccounts.id, {
      onDelete: "set null",
    }),
    contactName: varchar("contact_name", { length: 120 }).notNull(),
    type: varchar("type", { length: 20 }).notNull().default("Call"),
    subject: varchar("subject", { length: 200 }).notNull(),
    description: text("description"),
    dueDate: timestamp("due_date", { withTimezone: true }),
    priority: varchar("priority", { length: 20 }).default("Normal").notNull(),
    status: varchar("status", { length: 20 }).default("Outstanding").notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check("follow_ups_organization_id_required_check", sql`${table.organizationId} IS NOT NULL`),
    check("follow_ups_type_check", sql`${table.type}::text = ANY (ARRAY['Call', 'Email', 'Meeting', 'Task']::text[])`),
    check("follow_ups_priority_check", sql`${table.priority}::text = ANY (ARRAY['Urgent', 'High', 'Normal', 'Low']::text[])`),
    check("follow_ups_status_check", sql`${table.status}::text = ANY (ARRAY['Outstanding', 'Completed']::text[])`),
    check("follow_ups_subject_not_blank", sql`length(TRIM(BOTH FROM ${table.subject})) > 0`),
    foreignKey({
      name: "follow_ups_account_organization_fk",
      columns: [table.accountId, table.organizationId],
      foreignColumns: [crmAccounts.id, crmAccounts.organizationId],
    }),
    unique("follow_ups_id_organization_id_unique").on(table.id, table.organizationId),
    index().on(table.organizationId),
    index().on(table.accountId),
  ]
);

export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => appUsers.id, { onDelete: "cascade" }),
    roleId: uuid("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "restrict" }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.roleId] })],
);

export const businessTables = {
  appUsers,
  auditLogs,
  clientProjects,
  crmAccountRelationships,
  crmAccounts,
  crmContacts,
  crmNotes,
  divisions,
  followUps,
  opportunities,
  permissions,
  rolePermissions,
  roles,
  userRoles,
};
