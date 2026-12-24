/**
 * Client re-export of the shared A2UI v1.0 parser and data-binding engine.
 */

export {
  extractBindingPath,
  getPointerValue,
  isRecord,
  normalizePointerSegments,
  parseA2uiActionReply,
  parseA2uiPayload,
  resolveActionSpec,
  resolveBoolean,
  resolveChildIds,
  resolveDynamicValue,
  resolveInputBindingSpec,
  resolveNumber,
  resolveString,
  serializeA2uiActionPayload,
  setPointerValue,
  validateA2uiPayload,
  type A2uiActionSpec,
  type A2uiComponentNode,
  type A2uiParsedActionReply,
  type A2uiSurfacePayload,
  type A2uiValidationResult,
} from '../shared/a2ui-engine.ts'
