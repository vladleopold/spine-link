export function isMatchingGeneratedPreviewPair(videoUrl, posterUrl) {
  try {
    const video = new URL(String(videoUrl || ""));
    const poster = new URL(String(posterUrl || ""));
    const videoName = video.pathname.split("/").pop() || "";
    const posterName = poster.pathname.split("/").pop() || "";
    const validVideo = /^(?:[^/]+-anim-animation-\d+-)?preview-(?:medium|low)\.webm$/i.test(videoName);
    const validPoster = /^(?:[^/]+-anim-animation-\d+-)?preview-(?:medium|low)\.webp$/i.test(posterName);
    const sameDirectory =
      video.pathname.slice(0, video.pathname.lastIndexOf("/") + 1) ===
      poster.pathname.slice(0, poster.pathname.lastIndexOf("/") + 1);
    return video.origin === poster.origin &&
      validVideo &&
      validPoster &&
      posterName.toLowerCase() === videoName.toLowerCase().replace(/\.webm$/i, ".webp") &&
      sameDirectory;
  } catch {
    return false;
  }
}


export function isStaticTextureOnlyFallback(item = {}) {
  if (item.status !== "source-texture-static" || String(item.video || "").trim()) return false;
  try {
    const poster = new URL(String(item.poster || ""));
    const name = poster.pathname.split("/").pop() || "";
    const generatedPoster = /^(?:[^/]+-anim-animation-\d+-)?preview-(?:medium|low)\.webp$/i.test(name);
    return /\.(?:png|jpe?g|webp)$/i.test(name) && !generatedPoster;
  } catch {
    return false;
  }
}
