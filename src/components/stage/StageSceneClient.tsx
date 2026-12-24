"use client";

import dynamic from "next/dynamic";

// The stage reads its saved layout from localStorage during the first render,
// which the server can't match, so it is rendered in the browser only.
export const StageSceneClient = dynamic(() => import("./StageScene").then((m) => m.StageScene), { ssr: false });
