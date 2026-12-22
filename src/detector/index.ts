// Public API of the detector. Everything outside src/detector imports from here.
export { detect, defaultConfig, levelFor, THRESHOLDS } from "./detector";
export type { DetectOptions, DetectorConfig, Reason, ReasonCode, RiskLevel, Verdict } from "./detector";
export { splitAddress, type AddressPart } from "./address";
export { parseTarget, isSameOrSubdomain } from "./normalize";
export { skeleton, hasMixedScripts } from "./homoglyph";
export { editDistance } from "./levenshtein";
export { decodePunycode, toUnicodeHostname } from "./punycode";
