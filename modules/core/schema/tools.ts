import { isDate, isDateOrNull, isJsonArray, isJsonObject, isPeriod, isPeriodOrNull, isSha256 } from './checks.js';
import { migrateStoredRequestResults } from './request-results.js';

export const schemaTools = Object.freeze({
  isDate, isDateOrNull, isJsonArray, isJsonObject, isPeriod, isPeriodOrNull, isSha256, migrateStoredRequestResults,
});
