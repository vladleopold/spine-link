import { uploadRequest } from "./upload-request";
import { retryPreCommitRateLimitedFinalization } from "./upload-finalize-retry";
// Choose an actual Spine skeleton, not an adjacent application config.json.
import { selectSpineRuntimeSkeleton } from "../lib/spine-runtime-file-selection.js";
import { spineAnimationMetadataFromJson } from "../lib/spine-upload-animation-metadata.js";
import { isValidSpineAtlasHeader } from "../lib/spine-atlas-integrity.js";
import { isSpineProjectFile, isSpineImageFile, normalizeProjectPath, validateProjectSelection, mergeSpineProjectSelection, readDroppedProjectEntries, rememberProjectFilePath, projectFilePath, expandSpineZipArchives, isSpineZipArchive, shouldUseSpineProjectSourceImport, normalizeRuntimeBundlePath } from "./spine-project-import.js";
import { inspectSpineRuntimeBundle } from "../lib/spine-runtime-bundle.js";
import "./styles.css";
import "./spine-project-import.css";
import { getPublishProgress, hidePublishProgress, resumePendingJobs, subscribePublishProgress } from "./publish-job";
import { startParticleField } from "./particles";
import { mountHomeBanner } from "./home-banner";

const root = document.getElementById("root");
export {};
let isAppLoading = false;
let isAppMounted = false;
let mountedFileReceiver: ((files: File[]) => void) | null = null;
let pendingMountedFiles: File[] | null = null;
let bootDraggingState: boolean | null = null;

const backgroundUploadKey = "__spineBackgroundUpload";

type BackgroundUploadEntry = {
  id: string;
  uploadId: string;
  uploadPath: string;
  uploadUrl: string;
  files: Array<{ name: string; size: number }>;
  startedAt: number;
  status: "pending" | "uploading" | "ready" | "complete" | "failed";
  error?: string;
};

declare global {
  interface Window {
    __spineLinkReceiveFiles?: (files: File[]) => void;
    __spineLinkReceiveDrop?: (files: File[], items?: DataTransferItemList | null) => void;
    __spineLinkHasPendingProject?: () => boolean;
    __spineLinkCommitProjectSelection?: () => void;
  }
}

type HomeFeedItem = {
  id?: string;
  title?: string;
  ownerName?: string;
  previewUrl?: string;
  collectionBasePath?: string;
  webmPreview?: string;
  thumbnailPoster?: string;
  thumbnail?: string;
  previewWidth?: number;
  previewHeight?: number;
  mediaAspectRatio?: number;
  animations?: number;
  pageMode?: string;
  metrics?: { likes?: number; views?: number };
};

const siteReadingPages = [
  { href: "/world-spine-archive", title: "Browse", description: "World SPINE ARCHIVE" },
  { href: "/api-docs.html", title: "API", description: "Connect an animation agent" },
  { href: "/api-keys.html", title: "API Keys", description: "Create keys for your own server" },
  { href: "/sdk.html", title: "SDK", description: "Download the server-side integration client" },
  { href: "/spine-link.html", title: "Spine-Link", description: "Platform overview" },
  { href: "/spine-preview.html", title: "Spine Preview", description: "Open JSON, SKEL and atlas files" },
  { href: "/spine-preview-online.html", title: "Preview Online", description: "Browser Spine preview guide" },
  { href: "/spine-web-viewer.html", title: "Web Viewer", description: "Open Spine files online" },
  { href: "/spine-animation-preview.html", title: "Animation Preview", description: "Preview Spine animations" },
  { href: "/spine-animation-dataset.html", title: "Animation Dataset", description: "Commercial source database" },
  { href: "/spine-library.html", title: "Spine Library", description: "Online animation gallery" },
  { href: "/spine-portfolio.html", title: "Spine Portfolio", description: "Portfolio animation library" },
  { href: "/share-spine-animation-link.html", title: "Share Animation Link", description: "Create shareable previews" },
  { href: "/spine-portfolio-link.html", title: "Portfolio Link", description: "Public portfolio sharing" },
  { href: "/spine-animator.html", title: "Spine Animator", description: "Animator workflow notes" },
  { href: "/spine-animations.html", title: "Spine Animations", description: "Preview, save and share" },
  { href: "/spine-work.html", title: "Spine Work", description: "Share work previews" },
  { href: "/spine-link-manifesto.html", title: "Manifesto", description: "AI animator agreement" },
];

function receiveFiles(files: File[]) {
  if (!files.length) return;
  if (isAppMounted && window.__spineLinkReceiveFiles) {
    window.__spineLinkReceiveFiles(files);
    return;
  }
  if (isAppMounted) {
    pendingMountedFiles = files;
    window.setTimeout(() => {
      if (pendingMountedFiles && window.__spineLinkReceiveFiles) {
        const nextFiles = pendingMountedFiles;
        pendingMountedFiles = null;
        window.__spineLinkReceiveFiles(nextFiles);
      }
    }, 0);
    return;
  }
  if (mountedFileReceiver) {
    mountedFileReceiver(files);
    return;
  }
  window.setTimeout(() => {
    void mountApp(files);
  }, 50);
}

