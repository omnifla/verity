import { detect, detectFile } from "./detect";

const verity = { detect, detectFile };

export default verity;
export { detect, detectFile };
export type { DetectOptions } from "./detect";
export type { Input, Kind, Result, Signal } from "./types";
