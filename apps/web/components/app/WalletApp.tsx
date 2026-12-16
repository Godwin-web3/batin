"use client";
// The heavy half: SDK, curve and hash code, the prover client, every wallet screen. Loaded on demand.
import { WalletProvider } from "./WalletProvider";
import { AutoShieldProvider } from "./AutoShield";
import { AppShell, type Intent } from "./AppShell";
import { ClaimShell } from "./ClaimShell";
import { RequestShell } from "./RequestShell";
import { GuestRequest } from "./GuestRequest";

export type { Intent };
export default function WalletApp({ intent, onExit }: { intent: Intent; onExit: () => void }) {
  return <WalletProvider><AutoShieldProvider><AppShell intent={intent} onExit={onExit} /></AutoShieldProvider></WalletProvider>;
}
export function ClaimApp() {
  return <WalletProvider><AutoShieldProvider><ClaimShell /></AutoShieldProvider></WalletProvider>;
}
export function RequestApp({ boot, onExit }: { boot: Intent; onExit: () => void }) {
  return <WalletProvider><AutoShieldProvider><RequestShell boot={boot} onExit={onExit} /></AutoShieldProvider></WalletProvider>;
}

export function GuestRequestApp() {
  return <WalletProvider><AutoShieldProvider><GuestRequest /></AutoShieldProvider></WalletProvider>;
}
import { Pos } from "./Pos";
import { Checkout } from "./Checkout";
import { PhoneClaim } from "./PhoneClaim";
import { HandlePay } from "./HandlePay";
import { MerchantDashboard } from "./MerchantDashboard";
export function PosApp() {
  return <WalletProvider><AutoShieldProvider><Pos /></AutoShieldProvider></WalletProvider>;
}
export function CheckoutApp() {
  return <WalletProvider><AutoShieldProvider><Checkout /></AutoShieldProvider></WalletProvider>;
}
export function PhoneApp() {
  return <WalletProvider><AutoShieldProvider><PhoneClaim /></AutoShieldProvider></WalletProvider>;
}

export function HandleApp() {
  return <WalletProvider><AutoShieldProvider><HandlePay /></AutoShieldProvider></WalletProvider>;
}
export function MerchantApp() {
  return <WalletProvider><AutoShieldProvider><MerchantDashboard /></AutoShieldProvider></WalletProvider>;
}