function savedHomeGoogleUser(): { email: string; name: string; picture: string } | null {
  // The lightweight homepage remembers the account identity independently of
  // the short-lived OAuth access token. React renews an expired token silently
  // after the user opens the portfolio; an expired token must not erase the
  // avatar during a normal page refresh.
  try {
    const raw = window.localStorage.getItem("spine-link-google-session");
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (typeof session?.user?.email !== "string" || !session.user.email.trim()) return null;
    return {
      email: session.user.email,
      name: typeof session.user.name === "string" ? session.user.name : "",
      picture: typeof session.user.picture === "string" && /^https:\/\/[^\s"'<>]+$/i.test(session.user.picture)
        ? session.user.picture : "",
    };
  } catch {
    return null;
  }
}

async function restorePersistentGoogleSession(): Promise<void> {
  let stored: any;
  try {
    stored = JSON.parse(window.localStorage.getItem("spine-link-google-session") || "null");
  } catch {
    return;
  }
  if (typeof stored?.user?.email !== "string" || !stored.user.email.trim()) return;

  try {
    const response = await fetch("/api/github-upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "get-session" }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || result?.authenticated !== true ||
        typeof result?.user?.email !== "string" || !result.user.email.trim()) return;

    const latest = JSON.parse(window.localStorage.getItem("spine-link-google-session") || "null");
    if (typeof latest?.user?.email !== "string" || !latest.user.email.trim()) return;
    const verifiedEmail = result.user.email.trim().toLowerCase();
    const storedEmail = latest.user.email.trim().toLowerCase();
    const user = storedEmail === verifiedEmail
      ? latest.user
      : { email: verifiedEmail, name: "", picture: "" };
    window.localStorage.setItem("spine-link-google-session", JSON.stringify({ ...latest, user }));
  } catch {
    // Keep the lightweight homepage available when the session endpoint is offline.
  }
}

function renderHomeShell(isDragging = false) {
  if (!root || isAppMounted) return;
  // Dragging must not destroy and rebuild the entire homepage: that used to
  // reload the feed, canvas, event listeners and banner on every drag state
  // transition immediately before starting the transfer.
  if (bootDraggingState !== null && root.querySelector(".app-shell")) {
    bootDraggingState = isDragging;
    root.querySelector(".main-drop-zone")?.classList.toggle("is-dragging", isDragging);
    return;
  }
  bootDraggingState = isDragging;
  const homeUser = savedHomeGoogleUser();
  const homeInitial = escapeHtml((homeUser?.name || homeUser?.email || "A").charAt(0).toUpperCase());

  root.innerHTML = `
    <main class="app-shell is-empty">
      <canvas class="particle-field" data-home-embers aria-hidden="true"></canvas>
      <section class="seo-intro" aria-label="Spine-Link SEO description">
        <h1>Spine-Link is an animation portfolio platform with Google accounts and uploads</h1>
        <p>World SPINE ARCHIVE is the public archive of user Spine animation works. Anyone can create an anonymous preview with the Create preview button, or sign in with Google to create a profile, choose public portfolio mode with likes, views, showcase and archive publishing, or keep a private library profile that is not listed on the site or in Google.</p>
      </section>
      <section class="workspace">
        <header class="topbar">
          <a class="brand-link" href="/" aria-label="Spine-Link home">
            <span class="brand-mobile-text">spine link</span>
            <span class="brand-logo" aria-hidden="true">
              <span>s</span>
              <span>p</span>
              <span class="brand-spine-mark"><i></i><i></i><i></i><i></i><i></i></span>
              <span>n</span>
              <span>e</span>
              <span class="brand-plus">link</span>
            </span>
            <img class="brand-logo-image brand-logo-mobile" src="/logo-mobile.png" alt="" aria-hidden="true">
          </a>
          <div class="top-actions-row">
            <a class="world-archive-link" href="/world-spine-archive" aria-label="Reel" title="Browse public Spine animations">Reel</a>
            <div class="auth-panel">
              <a class="my-library-button" href="/?portfolio=1" data-open-library>${homeUser ? "MY PORTFOLIO" : "Portfolio"}</a>
              ${homeUser ? `
                <div class="auth-user">
                  <div class="avatar-menu">
                    <button class="avatar-menu-toggle" type="button" data-open-library title="Account" aria-label="Open my account and portfolio">
                      ${homeUser.picture ? `<img src="${escapeHtml(homeUser.picture)}" alt="" referrerpolicy="no-referrer">` : `<span>${homeInitial}</span>`}
                    </button>
                  </div>
                </div>
              ` : `
                <button class="guest-account-button" type="button" data-open-login title="Sign in" aria-label="Sign in">
                  <svg class="user_icon" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                </button>
              `}
            </div>
            <div class="site-menu-group">
              <button class="site-add-button" type="button" data-open-upload aria-label="Add new animation card" title="Add new animation card">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
              </button>
              <details class="site-menu">
                <summary class="site-menu-toggle" aria-label="Open site menu" title="Menu"><span></span><span></span><span></span></summary>
                <nav class="site-menu-panel" aria-label="Site pages">
                  ${siteReadingPages.map((page) => `<a href="${page.href}"><strong>${page.title}</strong><span>${page.description}</span></a>`).join("")}
                </nav>
              </details>
            </div>
          </div>
        </header>
         <div class="stage">
           <div class="home-drop-panel">
             <label class="drop-zone main-drop-zone ${isDragging ? "is-dragging" : ""}" id="home-drop-zone">
               <input name="spine-files" type="file" multiple accept=".spine,.json,.skel,.atlas,.txt,.docx,.png,.jpg,.jpeg,.webp,.dds,.zip" aria-label="Select Spine project, export files or textures" data-file-input>
               <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v13m0-13 5 5m-5-5-5 5M5 15v4h14v-4"/></svg>
               <strong>Drop Spine files to preview</strong>
               <span>JSON/SKEL + atlas + textures or .spine + images/ · Android: choose a project ZIP</span>
               <small class="spine-import-status" id="spine-project-status" role="status" aria-live="polite"></small>
             </label>
             <button id="spine-project-upload-button" class="spine-project-upload-action" type="button" hidden>Upload complete project</button>
             <p class="home-drop-caption" style="font-size: 8px; line-height: 1.2">
               <strong>Upload agreement:</strong> by adding files here, you agree to the{" "}
               <a href="/spine-link-manifesto.html">Spine-Link Manifesto</a>. Public works and uploaded animation
               files may be analyzed by automated systems and used as learning, testing, and reference material for
               AI animator agents. Personal account data is not sold or shared for unrelated marketing.
             </p>
             <p class="upload-agreement main-upload-agreement" style="font-size: 8px; line-height: 1.2">
               Upload agreement: by dropping or choosing files here, you agree to the{" "}
               <a href="/spine-link-manifesto.html">Spine-Link Manifesto</a>. Public animation files may be
               processed, indexed, studied, and used to build educational datasets, evaluation material, and
               training examples for AI animator agents. Upload only work you own or have permission to publish.
             </p>
           </div>
         </div>
        <section class="home-portfolio-feed" id="home-feed" aria-label="World SPINE ARCHIVE public portfolio and library work feed" style="display:none">
          <div class="home-feed-heading">
            <span class="home-feed-archive-label">World SPINE ARCHIVE</span>
            <strong>Public user works from portfolios and libraries</strong>
            <small>Anyone can add a Spine animation with Create preview or publish through a Google account profile.</small>
          </div>
          <div class="home-feed-viewport">
            <div class="home-feed-track is-scrolling" id="home-feed-track"></div>
          </div>
        </section>
         <div id="upload-toast" class="upload-toast" style="display:none">
           <strong>Upload complete</strong>
           <a href="" target="_blank" rel="noreferrer">Open page</a>
           <button class="upload-toast-close" type="button" aria-label="Close notification">&times;</button>
         </div>
      </section>
    </main>
  `;

  startHomeEmbers();
  wireHomeShell();
  wireUploadToast();
  wirePublishProgressMirror();
}

/**
 * Главная до загрузки React рисуется этой статической оболочкой, поэтому
 * искры запускаем здесь же — иначе фон пустой до первого клика. При
 * перерисовке оболочки предыдущее поле останавливается, чтобы не было
 * двух анимаций поверх друг друга.
 */
let stopHomeEmbers: (() => void) | null = null;

function startHomeEmbers() {
  stopHomeEmbers?.();
  const canvas = root?.querySelector<HTMLCanvasElement>("[data-home-embers]");
  if (!canvas) return;
  stopHomeEmbers = startParticleField(canvas);
}

/**
 * The save popup is a document-level concern: a publish started on the upload
 * screen keeps going while the reader is on another page, and the status has to
 * be visible there too. The React tree only renders it once it is mounted, so
 * until then (and on the home shell) this mirror draws the same node from the
 * shared store.
 */
let publishProgressMirrorWired = false;
function wirePublishProgressMirror() {
  if (publishProgressMirrorWired) return;
  publishProgressMirrorWired = true;

  const render = () => {
    const progress = getPublishProgress();
    const existing = document.getElementById("spine-publish-mirror");
    // The mounted app renders the same popup; only one of the two should exist.
    // The mirror must not match itself here, otherwise it deletes itself on the
    // next progress update and the popup disappears mid-save.
    const appPopup = document.querySelector(".publish-progress-overlay:not(#spine-publish-mirror)");
    if (appPopup || !progress.open) {
      existing?.remove();
      return;
    }
    const node = existing || document.createElement("div");
    node.id = "spine-publish-mirror";
    node.className = `publish-progress-overlay is-compact is-${progress.status}`;
    node.setAttribute("role", "status");
    node.setAttribute("aria-live", "polite");
    const value = Math.min(100, Math.max(0, progress.value));
    const body =
      progress.status === "failed"
        ? `<p class="publish-progress-error">${escapeHtml(progress.error || "Saving failed")}</p>`
        : progress.status === "done" && progress.permalink
          ? `<a class="publish-progress-link" href="${escapeHtml(progress.permalink)}">Open permanent page</a>`
          : `<div class="publish-progress-bar"><span style="width:${value}%"></span></div>`;
    node.innerHTML = `
      <div class="publish-progress-dialog">
        <div class="publish-progress-kicker">${escapeHtml(progress.kicker)}</div>
        <strong>${escapeHtml(progress.label || "Saving Spine preview")}</strong>
        ${body}
        <div class="publish-progress-meta">
          <span>${progress.status === "done" ? "Permanent link ready" : progress.status === "failed" ? "Save failed" : "Saving to library"}</span>
          <b>${progress.status === "failed" ? "!" : `${value}%`}</b>
        </div>
        <button type="button" class="publish-progress-close" aria-label="Close save status">&times;</button>
      </div>`;
    if (!existing) document.body.appendChild(node);
    node.querySelector(".publish-progress-close")?.addEventListener("click", () => hidePublishProgress());
  };

  subscribePublishProgress(render);
  render();

  // React's popup mounts/unmounts independently of progress notifications
  // (e.g. the detail-modal early return), so keep the mirror in sync.
  const sync = () => {
    const appPopup = document.querySelector(".publish-progress-overlay:not(#spine-publish-mirror)");
    const mirror = document.getElementById("spine-publish-mirror");
    if (appPopup && mirror) mirror.remove();
    else if (!appPopup && getPublishProgress().open && !mirror) render();
  };
  new MutationObserver(sync).observe(document.documentElement, { childList: true, subtree: true });
}

let pendingProjectFile: File | null = null;
let pendingProjectImages: File[] = [];
let pendingProjectSelectionReady = false;
let pendingRuntimeFiles: File[] = [];

// Keep one native multi-file picker on every device. Android's system file
// picker does not consistently support webkitdirectory, so project source and
// textures are collected across consecutive selections instead of requiring a
// folder picker. Desktop folder Drag & Drop still preserves nested paths.
function syncHomeProjectPicker() {
  const input = root?.querySelector<HTMLInputElement>("[data-file-input]");
  if (!input) return;
  input.removeAttribute("webkitdirectory");
  input.removeAttribute("directory");
  input.multiple = true;
  input.accept = ".spine,.json,.skel,.atlas,.txt,.docx,.png,.jpg,.jpeg,.webp,.dds,.zip";
  input.setAttribute("aria-label", pendingProjectFile
    ? "Add another batch of texture images for the staged Spine project"
    : "Select Spine project, export files or textures");
}

function projectSelectionStatus(message: string) {
  const status = root?.querySelector<HTMLElement>("#spine-project-status");
  if (status) status.textContent = message;
  const commit = root?.querySelector<HTMLButtonElement>("#spine-project-upload-button");
  const ready = Boolean(pendingProjectSelectionReady && pendingProjectFile && pendingProjectImages.length);
  if (commit) {
    commit.hidden = !ready;
    commit.disabled = !ready;
    commit.textContent = ready
      ? "Upload complete project (" + pendingProjectImages.length + " textures)"
      : "Upload complete project";
  }
}

function addProjectSelection(files: File[]) {
  const merged = mergeSpineProjectSelection(pendingProjectFile, pendingProjectImages, files);
  pendingProjectFile = merged.projectFile;
  pendingProjectImages = merged.images;
  pendingProjectSelectionReady = merged.ready;
  if (merged.error) {
    projectSelectionStatus(merged.error);
  } else if (!pendingProjectFile) {
    projectSelectionStatus("Select one .spine project, then add its texture images.");
  } else if (!pendingProjectImages.length) {
    projectSelectionStatus("Project staged. Add its images/ textures in one or more batches.");
  } else {
    projectSelectionStatus("Staged " + pendingProjectImages.length +
      " texture files. Add more batches if needed, then upload the complete project.");
  }
  syncHomeProjectPicker();
}

window.__spineLinkCommitProjectSelection = () => {
  if (!pendingProjectFile || !pendingProjectImages.length || !pendingProjectSelectionReady) {
    projectSelectionStatus("Select one .spine project and its images/ textures first.");
    return;
  }
  try {
    const selected = validateProjectSelection([pendingProjectFile, ...pendingProjectImages]);
    pendingProjectFile = null;
    pendingProjectImages = [];
    pendingProjectSelectionReady = false;
    projectSelectionStatus("Uploading Spine project and " + (selected.length - 1) + " texture files...");
    syncHomeProjectPicker();
    startBackgroundUpload(selected);
  } catch (error) {
    projectSelectionStatus(error instanceof Error ? error.message : "Invalid images folder");
  }
};

async function processHomeSelectedFiles(selectedInput: File[]) {
  if (!selectedInput.length) return;
  try {
    const selected = selectedInput.some(isSpineZipArchive) ? await expandSpineZipArchives(selectedInput) : selectedInput;
    if (!selected.length) return;
    if (shouldUseSpineProjectSourceImport(selected, Boolean(pendingProjectFile), pendingProjectImages.length > 0)) {
      addProjectSelection(selected);
      return;
    }
    const isRuntimePart = selected.some(file => /\.(json|skel|atlas(?:\.txt|\.docx)?|png|jpe?g|webp|dds)$/i.test(file.name));
    if (!isRuntimePart) {
      startBackgroundUpload(selected);
      return;
    }
    const merged = new Map(pendingRuntimeFiles.map(file => [projectFilePath(file).toLowerCase(), file]));
    for (const file of selected) merged.set(projectFilePath(file).toLowerCase(), file);
    pendingRuntimeFiles = [...merged.values()];
    const check = await inspectSpineRuntimeBundle(pendingRuntimeFiles);
    if (check.status === "ready") {
      const complete = pendingRuntimeFiles;
      pendingRuntimeFiles = [];
      projectSelectionStatus("Spine bundle validated. Uploading skeleton, atlas and " + check.textures.length + " texture page(s)...");
      startBackgroundUpload(complete);
    } else if (check.status === "invalid") {
      projectSelectionStatus(check.error + " Clear the selection and add the correct files.");
    } else {
      const missing = check.missing.length ? " Still needed: " + check.missing.join(", ") + "." : "";
      projectSelectionStatus("Files staged (" + pendingRuntimeFiles.length + ")." + missing + " Nothing is uploaded until the complete skeleton + atlas + texture bundle is selected.");
    }
    syncHomeProjectPicker();
  } catch (error) {
    projectSelectionStatus(error instanceof Error ? error.message : "Could not read selected Spine files.");
  }
}

function acceptHomeDroppedFiles(files: File[], items?: DataTransferItemList | null) {
  const entries = Array.from(items || [])
    .filter(item => item.kind === "file")
    .map(item => (item as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry?.())
    .filter(Boolean) as Array<{ isDirectory?: boolean }>;
  if (entries.some(entry => entry.isDirectory)) {
    void readDroppedProjectEntries(entries).then(processHomeSelectedFiles)
      .catch(error => projectSelectionStatus(String(error)));
    return;
  }
  void processHomeSelectedFiles(files);
}

// Shared with the React homepage after its lazy mount, so source imports and
// folder drops use the same upload pipeline without a separate visible control.
window.__spineLinkReceiveDrop = acceptHomeDroppedFiles;
window.__spineLinkHasPendingProject = () => Boolean(pendingProjectFile || pendingProjectImages.length || pendingRuntimeFiles.length);

function wireHomeShell() {
  if (!root) return;

  root.querySelectorAll<HTMLElement>("[data-open-library], [data-open-login]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      const isLibrary = button.hasAttribute("data-open-library");
      void mountApp([], { openLibrary: isLibrary, login: !isLibrary });
    });
  });

  root.querySelectorAll<HTMLElement>("[data-open-upload]").forEach((button) => {
    button.addEventListener("click", (event) => {
      event.preventDefault();
      void mountApp([], { upload: true });
    });
  });

  // The file input is stretched over the whole drop zone so the label can act
  // as a click target, which puts it directly under the pointer during a real
  // drag. Chrome does not fire `drop` on a file input and swallows the event,
  // so dropping a file onto the panel did nothing at all. Intercepting in the
  // capture phase means the drop is handled before the input ever sees it,
  // while clicks are left alone so click-to-pick keeps working.
  const homeZone = root.querySelector<HTMLElement>("#home-drop-zone");
  if (homeZone) {
    const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
    const zoneDragOver = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    };
    const zoneDrop = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      event.stopPropagation();
      const files = Array.from(event.dataTransfer?.files ?? []);
      const items = event.dataTransfer?.items ?? null;
      renderHomeShell(false);
      acceptHomeDroppedFiles(files, items);
    };
    homeZone.addEventListener("dragover", zoneDragOver, true);
    homeZone.addEventListener("drop", zoneDrop, true);
  }

  const bootFileInput = root.querySelector<HTMLInputElement>("[data-file-input]");
  const handleBootFileInput = (event: Event) => {
    const input = event.currentTarget as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    window.setTimeout(() => {
      input.value = "";
    }, 0);
    if (files.length) acceptHomeDroppedFiles(files);
  };
  bootFileInput?.addEventListener("click", () => {
    bootFileInput.value = "";
  });
  bootFileInput?.addEventListener("change", handleBootFileInput);
  root.querySelector<HTMLButtonElement>("#spine-project-upload-button")?.addEventListener("click", (event) => {
    event.preventDefault();
    window.__spineLinkCommitProjectSelection?.();
  });
  void loadHomeFeed();

  // Banner behind the drop zone: a random library work, refreshed every 5 minutes.
  // Баннер живёт внутри самой зоны загрузки: на мобильном она position: fixed,
  // а её родитель-панель от этого схлопывается почти в ноль.
  // The drag-drop panel renders as a plain static affordance: no animation
  // preview plays behind it anymore, only the panel and its pulse remain.
  const dropPanel = document.querySelector<HTMLElement>(".main-drop-zone");
  if (dropPanel) {
    mountHomeBanner();
  }
}

