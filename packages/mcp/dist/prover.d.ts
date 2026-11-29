import type { Prover } from "batin-sdk";
export declare const CIRCUIT: {
    readonly wasm: {
        readonly url: "https://batin.vercel.app/circuit/joinsplit-e6b020ae70bc.wasm";
        readonly sha256: "e6b020ae70bc3a12c5ec70653ef1f08f43b9d441d263fd39203d75d3c8770ee4";
    };
    readonly zkey: {
        readonly url: "https://batin.vercel.app/circuit/joinsplit-a1a6e0bc0bea.zkey";
        readonly sha256: "a1a6e0bc0bea479075095c831d6eb08c01f0f7477ca14a2e0df55c1448f74d4a";
    };
};
export declare function nodeProver(): Promise<Prover>;
