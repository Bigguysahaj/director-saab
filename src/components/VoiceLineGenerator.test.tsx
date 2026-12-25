import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { VoiceLineGenerator } from "./VoiceLineGenerator";

afterEach(cleanup);

function setup() {
  const onFile = vi.fn(async (file: File) => void file);
  const onError = vi.fn();
  const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json([{ id: "v1", name: "Rachel" }]));
  render(<VoiceLineGenerator onFile={onFile} onError={onError} />);
  return { onFile, onError, fetchMock };
}

const generate = () => screen.getByRole("button", { name: "Generate" }) as HTMLButtonElement;

async function typeLine(text: string) {
  if (!screen.queryByLabelText("Voice line text")) fireEvent.click(screen.getByRole("button", { name: "Generate voice line" }));
  await screen.findByRole("option", { name: "Rachel" });
  fireEvent.change(screen.getByLabelText("Voice line text"), { target: { value: text } });
}

it("sends the typed line in the picked voice and hands back an MP3, but never a blank line", async () => {
  const { onFile, onError, fetchMock } = setup();
  await typeLine("   ");
  expect(generate().disabled).toBe(true);

  await typeLine("Hello there");
  fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])));
  fireEvent.click(generate());
  await waitFor(() => expect(onFile).toHaveBeenCalledTimes(1));
  expect(onFile.mock.calls[0][0]).toMatchObject({ name: "voice-line.mp3", type: "audio/mpeg" });
  expect(onError).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock.mock.calls[1][0]).toBe("/api/tts");
  expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body))).toEqual({ text: "Hello there", voiceId: "v1" });
});

it("shows why a line failed and saves nothing", async () => {
  const { onFile, onError, fetchMock } = setup();
  await typeLine("Hello");
  fetchMock.mockResolvedValueOnce(Response.json({ error: "quota exceeded" }, { status: 429 }));
  fireEvent.click(generate());
  await waitFor(() => expect(onError).toHaveBeenLastCalledWith("quota exceeded"));

  await waitFor(() => expect(generate().disabled).toBe(false));
  fetchMock.mockResolvedValueOnce(new Response("<html>bad gateway</html>", { status: 502 }));
  fireEvent.click(generate());
  await waitFor(() => expect(onError).toHaveBeenLastCalledWith("Couldn't generate the voice line."));
  expect(onFile).not.toHaveBeenCalled();
});

it("shows why the voices didn't load", async () => {
  const onError = vi.fn();
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({ error: "no key set" }, { status: 503 }));
  render(<VoiceLineGenerator onFile={async () => {}} onError={onError} />);
  fireEvent.click(screen.getByRole("button", { name: "Generate voice line" }));
  await waitFor(() => expect(onError).toHaveBeenCalledWith("no key set"));
});

it("can't generate when the account has no voices", async () => {
  vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json([]));
  render(<VoiceLineGenerator onFile={async () => {}} onError={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: "Generate voice line" }));
  fireEvent.change(await screen.findByLabelText("Voice line text"), { target: { value: "Hello" } });
  expect(generate().disabled).toBe(true);
});