// В ленте главной помещаются ровно три карточки: ширина считается от самой ленты,
// а не от окна, потому что лента может быть уже экрана.
function homeFeedCardWidth(): number {
  const lane = document.querySelector<HTMLElement>(".home-feed-viewport");
  const width = lane?.clientWidth || window.innerWidth;
  // lane padding 10px с каждой стороны + два зазора между тремя карточками
  const inset = 10 * 2 + 10 * 2;
  return Math.max(160, Math.round((width - inset) / 3));
}

// Censorship check mirrors api/github-archive.js: an account is hidden by its
// publicOwnerId/ownerAnonId, and a single work can be excepted back into the
// feed by listing its id. The real filter runs server-side in
// github-archive.js homepageFeedEntries(), which folds library/censorship.json
// into the exclusion rules before the feed is ever sent. This client-side
// duplicate is a defensive backstop for a stale session-storage cache: it
// only ever removes entries, it never adds, and without lists it is a no-op.
function isFeedEntryCensored(entry: HomeFeedItem): boolean {
  return false;
}

async function loadHomeFeed() {
  if (!root) return;
  const feedSection = root.querySelector<HTMLElement>("#home-feed");
  const track = root.querySelector<HTMLElement>("#home-feed-track");
  if (!feedSection || !track) return;

  let entries: HomeFeedItem[] = [];
  try {
    const response = await fetch("/api/github-archive?feed=home", { credentials: "same-origin" });
    const payload = (await response.json().catch(() => ({}))) as { entries?: HomeFeedItem[] };
    // Берём с запасом: 10 работ на сцену по 2 хватило бы на пять сцен,
    // после чего карточки начали бы повторяться.
    entries = (Array.isArray(payload.entries) ? payload.entries : []).filter((entry) => entry?.id).slice(0, 60);
  } catch {
    return;
  }
  if (!entries.length) return;

  // Карточки переиспользуются по кругу: движок сцен берёт их из этого
  // массива в случайном порядке, поэтому заново создавать их не нужно.
  const pushCard = (entry: HomeFeedItem): HTMLElement | null => {
    const id = String(entry.id || "");
    const title = String(entry.title || id || "Spine preview");
    const ownerName = String(entry.ownerName || "Spine creator");
    const poster = entry.thumbnailPoster || entry.thumbnail || "";
    const likes = Number(entry.metrics?.likes || 0);
    const views = Number(entry.metrics?.views || 0);
    const previewWidth = Number(entry.previewWidth || 0);
    const previewHeight = Number(entry.previewHeight || 0);
    const mediaRatio =
      previewWidth > 0 && previewHeight > 0
        ? previewWidth / previewHeight
        : Number(entry.mediaAspectRatio || 0);

    const card = document.createElement("div");
    card.className = "home-feed-card";
    const openLink = document.createElement("a");
    openLink.className = "home-feed-open-link";
    openLink.href = String(entry.previewUrl || "/world-spine-archive");
    openLink.setAttribute("aria-label", `Open ${title}`);
    card.appendChild(openLink);
    card.setAttribute("aria-label", `Open ${title}`);
    // Ширина от ленты, чтобы в кадр влезали ровно три карточки.
    card.style.setProperty("--home-feed-card-width", `${homeFeedCardWidth()}px`);
    if (Number.isFinite(mediaRatio) && mediaRatio > 0) {
      card.style.setProperty("--home-feed-ratio", `${Math.max(1, Math.round(mediaRatio * 1000))} / 1000`);
    }
    if (poster) card.style.setProperty("--home-feed-poster", `url("${poster}")`);

    if (poster) {
      const img = document.createElement("img");
      img.src = poster;
      img.alt = "";
      img.loading = "lazy";
      img.decoding = "async";
      card.appendChild(img);
    } else {
      const fallback = document.createElement("span");
      fallback.className = "home-feed-fallback";
      fallback.textContent = String(entry.animations ?? 0);
      card.appendChild(fallback);
    }

    const webmSrc = /(^|\/)v_holder\.webm(?:[?#][^\s"'<>]*)?$/i.test(String(entry.webmPreview || "").trim())
      ? ""
      : String(entry.webmPreview || "");
    if (webmSrc) {
      const video = document.createElement("video");
      video.className = "home-feed-video";
      // Источник назначит движок, когда карточка подойдёт к экрану.
      // Так в памяти держится только несколько роликов, а не все сразу.
      video.dataset.src = webmSrc;
      if (poster) video.poster = poster;
      video.muted = true;
      video.loop = true;
      video.playsInline = true;
      video.preload = "none";
      video.setAttribute("aria-hidden", "true");
      card.appendChild(video);
    }

    const like = document.createElement("button");
    like.type = "button";
    like.className = "home-feed-like";
    like.dataset.metricId = id;
    like.setAttribute("aria-label", `Like ${title}`);
    like.setAttribute("aria-pressed", "false");
    like.innerHTML =
      '<svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>';
    const likeCount = document.createElement("span");
    likeCount.className = "home-feed-like-count";
    likeCount.textContent = String(likes);
    like.appendChild(likeCount);
    like.addEventListener("click", async (event) => {
      event.preventDefault();
      event.stopPropagation();
      if (like.disabled) return;
      like.disabled = true;
      const wasLiked = like.getAttribute("aria-pressed") === "true";
      const previous = Number(likeCount.textContent || 0);
      const setLiked = (liked: boolean, count: number) => {
        like.setAttribute("aria-pressed", String(liked));
        like.classList.toggle("is-liked", liked);
        likeCount.textContent = String(Math.max(0, count));
      };
      setLiked(!wasLiked, previous + (wasLiked ? -1 : 1));
      try {
        let visitorId = localStorage.getItem("spine-link-metrics-visitor");
        if (!visitorId) {
          visitorId = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
          localStorage.setItem("spine-link-metrics-visitor", visitorId);
        }
        const response = await fetch("/api/github-upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "track-metric", metricAction: "like", entryId: id, collectionBasePath: entry.collectionBasePath || '', visitorId, liked: !wasLiked }) });
        const payload = await response.json();
        if (!response.ok || !payload.metric) throw new Error("Like failed");
        document.querySelectorAll<HTMLButtonElement>(".home-feed-like").forEach(button => {
          if (button.dataset.metricId !== id) return;
          button.setAttribute("aria-pressed", String(Boolean(payload.metric.liked)));
          button.classList.toggle("is-liked", Boolean(payload.metric.liked));
          const counter = button.querySelector(".home-feed-like-count");
          if (counter) counter.textContent = String(Number(payload.metric.likes || 0));
        });
      } catch { setLiked(wasLiked, previous); }
      finally { like.disabled = false; }
    });
    card.appendChild(like);

    const overlay = document.createElement("span");
    overlay.className = "home-feed-overlay";
    const strong = document.createElement("strong");
    strong.textContent = title;
    const em = document.createElement("em");
    em.textContent = `${ownerName} · ${entry.pageMode || "Library"} · ${views} views`;
    overlay.appendChild(strong);
    overlay.appendChild(em);
    card.appendChild(overlay);

    return card;
  };

  const cards: HTMLElement[] = [];
  entries.forEach((entry) => {
    const card = pushCard(entry);
    if (card) cards.push(card);
  });
  if (!cards.length) return;

  // #home-feed-track остаётся контейнером сцены; движок создаёт внутри
  // него две ленты и перекладывает в них карточки.
  const viewport = track.parentElement;
  track.textContent = "";
  feedSection.style.display = "";

  startHomeFeed(track, cards, viewport);
}


/**
 * Лента анимаций.
 *
 * Ряд карточек бесконечно едет влево: смещение задаётся одной переменной,
 * которая только растёт, поэтому полоса никогда не едет назад.
 *
 * Видео грузится не сразу: источник ставится только когда карточка
 * подошла к экрану, и снимается когда она ушла далеко. Одновременно
 * загружено несколько роликов — те, что сейчас видны или вот-вот
 * появятся. Видео играет, пока карточка в кадре, и останавливается,
 * когда уезжает за край или вкладка уходит в фон.
 */
function startHomeFeed(track: HTMLElement, cards: HTMLElement[], viewport: HTMLElement | null) {
  const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
  const saveData = Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
  const animate = !reduceMotion && !saveData;

  const lane = document.createElement("div");
  lane.className = "home-feed-lane";
  cards.forEach((card) => lane.appendChild(card));
  track.textContent = "";
  track.appendChild(lane);

  // Ширина карточек зависит от ленты, а лента получает реальный размер только
  // после вставки в поток. Пересчитываем на следующем кадре и при ресайзе.
  const applyCardWidths = () => {
    const width = `${homeFeedCardWidth()}px`;
    lane.querySelectorAll<HTMLElement>(".home-feed-card").forEach((card) => {
      card.style.setProperty("--home-feed-card-width", width);
    });
  };
  applyCardWidths();
  window.requestAnimationFrame(applyCardWidths);

  // A short or frozen clip must not occupy an autoplay slot in the moving feed.
  // Reject the video at metadata time as a second line of defence behind the API.
  lane.querySelectorAll<HTMLVideoElement>(".home-feed-video").forEach((video) => {
    video.addEventListener("loadedmetadata", () => {
      if (!Number.isFinite(video.duration) || video.duration < 0.5) {
        video.pause();
        video.removeAttribute("src");
        delete video.dataset.src;
        video.load();
        video.closest(".home-feed-card")?.remove();
      }
    }, { once: true });
  });

  const videoOf = (card: Element) => card.querySelector<HTMLVideoElement>(".home-feed-video");
  const viewportWidth = () => viewport?.clientWidth || window.innerWidth;

  /** Назначает источник, если он ещё не загружен. */
  const loadVideo = (video: HTMLVideoElement) => {
    const src = video.dataset.src;
    if (!src || video.src) return;
    video.src = src;
    video.preload = "auto";
    video.load();
  };

  /** Снимает источник, чтобы освободить память и сеть. */
  const freeVideo = (video: HTMLVideoElement) => {
    if (!video.src) return;
    video.pause();
    video.removeAttribute("src");
    video.preload = "none";
    try { video.load(); } catch {}
  };

  const play = (video: HTMLVideoElement) => {
    video.muted = true;
    video.loop = true;
    video.playsInline = true;
    void video.play().catch(() => undefined);
  };

  const stop = (video: HTMLVideoElement) => {
    video.pause();
  };

  // Порциями грузим ролики у края экрана и играем только у видимых.
  const watch = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const card = entry.target as HTMLElement;
        const video = videoOf(card);
        if (!video) continue;
        if (entry.isIntersecting) {
          loadVideo(video);
          if (entry.intersectionRatio > 0.2) play(video);
        } else {
          // Карточка ушла из поля зрения: видео останавливаем, а если
          // она уехала за экран целиком — источник снимаем.
          stop(video);
          const card = entry.target as HTMLElement;
          const rect = card.getBoundingClientRect();
          const width = viewportWidth();
          if (rect.right <= 0 || rect.left >= width) freeVideo(video);
        }
      }
    },
    // Загружаем заранее, за пол-экрана до появления.
    { rootMargin: "50% 0px", threshold: [0, 0.2, 0.5] },
  );
  lane.querySelectorAll<HTMLElement>(".home-feed-card").forEach((card) => watch.observe(card));

  if (!animate) {
    track.classList.add("is-static");
    return;
  }

  const speed = 20; // Readable, continuous 20 px/s auto-scroll on desktop and mobile
  let moved = 0;
  let raf = 0;
  let last = performance.now();

  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    moved += speed * dt;

    // Ряд состоит из двух одинаковых наборов: когда лента проехала длину
    // набора, сдвиг возвращается к началу — второй набор встаёт на место
    // и разрыва не видно.
    // The duplicated set begins at exactly this offset. Deriving the wrap
    // distance from real element positions avoids a visible seam caused by
    // lane padding, flex gaps or responsive card widths.
    const first = lane.children[0] as HTMLElement | undefined;
    const repeatedFirst = lane.children[cards.length] as HTMLElement | undefined;
    const cycleWidth = first && repeatedFirst ? repeatedFirst.offsetLeft - first.offsetLeft : 0;
    if (cycleWidth > 0 && moved >= cycleWidth) moved %= cycleWidth;
    lane.style.transform = `translate3d(${-moved}px, 0, 0)`;
    raf = window.requestAnimationFrame(tick);
  };

  // Второй набор — копии первых, чтобы полоса была вдвое длиннее окна.
  cards.forEach((card) => {
    const clone = card.cloneNode(true) as HTMLElement;
    clone.querySelectorAll<HTMLVideoElement>(".home-feed-video").forEach((v) => {
      v.removeAttribute("src");
      v.preload = "none";
    });
    lane.appendChild(clone);
  });

  lane.style.transform = "translateX(0px)";
  raf = window.requestAnimationFrame(tick);

  const onVisibility = () => {
    if (document.hidden) {
      window.cancelAnimationFrame(raf);
      raf = 0;
      lane.querySelectorAll<HTMLVideoElement>(".home-feed-video").forEach(stop);
    } else if (!raf) {
      last = performance.now();
      raf = window.requestAnimationFrame(tick);
    }
  };
  document.addEventListener("visibilitychange", onVisibility);

  window.addEventListener("pagehide", () => {
    window.cancelAnimationFrame(raf);
    document.removeEventListener("visibilitychange", onVisibility);
  });
}

