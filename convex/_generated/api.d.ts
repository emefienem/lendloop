/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as admin from "../admin.js";
import type * as automation from "../automation.js";
import type * as crons from "../crons.js";
import type * as devTools from "../devTools.js";
import type * as http from "../http.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_auth from "../lib/auth.js";
import type * as lib_automationPayloads from "../lib/automationPayloads.js";
import type * as lib_config from "../lib/config.js";
import type * as lib_dates from "../lib/dates.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_eventKeys from "../lib/eventKeys.js";
import type * as lib_hmac from "../lib/hmac.js";
import type * as lib_loanRules from "../lib/loanRules.js";
import type * as lib_notifications from "../lib/notifications.js";
import type * as lib_outbox from "../lib/outbox.js";
import type * as lib_permissions from "../lib/permissions.js";
import type * as lib_requestRules from "../lib/requestRules.js";
import type * as lib_retryPolicy from "../lib/retryPolicy.js";
import type * as lib_sanitize from "../lib/sanitize.js";
import type * as lib_signedRequest from "../lib/signedRequest.js";
import type * as lib_toolActivity from "../lib/toolActivity.js";
import type * as lib_toolRules from "../lib/toolRules.js";
import type * as lib_validators from "../lib/validators.js";
import type * as loans from "../loans.js";
import type * as requests from "../requests.js";
import type * as tools from "../tools.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  admin: typeof admin;
  automation: typeof automation;
  crons: typeof crons;
  devTools: typeof devTools;
  http: typeof http;
  "lib/audit": typeof lib_audit;
  "lib/auth": typeof lib_auth;
  "lib/automationPayloads": typeof lib_automationPayloads;
  "lib/config": typeof lib_config;
  "lib/dates": typeof lib_dates;
  "lib/errors": typeof lib_errors;
  "lib/eventKeys": typeof lib_eventKeys;
  "lib/hmac": typeof lib_hmac;
  "lib/loanRules": typeof lib_loanRules;
  "lib/notifications": typeof lib_notifications;
  "lib/outbox": typeof lib_outbox;
  "lib/permissions": typeof lib_permissions;
  "lib/requestRules": typeof lib_requestRules;
  "lib/retryPolicy": typeof lib_retryPolicy;
  "lib/sanitize": typeof lib_sanitize;
  "lib/signedRequest": typeof lib_signedRequest;
  "lib/toolActivity": typeof lib_toolActivity;
  "lib/toolRules": typeof lib_toolRules;
  "lib/validators": typeof lib_validators;
  loans: typeof loans;
  requests: typeof requests;
  tools: typeof tools;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
