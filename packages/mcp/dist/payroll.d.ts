import { type Asset } from "./policy.ts";
import type { Deps } from "./service.ts";
export interface PayRow {
    line: number;
    name: string;
    address: string;
    amount: bigint;
}
export declare function parseCsv(text: string, asset: Asset): {
    rows: PayRow[];
    errors: string[];
};
export declare function runPayroll(deps: Deps, o: {
    csv: string;
    asset: Asset;
    out: string;
    dryRun?: boolean;
    log?: (s: string) => void;
}): Promise<void>;
