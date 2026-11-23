import type { Prover } from "batin-sdk";
export declare const CIRCUIT: {
    readonly wasm: {
        readonly url: "https://batin.vercel.app/circuit/joinsplit-841ccf89f1fb.wasm";
        readonly sha256: "841ccf89f1fb6c11ba32cef35ab14208a98a9470a0904be13dcbacd6ccf27fe3";
    };
    readonly zkey: {
        readonly url: "https://batin.vercel.app/circuit/joinsplit-6138886f088c.zkey";
        readonly sha256: "6138886f088c97ed2c8475799a64462f877446d412a2ae2587eaef88984c0409";
    };
};
export declare function nodeProver(): Promise<Prover>;
