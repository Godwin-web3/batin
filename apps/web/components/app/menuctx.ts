"use client";
// The phone menu opener, kept in its own tiny module so the light welcome chrome can use it
// without pulling the wallet bundle. Null outside the signed-in shell.
import { createContext, useContext } from "react";
export const MenuCtx = createContext<(() => void) | null>(null);
export const useMenu = () => useContext(MenuCtx);