/** Тасует копию массива: порядок каждый раз случайный. */
function shuffled<T>(items: T[]): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
function renderLoadingShell() {
  if (!root) return;
  bootDraggingState = null;
  root.innerHTML = `
    <main class="app-shell is-empty">
      <section class="workspace">
        <div class="stage">
          <div class="preview-panel">
            <div class="empty-state">
              <span class="boot-icon" aria-hidden="true">SP</span>
              <span>Loading Spine-Link</span>
            </div>
          </div>
        </div>
      </section>
    </main>
  `;
}

async function mountApp(initialFiles: File[] = [], options: { openLibrary?: boolean; login?: boolean; upload?: boolean } = {}) {
  if (!root || isAppLoading || isAppMounted) return;
  isAppLoading = true;
  renderLoadingShell();

  const [{ createElement, StrictMode }, { createRoot }, { App }] = await Promise.all([
    import("react"),
    import("react-dom/client"),
    import("./SpineApp"),
  ]);

  isAppMounted = true;
  mountedFileReceiver = (files: File[]) => {
    window.__spineLinkReceiveFiles?.(files);
  };

  createRoot(root).render(
    createElement(
      StrictMode,
      null,
      createElement(App, {
        initialFiles,
        initialOpenLibrary: options.openLibrary,
        initialLogin: options.login,
        initialUpload: options.upload,
      }),
    ),
  );
  // A pending .spine selection may have been restored from a static-page
  // drop-handoff just before React replaces the lightweight homepage shell.
  // Reapply staged status to the newly mounted React button after its commit.
  window.setTimeout(() => {
    if (!pendingProjectFile) return;
    projectSelectionStatus(pendingProjectImages.length
      ? "Staged " + pendingProjectImages.length + " texture files. Add more batches if needed, then upload the complete project."
      : "Project staged. Add its images/ textures in one or more batches.");
  }, 0);
}

