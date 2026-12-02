import assistant from "./en/assistant";
import common from "./en/common";
import credit from "./en/credit";
import holdings from "./en/holdings";
import planning from "./en/planning";
import projection from "./en/projection";

/** German source text -> English. Missing keys fall back to the German text. */
const en: Record<string, string> = { ...common, ...assistant, ...credit, ...holdings, ...planning, ...projection };
export default en;
