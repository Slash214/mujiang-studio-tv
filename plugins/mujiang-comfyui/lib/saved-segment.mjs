// Older H3C prompts contain the sequence identity in their graph, even though
// the SaveSegment history output only contains PreviewText.
export async function oldSavedSegment(entry, ctx, io) {
  const graph = entry.prompt?.[2];
  if (!graph) return null;
  const saves = Object.entries(graph).filter(
    ([, n]) => n?.class_type === "H3C_SaveSegment",
  );
  if (saves.length !== 1 || !Object.hasOwn(entry.outputs ?? {}, saves[0][0]))
    return null;
  const timelineNode = graph[saves[0][1].inputs?.segment?.[0]];
  if (timelineNode?.class_type !== "H3C_Timeline") return null;
  const name = timelineNode.inputs?.name;
  if (
    typeof name !== "string" ||
    !/^[a-zA-Z0-9_-][a-zA-Z0-9_. -]{0,63}$/.test(name) ||
    name.endsWith(".")
  )
    return null;
  let timeline;
  try {
    timeline = JSON.parse(timelineNode.inputs.timeline);
  } catch {
    return null;
  }
  if (timeline.boxes?.length !== 1 || (timeline.render_box ?? 1) !== 1)
    return null;
  const box = timeline.boxes[0];
  const uri = (filename) =>
    "/view?" +
    new URLSearchParams({
      filename,
      type: "output",
      subfolder: "h3_sequences/" + name,
    });
  const response = await io.fetch(ctx, uri("manifest.json"));
  if (!response.ok) return null;
  const manifest = await response.json();
  const segment = manifest.segments?.[0];
  if (
    manifest.name !== name ||
    manifest.version !== 1 ||
    manifest.segments?.length !== 1 ||
    segment.index !== 1 ||
    segment.timeline?.box !== (box.id || "box1") ||
    segment.context_frames !== 0 ||
    segment.video?.frames !== box.frames ||
    segment.video.fps !== 24 ||
    segment.frames !== box.frames ||
    !segment.audio_sample_rate
  )
    return null;
  // Legacy names can be reused. The single segment must have been written
  // during this exact history entry, otherwise a later take could be attached.
  const eventTime = (kind) =>
    entry.status?.messages?.find(([type]) => type === kind)?.[1]?.timestamp;
  const from = eventTime("execution_start"),
    until = eventTime("execution_success");
  const created = Date.parse(segment.created);
  if (
    !Number.isFinite(from) ||
    !Number.isFinite(until) ||
    !Number.isFinite(created) ||
    created + 999 < from ||
    created > until
  )
    return null;
  const filename =
    manifest.full_video?.sources &&
    manifest.full_video.file === name + "_full.mp4"
      ? manifest.full_video.file
      : segment.video.file;
  if (filename !== name + "_full.mp4" && filename !== "seg_0001.mp4")
    return null;
  return {
    images: [],
    audios: [],
    videos: [
      {
        kind: "video",
        name: filename,
        mimeType: "video/mp4",
        url: io.base(ctx) + "/api" + uri(filename),
      },
    ],
  };
}