const bootSearchParams = new URLSearchParams(window.location.search);
const shouldOpenLogin = bootSearchParams.get("login") === "google";
const shouldOpenPortfolio = bootSearchParams.has("portfolio") || bootSearchParams.has("library");
const shouldOpenUpload = bootSearchParams.get("upload") === "work";
const shouldOpenEdit = bootSearchParams.has("edit");
const shouldOpenAdmin = bootSearchParams.get("admin") === "1";

renderHomeShell();
void restorePersistentGoogleSession();

// A publish that a previous page started continues here, before React mounts.
void resumePendingJobs();

const DROP_CACHE = "spine-drop-handoff";

/**
 * Pick up files parked by public/drop-handoff.js. The server-rendered pages
 * (world archive, /p/:id) ship no app bundle, so a drop there is stored in the
 * Cache API and the browser is sent to /?upload=work&restored=1. This reads
 * them back and hands them to the normal pipeline, then clears the cache so a
 * reload never resurrects a stale drop.
 */
async function restoreDroppedFiles(): Promise<void> {
  if (typeof caches === "undefined") return;
  let names: { key: string; name: string; path?: string; type: string; lastModified: number }[];
  try {
    const cache = await caches.open(DROP_CACHE);
    const hit = await cache.match(new Request("/__spine_drop__/manifest", { cache: "no-store" }));
    if (!hit) return;
    names = JSON.parse(await hit.text());
    await Promise.all(
      names.map((entry) =>
        cache.match(new Request(entry.key, { cache: "no-store" })).then((response) => response?.blob())
      )
    ).then((blobs) => {
      const files = blobs
        .map((blob, index) => {
          if (!blob || !names[index]) return null;
          const file = new File([blob], names[index].name, {
            type: names[index].type,
            lastModified: names[index].lastModified,
          });
          return rememberProjectFilePath(file, names[index].path || names[index].name);
        })
        .filter((file): file is File => Boolean(file));
      if (files.some(file => /\.zip$/i.test(file.name)) || files.some(isSpineProjectFile) || files.some(file =>
          isSpineImageFile(file) && /(^|\/)images\//i.test(projectFilePath(file)))) {
        // Preserve project folder routing even if React is already mounting.
        acceptHomeDroppedFiles(files);
      } else if (files.length) {
        receiveFiles(files);
      }
    });
  } catch {
    return;
  } finally {
    try {
      await caches.delete(DROP_CACHE);
    } catch {}
  }
}

if (bootSearchParams.get("restored") === "1") {
  void restoreDroppedFiles();
}

// The heavy React app loads ONLY when the user actually needs it:
// upload, portfolio, login, edit, or admin pages. The homepage stays
// a static lightweight shell with a CSS-transform poster feed.
if (shouldOpenEdit || shouldOpenLogin || shouldOpenPortfolio || shouldOpenUpload || shouldOpenAdmin) {
  globalThis.setTimeout(() => {
    void mountApp([], { login: shouldOpenLogin, openLibrary: shouldOpenPortfolio, upload: shouldOpenUpload });
  }, 100);
}

document.addEventListener("dragover", (event) => {
  event.preventDefault();
  renderHomeShell(true);
});

document.addEventListener("dragleave", (event) => {
  if (!root || root.contains(event.relatedTarget as Node | null)) return;
  renderHomeShell(false);
});

function getAnonymousAccount(): { id: string; fingerprint: string } {
  try {
    const stored = localStorage.getItem("spine-link-anonymous-account");
    if (stored) {
      const parsed = JSON.parse(stored);
      if (parsed?.id?.startsWith("anon_") && parsed.fingerprint) return parsed;
    }
  } catch {}
  const account = { id: `anon_${Math.random().toString(36).slice(2, 10)}_${Math.random().toString(36).slice(2, 12)}`, fingerprint: Math.random().toString(36).slice(2, 18) + Date.now().toString(36) };
  try { localStorage.setItem("spine-link-anonymous-account", JSON.stringify(account)); } catch {}
  return account;
}

function getBackgroundUploads(): BackgroundUploadEntry[] {
  try {
    const raw = localStorage.getItem(backgroundUploadKey);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveBackgroundUploads(uploads: BackgroundUploadEntry[]) {
  try {
    localStorage.setItem(backgroundUploadKey, JSON.stringify(uploads));
  } catch {}
}

function addBackgroundUpload(entry: Partial<BackgroundUploadEntry>) {
  const uploads = getBackgroundUploads();
  const newEntry: BackgroundUploadEntry = { id: crypto.randomUUID(), uploadId: "", uploadPath: "", uploadUrl: "", files: [], startedAt: Date.now(), status: "pending", ...entry };
  uploads.unshift(newEntry);
  saveBackgroundUploads(uploads.slice(0, 20));
  return newEntry;
}

function updateBackgroundUpload(id: string, updates: Partial<BackgroundUploadEntry>) {
  const uploads = getBackgroundUploads();
  const index = uploads.findIndex((u) => u.id === id);
  if (index === -1) return;
  uploads[index] = { ...uploads[index], ...updates };
  saveBackgroundUploads(uploads);
}

// Keep ordinary uploads in one request when their Base64 envelope stays small.
// Large files are read and sent in 2.1 MB binary slices (2.8 MB Base64), not
// hundreds of 60 KB requests.
const KEEPALIVE_MAX_BYTES = 1_500_000;
const UPLOAD_CHUNK_BASE64_SIZE = 2_800_000;
const UPLOAD_CHUNK_BYTES = (UPLOAD_CHUNK_BASE64_SIZE / 4) * 3;

// Vercel refuses to run overlapping invocations of the upload function and
// answers with a non-JSON "FUNCTION_INVOCATION_FAILED" 500, which loses the
// file. It is a platform limit, not a bug in the handler, so the fix is to stop
// asking: one request to this endpoint at a time, process-wide. Chunks are
// already replayed safely, so serialising costs a little wall clock and buys
// reliability.
let uploadChain: Promise<unknown> = Promise.resolve();

function withUploadSlot<T>(task: () => Promise<T>): Promise<T> {
  const run = uploadChain.then(task, task);
  // Keep the chain alive regardless of this task's outcome.
  uploadChain = run.then(() => undefined, () => undefined);
  return run;
}

function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      // readAsDataURL returns "data:<mime>;base64,<payload>". Storage chunks
      // must contain only RFC 4648 Base64 characters.
      const dataUrl = String(reader.result || "");
      resolve(dataUrl.slice(dataUrl.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

async function uploadFileKeepAlive(url: string, data: Record<string, unknown>, onChunkProgress?: (done: number, total: number) => void): Promise<{ ok: boolean; status: number; data?: unknown }> {
  const file = data.file as File | undefined;
  if (!file) return { ok: false, status: 0 };

  const fileSize = file.size;
  const base64 = fileSize <= KEEPALIVE_MAX_BYTES ? await fileToBase64(file) : "";

  if (fileSize <= KEEPALIVE_MAX_BYTES) {
    const body = JSON.stringify({
      ...data,
      fileName: file.name,
      fileSize: file.size,
      fileContentType: file.type || "application/octet-stream",
      fileBase64: base64,
    });
    try {
      // Whole-file path. Kept on the same queue: it can run alongside a
      // chunked upload, and overlapping invocations are what Vercel refuses.
      const response = await withUploadSlot(() => uploadRequest(url, { method: "POST", headers: { "Content-Type": "application/json" }, body }));
      return { ok: response.ok, status: response.status, data: await response.json().catch(() => ({})) };
    } catch {
      return { ok: false, status: 0 };
    }
  }

  // GitHub rate limits and transient 5xx responses are shared by every
  // anonymous upload, so replay a failed chunk instead of aborting the file.
  const CHUNK_ATTEMPTS = 8;
  // Honour GitHub's own backoff when it tells us how long to wait, otherwise
  // back off exponentially with jitter so concurrent uploads don't resynchronise
  // and all retry in lockstep. Capped so a wedged upload still fails visibly
  // instead of hanging forever.
  const chunkRetryDelayMs = (response: Response, payload: any, attempt: number) => {
    const header = Number(response.headers.get("Retry-After"));
    const body = Number(payload?.retryAfter);
    const asked = Number.isFinite(header) && header > 0 ? header * 1000
      : Number.isFinite(body) && body > 0 ? body * 1000
        : 0;
    if (asked > 0) return Math.min(asked, 60_000);
    return Math.min(400 * 2 ** attempt + Math.floor(Math.random() * 250), 10_000);
  };
  // A binary chunk size divisible by three keeps Base64 padding only on the
  // final chunk, so concatenating the stored chunks recreates the exact file.
  const totalChunks = Math.ceil(fileSize / UPLOAD_CHUNK_BYTES);
  const uploadId = String(data.uploadId || "");
  let chunkIndex = 0;

  const sendChunk = async (): Promise<{ ok: boolean; status: number; data?: unknown }> => {
    if (chunkIndex >= totalChunks) return { ok: true, status: 200 };
    const start = chunkIndex * UPLOAD_CHUNK_BYTES;
    const end = Math.min(fileSize, start + UPLOAD_CHUNK_BYTES);
    const chunk = await fileToBase64(file.slice(start, end));
    chunkIndex++;
    const chunkBody = JSON.stringify({
      action: "background-upload-chunk",
      uploadId,
      uploadPath: data.uploadPath || "",
      fileName: file.name,
      chunkIndex: chunkIndex - 1,
      chunkCount: totalChunks,
      chunkBase64: chunk,
      totalBytes: fileSize,
      anonymousAccount: data.anonymousAccount,
      settings: data.settings,
    });
    // A failed chunk is not fatal: the server derives the chunk path from
    // uploadPath + fileName + chunkIndex and writes it idempotently, so
    // replaying the identical body is safe.
    //
    // Every anonymous upload shares one GITHUB_TOKEN, so GitHub rate limits
    // arrive as 429 + Retry-After. Replaying immediately just burns the window
    // and loses the file, so wait out whatever GitHub asked for. The server's
    // own message is logged because a bare "500" in the console is useless
    // for diagnosing it.
    for (let attempt = 0; attempt < CHUNK_ATTEMPTS; attempt += 1) {
      try {
        // Large JSON chunks are sent without keepalive and remain queued through
        // the shared slot so we never overlap Vercel invocations.
        const response = await withUploadSlot(() => fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: chunkBody,
        }));
        if (response.ok) {
          const saved = await response.json().catch(() => ({}));
          if (typeof saved.chunkPath === "string") {
            const suffix = `/${file.name}.__chunks/`;
            const splitAt = saved.chunkPath.lastIndexOf(suffix);
            if (splitAt >= 0) data.uploadPath = saved.chunkPath.slice(0, splitAt);
          }
          onChunkProgress?.(chunkIndex, totalChunks);
          return sendChunk();
        }
        const payload = await response.json().catch(() => ({}));
        // 4xx (other than 429) is a definitive answer from our own handler: the
        // server already tried to fix it and could not. Replaying just spends
        // the user's time and hides the real message behind retry noise.
        // 409 is a transient GitHub branch-head collision during concurrent uploads.
        // Retry the same chunk body; the server uses a deterministic chunk path.
        const definitive = response.status >= 400 && response.status < 500 && response.status !== 429 && response.status !== 409;
        if (attempt === CHUNK_ATTEMPTS - 1 || definitive) {
          console.error(
            `[spine] upload chunk ${chunkIndex}/${totalChunks} for ${file.name} failed: HTTP ${response.status}`,
            payload?.error || payload,
          );
          return { ok: false, status: response.status, data: payload };
        }
        const waitMs = chunkRetryDelayMs(response, payload, attempt);
        // Say which chunk died even when we are about to retry, so a slow
        // upload is diagnosable from the console without waiting for the end.
        if (waitMs > 0) {
          console.warn(
            `[spine] chunk ${chunkIndex}/${totalChunks} of ${file.name} got HTTP ${response.status}, retrying in ${Math.round(waitMs)}ms`,
            payload?.error || "",
          );
          await new Promise((resolve) => setTimeout(resolve, waitMs));
        }
      } catch (error) {
        if (attempt === CHUNK_ATTEMPTS - 1) {
          console.error(`[spine] upload chunk ${chunkIndex}/${totalChunks} for ${file.name} failed:`, error);
          return { ok: false, status: 0 };
        }
        await new Promise((resolve) => setTimeout(resolve, 400 * 2 ** attempt));
      }
    }
    return { ok: false, status: 0 };
  };

  const result = await sendChunk();
  if (!result.ok) return result;

  const reassembleBody = JSON.stringify({
    action: "background-upload-reassemble",
    uploadId,
    uploadPath: data.uploadPath || "",
    fileName: file.name,
    chunkCount: totalChunks,
    totalBytes: fileSize,
    anonymousAccount: data.anonymousAccount,
    settings: data.settings,
  });
  try {
      const response = await withUploadSlot(() => fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: reassembleBody }));
    return { ok: response.ok, status: response.status, data: await response.json().catch(() => ({})) };
  } catch {
    return { ok: false, status: 0 };
  }
}

function escapeHtml(value: string): string {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Durable browser-side staging: survives refresh/close after the drop event.
// Server-side export continues after finalize; incomplete network uploads resume
// when this browser returns. Browsers cannot guarantee transfer after closure.
function pendingUploadDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("spine-pending-uploads", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("jobs", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("Upload recovery database is blocked"));
  });
}
async function pendingUploadPut(job: { id: string; files: File[]; uploadedAt: string; title: string; uploadId: string; uploadPath: string; relativePaths?: string[] }) {
  const db = await pendingUploadDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("jobs", "readwrite");
    tx.objectStore("jobs").put(job);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
async function pendingUploadDelete(id: string) {
  const db = await pendingUploadDb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction("jobs", "readwrite");
    tx.objectStore("jobs").delete(id);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
async function resumeStagedUploads() {
  try {
    const db = await pendingUploadDb();
    // Claim all eligible jobs in one readwrite transaction before doing any
    // network work. A reload or second tab must not replay the same failed job.
    const jobs = await new Promise<any[]>((resolve, reject) => {
      const tx = db.transaction("jobs", "readwrite");
      const store = tx.objectStore("jobs");
      const req = store.getAll();
      const completed = new Set(getBackgroundUploads()
        .filter((item) => item.status === "complete")
        .map((item) => item.id));
      let claimed: any[] = [];
      req.onsuccess = () => {
        for (const job of req.result || []) {
          if (completed.has(job.id)) store.delete(job.id);
        }
        claimed = (req.result || []).filter((job: any) =>
          !completed.has(job.id) && !job.recoveryAttempted &&
          Array.isArray(job.files) && job.files.length > 0
        );
        for (const job of claimed) store.put({ ...job, recoveryAttempted: true });
      };
      tx.oncomplete = () => resolve(claimed);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
    db.close();
    for (const job of jobs) startBackgroundUpload(job.files, job);
  } catch (error) { console.warn("[spine] pending upload recovery unavailable", error); }
}

type FastStageReceipt = {
  path: string; uploadPath?: string; blobSha: string; bytes: number; sha256: string; signature: string;
};

// Four concurrent Git Blob uploads and one atomic commit. No 60 KB chunk
// commits, and no global single-request queue: Vercel supports concurrent
// invocations, while Git's branch is only advanced once at finalization.
async function uploadBackgroundFilesFast(
  files: File[],
  uploadId: string,
  uploadPath: string,
  uploadedAt: string,
  anonymousAccount: { id: string; fingerprint: string },
  title: string,
  onProgress: (completed: number, current: string, fraction: number) => void,
): Promise<string> {
  const CHUNK = 3_200_000; // Base64 chars, divisible by 4; < 4.5 MB request limit
  const settings = { owner: "vladleopold", repo: "spine", branch: "main", basePath: "", title };
  const isProject = files.some(isSpineProjectFile);
  const atlasFiles = files.filter(file => /\.atlas(?:\.txt|\.docx)?$/i.test(file.name));
  const imageFiles = files.filter(isSpineImageFile);
  const runtimeSkeletonFile = selectSpineRuntimeSkeleton(files, atlasFiles[0]?.name);
  const isRuntimeBundle = !isProject && Boolean(runtimeSkeletonFile && /\.json$/i.test(runtimeSkeletonFile.name) && atlasFiles.length && imageFiles.length);
  if (!isProject && files.some(file => /\.zip$/i.test(file.name))) {
    throw new Error("ZIP was not expanded. Please select the archive again.");
  }
  if (!isProject && (atlasFiles.length || imageFiles.length) && !isRuntimeBundle) {
    throw new Error("Incomplete Spine ZIP: include one skeleton JSON, its .atlas file, and all texture images.");
  }
  const animationMetadata = !isProject && runtimeSkeletonFile && /\.json$/i.test(runtimeSkeletonFile.name)
    ? spineAnimationMetadataFromJson(await runtimeSkeletonFile.text())
    : !isProject && runtimeSkeletonFile && /\.skel$/i.test(runtimeSkeletonFile.name)
      ? { animations: [], defaultAnimation: "__SPINE_AUTO__" }
      : { animations: [], defaultAnimation: "" };
  // Reject corrupt binary files mislabeled .atlas before writing any public
  // archive entry. A malformed atlas otherwise yields bogus image URLs.
  for(const file of files){
    if(/\.atlas(?:\.txt|\.docx)?$/i.test(file.name)){
      const text=await file.slice(0,8192).text();
      if(!isValidSpineAtlasHeader(text))
        throw new Error('Invalid Spine atlas: expected a text atlas with actual image pages');
    }
  }
  const contents = await Promise.all(files.map(file => fileToBase64(file)));
  const tasks: Array<{ fileIndex: number; path: string; contentBase64: string }> = [];
  const totals = new Array(files.length).fill(0);
  for (let i = 0; i < files.length; i++) {
    const encoded = contents[i];
    const relativePath = isProject ? normalizeProjectPath(files[i])
      : isRuntimeBundle ? normalizeRuntimeBundlePath(files[i], files) : files[i].name;
    const path = uploadPath + "/" + relativePath;
    for (let offset = 0; offset < encoded.length; offset += CHUNK) {
      tasks.push({ fileIndex: i, path, contentBase64: encoded.slice(offset, offset + CHUNK) });
      totals[i]++;
    }
  }
  if (!tasks.length) throw new Error("No Spine files selected");
  const results: FastStageReceipt[] = new Array(tasks.length);
  const completedByFile = new Array(files.length).fill(0);
  let resolvedUploadPath = uploadPath;
  const stageTask = async (taskIndex: number) => {
    const task = tasks[taskIndex];
    const relativePath = task.path.startsWith(uploadPath + "/")
      ? task.path.slice(uploadPath.length + 1)
      : task.path;
    const response = await uploadRequest("/api/github-upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "stage-blob", uploadId, entryId: uploadId, uploadPath: resolvedUploadPath,
        path: resolvedUploadPath + "/" + relativePath,
        contentBase64: task.contentBase64, anonymousAccount, settings,
      }),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || typeof payload?.blobSha !== "string" || typeof payload?.signature !== "string") {
      throw new Error(typeof payload?.error === "string" ? payload.error : "Spine asset staging failed: HTTP " + response.status);
    }
    results[taskIndex] = payload as FastStageReceipt;
    if (typeof payload?.uploadPath === "string" && payload.uploadPath.startsWith("library")) {
      resolvedUploadPath = payload.uploadPath;
    }
    completedByFile[task.fileIndex]++;
    const completed = completedByFile.filter((count, i) => count >= totals[i]).length;
    onProgress(completed, files[task.fileIndex].name, completedByFile[task.fileIndex] / totals[task.fileIndex]);
  };
  // Resolve the rotating collection once, then send its full path with all
  // remaining chunks. This avoids repeated root/index discovery for every
  // file request in a multi-file upload.
  await stageTask(0);
  let index = 1;
  await Promise.all(Array.from({ length: Math.min(4, Math.max(0, tasks.length - 1)) }, async () => {
    while (index < tasks.length) {
      const taskIndex = index++;
      await stageTask(taskIndex);
    }
  }));
  const byPath = new Map<string, FastStageReceipt[]>();
  for (const receipt of results) {
    const list = byPath.get(receipt.path) || [];
    list.push(receipt);
    byPath.set(receipt.path, list);
  }
  const stagedBlobs: FastStageReceipt[] = [];
  const stagedAssemblies: Array<{ path: string; parts: FastStageReceipt[] }> = [];
  for (const [path, parts] of byPath) {
    if (parts.length === 1) stagedBlobs.push(parts[0]);
    else stagedAssemblies.push({ path, parts });
  }
  const realPath = String(results[0].uploadPath || results[0].path.slice(0, results[0].path.lastIndexOf("/")));
  const finalizerBody = JSON.stringify({
    action: "background-finalize-fast", uploadId, uploadPath: realPath,
    uploadedAt, anonymousAccount, settings, entry: {
      id: uploadId, uploadedAt, previewPath: realPath, title,
      files: files.map(file => isProject ? normalizeProjectPath(file) : isRuntimeBundle ? normalizeRuntimeBundlePath(file, files) : file.name),
      skeleton: selectSpineRuntimeSkeleton(files, files.find(file => /\.atlas(?:\.txt|\.docx)?$/i.test(file.name))?.name)?.name || "",
      animations: animationMetadata.animations,
      defaultAnimation: animationMetadata.defaultAnimation,
      atlas: files.find(file => /\.atlas$/i.test(file.name))?.name || "",
      textures: files.filter(file => isSpineImageFile(file)).map(file => isProject ? normalizeProjectPath(file) : isRuntimeBundle ? normalizeRuntimeBundlePath(file, files) : file.name),
      ...(isProject ? { sourceKind: "spine-project", projectFile: files.find(isSpineProjectFile)?.name || "",
        imagesRoot: "images", conversionStatus: "pending" } : {}),
    },
    stagedBlobs, stagedAssemblies, commitPrefix: "Fast Spine upload",
  });
  const response = await retryPreCommitRateLimitedFinalization(
    () => uploadRequest("/api/github-upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: finalizerBody,
    }),
    {
      onRetry: ({ attempt, retryAfterSeconds }) => {
        console.warn("[spine] GitHub rate limit before publication; finalizer will retry", {
          attempt, retryAfterSeconds,
        });
      },
    },
  );
  const result = await response.json().catch(() => ({}));
  // The server writes the index and all verified assets in ONE Git commit.
  // Its commit receipt is the readiness guarantee; asking /get-entry for the
  // same large index again only holds up the redirect (and may time out).
  if (!response.ok || result?.ok !== true || result?.indexed !== true ||
      !/^[a-f0-9]{40}$/i.test(String(result?.github?.commitSha || "")) ||
      !Array.isArray(result?.files) || result.files.length !== files.length) {
    throw new Error(typeof result?.error === "string" ? result.error : "Spine finalization was not confirmed: HTTP " + response.status);
  }
  return String(result.path || realPath);
}

const activeBackgroundUploads = new Set<string>();

function startBackgroundUpload(files: File[], resumed?: { id: string; files: File[]; uploadedAt: string; title: string; uploadId: string; uploadPath: string; relativePaths?: string[] }) {
  if (resumed?.relativePaths?.length) files.forEach((file, i) => {
    rememberProjectFilePath(file, resumed.relativePaths?.[i] || "");
  });
  const anonymousAccount = getAnonymousAccount();
  const uploadedAt = resumed?.uploadedAt || new Date().toISOString();
  const title = resumed?.title ||
    files.find(isSpineProjectFile)?.name.replace(/\.[^.]+$/, "") ||
    files.find((f) => f.name.toLowerCase().endsWith(".json"))?.name.replace(/\.[^.]+$/, "") ||
    "Spine animation";
  const safeTitle = title.replace(/[^a-z0-9._-]/gi, "-").replace(/-+/g, "-").slice(0, 60);
  const uploadId = resumed?.uploadId || `${safeTitle}-${uploadedAt.replace(/[:.]/g, "-")}`;
  // The collection folder is chosen server-side, so the client sends only the
  // work folder. The server joins it onto whichever library_NN folder is active
  // and returns the real path, which the finalize step then records.
  const uploadPath = resumed?.uploadPath || uploadId;
  if (activeBackgroundUploads.has(uploadId)) return;
  activeBackgroundUploads.add(uploadId);
  let resolvedUploadPath = uploadPath;
  const origin = window.location.origin;
  const uploadEntry = resumed ? (getBackgroundUploads().find(entry => entry.id === resumed.id) || addBackgroundUpload({ uploadId, uploadPath, uploadUrl: `${origin}/p/${encodeURIComponent(uploadId)}`, files: files.map(f => ({ name: f.name, size: f.size })), status: "uploading" })) : addBackgroundUpload({
    uploadId,
    uploadPath,
    uploadUrl: `${origin}/p/${encodeURIComponent(uploadId)}`,
    files: files.map((f) => ({ name: f.name, size: f.size })),
    status: "uploading",
  });

  const uploadNextFile = async (recoverySaved: Promise<void>) => {
    resolvedUploadPath = await uploadBackgroundFilesFast(
      files, uploadId, resolvedUploadPath, uploadedAt, anonymousAccount, title,
      (completed, current, fraction) => showBackgroundPopup(uploadEntry.id, null, null, {
        completed, total: files.length, current, fileFraction: fraction,
      }),
    );
    updateBackgroundUpload(uploadEntry.id, { status: "uploading", uploadPath: resolvedUploadPath });
    // Do not wait for IndexedDB (which can stall with large textures) after the
    // server has already committed the page. Clean up the snapshot when its
    // write finishes. If navigation happens first, the completed upload's local
    // receipt ensures it will not resume on the next visit.
    void recoverySaved.then(() => pendingUploadDelete(uploadEntry.id)).catch(() => {});
    await finishBackgroundUpload(uploadEntry.id, uploadId);
  };

  showBackgroundPopup(uploadEntry.id, null, null, { completed: 0, total: files.length });
  void (async () => {
    try {
      const recoverySaved: Promise<void> = resumed
        ? Promise.resolve()
        : pendingUploadPut({ id: uploadEntry.id, files, uploadedAt, title, uploadId, uploadPath,
            relativePaths: files.map(projectFilePath) })
            .catch((error) => { console.warn("[spine] Upload recovery storage unavailable; continuing transfer", error); });
      await uploadNextFile(recoverySaved);
    } catch (error) {
      updateBackgroundUpload(uploadEntry.id, { status: 'failed', error: String(error) });
      showBackgroundPopup(uploadEntry.id, null, String(error));
    } finally {
      activeBackgroundUploads.delete(uploadId);
    }
  })();
}

async function finalizeBackgroundUpload(entryId: string, uploadId: string, uploadPath: string, uploadedAt: string) {
  const anonymousAccount = getAnonymousAccount();
  const body = JSON.stringify({
    action: "background-finalize-index",
    uploadedAt,
    uploadId,
    uploadPath,
    anonymousAccount,
    settings: { owner: "vladleopold", repo: "spine", branch: "main", basePath: "" },
    entry: { id: uploadId, uploadedAt, previewPath: uploadPath },
    commitPrefix: "Background upload",
  });
  try {
    const response = await withUploadSlot(() => uploadRequest("/api/github-upload", { method: "POST", headers: { "Content-Type": "application/json" }, body }));
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      updateBackgroundUpload(entryId, { status: "failed", error: result?.error || "Index update failed" });
      showBackgroundPopup(entryId, null, result?.error || "Index update failed");
      return;
    }
  } catch {
    updateBackgroundUpload(entryId, { status: "failed", error: "Finalization failed" });
    showBackgroundPopup(entryId, null, "Finalization failed");
    return;
  }
  await finishBackgroundUpload(entryId, uploadId);
}

