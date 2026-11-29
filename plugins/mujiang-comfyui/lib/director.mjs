function taskType(value) {
  const text = String(value).toLowerCase();
  const code = text.match(/rv2v|fl2v|r2v|i2v|v2v|t2v/);
  if (code) return code[0];
  if (/reference.*video.*edit/.test(text)) return "rv2v";
  if (/first.*last/.test(text)) return "fl2v";
  if (/reference/.test(text)) return "r2v";
  if (/image to video|图生视频/.test(text)) return "i2v";
  if (/video to video|视频转视频/.test(text)) return "v2v";
  return "t2v";
}

export function injectDirector(inputs, prompt, media) {
  if (prompt) inputs.global_prompt = prompt;
  let timeline;
  try { timeline = JSON.parse(inputs.timeline_data); } catch { return; }
  if (!timeline || typeof timeline !== "object") return;
  const mode = taskType(inputs.task_type);
  const images = media.image.map(fileName => ({imageFile: fileName, fileName}));
  const refs = images.map(image => ({...image, type: "input", subfolder: ""}));
  const videos = media.video.map(fileName => ({videoFile: fileName, fileName, type: "input", subfolder: ""}));
  const audios = media.audio.map(fileName => ({audioFile: fileName, fileName, type: "input", subfolder: ""}));
  const imageRef = ["r2v", "rv2v"].includes(mode);
  const videoRef = ["v2v", "rv2v"].includes(mode);
  const global = timeline.global;
  if (global) {
    if (prompt) global.prompt = prompt;
    if (images.length && ["i2v", "fl2v"].includes(mode)) global.genImage = images[0];
    if (imageRef && refs.length) global.refs = refs;
    if (videoRef && videos.length) global.referenceVideo = videos[0];
    if (audios.length) global.refAudios = audios;
  }
  if (videoRef && videos.length && timeline.video) {
    Object.assign(timeline.video, {...videos[0], subfolder: timeline.video.subfolder ?? ""});
  }
  for (const [index, segment] of (timeline.segments ?? []).entries()) {
    if (prompt && (!index || segment.prompt?.trim() === "")) segment.prompt = prompt;
    if (!index && images.length && ["i2v", "fl2v"].includes(mode)) segment.genImage = images[0];
    if (!index && mode === "fl2v") {
      if (images.length) segment.startImage = images[0];
      if (images[1]) segment.endImage = images[1];
    }
    if (imageRef && refs.length) segment.refs = refs;
    if (imageRef && audios.length) segment.refAudios = audios;
    if (videoRef && videos.length) segment.refVideos = videos;
  }
  for (const [index, frame] of (timeline.keyframes ?? []).entries()) {
    if (!images.length) break;
    frame.imageFile = (images[index] ?? images[0]).imageFile;
    if (!index && prompt) frame.prompt = prompt;
  }
  inputs.timeline_data = JSON.stringify(timeline);
}
