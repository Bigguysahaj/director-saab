/** Play / pause for the stage timeline. Starting again once the playhead is
 * already at the end restarts from 0; pausing never moves the playhead. */
export function togglePlayback(isPlaying: boolean, time: number, duration: number): { isPlaying: boolean; time: number } {
  if (!isPlaying && time >= duration) return { isPlaying: true, time: 0 };
  return { isPlaying: !isPlaying, time };
}