async function finishBackgroundUpload(entryId: string, uploadId: string) {
  const previewUrl = `${window.location.origin}/p/${encodeURIComponent(uploadId)}`;
  updateBackgroundUpload(entryId, { status: "complete", uploadUrl: previewUrl });
  void pendingUploadDelete(entryId).catch(() => {});
  try { localStorage.setItem("__spineUploadComplete", JSON.stringify({ url: previewUrl, timestamp: Date.now() })); } catch {}
  window.dispatchEvent(new CustomEvent("spine-upload-complete", { detail: { url: previewUrl } }));
  showBackgroundPopup(entryId, previewUrl, null);
  // Only open the link after the server confirms the atomic commit.
  void navigator.clipboard?.writeText(previewUrl).catch(() => { /* manual copy remains available */ });
  // Make the page visible as soon as GitHub confirms the atomic commit.
  window.setTimeout(() => { window.location.assign(previewUrl); }, 80);
}

function showBackgroundPopup(entryId: string, url: string | null, error: string | null, progress?: { completed: number; total: number; current?: string; finalizing?: boolean; fileFraction?: number; chunkLabel?: string }) {
  if (window.location.pathname.includes("/p/")) return;
  if (!document.getElementById("spine-upload-motion-style")) {
    const css = document.createElement("style");
    css.id = "spine-upload-motion-style";
    css.textContent = `
      #spine-upload-popup {position:fixed;z-index:2147481000;box-sizing:border-box;width:min(480px,calc(100vw - 32px));top:50%;left:50%;transform:translate(-50%,-50%);padding:28px 28px 24px;border:1px solid rgba(114,242,218,.65);border-radius:24px;background:linear-gradient(145deg,#081d2c 0%,#08131d 74%);color:#effffb;box-shadow:0 0 38px rgba(65,222,244,.29),0 0 95px rgba(118,255,171,.16),0 28px 90px rgba(0,0,0,.55);font:500 14px/1.5 Inter,system-ui,sans-serif;transition:top .85s cubic-bezier(.2,.75,.2,1),left .85s cubic-bezier(.2,.75,.2,1),transform .85s cubic-bezier(.2,.75,.2,1),width .85s cubic-bezier(.2,.75,.2,1),padding .85s;animation:spine-upload-glow 2.1s ease-in-out infinite alternate}
      #spine-upload-popup.is-docked{top:18px;left:calc(100% - 18px);transform:translateX(-100%);width:min(362px,calc(100vw - 32px));padding:20px 22px}
      #spine-upload-popup .spine-upload-kicker{font-size:11px;letter-spacing:.22em;color:#7af7da;text-transform:uppercase;margin-bottom:8px}
      #spine-upload-popup strong{display:block;font-size:23px;font-weight:700;letter-spacing:-.04em;margin:0 20px 7px 0}
      #spine-upload-popup .spine-upload-sub{color:#a6c9d2;font-size:12px;overflow-wrap:anywhere;min-height:18px}
      #spine-upload-popup .spine-upload-track{height:9px;margin:22px 0 12px;border-radius:20px;background:#203e49;overflow:hidden}
      #spine-upload-popup .spine-upload-fill{height:100%;border-radius:20px;background:linear-gradient(90deg,#42cbfc,#b8ff81);box-shadow:0 0 14px #69eaf5;transition:width .3s}
      #spine-upload-popup .spine-upload-meta{display:flex;justify-content:space-between;gap:12px;color:#a6c9d2;font-size:12px}
      #spine-upload-popup .spine-upload-steps{display:flex;flex-wrap:wrap;gap:8px;margin-top:18px}
      #spine-upload-popup .spine-upload-steps span{border:1px solid #25515a;border-radius:30px;padding:4px 10px;color:#b0cbd1;font-size:11px}
      #spine-upload-popup .spine-upload-steps .active{border-color:#87fbcc;color:#b7ffe9;background:#143c3d}
      #spine-upload-popup .spine-upload-close{position:absolute;right:15px;top:12px;background:transparent;border:0;color:#b2ced5;font-size:24px;cursor:pointer}
      #spine-upload-popup .spine-upload-actions{display:flex;gap:10px;margin-top:16px}
      #spine-upload-popup .spine-upload-actions a,#spine-upload-popup .spine-upload-actions button{border:1px solid #7bdfd2;border-radius:10px;padding:9px 12px;color:#d4fff4;background:#12383c;text-decoration:none;cursor:pointer;font:inherit}
      #spine-upload-popup.is-error{border-color:#ff759e;animation:none;box-shadow:0 0 32px #b52c6055}
      @keyframes spine-upload-glow {from{box-shadow:0 0 20px rgba(65,222,244,.20),0 0 45px rgba(118,255,171,.09),0 25px 70px #0009}to{box-shadow:0 0 36px rgba(65,222,244,.53),0 0 80px rgba(118,255,171,.25),0 25px 70px #0009}}
      @media(prefers-reduced-motion:reduce){#spine-upload-popup{animation:none!important;transition:none!important}}
      @media(max-width:480px){#spine-upload-popup.is-docked{top:12px;left:calc(100% - 12px)}}
    `;
    document.head.appendChild(css);
  }
  let popup = document.getElementById("spine-upload-popup");
  // Keep the same popup node for the whole session. Switching upload entries
  // must not replay the central-to-corner transition.
  if (!popup) {
    popup = document.createElement("section");
    popup.id = "spine-upload-popup";
    popup.setAttribute("role","status");
    popup.setAttribute("aria-live","polite");
    popup.setAttribute("data-upload-id",entryId);
    popup.innerHTML = '<button class="spine-upload-close" type="button" aria-label="Hide upload status">×</button><div class="spine-upload-kicker">SPINE LINK · UPLOAD</div><strong class="spine-upload-title"></strong><div class="spine-upload-sub"></div><div class="spine-upload-track"><div class="spine-upload-fill"></div></div><div class="spine-upload-meta"><span class="spine-upload-count"></span><b class="spine-upload-percent"></b></div><div class="spine-upload-steps"><span>01 · Files</span><span>02 · Saving</span><span>03 · Page</span></div><div class="spine-upload-actions"></div>';
    popup.querySelector(".spine-upload-close")?.addEventListener("click",()=>popup?.remove());
    document.body.appendChild(popup);
    window.setTimeout(()=>{if(popup?.isConnected)popup.classList.add("is-docked");},1300);
  }
  if (!popup) return;
  popup.setAttribute("data-upload-id", entryId);
  popup.classList.toggle("is-error",Boolean(error));
  const completed=Math.min(progress?.total||0,progress?.completed||0);
  const total=progress?.total||0;
  const partial = Math.max(0, Math.min(0.99, progress?.fileFraction || 0));
  const percent=url?100:progress?.finalizing?95:total?Math.round((completed+partial)/total*90):0;
  const title=error?"Upload failed":url?"Your page is ready":progress?.finalizing?"Creating permanent page":"Uploading Spine files";
  const subtitle=error?error:url?"Link ready · opening automatically":progress?.finalizing?"Saving the index and verifying the page":[progress?.current, progress?.chunkLabel].filter(Boolean).join(" · ")||"Preparing and transferring files";
  const put=(cls:string,value:string)=>{const el=popup?.querySelector(cls);if(el)el.textContent=value;};
  put(".spine-upload-title",title);
  put(".spine-upload-sub",subtitle);
  put(".spine-upload-count",url?"All files saved":error?"Transfer interrupted":progress?.finalizing?"Finalizing":`${completed} of ${total} files saved`);
  put(".spine-upload-percent",`${percent}%`);
  const fill=popup.querySelector<HTMLElement>(".spine-upload-fill");if(fill)fill.style.width=`${percent}%`;
  popup.querySelectorAll(".spine-upload-steps span").forEach((el,index)=>el.classList.toggle("active",url?true:progress?.finalizing?index===2:index===(completed?1:0)));
  const actions=popup.querySelector(".spine-upload-actions");
  if(actions){actions.replaceChildren();if(url){
    const safe=new URL(url,window.location.origin);
    if(safe.origin!==window.location.origin)return;
    const link=document.createElement("a");link.href=safe.href;link.textContent="Open page";actions.appendChild(link);
    const copy=document.createElement("button");copy.type="button";copy.textContent="Copy link";copy.addEventListener("click",()=>{void navigator.clipboard.writeText(safe.href).then(()=>copy.textContent="Copied").catch(()=>copy.textContent="Copy unavailable");});actions.appendChild(copy);
  }}
}

