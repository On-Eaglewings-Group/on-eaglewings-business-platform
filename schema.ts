import { sql } from "drizzle-orm";
import {
  pgTable,
  uuid,
  bigint,
  varchar,
  text,
  char,
  boolean,
  numeric,
  date,
  timestamp,
  jsonb,
  primaryKey,
  unique,
  uniqueIndex,
  index,
  check,
} from "drizzle-orm/pg-core";

/**
 * OEG Office business schema.
 *
 * This file describes the existing public business tables. It does not create,
 * migrate, or modify any database objects by itself.
 */

export const appUsers = pgTable(
  "app_users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    authProvider: varchar("auth_provider"),
    authSubject: varchar("auth_subject"),
    email: varchar("email"),
    displayName: varchar("display_name").notNull(),
    status: varchar("status").notNull().default("invited"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
)
