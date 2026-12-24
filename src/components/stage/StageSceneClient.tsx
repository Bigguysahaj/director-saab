"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { loadProjects } from "@/lib/projects";

// The stage reads its saved layout from localStorage during the first render,
// which the server can't match, so it is rendered in the browser only.
const StageScene = dynamic(() => import("./StageScene").then((m) => m.StageScene), { ssr: false });

/** Opens the stage once the active project is known: the saved layout is per project. */
export function StageSceneClient() {
  const [projectId, setProjectId] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loadProjects()
      .then(({ activeId }) => !cancelled && setProjectId(activeId))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, []);

  if (projectId) return <StageScene projectId={projectId} />;
  if (!failed) return null;
  return (
    <p role="alert" className="flex h-full items-center justify-center text-xs text-warn">
      Couldn&apos;t load the project. Reload to try again.
    </p>
  );
}
