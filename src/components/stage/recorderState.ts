// /stage recorder lifecycle: idle -> arming (entering camera view, waiting for
// frames / 9:16) -> recording (clip or take) -> idle. Saving happens in the
// MediaRecorder's onstop, which finishes back to idle.
export type RecorderMode = "clip" | "take";

export type RecorderState =
  | { phase: "idle" }
  | { phase: "arming"; mode: RecorderMode; autoEntered: boolean }
  | { phase: "recording"; mode: RecorderMode; autoEntered: boolean };

export type RecorderAction =
  | { type: "arm"; mode: RecorderMode; autoEntered: boolean }
  | { type: "start" }
  | { type: "finish" };

export const IDLE: RecorderState = { phase: "idle" };

export function recorderReducer(state: RecorderState, action: RecorderAction): RecorderState {
  switch (action.type) {
    case "arm":
      return state.phase === "idle" ? { phase: "arming", mode: action.mode, autoEntered: action.autoEntered } : state;
    case "start":
      return state.phase === "arming" ? { ...state, phase: "recording" } : state;
    case "finish":
      return IDLE;
  }
}
