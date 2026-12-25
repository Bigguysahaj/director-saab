"use client";

import { useEffect, useRef, useState } from "react";
import { useVideoModels } from "@/lib/useVideoModels";
import { useGeneration } from "@/lib/useGeneration";
import { pollJob, type JobResult } from "@/lib/pollJob";
import { loadTakes, saveTakes, upsertTake, removeTake } from "@/lib/history";
import { createProject, deleteProject, loadProjects, renameProject, setActiveProject, type Project } from "@/lib/projects";
import { TERMINAL_STATUSES, type GenerateRequest, type GenerateTakeRequest, type Take } from "@/lib/types";
import { Slate } from "./Slate";
import { PromptStage } from "./PromptStage";
import { ControlRail } from "./ControlRail";
import { Viewer } from "./Viewer";
import { Dailies } from "./Dailies";
import { SendTake, type SubmittedTake } from "./SendTake";
import { stageLayoutKey } from "@/lib/stageSnapshots";
import { ProjectPicker } from "./ProjectPicker";

function pickDefault<T>(options: T[]): T | undefined {
  return options[Math.floor(options.length / 2)] ?? options[0];
}

export function Studio() {
  const { models, live, loading } = useVideoModels();
  const [takes, setTakes] = useState<Take[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectId, setProjectId] = useState<string | null>(null);
  // The project on screen, for jobs that finish long after they were sent.
  const shownProject = useRef<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);

  const [modelId, setModelId] = useState<string>();
  const [prompt, setPrompt] = useState("");
  const [duration, setDuration] = useState<number>();
  const [resolution, setResolution] = useState<string>();
  const [aspectRatio, setAspectRatio] = useState<string>();
  const [generateAudio, setGenerateAudio] = useState(true);
  const [seed, setSeed] = useState<number | null>(null);
  const [reference, setReference] = useState<string | null>(null);
  const [syncedModelId, setSyncedModelId] = useState<string>();
  // What the in-flight job was submitted with: the Action button and the
  // Send-take panel each have their own prompt/model, so Dailies records
  // whichever one actually went out.
  // A take belongs to the project it was sent from, even if the user
  // switches before it settles.
  const [submitted, setSubmitted] = useState<(SubmittedTake & { projectId: string }) | null>(null);

  useEffect(() => {
    // Takes come from localStorage, which is only readable client-side;
    // loading here (rather than as a lazy useState initializer) keeps the
    // first client render matching the server-rendered (empty) markup and
    // avoids a hydration mismatch.
    let cancelled = false;
    const stops: (() => void)[] = [];
    loadProjects()
      .then(({ projects, activeId }) => {
        if (cancelled) return;
        setProjects(projects);
        showProject(activeId);
        // Takes that were still generating when the page was last closed.
        for (const { id } of projects) {
          for (const take of loadTakes(id)) {
            if (TERMINAL_STATUSES.includes(take.status)) continue;
            stops.push(pollJob(take.id, {
              firstDelay: 0,
              onSettled: (result) => settleTake(id, result),
              onGiveUp: () => {}, // still pending, so the next load tries again
            }));
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      stops.forEach((stop) => stop());
    };
    // Once per page load; settleTake reads the shown project from a ref, so the first one stays good.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function showProject(id: string) {
    shownProject.current = id;
    setProjectId(id);
    setPendingId(null);
    setTakes(loadTakes(id));
  }

  async function switchProject(id: string) {
    await setActiveProject(id);
    showProject(id);
  }

  async function addProject(name: string) {
    const project = await createProject(name);
    setProjects((prev) => [...prev, project]);
    showProject(project.id);
  }

  async function renameActiveProject(name: string) {
    if (!projectId) return;
    const renamed = await renameProject(projectId, name);
    setProjects((prev) => prev.map((p) => p.id === renamed.id ? renamed : p));
  }

  async function deleteActiveProject() {
    if (!projectId) return;
    const next = await deleteProject(projectId);
    saveTakes(projectId, []);
    localStorage.removeItem(stageLayoutKey(projectId));
    setSubmitted(null);
    setProjects(next.projects);
    showProject(next.activeId);
  }

  const model = models.find((m) => m.id === modelId) ?? models[0];

  // Reset dependent controls whenever the active model changes. Comparing
  // against a ref-like piece of state during render (rather than in an
  // effect) avoids an extra render pass — see the React docs' "adjusting
  // state when a prop changes" pattern.
  if (model && model.id !== syncedModelId) {
    setSyncedModelId(model.id);
    setDuration(pickDefault(model.supported_durations));
    setResolution(pickDefault(model.supported_resolutions));
    setAspectRatio(pickDefault(model.supported_aspect_ratios));
    if (!model.supports_frame_images) setReference(null);
  }

  function persist(id: string, next: Take[]) {
    saveTakes(id, next);
    if (id === shownProject.current) setTakes(next);
  }

  /** Records how a job ended, unless its take was removed (or its project deleted) meanwhile. */
  function settleTake(id: string, { jobId, status, videoUrl, cost, error }: JobResult) {
    const take = loadTakes(id).find((t) => t.id === jobId);
    if (!take) return;
    persist(id, upsertTake(loadTakes(id), {
      ...take,
      status,
      videoUrl: videoUrl ?? undefined,
      cost: cost ?? undefined,
      error: error ?? undefined,
    }));
  }

  const { state, submit } = useGeneration((settled) => {
    if (submitted) settleTake(submitted.projectId, settled);
  });

  /** Sends the job and puts it in Dailies straight away, so a reload can pick it up again. */
  async function send(body: GenerateTakeRequest, take: SubmittedTake, sentFrom: string) {
    setPendingId(null);
    setSubmitted({ ...take, projectId: sentFrom });
    const id = await submit({ ...body, project: sentFrom });
    if (!id) return;
    persist(sentFrom, upsertTake(loadTakes(sentFrom), {
      id,
      prompt: take.prompt,
      model: take.model.id,
      modelLabel: take.model.label,
      createdAt: Date.now(),
      duration: take.duration,
      resolution: take.resolution,
      aspectRatio: take.aspectRatio,
      status: "pending",
    }));
  }

  const rolling = state.status === "pending" || state.status === "in_progress";

  async function handleAction() {
    if (!model || !prompt.trim() || rolling || !projectId) return;

    const body: GenerateRequest = {
      model: model.id,
      prompt: prompt.trim(),
      duration,
      resolution,
      aspect_ratio: aspectRatio,
      seed: seed ?? undefined,
      generate_audio: model.supports_audio ? generateAudio : undefined,
      frame_images:
        reference && model.supports_frame_images
          ? [{ type: "image_url", image_url: { url: reference }, frame_type: "first_frame" }]
          : undefined,
    };

    await send(body, { prompt: body.prompt, model, duration, resolution, aspectRatio }, projectId);
  }

  async function sendTake(body: GenerateTakeRequest, take: SubmittedTake) {
    if (rolling || !projectId) return;
    await send(body, take, projectId);
  }

  function reopenTake(take: Take) {
    setPendingId(take.id);
    setPrompt(take.prompt);
  }

  const viewerAspect = pendingId
    ? takes.find((t) => t.id === pendingId)?.aspectRatio ?? aspectRatio ?? "16:9"
    : (state.status !== "idle" ? submitted?.aspectRatio : undefined) ?? aspectRatio ?? "16:9";
  const viewerStatus = pendingId
    ? takes.find((t) => t.id === pendingId)?.status ?? "idle"
    : state.status;
  const viewerVideo = pendingId
    ? takes.find((t) => t.id === pendingId)?.videoUrl ?? null
    : state.videoUrl;
  const viewerError = pendingId
    ? takes.find((t) => t.id === pendingId)?.error ?? null
    : state.error;

  return (
    <div className="flex min-h-screen flex-col">
      <Slate
        live={live}
        takeCount={takes.length}
        project={
          <ProjectPicker projects={projects} activeId={projectId} onSwitch={switchProject} onCreate={addProject} onRename={renameActiveProject} onDelete={deleteActiveProject} deletingDisabled={rolling} />
        }
      />

      <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-8 px-6 py-10">
        <Viewer
          aspectRatio={viewerAspect}
          status={viewerStatus}
          videoUrl={viewerVideo}
          error={viewerError}
          prompt={prompt}
        />

        {!live && !loading && (
          <p className="text-center text-[11px] text-warn">
            Running in demo mode — add OPENROUTER_API_KEY to .env.local to generate for real.
          </p>
        )}

        <PromptStage
          prompt={prompt}
          onPromptChange={(v) => {
            setPrompt(v);
            setPendingId(null);
          }}
          disabled={rolling}
          referencePreview={reference}
          onReferenceChange={setReference}
          showReference={Boolean(model?.supports_frame_images)}
        />

        <ControlRail
          models={models}
          model={model}
          onModel={(m) => setModelId(m.id)}
          duration={duration}
          onDuration={setDuration}
          resolution={resolution}
          onResolution={setResolution}
          aspectRatio={aspectRatio}
          onAspectRatio={setAspectRatio}
          generateAudio={generateAudio}
          onGenerateAudio={setGenerateAudio}
          seed={seed}
          onSeed={setSeed}
          disabled={rolling}
        />

        <button
          type="button"
          onClick={handleAction}
          disabled={!model || !prompt.trim() || rolling}
          className="group flex items-center justify-center gap-2 self-center rounded-sm border border-accent-dim bg-accent-soft px-8 py-3 text-sm tracking-[0.2em] uppercase text-accent transition-colors hover:bg-accent hover:text-bg disabled:cursor-not-allowed disabled:opacity-30 disabled:hover:bg-accent-soft disabled:hover:text-accent cursor-pointer"
        >
          <span
            className={`h-2 w-2 rounded-full bg-current ${rolling ? "animate-tally" : ""}`}
          />
          {rolling ? "Rolling…" : "Action"}
        </button>

        <SendTake key={projectId} projectId={projectId ?? undefined} models={models.filter((m) => m.supports_video_reference)} disabled={rolling} onSubmit={sendTake} />
      </main>

      <Dailies
        takes={takes}
        onSelect={reopenTake}
        onRemove={(id) => projectId && persist(projectId, removeTake(loadTakes(projectId), id))}
        onKept={(id, kept) => {
          const take = projectId && loadTakes(projectId).find((t) => t.id === id);
          if (take) persist(projectId, upsertTake(loadTakes(projectId), { ...take, kept }));
        }}
      />
    </div>
  );
}
