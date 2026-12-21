"use client";
// The phone menu opener and the Personal | Business switch, kept in their own tiny module so the light
// welcome chrome can use them without pulling the wallet bundle. Null outside the signed-in shell.
import { createContext, useContext } from "react";
export const MenuCtx = createContext<(() => void) | null>(null);
export const useMenu = () => useContext(MenuCtx);

export type Hat = "personal" | "business";
/** Which hat the app is wearing, how to change it, and whether this screen shows the switch (top-level screens only). */
export const HatCtx = createContext<{ hat: Hat; wear: (h: Hat) => void; show: boolean } | null>(null);
export const useHat = () => useContext(HatCtx);
