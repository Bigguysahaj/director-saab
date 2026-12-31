export type TokenRates = { token_rate?: number; video_input_token_rate?: number };

export type VideoModel = {
  id: string;
  label: string;
  provider: string;
  tagline: string;
  supported_durations: number[];
  supported_resolutions: string[];
  supported_aspect_ratios: string[];
  supports_audio: boolean;
  supports_seed: boolean;
  supports_frame_images: boolean;
  supports_input_references: boolean;
  price_per_second?: number;
  // Accepts a video_url input reference (Seedance 2.x). Drives which models
  // the "Send a stage take" flow offers.
  supports_video_reference: boolean;
  // Per-token USD rates for token-priced models (Seedance): the plain rate,
  // and the one that applies once a video reference is attached.
  token_rate?: number;
  video_input_token_rate?: number;
  // Rates for resolutions priced apart from the base, by lowercase name ("1080p", "4k").
  tier_token_rates?: Record<string, TokenRates>;
};

export type GenerationStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "failed"
  | "cancelled"
  | "expired";

export const TERMINAL_STATUSES: GenerationStatus[] = ["completed", "failed", "cancelled", "expired"];

export type CreateJobResponse = {
  id: string;
  polling_url: string;
  status: GenerationStatus;
};

export type PollJobResponse = {
  id: string;
  generation_id?: string;
  status: GenerationStatus;
  error?: string;
  unsigned_urls?: string[];
  usage?: { cost?: number; is_byok?: boolean };
};

// Both become filenames in the take log, so only these may reach it.
export const FRAME_TYPES = ["first_frame", "last_frame"] as const;
export const REFERENCE_TYPES = ["image_url", "video_url", "audio_url"] as const;

export type FrameImage = {
  type: "image_url";
  image_url: { url: string };
  frame_type: (typeof FRAME_TYPES)[number];
};

// Seedance 2.x honours all three; other models take images only.
export type InputReference =
  | { type: "image_url"; image_url: { url: string } }
  | { type: "video_url"; video_url: { url: string } }
  | { type: "audio_url"; audio_url: { url: string } };

export type GenerateRequest = {
  model: string;
  prompt: string;
  duration?: number;
  resolution?: string;
  aspect_ratio?: string;
  seed?: number;
  generate_audio?: boolean;
  frame_images?: FrameImage[];
  input_references?: InputReference[];
};

// What the Studio posts to /api/generate: the OpenRouter request plus the
// /stage spec a take was recorded from, which the server logs and strips.
// `stage` and `project` are for the take log only; /api/generate strips both.
export type GenerateTakeRequest = GenerateRequest & { stage?: unknown; project?: string };

export type ImageGenerateRequest = {
  model: string;
  prompt: string;
  input_references?: InputReference[];
};

export type ImageGenerateResponse = {
  data: { b64_json: string; media_type: string }[];
  usage?: { cost?: number };
};

// One entry from OpenRouter's GET /images/models catalog — the "DoP"
// (Director of Photography) picker on /screen-test (ScreenTest.tsx)
// lets the user choose among these instead of a single hardcoded model.
export type ImageModel = {
  id: string;
  label: string;
  provider: string;
  tagline: string;
  maxInputReferences: number;
};

export type Take = {
  id: string;
  prompt: string;
  model: string;
  modelLabel: string;
  createdAt: number;
  duration?: number;
  resolution?: string;
  aspectRatio?: string;
  status: GenerationStatus;
  videoUrl?: string;
  cost?: number;
  error?: string;
  kept?: boolean | null; // set from Dailies; also saved in the server take log
};
