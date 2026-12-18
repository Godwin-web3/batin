"use client";
import { useState } from "react";
import { WithdrawFlow } from "../Withdraw";
import { withdraw } from "@/lib/wallet/engine";
import { ChainSeg, chainAvailable } from "./shared";
import type { ChainChoice, GoChain } from "./shared";

// ------------------------------------------------------------------ withdraw
export function Withdraw({ back, initialChain = "sei", goChain }: { back: () => void; initialChain?: ChainChoice; goChain?: GoChain }) {
  const [chain, setChain] = useState<ChainChoice>(chainAvailable(initialChain) ? initialChain : "sei");
  const seg = <ChainSeg value={chain} onChange={setChain} label="Withdraw from" chains={["sei", "base", "stellar", "elysium", "bnb", "celo"]} />;
  return <WithdrawFlow key={chain} chain={chain} back={back} seg={seg} />;
}