// A completed upload in another tab must never open a new animated popup
// on this page. Each upload owns its own visible progress UI.

document.addEventListener("drop", (event) => {
  const files = Array.from(event.dataTransfer?.files ?? []);
  const items = event.dataTransfer?.items ?? null;
  const hasDirectory = Array.from(items ?? []).some(item =>
    Boolean((item as DataTransferItem & { webkitGetAsEntry?: () => { isDirectory?: boolean } | null }).webkitGetAsEntry?.()?.isDirectory));
  if (!files.length && !hasDirectory) return;
  event.preventDefault();
  // Avoid a second React document listener processing this same drop again.
  event.stopImmediatePropagation();
  renderHomeShell(false);
  if (isAppMounted && mountedFileReceiver && !hasDirectory && !files.some(isSpineProjectFile) &&
      !pendingProjectFile && !pendingProjectImages.length) {
    mountedFileReceiver(files);
  } else {
    acceptHomeDroppedFiles(files, items);
  }
});

function clearSpineCacheWorker() {
  if (!("serviceWorker" in navigator)) return;
  const clear = () => {
    navigator.serviceWorker.getRegistrations()
      .then((registrations) => Promise.all(registrations.map((registration) => {
        const workers = [registration.active, registration.waiting, registration.installing].filter(Boolean);
        const isNotificationWorker = workers.some((worker) =>
          String(worker?.scriptURL || "").includes("/notification-sw.js"),
        );
        // Keep the consent-based push worker across app cache cleanup.
        return isNotificationWorker ? Promise.resolve(false) : registration.unregister();
      })))
      .then(() => caches?.keys?.())
      .then((keys) => Promise.all((keys ?? []).filter((key) => key.startsWith("spine-link-cache-")).map((key) => caches.delete(key))))
      .catch(() => undefined);
  };
  if ("requestIdleCallback" in window) {
    window.requestIdleCallback(clear, { timeout: 1600 });
  } else {
    globalThis.setTimeout(clear, 800);
  }
}

clearSpineCacheWorker();

function wireUploadToast() {
  const toast = document.getElementById("upload-toast");
  if (!toast) return;

  const closeBtn = toast.querySelector(".upload-toast-close");
  const link = toast.querySelector<HTMLAnchorElement>("a");
  let hideTimer: number | undefined;

  const show = (url: string) => {
    if (link) link.href = url;
    toast.style.display = "";
    toast.classList.add("is-visible");
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => {
      toast.classList.remove("is-visible");
      window.setTimeout(() => { toast.style.display = "none"; }, 300);
    }, 10000);
  };

  closeBtn?.addEventListener("click", () => {
    toast.classList.remove("is-visible");
    window.setTimeout(() => { toast.style.display = "none"; }, 300);
  });

  window.addEventListener("spine-upload-complete", ((event: any) => {
    const url = String(event.detail?.url || "");
    if (url) show(url);
  }) as EventListener);

  // Never replay an earlier upload completion from localStorage or
  // another tab. Only a fresh completion event in this tab can show the toast.

}

// Reopen interrupted jobs once on the next visit, but never replay completed
// uploads or retry the same recovered job forever on repeated page loads.
window.addEventListener("load", () => {
  void resumeStagedUploads();
});
