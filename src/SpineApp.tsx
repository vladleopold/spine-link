import React, { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { fetchWithTimeout } from "../lib/fetch-timeout.js";
import "./styles.css";
import { createPublicUploaderEvidence } from "../lib/source-proof-privacy.js";
import { hasUsableGoogleSession } from "../lib/google-session.js";
import {
  getPublishProgress,
  hidePublishProgress,
  resumePendingJobs,
  setPublishProgress,
  startPublishJob,
  subscribePublishProgress,
  type PublishJob,
} from "./publish-job";
import {
  Calendar,
  Copy,
  Download,
  Eye,
  EyeOff,
  ExternalLink,
  FileArchive,
  Heart,
  KeyRound,
  Layers,
  Link as LinkIcon,
  LogOut,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldOff,
  SlidersHorizontal,
  Upload,
  User,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { SpinePlayer as SpinePlayerInstance, SpinePlayerConfig } from "@esotericsoftware/spine-player";
import { startParticleField } from "./particles";
import { normalizeSpineTextureFiles } from "./dds-import";
import { supplyMissingAtlas, type InferredAtlasReceipt } from "./atlas-inference-import";

type AppProps = {
  initialFiles?: File[];
  initialOpenLibrary?: boolean;
  initialLogin?: boolean;
  initialUpload?: boolean;
};

declare global {
  interface Window {
    __spineLinkReceiveFiles?: (files: File[]) => void;
    __spineLinkCommitProjectSelection?: () => void;
    spine?: {
      SpinePlayer?: new (parent: HTMLElement | string, config: SpinePlayerConfig) => SpinePlayerInstance;
    };
  }
}

type LoadedAsset = {
  file: File;
  dataUri: string;
  transparentizedDataUri?: string;
  premultipliedTransparentizedDataUri?: string;
  hasBlackMatte?: boolean;
  text?: string;
  skeletonVersion?: string;
};

type PreparedSpine = {
  label: string;
  skeletonName: string;
  atlasName: string;
  atlasPages: string[];
  skeletonVersion?: string;
  animations: string[];
  defaultAnimation?: string;
  defaultSkin?: string;
  premultipliedAlpha?: boolean;
  viewport?: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  rawDataURIs: Record<string, string>;
  // Original DDS inputs are saved unchanged alongside the PNG rendering copies.
  originalTextureDataURIs?: Record<string, string>;
  inferredAtlas?: InferredAtlasReceipt;
};

type ExtraSpinePlayer = {
  id: string;
  set: PreparedSpine;
  animations: string[];
  activeAnimation: string;
};

type PlayerViewport = {
  x: number;
  y: number;
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
};

type PlayerWithViewport = {
  currentViewport?: PlayerViewport;
  previousViewport?: PlayerViewport;
  viewportTransitionStart?: number;
};

type PlayerWithLoopControls = SpinePlayerInstance & {
  dom?: HTMLElement;
  paused?: boolean;
  animationState?: {
    data?: {
      defaultMix?: number;
      setMix?: (fromName: string, toName: string, duration: number) => void;
    };
    getCurrent?: (trackIndex: number) => { loop?: boolean; animation?: { duration?: number } } | null;
  } | null;
};

type Particle = {
  x: number;
  y: number;
  radius: number;
  speedX: number;
  speedY: number;
  alpha: number;
  pulse: number;
  color: string;
};

type BlendOverride = "original" | "normal" | "screen" | "additive";

type SkeletonRenderSettings = {
  pma: boolean;
  blend: BlendOverride;
};

type GitHubSettings = {
  owner: string;
  repo: string;
  branch: string;
  basePath: string;
  title: string;
};

type SourceProofFile = {
  name: string;
  bytes: number;
  sha256: string;
};

type SourceProof = {
  type: "SpineLinkSourceProof";
  version: 1 | 2;
  proofHash: string;
  hashAlgorithm: "SHA-256";
  entryId: string;
  title: string;
  uploadedAt: string;
  proofPath: string;
  proofUrl: string;
  uploader: {
    mode: "google-account" | "anonymous-browser";
    googleEmailSha256?: string;
    /** Legacy v1 fields are optional so old public proofs remain readable. */
    anonymousAccountId?: string;
    anonymousFingerprint?: string;
    browserFingerprintSha256?: string;
    browserEnvironmentHashSha256?: string;
    browserEnvironment?: Record<string, unknown>;
  };
  github: {
    owner: string;
    repo: string;
    branch: string;
    previewPath: string;
  };
  blockchain: {
    status: "ready-to-anchor";
    recommendedAnchorPayload: string;
    note: string;
  };
  files: SourceProofFile[];
};

type GitHubProofReceipt = {
  name: string;
  path: string;
  bytes: number;
  sha256: string;
  github: {
    contentSha?: string;
    commitSha?: string;
    commitUrl?: string;
    downloadUrl?: string;
  };
};

type BlockchainAnchor = {
  type: "SpineLinkGitHubBlockchainAnchor";
  version: 1;
  anchorHash: string;
  recommendedAnchorPayload: string;
  anchorPath?: string;
  anchorUrl?: string;
  sourceProofHash: string;
  sourceProofPath?: string;
  sourceProofUrl?: string;
  blockchain: {
    status: "ready-to-anchor" | "submitted" | "failed";
    chain?: string;
    chainId?: number;
    network?: string;
    transactionHash?: string;
    transactionData?: string;
    explorerUrl?: string;
    message?: string;
  };
  github?: {
    owner?: string;
    repo?: string;
    branch?: string;
    repositoryUrl?: string;
    uploadPath?: string;
    anchorPath?: string;
    anchorUrl?: string;
    anchorCommitSha?: string;
    anchorCommitUrl?: string;
    files?: GitHubProofReceipt[];
  };
};

type LibraryEntry = {
  id: string;
  title: string;
  /** Decided server-side by canEditEntry(); the only ownership signal the browser gets. */
  canEdit?: boolean;
  ownerName?: string;
  ownerPicture?: string;
  publicOwnerId?: string;
  showOwnerLibrary?: boolean;
  portfolioMode?: boolean;
  hiddenFromPublicLibrary?: boolean;
  libraryOrder?: number;
  uploadedAt: string;
  skeleton: string;
  atlas: string;
  textures: string[];
  animations: string[];
  defaultAnimation: string;
  files: string[];
  previewPath: string;
  /** Server-provided source index for fast, verified deletion. */
  collectionBasePath?: string;
  repositoryUrl: string;
  note?: string;
  thumbnail?: string;
  thumbnailPoster?: string;
  thumbnailType?: "gif" | "image";
  webmPreview?: string;
  thumbnailPath?: string;
  thumbnailPosterPath?: string;
  webmPreviewPath?: string;
  webmPreviewMedium?: string;
  webmPreviewLow?: string;
  webpPoster?: string;
  webpPosterMedium?: string;
  webpPosterLow?: string;
  previewWidth?: number;
  previewHeight?: number;
  thumbnailWidth?: number;
  thumbnailHeight?: number;
  mediaWidth?: number;
  mediaHeight?: number;
  mediaAspectRatio?: number;
  previewDuration?: number;
  previewFrameCount?: number;
  cardSize?: LibraryCardSize;
  layout?: PlayerViewport;
  sourceProof?: SourceProof;
  sourceProofPath?: string;
  sourceProofUrl?: string;
  blockchainAnchor?: BlockchainAnchor;
  webmStatus?: string;
  inferredAtlas?: InferredAtlasReceipt;
  webmGeneratedAt?: string;
  posterGeneratedAt?: string;
  fullExportStatus?: string;
  fullExportGeneratedAt?: string;
  allAnimationPreviews?: Record<string, {
    previewDuration?: number;
    previewFrameCount?: number;
    webmPreview?: string;
    webmPreviewMedium?: string;
    webmPreviewLow?: string;
    webpPoster?: string;
    webpPosterMedium?: string;
    webpPosterLow?: string;
    mp4Preview?: string;
    mp4PreviewMedium?: string;
    mp4PreviewLow?: string;
    webmAlpha?: string;
    webmAlphaMedium?: string;
    webmAlphaLow?: string;
    movAlpha?: string;
    movAlphaMedium?: string;
    movAlphaLow?: string;
    gifAlpha?: string;
    gifAlphaMedium?: string;
    gifAlphaLow?: string;
    pngAlpha?: string;
    pngAlphaMedium?: string;
    pngAlphaLow?: string;
  }>;
  downloadShareEnabled?: boolean;
  downloadShareToken?: string;
};

type EntryMetric = {
  likes: number;
  views: number;
  liked?: boolean;
};

type HomeFeedEntry = {
  id: string;
  title: string;
  ownerName?: string;
  ownerUrl?: string;
  previewUrl: string;
  webmPreview?: string;
  thumbnail?: string;
  thumbnailPoster?: string;
  thumbnailType?: "gif" | "image";
  previewWidth?: number;
  previewHeight?: number;
  mediaAspectRatio?: number;
  animations?: number;
  pageMode?: "Portfolio" | "Library";
  metrics?: EntryMetric;
  // Filtered out by the feed when shorter than 2 seconds, but the client
  // applies the same filter as a second line of defense.
  previewDuration?: number;
  previewFrameCount?: number;
};

type UploadResponse = {
  previewUrl?: string;
  repositoryUrl?: string;
  error?: string;
};

type LibraryCardSize =
  | "auto"
  | "square"
  | "small-square"
  | "horizontal"
  | "vertical"
  | "medium-wide"
  | "medium-narrow";

const libraryCardSizeOptions: Array<{ value: LibraryCardSize; label: string; dimensions: string }> = [
  { value: "auto", label: "Auto from WebM", dimensions: "video ratio" },
  { value: "square", label: "square", dimensions: "415x324" },
  { value: "small-square", label: "small-square", dimensions: "270x210" },
  { value: "horizontal", label: "horizontal", dimensions: "415x210" },
  { value: "vertical", label: "vertical", dimensions: "270x438" },
  { value: "medium-wide", label: "medium-wide", dimensions: "559x324" },
  { value: "medium-narrow", label: "medium-narrow", dimensions: "270x324" },
];

type GoogleUser = {
  email: string;
  name?: string;
  picture?: string;
};

type AnonymousAccount = {
  id: string;
  /** Legacy local records may still carry this field; new accounts never create it. */
  fingerprint?: string;
};

type GoogleCredentialResponse = {
  credential?: string;
};

type GoogleTokenResponse = {
  access_token?: string;
  expires_in?: number;
  error?: string;
};

type GoogleTokenClient = {
  requestAccessToken: (settings?: { prompt?: string }) => void;
};

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          disableAutoSelect: () => void;
        };
        oauth2: {
          initTokenClient: (settings: {
            client_id: string;
            scope: string;
            callback: (response: GoogleTokenResponse) => void;
          }) => GoogleTokenClient;
        };
      };
    };
  }
}

const extensionOf = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
const basename = (path: string) => path.split(/[\\/]/).pop() ?? path;
const base62Alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

function compareLibraryEntries(a: LibraryEntry, b: LibraryEntry) {
  const aOrder = Number(a.libraryOrder);
  const bOrder = Number(b.libraryOrder);
  const hasAOrder = Number.isFinite(aOrder);
  const hasBOrder = Number.isFinite(bOrder);
  if (hasAOrder && hasBOrder && aOrder !== bOrder) return aOrder - bOrder;
  if (hasAOrder !== hasBOrder) return hasAOrder ? -1 : 1;
  return String(b.uploadedAt || "").localeCompare(String(a.uploadedAt || ""));
}

function normalizeLibraryOrder(entries: LibraryEntry[]) {
  return [...entries].sort(compareLibraryEntries).map((entry, index) => ({ ...entry, libraryOrder: index + 1 }));
}

function moveLibraryEntryInList(entries: LibraryEntry[], entryId: string, direction: "up" | "down") {
  const nextEntries = normalizeLibraryOrder(entries);
  const currentPosition = nextEntries.findIndex((currentEntry) => currentEntry.id === entryId);
  const nextPosition = direction === "up" ? currentPosition - 1 : currentPosition + 1;
  if (currentPosition < 0 || nextPosition < 0 || nextPosition >= nextEntries.length) return nextEntries;
  const [movedEntry] = nextEntries.splice(currentPosition, 1);
  nextEntries.splice(nextPosition, 0, movedEntry);
  return nextEntries.map((currentEntry, index) => ({ ...currentEntry, libraryOrder: index + 1 }));
}

function libraryCardSizeClassForRatio(ratio: number) {
  if (!Number.isFinite(ratio) || ratio <= 0) return "library-card--square";
  if (ratio >= 3.2) return "library-card--full";
  if (ratio >= 1.85) return "library-card--wide";
  if (ratio >= 1.35) return "library-card--horizontal";
  if (ratio >= 1.12) return "library-card--medium-wide";
  if (ratio <= 0.62) return "library-card--vertical";
  if (ratio <= 0.72) return "library-card--medium-narrow";
  return "library-card--square";
}

function libraryCardSizeClassForManualSize(size?: string) {
  if (!size || size === "auto") return "";
  return `library-card--${size}`;
}

function fallbackLibraryCardSizeClass(index: number) {
  const fallbackSizes = [
    "library-card--horizontal",
    "library-card--square",
    "library-card--medium-wide",
    "library-card--vertical",
    "library-card--large-rect",
    "library-card--wide",
    "library-card--medium-narrow",
    "library-card--square",
  ];
  return fallbackSizes[Math.abs(index) % fallbackSizes.length];
}

function libraryCardSizeClass(entry: LibraryEntry, index: number) {
  const manualClass = libraryCardSizeClassForManualSize(entry.cardSize);
  const mediaRatio = Number(entry.mediaAspectRatio || 0);
  const width = Number(entry.previewWidth || entry.thumbnailWidth || entry.mediaWidth || 0);
  const height = Number(entry.previewHeight || entry.thumbnailHeight || entry.mediaHeight || 0);
  const ratio = mediaRatio > 0 ? mediaRatio : width > 0 && height > 0 ? width / height : 0;
  if (manualClass === "library-card--medium-narrow" && ratio >= 0.75 && ratio <= 1.15) {
    return "library-card--square";
  }
  if (manualClass) return manualClass;
  if (!ratio) return fallbackLibraryCardSizeClass(index);
  return libraryCardSizeClassForRatio(ratio);
}

function selectLibraryVideoAspectRatio(video: HTMLVideoElement) {
  return video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 0;
}

function applyLibraryCardVideoAspect(video: HTMLVideoElement) {
  const card = video.closest(".library-card-shell") || video.closest(".library-card");
  if (!card || !video.videoWidth || !video.videoHeight) return;
  if (card instanceof HTMLElement && card.dataset.cardSizeMode === "manual") return;
  const nextClass = libraryCardSizeClassForRatio(selectLibraryVideoAspectRatio(video));
  card.classList.remove(
    "library-card--small-square",
    "library-card--square",
    "library-card--horizontal",
    "library-card--wide",
    "library-card--vertical",
    "library-card--medium-narrow",
    "library-card--medium-wide",
    "library-card--large-rect",
    "library-card--full",
  );
  card.classList.add(nextClass);
}

function videoPreviewAspectRatioStyle(entry?: Pick<LibraryEntry, "previewWidth" | "previewHeight"> | null) {
  const width = Number(entry?.previewWidth || 0);
  const height = Number(entry?.previewHeight || 0);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return undefined;
  return { "--video-preview-ratio": `${Math.round(width)} / ${Math.round(height)}` } as React.CSSProperties;
}

function applySeoVideoPreviewAspect(video: HTMLVideoElement) {
  if (!video.videoWidth || !video.videoHeight) return;
  const frame = video.closest(".seo-video-frame");
  if (!(frame instanceof HTMLElement)) return;
  frame.style.setProperty("--video-preview-ratio", `${video.videoWidth} / ${video.videoHeight}`);
}

const googleClientId =
  import.meta.env.VITE_GOOGLE_CLIENT_ID ||
  "452954491878-ebeqoeg5h7pr968uev0qbmtpsadg5mj3.apps.googleusercontent.com";
const githubPublishSettings: GitHubSettings = {
  owner: import.meta.env.VITE_GITHUB_OWNER ?? "vladleopold",
  repo: import.meta.env.VITE_GITHUB_REPO ?? "spine",
  branch: import.meta.env.VITE_GITHUB_BRANCH ?? "main",
  // Empty by default: the server resolves whichever library_NN folder is active,
  // so a rotation moves uploads without a redeploy. VITE_GITHUB_BASE_PATH still
  // pins a folder when a build needs to target one explicitly.
  basePath: import.meta.env.VITE_GITHUB_BASE_PATH ?? "",
  title: "",
};

type SpinePlayerModule = typeof import("@esotericsoftware/spine-player");

let spinePlayerModulePromise: Promise<SpinePlayerModule> | null = null;
const legacySpinePlayerPromises = new Map<
  string,
  Promise<{ SpinePlayer: new (parent: HTMLElement | string, config: SpinePlayerConfig) => SpinePlayerInstance }>
>();
let googleScriptPromise: Promise<void> | null = null;

function loadSpinePlayerModule() {
  if (!spinePlayerModulePromise) {
    spinePlayerModulePromise = Promise.all([
      import("@esotericsoftware/spine-player"),
      import("@esotericsoftware/spine-player/dist/spine-player.css"),
    ]).then(([module]) => {
      (module.GLTexture as unknown as { DISABLE_UNPACK_PREMULTIPLIED_ALPHA_WEBGL?: boolean }).DISABLE_UNPACK_PREMULTIPLIED_ALPHA_WEBGL = true;
      return module;
    });
  }

  return spinePlayerModulePromise;
}


function loadScriptOnce(src: string) {
  return new Promise<void>((resolve, reject) => {
    const existingScript = document.querySelector<HTMLScriptElement>(`script[src="${src}"]`);
    if (existingScript?.dataset.loaded === "true") {
      resolve();
      return;
    }
    if (existingScript) {
      existingScript.addEventListener("load", () => resolve(), { once: true });
      existingScript.addEventListener("error", () => reject(new Error(`Could not load ${src}`)), { once: true });
      return;
    }

    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => {
      script.dataset.loaded = "true";
      resolve();
    };
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(script);
  });
}

function loadStylesheetOnce(href: string) {
  if (document.querySelector<HTMLLinkElement>(`link[href="${href}"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  document.head.appendChild(link);
}

function isLegacySpine38(preparedSpine?: Pick<PreparedSpine, "skeletonVersion"> | null) {
  return /^3\./.test(preparedSpine?.skeletonVersion || "");
}

function legacySpine3Runtime(version = "") {
  if (/^3\.7(?:\.|$)/.test(version)) return "3.7";
  if (/^3\.8(?:\.|$)/.test(version)) return "3.8";
  return "";
}

function modernSpine4Runtime(version = "") {
  const match = version.match(/^4\.(0|1|2)(?:\.|$)/);
  return match ? "4." + match[1] : "";
}

function spinePlayerSourceConfig(prepared: Pick<PreparedSpine, "skeletonName" | "atlasName" | "skeletonVersion">) {
  const version = prepared.skeletonVersion || "";
  const binary = ["skel", "bytes"].includes(extensionOf(prepared.skeletonName));
  if (/^3\./.test(version)) {
    return binary
      ? { skelUrl: prepared.skeletonName, atlasUrl: prepared.atlasName }
      : { jsonUrl: prepared.skeletonName, atlasUrl: prepared.atlasName };
  }
  if (modernSpine4Runtime(version)) {
    return binary
      ? { binaryUrl: prepared.skeletonName, atlasUrl: prepared.atlasName }
      : { jsonUrl: prepared.skeletonName, atlasUrl: prepared.atlasName };
  }
  return { skeleton: prepared.skeletonName, atlas: prepared.atlasName };
}

function unsupportedSpineMajorMessage(version = "") {
  const major = version.match(/^(\d+)\./)?.[1] || "";
  if (major === "1" || major === "2") {
    return `This skeleton was exported with Spine ${version}. The file was detected correctly, but Spine ${major}.x needs its matching legacy web runtime bundle before it can be previewed in this browser player.`;
  }
  return "";
}

async function loadSpinePlayerForSet(preparedSpine?: Pick<PreparedSpine, "skeletonVersion" | "skeletonName"> | null) {
  const version = preparedSpine?.skeletonVersion || "";
  const unsupportedMessage = unsupportedSpineMajorMessage(preparedSpine?.skeletonVersion || "");
  if (unsupportedMessage) throw new Error(unsupportedMessage);
  if (/^3\.7(?:\.|$)/.test(version) && ["skel", "bytes"].includes(extensionOf(preparedSpine?.skeletonName || ""))) {
    throw new Error("Spine 3.7 Web Player requires a JSON skeleton; re-export this source as JSON or use a compatible Spine 3.8+ export.");
  }

  const modernRuntime = modernSpine4Runtime(version);
  if (modernRuntime) {
    const pinnedVersions: Record<string, string> = { "4.0": "4.0.31", "4.1": "4.1.56", "4.2": "4.2.120" };
    if (!legacySpinePlayerPromises.has(modernRuntime)) {
      legacySpinePlayerPromises.set(
        modernRuntime,
        (async () => {
          const packageVersion = pinnedVersions[modernRuntime];
          const base = "https://cdn.jsdelivr.net/npm/@esotericsoftware/spine-player@" + packageVersion + "/dist/";
          loadStylesheetOnce(base + "spine-player.css");
          await loadScriptOnce(base + "iife/spine-player.js");
          const SpinePlayer = window.spine?.SpinePlayer;
          if (!SpinePlayer) throw new Error("Spine " + modernRuntime + " runtime could not be loaded.");
          return { SpinePlayer };
        })(),
      );
    }
    return legacySpinePlayerPromises.get(modernRuntime)!;
  }

  if (!isLegacySpine38(preparedSpine)) return loadSpinePlayerModule();

  const runtime = legacySpine3Runtime(version);
  if (!runtime) {
    throw new Error(
      `This skeleton was exported with Spine ${version || "3.x"}. Spine 3.7 and 3.8 legacy players are bundled; this older 3.x export needs its matching runtime or a re-export to 3.8/4.x.`,
    );
  }

  if (!legacySpinePlayerPromises.has(runtime)) {
    legacySpinePlayerPromises.set(
      runtime,
      (async () => {
      loadStylesheetOnce(`/vendor-spine-player-${runtime}.css`);
      await loadScriptOnce(`/vendor-spine-player-${runtime}.js`);
      const SpinePlayer = window.spine?.SpinePlayer;
      if (!SpinePlayer) throw new Error(`Legacy Spine ${runtime} runtime could not be loaded.`);
      return { SpinePlayer };
      })(),
    );
  }

  return legacySpinePlayerPromises.get(runtime)!;
}

function loadGoogleIdentityScript() {
  if (window.google) return Promise.resolve();
  if (!googleScriptPromise) {
    googleScriptPromise = new Promise<void>((resolve, reject) => {
      const existingScript = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
      if (existingScript) {
        existingScript.addEventListener("load", () => resolve(), { once: true });
        existingScript.addEventListener("error", () => reject(new Error("Could not load Google sign-in.")), { once: true });
        return;
      }

      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Could not load Google sign-in."));
      document.head.appendChild(script);
    });
  }

  return googleScriptPromise;
}

const anonymousAccountStorageKey = "spine-link-anonymous-account";
const googleSessionStorageKey = "spine-link-google-session";
const profileVisibilityStorageKey = "spine-link-profile-visible-on-shares";
const skeletonUploadTipStoragePrefix = "spine-link-skeleton-upload-tip";

type StoredGoogleSession = {
  user: GoogleUser;
  accessToken: string;
  clientId?: string;
  expiresAt: number;
};

function hashString(value: string) {
  let hash = 5381;
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33) ^ value.charCodeAt(index);
  }
  return (hash >>> 0).toString(36);
}

function createAnonymousAccount(): AnonymousAccount {
  const randomPart = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
  return { id: `anon_${randomPart}` };
}

function getStoredAnonymousAccount(): AnonymousAccount {
  if (typeof window === "undefined") return createAnonymousAccount();

  try {
    const storedAccount = JSON.parse(window.localStorage.getItem(anonymousAccountStorageKey) || "null") as AnonymousAccount | null;
    if (storedAccount?.id?.startsWith("anon_")) return storedAccount;
  } catch {
    // Fall through and create a fresh account.
  }

  const nextAccount = createAnonymousAccount();
  window.localStorage.setItem(anonymousAccountStorageKey, JSON.stringify(nextAccount));
  return nextAccount;
}

function readStoredGoogleSession(): StoredGoogleSession | null {
  if (typeof window === "undefined") return null;
  try {
    const storedSession = JSON.parse(window.localStorage.getItem(googleSessionStorageKey) || "null") as StoredGoogleSession | null;
    if (!storedSession?.user?.email) return null;
    return storedSession;
  } catch {
    return null;
  }
}

function getValidStoredGoogleToken() {
  const storedSession = readStoredGoogleSession();
  if (!storedSession || !hasUsableGoogleSession(storedSession, googleClientId)) return "";
  return storedSession.accessToken;
}

function storeGoogleSession(user: GoogleUser, accessToken: string, expiresIn = 3300) {
  if (typeof window === "undefined") return;
  const requestedLifetime = Number(expiresIn);
  const lifetime = Number.isFinite(requestedLifetime) && requestedLifetime > 0 ? requestedLifetime : 3300;
  window.localStorage.setItem(
    googleSessionStorageKey,
    JSON.stringify({
      user,
      accessToken,
      clientId: googleClientId,
      expiresAt: Date.now() + Math.max(60, Math.min(lifetime, 3600)) * 1000,
    } satisfies StoredGoogleSession),
  );
}

function updateStoredGoogleUser(user: GoogleUser) {
  if (typeof window === "undefined") return;
  const storedSession = readStoredGoogleSession();
  if (!storedSession?.accessToken) return;
  window.localStorage.setItem(googleSessionStorageKey, JSON.stringify({ ...storedSession, user } satisfies StoredGoogleSession));
}

function clearStoredGoogleSession() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(googleSessionStorageKey);
}

function cleanAccountDisplayName(value = "") {
  return String(value).replace(/\s+/g, " ").trim().slice(0, 80);
}

function readStoredProfileVisibility() {
  if (typeof window === "undefined") return true;
  const storedValue = window.localStorage.getItem(profileVisibilityStorageKey);
  return storedValue === null ? true : storedValue === "true";
}

function storeProfileVisibility(value: boolean) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(profileVisibilityStorageKey, String(value));
}

function skeletonUploadTipStorageKeys(user: GoogleUser | null, anonymousAccount: AnonymousAccount) {
  const keys = [`${skeletonUploadTipStoragePrefix}:browser:${anonymousAccount.id}`];
  const email = user?.email?.trim().toLowerCase();
  if (email) keys.push(`${skeletonUploadTipStoragePrefix}:user:${email}`);
  return keys;
}

function hasDismissedSkeletonUploadTip(user: GoogleUser | null, anonymousAccount: AnonymousAccount) {
  if (typeof window === "undefined") return false;
  try {
    return skeletonUploadTipStorageKeys(user, anonymousAccount).some((key) => window.localStorage.getItem(key) === "dismissed");
  } catch {
    return false;
  }
}

function storeDismissedSkeletonUploadTip(user: GoogleUser | null, anonymousAccount: AnonymousAccount) {
  if (typeof window === "undefined") return;
  try {
    for (const key of skeletonUploadTipStorageKeys(user, anonymousAccount)) {
      window.localStorage.setItem(key, "dismissed");
    }
  } catch {
    // Ignore storage failures; the close button should still hide the prompt for this render.
  }
}

function publicOwnerIdFor(_user: GoogleUser | null, anonymousAccount: AnonymousAccount) {
  // The browser fallback is derived from the random anonymous account ID,
  // never from a Google email address. The API assigns Google IDs from sub.
  return `u_${hashString(anonymousAccount.id.toLowerCase())}`;
}

function decodeJwtPayload<T = Record<string, unknown>>(token: string): T {
  const [, payload = ""] = token.split(".");
  const normalizedPayload = payload.replace(/-/g, "+").replace(/_/g, "/");
  const paddedPayload = normalizedPayload.padEnd(Math.ceil(normalizedPayload.length / 4) * 4, "=");
  const decodedPayload = window
    .atob(paddedPayload)
    .split("")
    .map((character) => `%${character.charCodeAt(0).toString(16).padStart(2, "0")}`)
    .join("");
  return JSON.parse(decodeURIComponent(decodedPayload)) as T;
}

function isSkeletonFile(file: File) {
  const ext = extensionOf(file.name);
  return ext === "json" || ext === "skel";
}

function isAtlasFile(file: File) {
  const lowerName = file.name.toLowerCase();
  return lowerName.endsWith(".atlas") || lowerName.endsWith(".atlas.txt") || lowerName.endsWith(".atlas.docx");
}

function isImageFile(file: File) {
  return ["png", "jpg", "jpeg", "webp"].includes(extensionOf(file.name));
}

function skinNamesFromSkeletonJson(skeletonJson: unknown) {
  if (!skeletonJson || typeof skeletonJson !== "object" || !("skins" in skeletonJson)) return [];
  const skins = (skeletonJson as { skins?: unknown }).skins;
  if (Array.isArray(skins)) {
    return skins
      .map((skin) => {
        if (typeof skin === "string") return skin;
        if (skin && typeof skin === "object" && "name" in skin && typeof skin.name === "string") return skin.name;
        return "";
      })
      .filter(Boolean);
  }
  if (skins && typeof skins === "object") {
    return Object.keys(skins).filter(Boolean);
  }
  return [];
}

function preferredSkinName(skinNames: string[]) {
  if (!skinNames.length) return "";
  return skinNames.includes("default") ? "default" : skinNames[0] || "";
}

function sanitizeSkeletonData(json: unknown): unknown {
  return sanitizeSkeletonJson(json);
}

function sanitizeSkeletonJson(json: unknown): unknown {
  if (!json || typeof json !== "object") return json;
  const skins = (json as Record<string, unknown>).skins as Record<string, unknown> | Record<string, unknown>[] | undefined;
  if (!skins) return json;
  // Spine 4.x exports skins as an object keyed by skin name, older exports as an array.
  const skinList = Array.isArray(skins) ? skins : Object.values(skins);
  const attachments = skinList.flatMap((skin) => Object.values(skin || {})) || [];
  for (const slotAttachments of attachments) {
    if (!slotAttachments || typeof slotAttachments !== "object") continue;
    const attachmentValues = Object.values(slotAttachments as Record<string, unknown>);
    for (const attachment of attachmentValues) {
      if (!attachment || typeof attachment !== "object") continue;
      const attachmentObj = attachment as Record<string, unknown>;
      const type = attachmentObj.type as string | undefined;
      if (type === "mesh" || type === "linkedmesh") {
        if (!attachmentObj.source) {
          if (type === "mesh" || type === "linkedmesh") {
            if (!Array.isArray(attachmentObj.uvs)) attachmentObj.uvs = [];
            if (!Array.isArray(attachmentObj.vertices)) attachmentObj.vertices = [];
            if (!Array.isArray(attachmentObj.triangles)) attachmentObj.triangles = [];
          }
        }
      }
    }
  }
  return json;
}

function assetStem(name: string) {
  return basename(name)
    .replace(/\.(atlas\.docx|atlas\.txt|atlas|json|skel|png|jpe?g|webp)$/i, "")
    .toLowerCase();
}

function readAsDataUri(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

function loadImageFromDataUri(dataUri: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not decode texture image."));
    image.src = dataUri;
  });
}

async function readAsTransparentizedImageDataUri(file: File, sourceDataUri: string) {
  // The caller already reads this file for the player. Reuse those bytes instead
  // of reading and decoding every texture a second time.
  const image = await loadImageFromDataUri(sourceDataUri);
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth || image.width;
  canvas.height = image.naturalHeight || image.height;

  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || canvas.width === 0 || canvas.height === 0) return { dataUri: sourceDataUri, hasBlackMatte: false };

  context.drawImage(image, 0, 0);
  // Read the full pixel buffer once. A second getImageData call copied the
  // entire texture again even when no alpha repair was needed.
  const straightImageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = straightImageData.data;
  let changedPixels = 0;
  let visiblePixels = 0;
  let nearBlackPixels = 0;
  const hardCutoff = 8;
  const softCutoff = 34;

  for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3];
    if (alpha === 0) continue;
    visiblePixels += 1;

    const red = data[index];
    const green = data[index + 1];
    const blue = data[index + 2];
    const brightness = Math.max(red, green, blue);
    if (brightness <= softCutoff) nearBlackPixels += 1;
  }

  const hasBlackMatte = visiblePixels > 0 && nearBlackPixels / visiblePixels > 0.18;
  // Preserve the original-alpha texture variant without a second canvas readback.
  const pmaData = new Uint8ClampedArray(data);

  for (let index = 0; index < data.length; index += 4) {
    const alpha = data[index + 3];
    if (alpha === 0) continue;

    const red = data[index];
    const green = data[index + 1];
    const blue = data[index + 2];
    const brightness = Math.max(red, green, blue);

    if (hasBlackMatte) {
      if (brightness <= hardCutoff) {
        data[index] = 0;
        data[index + 1] = 0;
        data[index + 2] = 0;
        data[index + 3] = 0;
        pmaData[index] = 0;
        pmaData[index + 1] = 0;
        pmaData[index + 2] = 0;
        pmaData[index + 3] = 0;
        changedPixels += 1;
        continue;
      }
    }

    if (brightness <= hardCutoff) {
      data[index + 3] = 0;
      changedPixels += 1;
    } else if (brightness <= softCutoff) {
      const nextAlpha = Math.round(alpha * ((brightness - hardCutoff) / (softCutoff - hardCutoff)));
      if (nextAlpha < alpha) {
        data[index + 3] = nextAlpha;
        changedPixels += 1;
      }
    }
  }

  if (changedPixels === 0) return { dataUri: sourceDataUri, hasBlackMatte: false };

  context.putImageData(straightImageData, 0, 0);
  const straightDataUri = canvas.toDataURL("image/png");
  context.putImageData(new ImageData(pmaData, canvas.width, canvas.height), 0, 0);
  const premultipliedDataUri = canvas.toDataURL("image/png");

  return {
    dataUri: straightDataUri,
    premultipliedDataUri,
    hasBlackMatte,
  };
}

function readAsText(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsText(file);
  });
}

function readAsArrayBuffer(file: File) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Could not read ${file.name}`));
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.readAsArrayBuffer(file);
  });
}

class SpineBinaryCursor {
  index = 0;

  constructor(private readonly bytes: Uint8Array) {}

  readByte() {
    return this.bytes[this.index++] ?? 0;
  }

  skip(length: number) {
    this.index += length;
  }

  readInt(optimizePositive: boolean) {
    let byte = this.readByte();
    let result = byte & 0x7f;
    if ((byte & 0x80) !== 0) {
      byte = this.readByte();
      result |= (byte & 0x7f) << 7;
      if ((byte & 0x80) !== 0) {
        byte = this.readByte();
        result |= (byte & 0x7f) << 14;
        if ((byte & 0x80) !== 0) {
          byte = this.readByte();
          result |= (byte & 0x7f) << 21;
          if ((byte & 0x80) !== 0) {
            byte = this.readByte();
            result |= (byte & 0x7f) << 28;
          }
        }
      }
    }
    return optimizePositive ? result : (result >>> 1) ^ -(result & 1);
  }

  readStringMeta() {
    const start = this.index;
    const byteCount = this.readInt(true);
    const contentStart = this.index;
    if (byteCount === 0) return { start, end: this.index, value: null as string | null };
    if (byteCount === 1) return { start, end: this.index, value: "" };
    this.skip(byteCount - 1);
    return {
      start,
      end: this.index,
      value: new TextDecoder().decode(this.bytes.slice(contentStart, this.index)),
    };
  }
}

function encodeSpineBinaryString(value: string) {
  const textBytes = new TextEncoder().encode(value);
  const byteCount = textBytes.length + 1;
  const lengthBytes: number[] = [];
  let remaining = byteCount;
  while (true) {
    let byte = remaining & 0x7f;
    remaining >>>= 7;
    if (remaining) byte |= 0x80;
    lengthBytes.push(byte);
    if (!remaining) break;
  }
  return new Uint8Array([...lengthBytes, ...textBytes]);
}

function replaceByteRanges(bytes: Uint8Array, replacements: Array<{ start: number; end: number; bytes: Uint8Array }>) {
  if (!replacements.length) return bytes;
  const sorted = [...replacements].sort((a, b) => a.start - b.start);
  const nextLength = sorted.reduce((length, replacement) => length - (replacement.end - replacement.start) + replacement.bytes.length, bytes.length);
  if (nextLength < 0) return bytes;
  const nextBytes = new Uint8Array(nextLength);
  let sourceIndex = 0;
  let targetIndex = 0;

  for (const replacement of sorted) {
    const prefix = bytes.slice(sourceIndex, replacement.start);
    if (targetIndex + prefix.length > nextLength) return bytes;
    nextBytes.set(prefix, targetIndex);
    targetIndex += prefix.length;
    if (targetIndex + replacement.bytes.length > nextLength) return bytes;
    nextBytes.set(replacement.bytes, targetIndex);
    targetIndex += replacement.bytes.length;
    sourceIndex = replacement.end;
  }

  const tail = bytes.slice(sourceIndex);
  if (targetIndex + tail.length > nextLength) return bytes;
  nextBytes.set(tail, targetIndex);
  return nextBytes;
}

function sanitizedSkelDataUriFromBuffer(buffer: ArrayBuffer, version = "") {
  const bytes = new Uint8Array(buffer);

  // --- Spine 3.8 binary patch: fix null imagesPath / audioPath in header ---
  // In the Spine 3.8 binary format the header layout is:
  //   [hash string] [version string] [x f32] [y f32] [w f32] [h f32] [imagesPath string] [audioPath string]
  // A null string is encoded as 0x00 (charCount+1 = 0 → charCount = -1 → null).
  // Spine's runtime throws "String in string table must not be null" when it encounters this.
  // Fix: replace 0x00 → 0x01 (= empty string "") for imagesPath and audioPath.
  if (/^3\./.test(version)) {
    const patchCursor = new SpineBinaryCursor(new Uint8Array(bytes));
    try {
      patchCursor.readStringMeta(); // skip hash
      patchCursor.readStringMeta(); // skip version
      patchCursor.skip(8);          // skip w, h floats (Spine 3.8)

      const nonessential = patchCursor.readByte() !== 0;
      if (nonessential) {
        patchCursor.skip(4);        // skip fps float
        const imagesPathPos = patchCursor.index;
        if (bytes[imagesPathPos] === 0x00) bytes[imagesPathPos] = 0x01;
        patchCursor.readStringMeta(); // skip imagesPath
        const audioPathPos = patchCursor.index;
        if (bytes[audioPathPos] === 0x00) bytes[audioPathPos] = 0x01;
      }
    } catch {
      // If parsing fails, continue with unpatched bytes — further sanitization may still help.
    }
  }
  // --- end Spine 3.8 null-string patch ---

  const cursor = new SpineBinaryCursor(bytes);
  const replacements: Array<{ start: number; end: number; bytes: Uint8Array }> = [];

  try {
    if (/^3\./.test(version)) {
      cursor.readStringMeta();
      cursor.readStringMeta();
      cursor.skip(8); // w, h
    } else {
      cursor.skip(8);
      cursor.readStringMeta();
      cursor.skip(4);
      cursor.skip(16); // x, y, w, h
    }
    const nonessential = cursor.readByte() !== 0;
    if (nonessential) {
      cursor.skip(4);
      cursor.readStringMeta();
      cursor.readStringMeta();
    }

    const stringCount = cursor.readInt(true);
    for (let index = 0; index < stringCount; index += 1) cursor.readStringMeta();

    const boneCount = cursor.readInt(true);
    for (let index = 0; index < boneCount; index += 1) {
      const name = cursor.readStringMeta();
      if (!name.value) {
        replacements.push({
          start: name.start,
          end: name.end,
          bytes: encodeSpineBinaryString(`__placeholder_bone_${index}`),
        });
      }

      if (index > 0) cursor.readInt(true);
      cursor.skip(32);
      cursor.readInt(true);
      cursor.skip(1);
      if (nonessential) {
        cursor.skip(4);
      }
    }
    // If parsing completes without errors, apply the replacements
    return `data:application/octet-stream;base64,${bytesToBase64FromBytes(replaceByteRanges(bytes, replacements))}`;
  } catch {
    // If parsing failed halfway, the replacements array might contain garbage from misaligned reads.
    return `data:application/octet-stream;base64,${bytesToBase64FromBytes(bytes)}`;
  }
}


function spineBinaryVersionFromBuffer(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const legacyCursor = new SpineBinaryCursor(bytes);
  try {
    legacyCursor.readStringMeta();
    const version = legacyCursor.readStringMeta().value || "";
    if (/^\d+\.\d+(?:\.|$)/.test(version)) return version;
  } catch {
    // Try the current binary header below.
  }

  const cursor = new SpineBinaryCursor(bytes);
  try {
    cursor.skip(8);
    return cursor.readStringMeta().value || "";
  } catch {
    return "";
  }
}

function spineSkeletonVersionFromText(text?: string) {
  if (!text) return "";
  try {
    const decodedJson = sanitizeSkeletonData(stripPackedPlaceholders(decodePackedSkeletonJson(text)));
    if (decodedJson && typeof decodedJson === "object" && "skeleton" in decodedJson) {
      const version = (decodedJson as { skeleton?: { spine?: unknown } }).skeleton?.spine;
      return typeof version === "string" ? version : "";
    }
  } catch {
    return "";
  }
  return "";
}

async function readAtlasText(file: File) {
  const buffer = await readAsArrayBuffer(file);
  const bytes = new Uint8Array(buffer);
  const isZipDocument = bytes[0] === 0x50 && bytes[1] === 0x4b;

  if (!file.name.toLowerCase().endsWith(".docx") && !isZipDocument) {
    return new TextDecoder().decode(buffer);
  }

  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(buffer);
  const documentXml = await zip.file("word/document.xml")?.async("text");
  if (!documentXml) throw new Error(`Could not find word/document.xml inside ${file.name}`);

  const document = new DOMParser().parseFromString(documentXml, "application/xml");
  const paragraphs = Array.from(document.getElementsByTagName("w:p"));
  const lines = paragraphs
    .map((paragraph) => {
      return Array.from(paragraph.getElementsByTagName("w:t"))
        .map((node) => node.textContent ?? "")
        .join("");
    })
    .filter(Boolean);

  return lines.join("\n");
}

function extractAtlasPages(atlasText = "") {
  return atlasText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /\.(png|jpe?g|webp)$/i.test(line));
}

function canonicalAtlasPageName(pageName = "") {
  return basename(String(pageName || "").replace(/\\/g, "/").trim());
}

function imageMatchesAtlasPage(imageName = "", pageName = "") {
  const imageBase = basename(String(imageName || "").replace(/\\/g, "/").trim()).toLowerCase();
  const pageBase = canonicalAtlasPageName(pageName).toLowerCase();
  if (!imageBase || !pageBase) return false;
  if (imageBase === pageBase) return true;
  if (pageBase.endsWith(imageBase)) return true;
  if (imageBase.endsWith(pageBase)) return true;
  return false;
}

function atlasTextWithCanonicalPageNames(atlasText = "") {
  const lines = atlasText.split(/\r?\n/);
  let nextPage = false;

  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) {
        nextPage = false;
        return line;
      }

      if (!/^\s/.test(line) && /\.(png|jpe?g|webp)$/i.test(trimmed)) {
        nextPage = true;
        return canonicalAtlasPageName(trimmed);
      }

      if (nextPage && !/^\s/.test(line) && /:/.test(line)) {
        nextPage = false;
      }

      return line;
    })
    .join("\n");
}

type AtlasRegion = {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

function extractAtlasRegions(atlasText = "", pageName: string) {
  const regions: AtlasRegion[] = [];
  const lines = atlasText.split(/\r?\n/);
  let activePage = "";
  let activeRegion = "";

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      activeRegion = "";
      continue;
    }

    if (/^[^\s].*\.(png|jpe?g|webp)$/i.test(rawLine)) {
      activePage = basename(line);
      activeRegion = "";
      continue;
    }

    if (!rawLine.startsWith(" ") && !rawLine.startsWith("\t") && activePage === basename(pageName)) {
      activeRegion = line;
      continue;
    }

    if (activeRegion && activePage === basename(pageName)) {
      const boundsMatch = line.match(/^bounds:\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      if (boundsMatch) {
        regions.push({
          name: activeRegion,
          x: Number(boundsMatch[1]),
          y: Number(boundsMatch[2]),
          width: Number(boundsMatch[3]),
          height: Number(boundsMatch[4]),
        });
      }
    }
  }

  return regions;
}

function fallbackViewportFromAtlas(atlasText = ""): PreparedSpine["viewport"] {
  const lines = atlasText.split(/\r?\n/);
  let maxWidth = 0;
  let maxHeight = 0;
  let activeRegion = "";

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      activeRegion = "";
      continue;
    }

    if (/^[^\s].*\.(png|jpe?g|webp)$/i.test(rawLine)) {
      activeRegion = "";
      continue;
    }

    if (!rawLine.startsWith(" ") && !rawLine.startsWith("\t")) {
      activeRegion = line;
      continue;
    }

    if (!activeRegion || !/^(?:orig|size|bounds):/i.test(line)) continue;

    const numbers = line.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    const [first, second, third, fourth] = numbers;
    const width = typeof third === "number" ? third : first;
    const height = typeof fourth === "number" ? fourth : second;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) continue;
    maxWidth = Math.max(maxWidth, width);
    maxHeight = Math.max(maxHeight, height);
  }

  if (maxWidth <= 0 || maxHeight <= 0) return undefined;

  const paddedWidth = Math.max(256, maxWidth * 1.16);
  const paddedHeight = Math.max(256, maxHeight * 1.16);
  return {
    x: -paddedWidth / 2,
    y: -paddedHeight / 2,
    width: paddedWidth,
    height: paddedHeight,
  };
}

async function transparentizeAtlasEffectRegions(sourceDataUri: string, atlasText = "", pageName: string) {
  const effectRegions = extractAtlasRegions(atlasText, pageName).filter((region) => /(^|_)(sw|glow)|(_g$)/i.test(region.name));
  if (effectRegions.length === 0) return sourceDataUri;

  const image = await loadImageFromDataUri(sourceDataUri);
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth || image.width;
  canvas.height = image.naturalHeight || image.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context || canvas.width === 0 || canvas.height === 0) return sourceDataUri;

  context.drawImage(image, 0, 0);
  const imageData = context.getImageData(0, 0, canvas.width, canvas.height);
  const data = imageData.data;
  let changedPixels = 0;

  for (const region of effectRegions) {
    const startX = Math.max(0, region.x);
    const startY = Math.max(0, region.y);
    const endX = Math.min(canvas.width, region.x + region.width);
    const endY = Math.min(canvas.height, region.y + region.height);

    for (let y = startY; y < endY; y += 1) {
      for (let x = startX; x < endX; x += 1) {
        const index = (y * canvas.width + x) * 4;
        const brightness = Math.max(data[index], data[index + 1], data[index + 2]);
        if (brightness > 48) continue;
        data[index] = 0;
        data[index + 1] = 0;
        data[index + 2] = 0;
        data[index + 3] = 0;
        changedPixels += 1;
      }
    }
  }

  if (changedPixels === 0) return sourceDataUri;
  context.putImageData(imageData, 0, 0);
  return canvas.toDataURL("image/png");
}

function hasPremultipliedAlpha(atlasText = "") {
  return /^\s*pma\s*:\s*true\s*$/im.test(atlasText);
}

function atlasTextWithPremultipliedAlpha(atlasText = "", premultipliedAlpha: boolean) {
  const nextLine = `pma:${premultipliedAlpha ? "true" : "false"}`;
  return /^\s*pma\s*:\s*(true|false)\s*$/im.test(atlasText)
    ? atlasText.replace(/^\s*pma\s*:\s*(true|false)\s*$/im, nextLine)
    : atlasText;
}

function decodeBase62(value: string) {
  return [...value].reduce((total, char) => total * 62 + base62Alphabet.indexOf(char), 0);
}

function decodePackedNumber(value: string) {
  const sign = value.startsWith("-") ? -1 : 1;
  const unsignedValue = sign < 0 ? value.slice(1) : value;
  const [integerPart, fractionPart = ""] = unsignedValue.split(".");
  const integer = integerPart ? decodeBase62(integerPart) : 0;
  const fraction =
    fractionPart && /^\d+$/.test(fractionPart)
      ? Number(`0.${fractionPart}`)
      : [...fractionPart].reduce((total, char, index) => {
          return total + base62Alphabet.indexOf(char) / 62 ** (index + 1);
        }, 0);

  return sign * (integer + fraction);
}

function decodePackedSkeletonJson(text?: string) {
  if (!text) return null;

  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed) || !Array.isArray(parsed[0]) || typeof parsed[1] !== "string") {
    return parsed;
  }

  const table = parsed[0] as string[];
  const memo = new Map<number, unknown>();

  const decodeRef = (ref: string): unknown => {
    const index = decodeBase62(ref);
    if (memo.has(index)) return memo.get(index);

    const token = table[index];
    if (token === "~") return null;
    if (token.startsWith("n|")) return decodePackedNumber(token.slice(2));
    if (token.startsWith("b|")) return token.slice(2) === "T";

    if (token.startsWith("a|")) {
      const arrayValue: unknown[] = [];
      memo.set(index, arrayValue);
      const refs = token.slice(2).split("|").filter(Boolean);
      arrayValue.push(...refs.map(decodeRef));
      return arrayValue;
    }

    if (token.startsWith("o|")) {
      const objectValue: Record<string, unknown> = {};
      memo.set(index, objectValue);
      const refs = token.slice(2).split("|").filter(Boolean);
      if (refs.length === 0) return objectValue;
      const keys = decodeRef(refs[0]);

      if (Array.isArray(keys)) {
        keys.forEach((key, keyIndex) => {
          const valueRef = refs[keyIndex + 1];
          if (valueRef !== undefined) objectValue[String(key)] = decodeRef(valueRef);
        });
      } else {
        for (let refIndex = 0; refIndex < refs.length; refIndex += 2) {
          const valueRef = refs[refIndex + 1];
          if (valueRef !== undefined) objectValue[String(decodeRef(refs[refIndex]))] = decodeRef(valueRef);
        }
      }

      return objectValue;
    }

    return token;
  };

  return decodeRef(parsed[1]);
}

function textDataUri(mime: string, text: string) {
  return `data:${mime};charset=utf-8,${text}`;
}

const transparentPngDataUri =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO6Xn4cAAAAASUVORK5CYII=";

function textFromDataUri(dataUri = "") {
  const commaIndex = dataUri.indexOf(",");
  if (commaIndex < 0) return "";

  const metadata = dataUri.slice(0, commaIndex);
  const payload = dataUri.slice(commaIndex + 1);
  if (metadata.includes(";base64")) return decodeURIComponent(escape(window.atob(payload)));
  return payload;
}

function escapedJson(value: unknown) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function safePathSegment(value: string) {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "spine"
  );
}

function cleanRepoPath(value: string) {
  return value
    .trim()
    .replace(/^\/+|\/+$/g, "")
    .replace(/\/+/g, "/");
}

function joinRepoPath(...parts: string[]) {
  return parts.map(cleanRepoPath).filter(Boolean).join("/");
}

function encodeRepoPath(path: string) {
  return cleanRepoPath(path)
    .split("/")
    .filter(Boolean)
    .map((part) => encodeURIComponent(part))
    .join("/");
}

function dataUriToBase64(dataUri: string) {
  const commaIndex = dataUri.indexOf(",");
  if (commaIndex < 0) return dataUri;

  const metadata = dataUri.slice(0, commaIndex);
  const payload = dataUri.slice(commaIndex + 1);
  return metadata.includes(";base64") ? payload : textToBase64(decodeURIComponent(payload));
}

function textToBase64(text: string) {
  return btoa(unescape(encodeURIComponent(text)));
}

function bytesToBase64FromBytes(bytes: Uint8Array) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return window.btoa(binary);
}

function byteLengthFromBase64(base64: string) {
  const normalized = base64.replace(/\s/g, "");
  const padding = normalized.endsWith("==") ? 2 : normalized.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((normalized.length * 3) / 4) - padding);
}

function base64ToBytes(base64: string) {
  const binary = window.atob(base64.replace(/\s/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

function bytesToHex(bytes: ArrayBuffer) {
  return Array.from(new Uint8Array(bytes))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256HexFromBytes(bytes: Uint8Array) {
  const input = new Uint8Array(bytes.byteLength);
  input.set(bytes);
  return bytesToHex(await crypto.subtle.digest("SHA-256", input.buffer));
}

async function sha256HexFromText(text: string) {
  return bytesToHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value as Record<string, unknown>)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function shortHash(value = "", head = 10, tail = 8) {
  const clean = value.trim();
  if (clean.length <= head + tail + 3) return clean;
  return `${clean.slice(0, head)}...${clean.slice(-tail)}`;
}

async function createSourceProof(
  files: { name: string; contentBase64: string }[],
  options: {
    uploadId: string;
    title: string;
    uploadedAt: string;
    uploadPath: string;
    proofPath: string;
    proofUrl: string;
    settings: GitHubSettings;
    user: GoogleUser | null;
    anonymousAccount: AnonymousAccount;
  },
): Promise<SourceProof> {
  const fileProofs = await Promise.all(
    files.map(async (file) => ({
      name: file.name,
      bytes: byteLengthFromBase64(file.contentBase64),
      sha256: await sha256HexFromBytes(base64ToBytes(file.contentBase64)),
    })),
  );
  const proofPayload = {
    type: "SpineLinkSourceProof" as const,
    version: 2 as const,
    hashAlgorithm: "SHA-256" as const,
    entryId: options.uploadId,
    title: options.title,
    uploadedAt: options.uploadedAt,
    proofPath: options.proofPath,
    proofUrl: options.proofUrl,
    uploader: createPublicUploaderEvidence({
      mode: options.user?.email ? "google-account" : "anonymous-browser",
    }),
    github: {
      owner: options.settings.owner,
      repo: options.settings.repo,
      branch: options.settings.branch,
      previewPath: options.uploadPath,
    },
    blockchain: {
      status: "ready-to-anchor" as const,
      recommendedAnchorPayload: "",
      note:
        "Anchor proofHash on-chain together with the GitHub commit/file path to timestamp the original upload evidence.",
    },
    files: fileProofs.sort((a, b) => a.name.localeCompare(b.name)),
  };
  const proofHash = await sha256HexFromText(canonicalJson(proofPayload));
  return {
    ...proofPayload,
    proofHash,
    blockchain: {
      ...proofPayload.blockchain,
      recommendedAnchorPayload: `sha256:${proofHash}`,
    },
  };
}

function editEntryIdFromLocation() {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get("edit") || "";
}

function previewUrlForEntry(entryId: string, animationName = "") {
  const url = new URL(`/p/${encodeURIComponent(entryId)}`, window.location.origin);
  if (animationName) url.searchParams.set("animation", animationName);
  return url.toString();
}

function cleanAssetVersion(value = "") {
  return value
    .trim()
    .replace(/[^a-z0-9._-]/gi, "-")
    .replace(/-+/g, "-")
    .slice(0, 120);
}

function withAssetVersion(url: string, version = "") {
  const cleanVersion = cleanAssetVersion(version);
  if (!url || !cleanVersion || /[?&]v=/i.test(url) || !/\/assets\//i.test(url)) return url;
  return `${url}${url.includes("?") ? "&" : "?"}v=${encodeURIComponent(cleanVersion)}`;
}

function assetUrlForRepoPath(path: string, version = "") {
  return withAssetVersion(`${window.location.origin}/assets/${encodeRepoPath(path)}`, version);
}

function assetVersionForLibraryEntry(entry: LibraryEntry, fallback = "") {
  const webmAt = String(entry?.webmGeneratedAt || "").trim();
  const posterAt = String(entry?.posterGeneratedAt || "").trim();
  const hasWebm = webmAt && webmAt !== "null" && webmAt !== "undefined";
  const hasPoster = posterAt && posterAt !== "null" && posterAt !== "undefined";
  return cleanAssetVersion(
    (hasWebm ? `${webmAt}-` : "") +
      (hasPoster ? `${posterAt}-` : "") +
      (entry.sourceProof?.proofHash ||
        entry.blockchainAnchor?.sourceProofHash ||
        entry.blockchainAnchor?.anchorHash ||
        entry.uploadedAt ||
        entry.id ||
        fallback),
  );
}

function safeLibraryAssetUrl(value = "") {
  const url = value.trim();
  return /^https:\/\/[^\s"'<>]+$/i.test(url) || /^data:image\/webp;base64,/i.test(url) ? url : "";
}

// The asset API deliberately answers 404 for preview-low.webp: at 360px it is
// too soft to read on a card. index.json still points thumbnailPoster at it for
// most entries, so selecting it blindly wins the fallback chain and leaves the
// card with a broken image. Skip those candidates and let the chain continue.
function isBlockedPosterUrl(value = "") {
  // The asset API matches on the repo path only (Vercel strips ?v= into the
  // query string), so compare against the same part the server sees.
  const path = value.trim().split(/[?#]/, 1)[0];
  return /\bpreview-low\.webp$/i.test(path);
}

function firstUsablePoster(...candidates: (string | undefined)[]) {
  const hit = candidates.find((value) => Boolean(value && value.trim()) && !isBlockedPosterUrl(value));
  return hit ? hit.trim() : "";
}

type AnimationFormat =
  | "webm"
  | "mp4"
  | "mov"
  | "gif"
  | "png";

function buildAnimationDownloadUrl(
  entry: LibraryEntry | null,
  animationName: string | null,
  format: AnimationFormat,
  quality: "high" | "medium" | "low",
  allAnimations = false,
): string {
  if (!entry || !animationName) return "";
  const previews = entry.allAnimationPreviews;
  if (!previews) return "";

  const suffix = quality === "high" ? "" : `-${quality}`;
  const cap = (s: string) => s.replace(/^-(.)/, (_match, letter: string) => letter.toUpperCase());

  // "All animations" means every animation in the upload, so the caller
  // resolves the URL from whichever animation actually has the file.
  const candidates = allAnimations
    ? Object.keys(previews)
    : [animationName];

  for (const name of candidates) {
    const p = previews[name] as Record<string, string | undefined> | undefined;
    if (!p) continue;
    let key: string;
    switch (format) {
      case "mp4": key = `mp4Preview${cap(suffix)}`; break;
      case "mov": key = `movAlpha${cap(suffix)}`; break;
      case "gif": key = `gifAlpha${cap(suffix)}`; break;
      case "png": key = `pngAlpha${cap(suffix)}`; break;
      default:    key = `webmPreview${cap(suffix)}`;
    }
    const url = p[key];
    if (typeof url === "string" && url.trim()) return url;
  }
  return "";
}

function derivedLibraryAssetUrl(entry: LibraryEntry, extensions: string[]) {
  const previewPath = cleanRepoPath(entry.previewPath || "");
  const files = Array.isArray(entry.files) ? entry.files : [];
  const version = assetVersionForLibraryEntry(entry, "preview.webp");
  // Respect the caller's extension priority instead of the order the files
  // happen to be listed in: otherwise a source atlas PNG can win over the
  // generated webp poster that sits later in the same list.
  for (const extension of extensions) {
    const file = files.find((fileName) => fileName.toLowerCase().endsWith(extension) && !isBlockedPosterUrl(fileName));
    if (previewPath && file) {
      return assetUrlForRepoPath(joinRepoPath(previewPath, file), assetVersionForLibraryEntry(entry, file));
    }
  }
  // Entries whose file list never mentions a generated poster still ship one.
  if (previewPath) {
    for (const candidate of ["preview.webp", "preview-medium.webp"]) {
      if (extensions.some((extension) => candidate.endsWith(extension))) {
        return assetUrlForRepoPath(joinRepoPath(previewPath, candidate), version);
      }
    }
  }
  return "";
}

const metricsVisitorStorageKey = "spine-link-metrics-visitor";

function getStoredMetricsVisitorId() {
  try {
    const existing = window.localStorage.getItem(metricsVisitorStorageKey);
    if (existing) return existing;
    let generated = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
    if (window.crypto?.getRandomValues) {
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      generated = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    }
    window.localStorage.setItem(metricsVisitorStorageKey, generated);
    return generated;
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
  }
}

function emptyEntryMetric(): EntryMetric {
  return { likes: 0, views: 0, liked: false };
}

function safePreviewFileName(name: string, fallback: string) {
  const cleaned = safePathSegment(name.replace(/\.[^.]+$/g, ""));
  return cleaned ? `${cleaned}-${fallback}` : fallback;
}

async function fileFromLibraryPath(entry: LibraryEntry, fileName: string) {
  const assetPath = joinRepoPath(entry.previewPath, fileName);
  const response = await fetchWithTimeout(
    `/assets/${encodeRepoPath(assetPath)}`,
    { cache: "no-store" },
    25_000,
  );
  if (!response.ok) throw new Error(`Could not load ${fileName} (HTTP ${response.status})`);
  return new File([await response.blob()], basename(fileName), { type: response.headers.get("Content-Type") || "" });
}

function zoomedViewport(viewport: PreparedSpine["viewport"], zoomValue: number) {
  if (!viewport) return undefined;

  const centerX = viewport.x + viewport.width / 2;
  const centerY = viewport.y + viewport.height / 2;
  const width = viewport.width / zoomValue;
  const height = viewport.height / zoomValue;

  return {
    x: centerX - width / 2,
    y: centerY - height / 2,
    width,
    height,
  };
}

type TouchCollection = {
  item(index: number): { clientX: number; clientY: number } | null;
};

function distanceBetweenTouches(touches: TouchCollection) {
  const firstTouch = touches.item(0);
  const secondTouch = touches.item(1);
  if (!firstTouch || !secondTouch) return 0;

  return Math.hypot(firstTouch.clientX - secondTouch.clientX, firstTouch.clientY - secondTouch.clientY);
}

function wait(milliseconds: number) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function waitAnimationFrames(count = 1) {
  return new Promise<void>((resolve) => {
    const step = (remaining: number) => {
      if (remaining <= 0) {
        resolve();
        return;
      }
      requestAnimationFrame(() => step(remaining - 1));
    };
    step(count);
  });
}

function limitWords(value: string, maxWords = 20) {
  return value.trim().split(/\s+/).filter(Boolean).slice(0, maxWords).join(" ");
}

function createImageThumbnail(dataUri: string, width = 360, height = 220) {
  return new Promise<string>((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d");
      if (!context) {
        resolve("");
        return;
      }
      context.clearRect(0, 0, width, height);
      const scale = Math.min(width / image.width, height / image.height);
      const nextWidth = image.width * scale;
      const nextHeight = image.height * scale;
      context.drawImage(image, (width - nextWidth) / 2, (height - nextHeight) / 2, nextWidth, nextHeight);
      resolve(canvas.toDataURL("image/webp", 0.72));
    };
    image.onerror = () => resolve("");
    image.src = dataUri;
  });
}

function blobToDataUri(blob: Blob) {
  return new Promise<string>((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve("");
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.readAsDataURL(blob);
  });
}

function compositeImageDataOnBackground(rgba: Uint8ClampedArray, background: [number, number, number]) {
  for (let index = 0; index < rgba.length; index += 4) {
    const alpha = rgba[index + 3] / 255;
    if (alpha >= 1) continue;
    rgba[index] = Math.round(rgba[index] * alpha + background[0] * (1 - alpha));
    rgba[index + 1] = Math.round(rgba[index + 1] * alpha + background[1] * (1 - alpha));
    rgba[index + 2] = Math.round(rgba[index + 2] * alpha + background[2] * (1 - alpha));
    rgba[index + 3] = 255;
  }
}

async function createCanvasImageThumbnail(sourceCanvas?: HTMLCanvasElement | null, width = 360, height = 220) {
  if (!sourceCanvas || sourceCanvas.width === 0 || sourceCanvas.height === 0) return "";

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return "";

  const scale = Math.min(width / sourceCanvas.width, height / sourceCanvas.height);
  const nextWidth = Math.max(1, Math.round(sourceCanvas.width * scale));
  const nextHeight = Math.max(1, Math.round(sourceCanvas.height * scale));
  const offsetX = Math.round((width - nextWidth) / 2);
  const offsetY = Math.round((height - nextHeight) / 2);

  context.clearRect(0, 0, width, height);
  context.fillStyle = "#050607";
  context.fillRect(0, 0, width, height);
  context.drawImage(sourceCanvas, offsetX, offsetY, nextWidth, nextHeight);

  // Снимок снимается в момент публикации, когда кадр мог ещё не быть отрисован.
  // Тогда drawImage копирует только заливку и постер получается полностью чёрным.
  const painted = context.getImageData(0, 0, width, height).data;
  let drawn = 0;
  for (let i = 0; i < painted.length; i += 4) {
    // Пиксель считается содержимым, если он заметно светлее фоновой заливки.
    if (painted[i] > 24 || painted[i + 1] > 24 || painted[i + 2] > 24) drawn++;
  }
  if (drawn < width * height * 0.002) return "";

  return canvas.toDataURL("image/webp", 0.86);
}

// Ждём, пока плеер реально что-то нарисует: без этого постер сохраняется чёрным.
async function waitForRenderedFrame(playerCanvas?: HTMLCanvasElement | null, timeoutMs = 1500): Promise<HTMLCanvasElement | null> {
  if (!playerCanvas || playerCanvas.width === 0 || playerCanvas.height === 0) return null;
  const probe = document.createElement("canvas");
  const context = probe.getContext("2d", { willReadFrequently: true });
  if (!context) return playerCanvas;
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    probe.width = 60;
    probe.height = 40;
    try {
      context.drawImage(playerCanvas, 0, 0, 60, 40);
      const data = context.getImageData(0, 0, 60, 40).data;
      let lit = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 24 || data[i + 1] > 24 || data[i + 2] > 24) lit++;
      }
      if (lit > 12) return playerCanvas;
    } catch (e) {
      return playerCanvas;
    }
  }
  return playerCanvas;
}

type CanvasPreviewMedia = {
  poster: string;
  video: string;
  width: number;
  height: number;
  duration: number;
};

function evenDimension(value: number) {
  return Math.max(2, Math.round(value / 2) * 2);
}

type CanvasContentBounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

function previewCanvasSize(bounds: CanvasContentBounds, maxWidth = 1280, maxHeight = 1280) {
  const sourceWidth = Math.max(1, bounds.width);
  const sourceHeight = Math.max(1, bounds.height);
  const scale = Math.min(maxWidth / sourceWidth, maxHeight / sourceHeight, Math.max(1, 720 / Math.min(sourceWidth, sourceHeight)));
  return {
    width: evenDimension(Math.min(maxWidth, sourceWidth * scale)),
    height: evenDimension(Math.min(maxHeight, sourceHeight * scale)),
  };
}

function sampleCanvasCornerBackground(data: Uint8ClampedArray, width: number, height: number): [number, number, number, number] {
  const sampleSize = Math.max(2, Math.min(16, Math.floor(Math.min(width, height) / 8)));
  let red = 0;
  let green = 0;
  let blue = 0;
  let alpha = 0;
  let count = 0;
  const samplePixel = (x: number, y: number) => {
    const index = (y * width + x) * 4;
    red += data[index];
    green += data[index + 1];
    blue += data[index + 2];
    alpha += data[index + 3];
    count += 1;
  };

  for (let y = 0; y < sampleSize; y += 1) {
    for (let x = 0; x < sampleSize; x += 1) {
      samplePixel(x, y);
      samplePixel(width - 1 - x, y);
      samplePixel(x, height - 1 - y);
      samplePixel(width - 1 - x, height - 1 - y);
    }
  }

  return [red / count, green / count, blue / count, alpha / count];
}

function detectImageDataContentBounds(imageData: ImageData): CanvasContentBounds {
  const { width, height, data } = imageData;
  const fullBounds = { x: 0, y: 0, width, height };
  if (!width || !height) return fullBounds;

  const background = sampleCanvasCornerBackground(data, width, height);
  const backgroundLuma = background[0] * 0.2126 + background[1] * 0.7152 + background[2] * 0.0722;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const red = data[index];
      const green = data[index + 1];
      const blue = data[index + 2];
      const alpha = data[index + 3];
      const rgbDistance =
        Math.abs(red - background[0]) +
        Math.abs(green - background[1]) +
        Math.abs(blue - background[2]);
      const alphaDistance = Math.abs(alpha - background[3]);
      const luma = red * 0.2126 + green * 0.7152 + blue * 0.0722;
      const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
      const isTransparentContent = background[3] < 32 ? alpha > 18 : alphaDistance > 80;
      const isVisibleVideoContent =
        alpha > 12 && rgbDistance > 72 && (luma > backgroundLuma + 24 || chroma > 28 || rgbDistance > 120);
      if (isTransparentContent || isVisibleVideoContent) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
      }
    }
  }

  if (maxX < minX || maxY < minY) return fullBounds;

  const contentWidth = maxX - minX + 1;
  const contentHeight = maxY - minY + 1;
  const padding = Math.max(2, Math.round(Math.max(contentWidth, contentHeight) * 0.015));
  const x = Math.max(0, minX - padding);
  const y = Math.max(0, minY - padding);
  const right = Math.min(width, maxX + padding + 1);
  const bottom = Math.min(height, maxY + padding + 1);
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

function detectCanvasContentBounds(sourceCanvas: HTMLCanvasElement): CanvasContentBounds {
  const width = sourceCanvas.width;
  const height = sourceCanvas.height;
  const fullBounds = { x: 0, y: 0, width, height };
  if (!width || !height) return fullBounds;

  const probeCanvas = document.createElement("canvas");
  probeCanvas.width = width;
  probeCanvas.height = height;
  const probeContext = probeCanvas.getContext("2d", { willReadFrequently: true });
  if (!probeContext) return fullBounds;

  probeContext.clearRect(0, 0, width, height);
  probeContext.drawImage(sourceCanvas, 0, 0);

  let imageData: ImageData;
  try {
    imageData = probeContext.getImageData(0, 0, width, height);
  } catch {
    return fullBounds;
  }

  return detectImageDataContentBounds(imageData);
}

function drawCanvasPreviewFrame(
  context: CanvasRenderingContext2D,
  sourceCanvas: HTMLCanvasElement,
  width: number,
  height: number,
  sourceBounds: CanvasContentBounds,
) {
  const scale = Math.min(width / sourceBounds.width, height / sourceBounds.height);
  const nextWidth = Math.max(1, Math.round(sourceBounds.width * scale));
  const nextHeight = Math.max(1, Math.round(sourceBounds.height * scale));
  const offsetX = Math.round((width - nextWidth) / 2);
  const offsetY = Math.round((height - nextHeight) / 2);
  context.clearRect(0, 0, width, height);
  context.fillStyle = "#050607";
  context.fillRect(0, 0, width, height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  context.drawImage(sourceCanvas, sourceBounds.x, sourceBounds.y, sourceBounds.width, sourceBounds.height, offsetX, offsetY, nextWidth, nextHeight);
}

async function createCanvasPreviewMedia(
  sourceCanvas?: HTMLCanvasElement | null,
  durationSeconds = 1.8,
  restartAnimation?: () => void | Promise<void>,
): Promise<CanvasPreviewMedia> {
  const emptyPreview = { poster: "", video: "", width: 0, height: 0, duration: 0 };
  if (!sourceCanvas || sourceCanvas.width === 0 || sourceCanvas.height === 0) return emptyPreview;
  if (typeof MediaRecorder === "undefined") return emptyPreview;

  const supportedMimeTypes = [
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm",
  ];
  const mimeType = supportedMimeTypes.find((type) => MediaRecorder.isTypeSupported(type));
  if (!mimeType) return emptyPreview;

  try {
    await restartAnimation?.();
    await waitAnimationFrames(4);
    const sourceBounds = detectCanvasContentBounds(sourceCanvas);
    const { width, height } = previewCanvasSize(sourceBounds);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    const stream = canvas.captureStream(0);
    if (!context || !stream) return emptyPreview;
    const frameTrack = stream.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined;

    drawCanvasPreviewFrame(context, sourceCanvas, width, height, sourceBounds);
    frameTrack?.requestFrame?.();
    const poster = canvas.toDataURL("image/webp", 0.94);

    const chunks: BlobPart[] = [];
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: width * height >= 900_000 ? 4_800_000 : 3_200_000,
    });
    const framesPerSecond = 30;
    const captureDuration = Math.max(0.5, durationSeconds);
    const totalFrames = Math.max(1, Math.ceil(captureDuration * framesPerSecond));
    const frameDurationMs = 1000 / framesPerSecond;

    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data);
    };
    const stopped = new Promise<CanvasPreviewMedia>((resolve) => {
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        resolve({
          poster,
          video: chunks.length ? await blobToDataUri(new Blob(chunks, { type: "video/webm" })) : "",
          width,
          height,
          duration: captureDuration,
        });
      };
      recorder.onerror = () => {
        stream.getTracks().forEach((track) => track.stop());
        resolve({ poster: "", video: "", width, height, duration: captureDuration });
      };
    });

    await restartAnimation?.();
    await waitAnimationFrames(1);
    drawCanvasPreviewFrame(context, sourceCanvas, width, height, sourceBounds);
    recorder.start(250);
    frameTrack?.requestFrame?.();
    const startedAt = performance.now();

    for (let frame = 1; frame <= totalFrames; frame += 1) {
      const targetTime = startedAt + frame * frameDurationMs;
      const delay = targetTime - performance.now();
      if (delay > 0) await wait(delay);
      drawCanvasPreviewFrame(context, sourceCanvas, width, height, sourceBounds);
      frameTrack?.requestFrame?.();
    }
    drawCanvasPreviewFrame(context, sourceCanvas, width, height, sourceBounds);
    frameTrack?.requestFrame?.();
    await wait(180);
    recorder.stop();
    return stopped;
  } catch {
    return emptyPreview;
  }
}

function currentAnimationDurationSeconds(player: SpinePlayerInstance | null) {
  const current = (player as PlayerWithLoopControls | null)?.animationState?.getCurrent?.(0);
  const duration = Number(current?.animation?.duration);
  return Number.isFinite(duration) && duration > 0 ? duration : 1.8;
}

function stripPackedPlaceholders(value: unknown) {
  if (!value || typeof value !== "object") return value;

  const skeleton = value as Record<string, unknown>;
  const bones = skeleton.bones;
  const rootBoneName =
    Array.isArray(bones) && bones[0] && typeof bones[0] === "object" && "name" in bones[0] && typeof bones[0].name === "string"
      ? bones[0].name
      : "root";

  if (Array.isArray(bones)) {
    skeleton.bones = bones.map((bone, index) => {
      if (bone && typeof bone === "object" && "name" in bone && bone.name === null) {
        return { name: `__placeholder_bone_${index}`, parent: rootBoneName };
      }

      return bone;
    });
  }

  const slots = skeleton.slots;
  if (Array.isArray(slots)) {
    skeleton.slots = slots.map((slot, index) => {
      if (slot && typeof slot === "object" && "name" in slot && slot.name === null) {
        return { name: `__placeholder_slot_${index}`, bone: rootBoneName };
      }

      return slot;
    });
  }

  for (const key of ["transform", "path", "physics"]) {
    const section = skeleton[key];
    if (Array.isArray(section)) {
      skeleton[key] = section.filter((item) => {
        return !(item && typeof item === "object" && "name" in item && item.name === null);
      });
    }
  }

  return skeleton;
}

function isWebmPreview(value = "") {
  return /^https:\/\/[^\s"'<>]+\.webm(?:[?#][^\s"'<>]*)?$/i.test(value);
}

// The shared portfolio placeholder clip. It is never an entry's own media, so
// an entry without a preview must fall back to an empty/black card instead of
// borrowing a video that belongs to someone else.
function isSharedPlaceholderMedia(value?: string) {
  return /(^|\/)v_holder\.webm(?:[?#][^\s"'<>]*)?$/i.test(String(value || "").trim());
}

function ownEntryWebm(value?: string) {
  return isSharedPlaceholderMedia(value) ? "" : String(value || "");
}

async function loadFiles(files: File[]) {
  const normalized = await normalizeSpineTextureFiles(files);
  const autoAtlas = await supplyMissingAtlas(normalized.files);
  const originalTextureDataURIs: Record<string, string> = {};
  for (const original of normalized.originalDdsFiles) {
    originalTextureDataURIs[original.name] = await readAsDataUri(original);
  }
  const usefulFiles = autoAtlas.files.filter((file) => isSkeletonFile(file) || isAtlasFile(file) || isImageFile(file));

  if (usefulFiles.length < 3) {
    throw new Error("You need JSON/SKEL plus matching images. Missing .atlas is inferred automatically for supported JSON + PNG sets.");
  }

  const assets = await Promise.all(
    usefulFiles.map(async (file): Promise<LoadedAsset> => {
      const text = isAtlasFile(file) ? await readAtlasText(file) : extensionOf(file.name) === "json" ? await readAsText(file) : undefined;
      const binaryBuffer = extensionOf(file.name) === "skel" ? await readAsArrayBuffer(file) : undefined;
      const skeletonVersion = binaryBuffer ? spineBinaryVersionFromBuffer(binaryBuffer) : spineSkeletonVersionFromText(text);
      let dataUri =
        binaryBuffer && /^(3\.8|4\.)/.test(skeletonVersion)
          ? sanitizedSkelDataUriFromBuffer(binaryBuffer, skeletonVersion)
          : binaryBuffer
            ? `data:application/octet-stream;base64,${bytesToBase64FromBytes(new Uint8Array(binaryBuffer))}`
            : await readAsDataUri(file);
      const transparentizedImage = isImageFile(file) ? await readAsTransparentizedImageDataUri(file, dataUri) : undefined;

if (extensionOf(file.name) === "json" && text) {
         const decodedJson = sanitizeSkeletonData(stripPackedPlaceholders(decodePackedSkeletonJson(text)));
         dataUri = textDataUri("application/json", JSON.stringify(decodedJson));
       }

      if (isAtlasFile(file) && text) {
        dataUri = textDataUri("text/plain", text);
      }

      return {
        file,
        dataUri,
        transparentizedDataUri: transparentizedImage?.dataUri,
        premultipliedTransparentizedDataUri: transparentizedImage?.premultipliedDataUri,
        hasBlackMatte: transparentizedImage?.hasBlackMatte,
        text,
        skeletonVersion,
      };
    }),
  );

  const skeletons = assets.filter((asset) => isSkeletonFile(asset.file));
  const atlases = assets.filter((asset) => isAtlasFile(asset.file));
  const images = assets.filter((asset) => isImageFile(asset.file));

  if (skeletons.length === 0 || atlases.length === 0 || images.length === 0) {
    throw new Error("The set must include a skeleton, atlas, and at least one texture image.");
  }

  const preparedSets = (
    await Promise.all(
      skeletons.map(async (skeleton): Promise<PreparedSpine | null> => {
      const skeletonStem = assetStem(skeleton.file.name);
      const atlas =
        atlases.find((candidate) => assetStem(candidate.file.name) === skeletonStem) ??
        (skeletons.length === 1 && atlases.length === 1 ? atlases[0] : undefined);

      if (!atlas) return null;

      const rawDataURIs: Record<string, string> = {};
      for (const asset of [skeleton, atlas]) {
        rawDataURIs[asset.file.name] = asset.dataUri;
        rawDataURIs[basename(asset.file.name)] = asset.dataUri;
      }

      const atlasPages = extractAtlasPages(atlas.text);
      const premultipliedAlpha = hasPremultipliedAlpha(atlas.text);
      let usesRebuiltStraightAlphaTexture = false;
      const skeletonJson =
        extensionOf(skeleton.file.name) === "json" ? sanitizeSkeletonData(stripPackedPlaceholders(decodePackedSkeletonJson(skeleton.text))) : null;
      const animationNames =
        skeletonJson && typeof skeletonJson === "object" && "animations" in skeletonJson
          ? Object.keys((skeletonJson as { animations?: Record<string, unknown> }).animations ?? {})
          : [];
      const defaultAnimation =
        animationNames.find((animationName) => animationName.toLowerCase() === "idle") ??
        animationNames.find((animationName) => animationName.toLowerCase().includes("idle")) ??
        animationNames.find((animationName) => !animationName.toLowerCase().startsWith("eyes")) ??
        animationNames[0];
      const skinNames = skinNamesFromSkeletonJson(skeletonJson);
      const defaultSkin = preferredSkinName(skinNames);
      const skeletonBounds =
        skeletonJson && typeof skeletonJson === "object" && "skeleton" in skeletonJson
          ? (skeletonJson as { skeleton?: Partial<PreparedSpine["viewport"]> }).skeleton
          : undefined;
      const skeletonViewport =
        typeof skeletonBounds?.x === "number" &&
        typeof skeletonBounds.y === "number" &&
        typeof skeletonBounds.width === "number" &&
        typeof skeletonBounds.height === "number"
          ? {
              x: skeletonBounds.x,
              y: skeletonBounds.y,
              width: skeletonBounds.width,
              height: skeletonBounds.height,
            }
          : undefined;
      const viewport = skeletonViewport?.width && skeletonViewport.height ? skeletonViewport : fallbackViewportFromAtlas(atlas.text);

      for (const pageName of atlasPages) {
        const canonicalPageName = canonicalAtlasPageName(pageName);
        const pageBase = canonicalPageName.toLowerCase();
        const matchedImage =
          images.find((imageAsset) => imageMatchesAtlasPage(imageAsset.file.name, pageName)) ??
          (images.length === 1 ? images[0] : undefined);

        if (matchedImage) {
          if (!premultipliedAlpha && matchedImage.hasBlackMatte) usesRebuiltStraightAlphaTexture = true;
          const imageDataUri = premultipliedAlpha
            ? await transparentizeAtlasEffectRegions(matchedImage.dataUri, atlas.text, pageName)
            : matchedImage.transparentizedDataUri ?? matchedImage.dataUri;
          rawDataURIs[matchedImage.file.name] = imageDataUri;
          rawDataURIs[basename(matchedImage.file.name)] = imageDataUri;
          rawDataURIs[canonicalPageName] = imageDataUri;
          rawDataURIs[pageName] = imageDataUri;
        } else {
          rawDataURIs[canonicalPageName] = transparentPngDataUri;
          rawDataURIs[pageName] = transparentPngDataUri;
        }
      }

      const atlasTextForPreview = atlasTextWithCanonicalPageNames(
        usesRebuiltStraightAlphaTexture && !premultipliedAlpha && atlas.text
          ? atlasTextWithPremultipliedAlpha(atlas.text, false)
          : atlas.text,
      );

      if (atlasTextForPreview) {
        const fixedAtlasDataUri = textDataUri("text/plain", atlasTextForPreview);
        rawDataURIs[atlas.file.name] = fixedAtlasDataUri;
        rawDataURIs[basename(atlas.file.name)] = fixedAtlasDataUri;
      }

      return {
        label: skeletonStem,
        skeletonName: skeleton.file.name,
        atlasName: atlas.file.name,
      atlasPages,
      skeletonVersion: skeleton.skeletonVersion,
      animations: animationNames,
      defaultAnimation,
        defaultSkin,
        premultipliedAlpha,
        viewport,
        rawDataURIs,
        originalTextureDataURIs,
        inferredAtlas: autoAtlas.receipt || undefined,
      };
      }),
    )
  )
    .filter((set): set is PreparedSpine => Boolean(set));

  if (preparedSets.length === 0) {
    throw new Error("Could not find matching skeleton + atlas pairs. Check file names.");
  }

  return preparedSets;
}

function chooseInitialSet(preparedSets: PreparedSpine[]) {
  return (
    preparedSets.find((set) => set.label.includes("clover")) ??
    preparedSets.find((set) => set.defaultAnimation?.toLowerCase() === "idle") ??
    preparedSets[0]
  );
}

function filesForLibrary(preparedSpine: PreparedSpine) {
  const fileMap = new Map<string, string>();
  const addFile = (name: string, dataUri?: string) => {
    if (!dataUri) return;
    fileMap.set(basename(name), dataUri);
  };

  addFile(preparedSpine.skeletonName, preparedSpine.rawDataURIs[preparedSpine.skeletonName] ?? preparedSpine.rawDataURIs[basename(preparedSpine.skeletonName)]);
  addFile(preparedSpine.atlasName, preparedSpine.rawDataURIs[preparedSpine.atlasName] ?? preparedSpine.rawDataURIs[basename(preparedSpine.atlasName)]);

  for (const pageName of preparedSpine.atlasPages) {
    addFile(pageName, preparedSpine.rawDataURIs[pageName] ?? preparedSpine.rawDataURIs[basename(pageName)]);
  }
  // Keep immutable source DDS files in the published set while the atlas
  // points at validated, browser-compatible PNG rendering copies.
  for (const [name, dataUri] of Object.entries(preparedSpine.originalTextureDataURIs || {})) {
    addFile(name, dataUri);
  }

  return Array.from(fileMap.entries()).map(([name, dataUri]) => ({ name, dataUri }));
}

function applySkeletonRenderSettings(preparedSpine: PreparedSpine, settings: SkeletonRenderSettings): PreparedSpine {
  const rawDataURIs = { ...preparedSpine.rawDataURIs };
  const atlasDataUri = rawDataURIs[preparedSpine.atlasName] ?? rawDataURIs[basename(preparedSpine.atlasName)];
  const skeletonDataUri = rawDataURIs[preparedSpine.skeletonName] ?? rawDataURIs[basename(preparedSpine.skeletonName)];

  if (atlasDataUri?.startsWith("data:")) {
    const atlasText = textFromDataUri(atlasDataUri);
    const nextAtlasDataUri = textDataUri("text/plain", atlasTextWithPremultipliedAlpha(atlasText, settings.pma));
    rawDataURIs[preparedSpine.atlasName] = nextAtlasDataUri;
    rawDataURIs[basename(preparedSpine.atlasName)] = nextAtlasDataUri;
  }

  if (settings.blend !== "original" && extensionOf(preparedSpine.skeletonName) === "json" && skeletonDataUri?.startsWith("data:")) {
    try {
      const skeleton = JSON.parse(textFromDataUri(skeletonDataUri)) as { slots?: Array<Record<string, unknown>> };
      if (Array.isArray(skeleton.slots)) {
        skeleton.slots = skeleton.slots.map((slot) => ({ ...slot, blend: settings.blend }));
        const nextSkeletonDataUri = textDataUri("application/json", JSON.stringify(skeleton));
        rawDataURIs[preparedSpine.skeletonName] = nextSkeletonDataUri;
        rawDataURIs[basename(preparedSpine.skeletonName)] = nextSkeletonDataUri;
      }
    } catch {
      return { ...preparedSpine, premultipliedAlpha: settings.pma, rawDataURIs };
    }
  }

  return {
    ...preparedSpine,
    premultipliedAlpha: settings.pma,
    rawDataURIs,
  };
}

function updateLoopButtonState(button: HTMLButtonElement, isLoopEnabled: boolean) {
  button.classList.toggle("is-on", isLoopEnabled);
  button.classList.toggle("is-off", !isLoopEnabled);
  button.title = isLoopEnabled ? "Loop on" : "Loop off";
  button.setAttribute("aria-label", button.title);
  button.setAttribute("aria-pressed", String(isLoopEnabled));
}

function setPlayerTrackLoop(player: SpinePlayerInstance | null, isLoopEnabled: boolean) {
  const trackEntry = (player as PlayerWithLoopControls | null)?.animationState?.getCurrent?.(0);
  if (trackEntry) trackEntry.loop = isLoopEnabled;
}

function disablePlayerMix(player: SpinePlayerInstance | null) {
  const animationStateData = (player as PlayerWithLoopControls | null)?.animationState?.data;
  if (animationStateData) animationStateData.defaultMix = 0;
}

function refitSpinePlayerToAnimation(player: SpinePlayerInstance | null, animationName: string) {
  if (!player || !animationName) return false;
  try {
    const runtime = player as unknown as { setViewport?: (name: string) => void };
    if (typeof runtime.setViewport !== "function") return false;
    runtime.setViewport(animationName);
    return true;
  } catch {
    return false;
  }
}

function playAnimationWithLoopMode(player: SpinePlayerInstance | null, animationName: string, isLoopEnabled: boolean, isLoopEnabledNow: () => boolean) {
  if (!player || !animationName) return false;

  disablePlayerMix(player);
  let trackEntry: ReturnType<SpinePlayerInstance["setAnimation"]>;
  try {
    trackEntry = player.setAnimation(animationName, isLoopEnabled);
  } catch (error) {
    console.warn(`Could not play Spine animation "${animationName}".`, error);
    return false;
  }

  if (trackEntry) {
    (trackEntry as { mixDuration?: number; mixTime?: number }).mixDuration = 0;
    (trackEntry as { mixDuration?: number; mixTime?: number }).mixTime = 0;
    trackEntry.listener = {
      ...trackEntry.listener,
      complete: () => {
        if (!isLoopEnabledNow()) player.pause();
      },
    };
  }
  player.play();
  return true;
}

function syncLoopButtons(player: SpinePlayerInstance | null, isLoopEnabled: boolean) {
  const buttons = (player as PlayerWithLoopControls | null)?.dom?.querySelectorAll<HTMLButtonElement>(".spine-link-loop-button");
  buttons?.forEach((button) => updateLoopButtonState(button, isLoopEnabled));
}

function installLoopButton(player: SpinePlayerInstance, isLoopEnabled: boolean, onToggle: () => void, onPlayButton: () => void) {
  const playerDom = (player as PlayerWithLoopControls).dom;
  const buttons = playerDom?.querySelector(".spine-player-buttons");
  const playButton = buttons?.querySelector(".spine-player-button");
  if (!buttons || !playButton) return;

  (playButton as HTMLButtonElement).onclick = (event) => {
    event.preventDefault();
    event.stopPropagation();
    const typedPlayer = player as PlayerWithLoopControls;
    if (typedPlayer.paused === false) {
      player.pause();
      return;
    }
    onPlayButton();
  };

  if (buttons.querySelector(".spine-link-loop-button")) return;

  const loopButton = document.createElement("button");
  loopButton.type = "button";
  loopButton.className = "spine-player-button spine-link-loop-button";
  updateLoopButtonState(loopButton, isLoopEnabled);
  loopButton.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    onToggle();
  });
  playButton.insertAdjacentElement("afterend", loopButton);
}

function togglePlayerPlayback(player: SpinePlayerInstance | null, onPlayButton: () => void) {
  const typedPlayer = player as PlayerWithLoopControls | null;
  if (!typedPlayer) return;
  if (typedPlayer.paused === false) {
    typedPlayer.pause();
    return;
  }
  onPlayButton();
}

function ParticleField() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    return startParticleField(canvas);
  }, []);

  return <canvas ref={canvasRef} className="particle-field" aria-hidden="true" />;
}

async function loadLibraryEntryFiles(entry: LibraryEntry): Promise<File[]> {
  const files = Array.isArray(entry.files) ? entry.files : [];
  if (!files.length) throw new Error("This preview has no editable files.");
  return Promise.all(files.map((fileName) => fileFromLibraryPath(entry, fileName)));
}

async function prepareFilesForModal(files: File[]): Promise<PreparedSpine | null> {
  const preparedSets = await loadFiles(files);
  if (!preparedSets.length) throw new Error("Could not load Spine files for preview.");
  const baseName = preparedSets[0].skeletonName.split(/[\\/]/).pop()?.toLowerCase() || "";
  const matched = preparedSets.find((s) => s.skeletonName.split(/[\\/]/).pop()?.toLowerCase() === baseName) ?? preparedSets[0];
  return matched;
}

function ProgressiveVideo({
  sources,
  poster,
  className,
  style,
  onLoadedMetadata,
}: {
  sources: string[];
  poster?: string;
  className?: string;
  style?: React.CSSProperties;
  onLoadedMetadata?: (event: React.SyntheticEvent<HTMLVideoElement, Event>) => void;
}) {
  const validSources = sources.filter(Boolean);
  const [currentIndex, setCurrentIndex] = useState(0);
  const videoRef = useRef<HTMLVideoElement>(null);
  
  const sourcesKey = validSources.join(",");

  useEffect(() => {
    setCurrentIndex(0);
  }, [sourcesKey]);

  useEffect(() => {
    if (currentIndex >= validSources.length - 1) return;
    const nextUrl = validSources[currentIndex + 1];
    if (!nextUrl) return;
    
    const preloader = document.createElement("video");
    preloader.src = nextUrl;
    preloader.preload = "auto";
    preloader.muted = true;
    
    const onReady = () => {
      setCurrentIndex((prev) => prev + 1);
      preloader.removeEventListener("canplaythrough", onReady);
    };
    
    preloader.addEventListener("canplaythrough", onReady);
    
    return () => {
      preloader.removeEventListener("canplaythrough", onReady);
      preloader.src = "";
    };
  }, [currentIndex, sourcesKey]);

  useEffect(() => {
    const video = videoRef.current;
    if (video && currentIndex > 0) {
      const time = video.currentTime;
      const isPaused = video.paused;
      
      const onLoaded = () => {
        video.currentTime = time;
        if (!isPaused) video.play().catch(() => {});
        video.removeEventListener("loadeddata", onLoaded);
      };
      
      video.addEventListener("loadeddata", onLoaded);
    }
  }, [currentIndex]);

  return (
    <video
      ref={videoRef}
      className={className}
      style={style}
      src={validSources[currentIndex] || undefined}
      poster={poster}
      muted
      loop
      playsInline
      preload="metadata"
      autoPlay
      controls
      onLoadedMetadata={onLoadedMetadata}
    />
  );
}

function splitIdLines(value: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of String(value || "").split(/[\s,\n]+/)) {
    const id = part.trim().replace(/^\/+|\/+$/g, "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

// В ленте главной помещаются ровно три карточки: ширина считается от экрана,
// а не от пропорций видео, иначе одна широкая работа занимала весь экран.
export function App({ initialFiles, initialOpenLibrary = false, initialLogin = false, initialUpload = false }: AppProps) {
  const isEditPage = Boolean(editEntryIdFromLocation());
  const isAdminPage = new URLSearchParams(window.location.search).get("admin") === "1";
  const playerRef = useRef<SpinePlayerInstance | null>(null);
  const previewPanelRef = useRef<HTMLDivElement | null>(null);
  const playerHostRef = useRef<HTMLDivElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const homeUploadInputRef = useRef<HTMLInputElement | null>(null);
  const homeFeedRef = useRef<HTMLDivElement | null>(null);
  const googleTokenClientRef = useRef<GoogleTokenClient | null>(null);
  const silentGoogleRefreshRef = useRef(false);
  const baseViewportRef = useRef<PlayerViewport | null>(null);
  const fitViewportRef = useRef<PlayerViewport | null>(null);
  const playerCanvasSizeRef = useRef({ width: 1, height: 1 });
  const pinchDistanceRef = useRef<number | null>(null);
  const panPositionRef = useRef<{ x: number; y: number } | null>(null);
  const touchPanPositionRef = useRef<{ x: number; y: number } | null>(null);
  const publishedKeysRef = useRef<Set<string>>(new Set());
  const isPublishingRef = useRef(false);
  const zoomRef = useRef(1);
  const zoomFocusRef = useRef({ x: 0.5, y: 0.5 });
  const loopEnabledRef = useRef(true);
  const activeAnimationRef = useRef("");
  const animationsRef = useRef<string[]>([]);
  const preparedSpineRef = useRef<PreparedSpine | null>(null);
  const initialOpenLibraryRef = useRef(initialOpenLibrary);
  const initialLoginRef = useRef(initialLogin);
  const initialUploadRef = useRef(initialUpload);
  const [spineOptions, setSpineOptions] = useState<PreparedSpine[]>([]);
  const [extraSpineSets, setExtraSpineSets] = useState<ExtraSpinePlayer[]>([]);
  const [preparedSpine, setPreparedSpine] = useState<PreparedSpine | null>(null);
  const [animations, setAnimations] = useState<string[]>([]);
  const [activeAnimation, setActiveAnimation] = useState("");
  const [zoom, setZoom] = useState(1);
  const [loopEnabled, setLoopEnabled] = useState(true);
  const [anonymousAccount] = useState<AnonymousAccount>(() => getStoredAnonymousAccount());
  const [activeTreeDrawer, setActiveTreeDrawer] = useState<"render" | "zoom" | null>(null);
  const [generatedPreviewUrl, setGeneratedPreviewUrl] = useState("");
  const [isPublishingLink, setIsPublishingLink] = useState(false);
  // The publish popup belongs to the page, not to this component: a save that
  // started on another screen (or before a reload) keeps reporting here too.
  const publishProgress = useSyncExternalStore(subscribePublishProgress, getPublishProgress);
  const [isLinkBannerOpen, setIsLinkBannerOpen] = useState(false);
  const [layoutDirty, setLayoutDirty] = useState(false);
  const [showSaveLayoutButton, setShowSaveLayoutButton] = useState(false);
  const [isSavingLayout, setIsSavingLayout] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const [selectedPreviewImage, setSelectedPreviewImage] = useState("");
  // Some stored poster paths are stale (the animation they pointed at was
  // renamed away), so remember how many candidates each entry has already
  // burned through and step to the next one when an image fails to load.
  const [posterAttempt, setPosterAttempt] = useState<Record<string, number>>({});
  const [selectedCardSize, setSelectedCardSize] = useState<LibraryCardSize>("auto");
  const [previewNote, setPreviewNote] = useState("");
  const [videosEnabled, setVideosEnabled] = useState(false);
  const libraryGridRef = useRef<HTMLDivElement>(null);
  const selectedHomeEntryRef = useRef<HomeFeedEntry | null>(null);
  const selectedLibraryEntryRef = useRef<LibraryEntry | null>(null);
  const modalPlayerHostRef = useRef<HTMLDivElement | null>(null);
  const modalPlayerRef = useRef<SpinePlayerInstance | null>(null);
  const modalPreparedSpineRef = useRef<PreparedSpine | null>(null);
  const [selectedHomeEntry, setSelectedHomeEntry] = useState<HomeFeedEntry | null>(null);
  const [selectedLibraryEntry, setSelectedLibraryEntry] = useState<LibraryEntry | null>(null);
  const [modalAnimations, setModalAnimations] = useState<string[]>([]);
  const [modalActiveAnimation, setModalActiveAnimation] = useState("");
  const [modalIsLoading, setModalIsLoading] = useState(false);
  const [modalError, setModalError] = useState("");
  const modalScrollRafRef = useRef<number>(0);
  const homeFeedCenterVideoRef = useRef<HTMLVideoElement | null>(null);
  const homeFeedAllVideoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const homeFeedPlayedSet = useRef<Set<string>>(new Set());

  useEffect(() => {
    setVideosEnabled(false);
    let isCancelled = false;
    
    const timer = setTimeout(() => {
      if (isCancelled) return;
      const grid = libraryGridRef.current;
      if (!grid) {
        setVideosEnabled(true);
        return;
      }
      
      const images = Array.from(grid.querySelectorAll<HTMLImageElement>("img.library-card-poster-img"));
      if (images.length === 0) {
        setVideosEnabled(true);
        return;
      }
      
      let loadedCount = 0;
      const checkDone = () => {
        if (isCancelled) return;
        if (loadedCount >= images.length) setVideosEnabled(true);
      };
      
      images.forEach(img => {
        if (img.complete) {
          loadedCount++;
        } else {
          const inc = () => { loadedCount++; checkDone(); };
          img.addEventListener('load', inc, { once: true });
          img.addEventListener('error', inc, { once: true });
        }
      });
      checkDone();
    }, 100);
    
    const fallbackTimer = setTimeout(() => {
      if (!isCancelled) setVideosEnabled(true);
    }, 1500);
    
    return () => {
      isCancelled = true;
      clearTimeout(timer);
      clearTimeout(fallbackTimer);
    };
  }, []);
  const [previewNoteStatus, setPreviewNoteStatus] = useState("");
  const [currentLibraryEntry, setCurrentLibraryEntry] = useState<LibraryEntry | null>(null);
  const [status, setStatus] = useState("Drop Spine export files or a .spine project with images.");
  const [error, setError] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isIntroDocking, setIsIntroDocking] = useState(false);
  const [isUploadPage, setIsUploadPage] = useState(initialUpload);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
  const [notificationConsentAvailable, setNotificationConsentAvailable] = useState(false);
  const [notificationConsent, setNotificationConsent] = useState(false);
  const [notificationEmail, setNotificationEmail] = useState("");
  useEffect(() => {
    let cancelled = false;
    fetch("https://sctuuheqwwylptshfqlc.supabase.co/functions/v1/notification-consent?status=1", {
      headers: { Accept: "application/json" },
      cache: "no-store",
    }).then((response) => response.ok ? response.json() : null).then((result) => {
      if (!cancelled) setNotificationConsentAvailable(result?.registrationReady === true);
    }).catch(() => {
      if (!cancelled) setNotificationConsentAvailable(false);
    });
    return () => { cancelled = true; };
  }, []);
  const [blockchainEnabled, setBlockchainEnabled] = useState(true);
  const [addMoreWorkEnabled, setAddMoreWorkEnabled] = useState(true);
  // Censored accounts and the works that stay visible for them. Both lists live in
  // library/censorship.json, so they survive redeploys.
  const [censoredOwners, setCensoredOwners] = useState<string[]>([]);
  const [allowedOwners, setAllowedOwners] = useState<string[]>([]);
  const [censorshipOwnerDraft, setCensorshipOwnerDraft] = useState("");
  const [censorshipAllowDraft, setCensorshipAllowDraft] = useState("");
  const [isCensorshipSaved, setIsCensorshipSaved] = useState(false);
  const [exportRetryUploadId, setExportRetryUploadId] = useState("bass_machine-2026-12-12T03-07-02-144Z");
  const [exportRetryStatus, setExportRetryStatus] = useState("");
  const [isRetryingProjectExport, setIsRetryingProjectExport] = useState(false);

  useEffect(() => {
    if (!isAdminPage) return;
    fetch("/api/github-upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "get-admin-settings" }),
    }).then((r) => r.json().catch(() => ({}))).then((data) => {
      if (typeof data.blockchainEnabled === "boolean") setBlockchainEnabled(data.blockchainEnabled);
      if (typeof data.addMoreWorkEnabled === "boolean") setAddMoreWorkEnabled(data.addMoreWorkEnabled);
      if (Array.isArray(data.blocked)) setCensoredOwners(data.blocked.map(String));
      if (Array.isArray(data.allowed)) setAllowedOwners(data.allowed.map(String));
    });
  }, [isAdminPage]);
  // Keep the remembered profile visible while the short-lived OAuth access
  // token is renewed. The token itself is still required for private actions.
  const [googleUser, setGoogleUser] = useState<GoogleUser | null>(() => readStoredGoogleSession()?.user ?? null);
  const [googleIdToken, setGoogleIdToken] = useState(() => getValidStoredGoogleToken());
  const [profileNameInput, setProfileNameInput] = useState(() => cleanAccountDisplayName(readStoredGoogleSession()?.user?.name || ""));
  const [isSavingProfileName, setIsSavingProfileName] = useState(false);
  const [isSkeletonUploadTipVisible, setIsSkeletonUploadTipVisible] = useState(
    () => !hasDismissedSkeletonUploadTip(googleUser, anonymousAccount),
  );
  const [googleAuthError, setGoogleAuthError] = useState("");
  const [isCheckingPersistentSession, setIsCheckingPersistentSession] = useState(() => Boolean(readStoredGoogleSession()?.user?.email));
  const [hasPersistentGoogleSession, setHasPersistentGoogleSession] = useState(false);
  const [isLibraryOpen, setIsLibraryOpen] = useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [libraryEntries, setLibraryEntries] = useState<LibraryEntry[]>([]);
  const [recoverySecretToSave, setRecoverySecretToSave] = useState("");
  const [recoverySecretInput, setRecoverySecretInput] = useState("");
  const [recoveryError, setRecoveryError] = useState("");
  const [recoveryStatus, setRecoveryStatus] = useState("");
  const [isRecoveryLoading, setIsRecoveryLoading] = useState(false);
  const [isPushConsentChecked, setIsPushConsentChecked] = useState(false);
  useEffect(() => {
    if (!googleIdToken) return;
    const session = readStoredGoogleSession();
    if (!session || session.accessToken !== googleIdToken) return;
    const timer = window.setTimeout(() => {
      // Access tokens expire after about an hour. Preserve the account profile
      // and let the silent GIS refresh effect renew the token without losing
      // the avatar on an ordinary page refresh.
      setGoogleIdToken("");
      setLibraryEntries([]);
      setGoogleAuthError("Restoring Google session...");
    }, Math.max(0, Number(session.expiresAt) - Date.now() - 60_000));
    return () => window.clearTimeout(timer);
  }, [googleIdToken]);

  const [homeFeedEntries, setHomeFeedEntries] = useState<HomeFeedEntry[]>([]);
  const [entryMetrics, setEntryMetrics] = useState<Record<string, EntryMetric>>({});
  const [metricsVisitorId] = useState(() => getStoredMetricsVisitorId());
  const [isLibraryLoading, setIsLibraryLoading] = useState(false);
  const [libraryError, setLibraryError] = useState("");
  const [isPortfolioMode, setIsPortfolioMode] = useState(false);
  const [portfolioSearch, setPortfolioSearch] = useState("");
  const [portfolioFilter, setPortfolioFilter] = useState<"all" | "visible" | "hidden">("all");
  const [portfolioSort, setPortfolioSort] = useState<"curated" | "newest" | "name">("curated");
  const [showProfileOnSharedPages, setShowProfileOnSharedPages] = useState(() => readStoredProfileVisibility());
  const [profileVisibilityStatus, setProfileVisibilityStatus] = useState("");
  const [renderSettingsByLabel, setRenderSettingsByLabel] = useState<Record<string, SkeletonRenderSettings>>({});
  const visiblePortfolioEntries = useMemo(() => {
    const search = portfolioSearch.trim().toLowerCase();
    const filteredEntries = libraryEntries.filter((entry) => {
      if (portfolioFilter === "visible" && entry.hiddenFromPublicLibrary) return false;
      if (portfolioFilter === "hidden" && !entry.hiddenFromPublicLibrary) return false;
      if (!search) return true;
      return [entry.title, entry.skeleton, entry.defaultAnimation, entry.note, ...(entry.animations || [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(search);
    });

    return [...filteredEntries].sort((a, b) => {
      if (portfolioSort === "name") return (a.title || a.id).localeCompare(b.title || b.id);
      if (portfolioSort === "newest") return new Date(b.uploadedAt || 0).getTime() - new Date(a.uploadedAt || 0).getTime();
      return compareLibraryEntries(a, b);
    });
  }, [libraryEntries, portfolioFilter, portfolioSearch, portfolioSort]);
  const portfolioStats = useMemo(
    () => ({
      total: libraryEntries.length,
      visible: libraryEntries.filter((entry) => !entry.hiddenFromPublicLibrary).length,
      animations: libraryEntries.reduce((total, entry) => total + (entry.animations?.length ?? 0), 0),
    }),
    [libraryEntries],
  );

  const openDetailModal = async (entry: HomeFeedEntry | LibraryEntry) => {
    if (selectedHomeEntryRef.current || selectedLibraryEntryRef.current) return;
    setModalIsLoading(true);
    setModalError("");
    setModalAnimations([]);
    setModalActiveAnimation("");
    modalPlayerRef.current = null;
    modalPreparedSpineRef.current = null;

    try {
      if ("previewPath" in entry) {
        const libraryEntry = entry as LibraryEntry;
        selectedLibraryEntryRef.current = libraryEntry;
        setSelectedLibraryEntry(libraryEntry);
        const files = await loadLibraryEntryFiles(libraryEntry);
        const prepared = await prepareFilesForModal(files);
        if (!prepared) throw new Error("Could not load Spine files.");
        modalPreparedSpineRef.current = prepared;
        setModalIsLoading(false);
      } else {
        const homeEntry = entry as HomeFeedEntry;
        selectedHomeEntryRef.current = homeEntry;
        setSelectedHomeEntry(homeEntry);
        const idMatch = homeEntry.previewUrl.match(/\/([^\/?#]+)$/);
        const entryId = idMatch?.[1] || homeEntry.id;
        const response = await fetch("/api/github-upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "get-entry", entryId, anonymousAccount, googleIdToken }),
        });
        if (!response.ok) throw new Error(`Library API ${response.status}`);
        const result = await response.json();
        const libraryEntry = result.entry as LibraryEntry;
        if (!libraryEntry) throw new Error("Preview not found.");
        const files = await loadLibraryEntryFiles(libraryEntry);
        const prepared = await prepareFilesForModal(files);
        if (!prepared) throw new Error("Could not load Spine files.");
        modalPreparedSpineRef.current = prepared;
        selectedLibraryEntryRef.current = libraryEntry;
        setSelectedLibraryEntry(libraryEntry);
        setModalIsLoading(false);
      }
    } catch (err) {
      setModalError(err instanceof Error ? err.message : "Could not load preview.");
      setModalIsLoading(false);
    }
  };

  const closeDetailModal = useCallback(() => {
    if (modalPlayerRef.current) {
      try { modalPlayerRef.current.dispose?.(); } catch {}
      modalPlayerRef.current = null;
    }
    if (modalPlayerHostRef.current) modalPlayerHostRef.current.innerHTML = "";
    selectedHomeEntryRef.current = null;
    selectedLibraryEntryRef.current = null;
    modalPreparedSpineRef.current = null;
    setSelectedHomeEntry(null);
    setSelectedLibraryEntry(null);
    setModalAnimations([]);
    setModalActiveAnimation("");
    setModalIsLoading(false);
    setModalError("");
  }, []);

  const playModalAnimation = useCallback((name: string) => {
    const player = modalPlayerRef.current;
    const prepared = modalPreparedSpineRef.current;
    if (!player || !prepared || !name) return;
    try {
      player.setAnimation(name, true);
      player.play();
      setModalActiveAnimation(name);
    } catch (err) {
      console.warn(`Could not play animation "${name}".`, err);
    }
  }, []);

  useEffect(() => {
    const ids = Array.from(new Set(libraryEntries.map((entry) => entry.id).filter(Boolean)));
    const collectionBasePaths: Record<string, string> = {};
    libraryEntries.forEach((entry) => {
      const basePath = String(entry.previewPath || '').split('/')[0];
      if (entry.id && /^library(?:_\d+)?$/.test(basePath)) {
        collectionBasePaths[entry.id] = basePath;
      }
    });
    const collectionBasePath = Object.values(collectionBasePaths)[0] || '';
    if (!ids.length) {
      setEntryMetrics({});
      return;
    }

    let cancelled = false;
    fetch("/api/github-upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "get-metrics",
        ids,
        collectionBasePaths,
        collectionBasePath,
        visitorId: metricsVisitorId,
      }),
    })
      .then((response) => response.json().then((payload) => ({ response, payload })).catch(() => ({ response, payload: {} })))
      .then(({ response, payload }) => {
        if (cancelled || !response.ok || !payload.metrics) return;
        setEntryMetrics((currentMetrics) => ({ ...currentMetrics, ...payload.metrics }));
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [libraryEntries, metricsVisitorId]);

  useEffect(() => {
    if (isEditPage) return;
    let cancelled = false;

    const applyHomeFeedEntries = (entries: HomeFeedEntry[]) => {
      const nextEntries = entries
        .filter((entry: HomeFeedEntry) => entry?.id && entry?.previewUrl)
        // Keep the client-side guard identical to the server feed contract:
        // 0.5s minimum, with unknown legacy frame counts accepted and known
        // one-to-five-frame stills rejected.
        .filter((entry: HomeFeedEntry) => {
          const duration = Number(entry?.previewDuration || 0);
          const frameCount = Number(entry?.previewFrameCount || 0);
          return duration >= 0.5 && (frameCount === 0 || frameCount > 5);
        })
        .slice(0, 32);
      setHomeFeedEntries(nextEntries);
      setEntryMetrics((currentMetrics) => {
        const nextMetrics = { ...currentMetrics };
        nextEntries.forEach((entry: HomeFeedEntry) => {
          if (entry.metrics) nextMetrics[entry.id] = entry.metrics;
        });
        return nextMetrics;
      });
    };

    try {
      const cached = JSON.parse(window.sessionStorage.getItem("spine-link-home-feed-cache") || "null") as {
        savedAt?: number;
        entries?: HomeFeedEntry[];
      } | null;
      if (cached?.savedAt && Date.now() - cached.savedAt < 5 * 60 * 1000 && Array.isArray(cached.entries)) {
        applyHomeFeedEntries(cached.entries);
      }
    } catch {
      // Session cache is only a speed hint.
    }

    fetch("/api/github-archive?feed=home")
      .then((response) => response.json().then((payload) => ({ response, payload })).catch(() => ({ response, payload: {} })))
      .then(({ response, payload }) => {
        if (cancelled || !response.ok || !Array.isArray(payload.entries)) return;
        const nextEntries = payload.entries
          .filter((entry: HomeFeedEntry) => entry?.id && entry?.previewUrl)
          .slice(0, 32);
        applyHomeFeedEntries(nextEntries);
        try {
          window.sessionStorage.setItem("spine-link-home-feed-cache", JSON.stringify({ savedAt: Date.now(), entries: nextEntries }));
        } catch {
          // Session cache is optional.
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [isEditPage]);

  useEffect(() => {
    const root = homeFeedRef.current;
    if (!root) return;
    const prefersReducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const saveData = Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);
    if (prefersReducedMotion || saveData) return;

    const stopVideo = (video: HTMLVideoElement) => {
      video.pause();
      video.onended = null;
      try { video.currentTime = 0; } catch {}
    };

    const playVideo = (video: HTMLVideoElement) => {
      if (!video.currentSrc && !video.src) return;
      video.muted = true;
      video.loop = false;
      video.playsInline = true;
      try { video.currentTime = 0; } catch {}
      void video.play().catch(() => undefined);
    };

    const getCardFromVideo = (video: HTMLVideoElement) => video.closest(".home-feed-card") as HTMLElement | null;
    const isMobile = window.innerWidth < 768;

    const visibleCards = new Set<HTMLElement>();
    let currentPlayIdx = 0;
    let rotationTimer: ReturnType<typeof setTimeout> | null = null;
    let rafId = 0;

    const stopAllVisible = () => {
      visibleCards.forEach((card) => {
        const v = card.querySelector<HTMLVideoElement>(".home-feed-video");
        if (v && !v.paused) stopVideo(v);
      });
    };

    const rotateVisible = () => {
      const cards = Array.from(visibleCards);
      if (!cards.length) { rotationTimer = null; return; }

      stopAllVisible();

      if (currentPlayIdx >= cards.length) currentPlayIdx = 0;
      const card = cards[currentPlayIdx];
      const video = card.querySelector<HTMLVideoElement>(".home-feed-video");
      if (video) playVideo(video);

      // Лента намеренно в 2 раза медленнее, чем раньше: каждая карточка
      // показывает своё превью 7 с вместо 3.5 с, чтобы не гонять глаза.
      rotationTimer = setTimeout(() => {
        currentPlayIdx = (currentPlayIdx + 1) % cards.length;
        rotateVisible();
      }, 7000);
    };

    const scheduleRotate = () => {
      if (rotationTimer) clearTimeout(rotationTimer);
      rotationTimer = null;
      if (visibleCards.size > 0) {
        currentPlayIdx = 0;
        rotateVisible();
      }
    };

    let observer: IntersectionObserver | null = null;
    const cards = root.querySelectorAll<HTMLElement>(".home-feed-card");
    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver(
        (entries) => {
          let changed = false;
          entries.forEach((entry) => {
            const video = entry.target.querySelector<HTMLVideoElement>(".home-feed-video");
            if (!video) return;
            if (entry.isIntersecting && entry.intersectionRatio >= 0.15) {
              visibleCards.add(entry.target as HTMLElement);
              if (video.readyState < 2) { video.preload = "metadata"; video.load(); }
              changed = true;
            } else if (visibleCards.has(entry.target as HTMLElement)) {
              visibleCards.delete(entry.target as HTMLElement);
              stopVideo(video);
              changed = true;
            }
          });
          if (changed) scheduleRotate();
        },
        { threshold: [0, 0.15, 0.5, 1] },
      );
      cards.forEach((card) => observer?.observe(card));
    }

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (rotationTimer) clearTimeout(rotationTimer);
        rotationTimer = null;
        homeFeedAllVideoRefs.current.forEach((video) => stopVideo(video));
      } else {
        scheduleRotate();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", () => {
      if (rotationTimer) clearTimeout(rotationTimer);
      homeFeedAllVideoRefs.current.forEach(stopVideo);
    });

    const initialTimer = setTimeout(scheduleRotate, 500);

    return () => {
      clearTimeout(initialTimer);
      if (rotationTimer) clearTimeout(rotationTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      homeFeedAllVideoRefs.current.forEach(stopVideo);
      homeFeedAllVideoRefs.current.clear();
      homeFeedCenterVideoRef.current = null;
      observer?.disconnect();
      cancelAnimationFrame(rafId);
    };
  }, [homeFeedEntries.length, videosEnabled]);

  useEffect(() => {
    const cards = Array.from(document.querySelectorAll<HTMLElement>(".library-card"));
    if (!cards.length) return;

    const visibleVideos = new Set<HTMLVideoElement>();
    const manualVideos = new WeakSet<HTMLVideoElement>();
    const hoverTimers = new WeakMap<HTMLVideoElement, number>();
    const cleanups: Array<() => void> = [];
    let chaosTimer = 0;

    const stopVideo = (video: HTMLVideoElement) => {
      video.pause();
      video.onended = null;
      try {
        video.currentTime = 0;
      } catch {
        // Some browsers block seeking before metadata is ready.
      }
    };

    const playVideo = (video: HTMLVideoElement) => {
      if (!video.currentSrc && !video.src) return;
      video.muted = true;
      video.loop = false;
      video.playsInline = true;
      try {
        video.currentTime = 0;
      } catch {
        // Some browsers block seeking before metadata is ready.
      }
      void video.play().catch(() => undefined);
    };

    const clearHoverTimer = (video: HTMLVideoElement) => {
      const timer = hoverTimers.get(video);
      if (timer) window.clearTimeout(timer);
      hoverTimers.delete(video);
    };

    const startHoverLoop = (video: HTMLVideoElement) => {
      manualVideos.add(video);
      clearHoverTimer(video);
      video.onended = () => {
        const timer = window.setTimeout(() => {
          if (!manualVideos.has(video)) return;
          try {
            video.currentTime = 0;
          } catch {
            // Some browsers block seeking before metadata is ready.
          }
          playVideo(video);
        }, 1000);
        hoverTimers.set(video, timer);
      };
      playVideo(video);
    };

    const stopHoverLoop = (video: HTMLVideoElement) => {
      manualVideos.delete(video);
      clearHoverTimer(video);
      stopVideo(video);
    };

    const randomSample = <T,>(items: T[], count: number) =>
      items
        .map((item) => ({ item, sort: Math.random() }))
        .sort((a, b) => a.sort - b.sort)
        .slice(0, count)
        .map((entry) => entry.item);

    const scheduleChaos = () => {
      window.clearTimeout(chaosTimer);
    };

    const runChaos = () => {
      const videos = Array.from(visibleVideos).filter((video) => video.isConnected && (video.currentSrc || video.src));
      if (!videos.length) {
        scheduleChaos();
        return;
      }
      const activeLimit = Math.min(1, Math.max(1, Math.ceil(videos.length * 0.08)));
      randomSample(
        videos.filter((video) => !video.paused && !manualVideos.has(video)),
        videos.length,
      )
        .slice(activeLimit)
        .forEach(stopVideo);
      randomSample(
        videos.filter((video) => video.paused && !manualVideos.has(video)),
        activeLimit,
      ).forEach((video) => {
        if (Math.random() < 0.76) {
          playVideo(video);
          window.setTimeout(() => {
            if (!manualVideos.has(video) && visibleVideos.has(video) && Math.random() < 0.88) stopVideo(video);
          }, 460 + Math.random() * 2100);
        }
      });
      videos.forEach((video) => {
        if (!manualVideos.has(video) && !video.paused && Math.random() < 0.28) stopVideo(video);
      });
      scheduleChaos();
    };

    cards.forEach((card) => {
      const video = card.querySelector<HTMLVideoElement>(".library-card-webm");
      if (!video) return;
      const handleEnter = () => startHoverLoop(video);
      const handleLeave = () => stopHoverLoop(video);
      card.addEventListener("pointerenter", handleEnter);
      card.addEventListener("focusin", handleEnter);
      card.addEventListener("pointerleave", handleLeave);
      card.addEventListener("focusout", handleLeave);
      cleanups.push(() => {
        card.removeEventListener("pointerenter", handleEnter);
        card.removeEventListener("focusin", handleEnter);
        card.removeEventListener("pointerleave", handleLeave);
        card.removeEventListener("focusout", handleLeave);
      });
    });

    let observer: IntersectionObserver | null = null;
    if ("IntersectionObserver" in window) {
      observer = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            const video = entry.target.querySelector<HTMLVideoElement>(".library-card-webm");
            if (!video) return;
            if (entry.isIntersecting && entry.intersectionRatio >= 0.42) {
              visibleVideos.add(video);
              if (video.readyState < 1) {
                video.preload = "metadata";
                video.load();
              }
            } else {
              visibleVideos.delete(video);
              if (!manualVideos.has(video)) stopVideo(video);
            }
          });
          scheduleChaos();
        },
        { threshold: [0, 0.42, 0.68, 1] },
      );
      cards.forEach((card) => observer?.observe(card));
    } else {
      cards.forEach((card) => {
        const video = card.querySelector<HTMLVideoElement>(".library-card-webm");
        if (video) visibleVideos.add(video);
      });
    }

    const handleVisibilityChange = () => {
      if (document.hidden) {
        window.clearTimeout(chaosTimer);
        visibleVideos.forEach((video) => {
          if (!manualVideos.has(video)) stopVideo(video);
        });
      } else {
        scheduleChaos();
      }
    };
    const handlePageHide = () => {
      window.clearTimeout(chaosTimer);
      visibleVideos.forEach(stopVideo);
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    scheduleChaos();

    return () => {
      window.clearTimeout(chaosTimer);
      visibleVideos.forEach(stopVideo);
      cleanups.forEach((cleanup) => cleanup());
      observer?.disconnect();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
    };
  }, [isLibraryOpen, visiblePortfolioEntries]);

  const publicLibraryOwnerId = useMemo(
    () => libraryEntries.find((entry) => entry.publicOwnerId)?.publicOwnerId || publicOwnerIdFor(googleUser, anonymousAccount),
    [anonymousAccount, googleUser, libraryEntries],
  );
  const publicLibraryUrl = useMemo(
    () => new URL(`/u/${encodeURIComponent(publicLibraryOwnerId)}`, window.location.origin).toString(),
    [publicLibraryOwnerId],
  );
  // The API decides this per entry (canEditEntry) and sends only the boolean,
  // so the browser never has to guess who owns what. An anonymous visitor owns
  // nothing, so every owner-only control stays hidden.
  const ownsLibraryEntries = libraryEntries.some((entry) => entry.canEdit === true);
  const accountDisplayName = useMemo(() => {
    // Only borrow an owner name from the library when the viewer actually
    // owns something. Without this check an anonymous visitor got another
    // user's name pre-filled into the account-name field.
    const libraryOwnerName = ownsLibraryEntries
      ? libraryEntries.find((entry) => entry.ownerName)?.ownerName
      : "";
    return cleanAccountDisplayName(profileNameInput || googleUser?.name || libraryOwnerName || "");
  }, [googleUser?.name, libraryEntries, ownsLibraryEntries, profileNameInput]);

  // Pick up a save that a previous page (or a reload) left running.
  useEffect(() => {
    void resumePendingJobs();
  }, []);

  // The job may finish long after this component queued it - or on a page that
  // never queued it at all - so the visible result arrives as an event.
  useEffect(() => {
    const handlePublishComplete = (event: Event) => {
      const detail = (event as CustomEvent<{ url?: string; entry?: LibraryEntry }>).detail || {};
      const completed = detail.entry as LibraryEntry | undefined;
      if (!completed?.id) return;
      setLibraryEntries((currentEntries) => [completed, ...currentEntries.filter((currentEntry) => currentEntry.id !== completed.id)]);
      setCurrentLibraryEntry(completed);
      setIsLibraryOpen(false);
      if (completed.note) setPreviewNote(completed.note);
      setSelectedCardSize(completed.cardSize || "auto");
      setGeneratedPreviewUrl(detail.url || previewUrlForEntry(completed.id, completed.defaultAnimation || ""));
      setIsLinkBannerOpen(true);
      setCopyStatus("Permanent link ready");
      setStatus(`Ready. Animations found: ${completed.animations?.length || 0}. Uploaded.`);
    };
    window.addEventListener("spine-publish-complete", handlePublishComplete);
    return () => window.removeEventListener("spine-publish-complete", handlePublishComplete);
  }, []);

  useEffect(() => {
    const savedOwnerName = cleanAccountDisplayName(libraryEntries.find((entry) => entry.ownerName)?.ownerName || "");
    if (!savedOwnerName) return;
    const currentInput = cleanAccountDisplayName(profileNameInput);
    const googleName = cleanAccountDisplayName(googleUser?.name || "");
    if (currentInput && currentInput !== googleName) return;
    setProfileNameInput(savedOwnerName);
    if (googleUser && googleName !== savedOwnerName) {
      const nextGoogleUser = { ...googleUser, name: savedOwnerName };
      setGoogleUser(nextGoogleUser);
      updateStoredGoogleUser(nextGoogleUser);
    }
  }, [googleUser, libraryEntries, profileNameInput]);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    loopEnabledRef.current = loopEnabled;
    setPlayerTrackLoop(playerRef.current, loopEnabled);
    syncLoopButtons(playerRef.current, loopEnabled);
  }, [loopEnabled]);

  useEffect(() => {
    activeAnimationRef.current = activeAnimation;
  }, [activeAnimation]);

  useEffect(() => {
    if (!currentLibraryEntry) return;
    setSelectedPreviewImage(
      firstUsablePoster(currentLibraryEntry.thumbnailPoster, currentLibraryEntry.thumbnail),
    );
    setSelectedCardSize(currentLibraryEntry.cardSize || "auto");
  }, [currentLibraryEntry]);

  // Automatic preview fallback after publish/save.
  //
  // A work's "main" preview is the one for defaultAnimation. When that
  // animation's preview is a 1-3 frame clip (an `idle` that is a single held
  // frame) the moving thumbnail is effectively a still image. After every
  // publish the work is re-checked: if the chosen preview is shorter than 2 s
  // and another animation in the same skeleton has a long-enough preview, the
  // work is re-published with that animation as defaultAnimation. This runs
  // automatically — no user action, no confirmation.
  useEffect(() => {
    if (!currentLibraryEntry || !preparedSpine) return;
    if (isPublishingLink) return;
    const previews = currentLibraryEntry.allAnimationPreviews;
    if (!previews || !Object.keys(previews).length) return;
    const animations = Array.isArray(currentLibraryEntry.animations) && currentLibraryEntry.animations.length
      ? currentLibraryEntry.animations
      : Object.keys(previews);
    const chosen = String(currentLibraryEntry.defaultAnimation || '').trim();
    const chosenDur = previews[chosen] ? Number(previews[chosen].previewDuration) : NaN;
    if (Number.isFinite(chosenDur) && chosenDur >= 2) return;
    const fallback = animations.find((a) => {
      const d = previews[a] ? Number(previews[a].previewDuration) : NaN;
      return Number.isFinite(d) && d >= 2;
    });
    if (!fallback || fallback === chosen) return;
    const active = activeAnimation || preparedSpine.defaultAnimation || animations[0] || "";
    void publishToGitHub(preparedSpine, animations, fallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentLibraryEntry?.id]);

  useEffect(() => {
    animationsRef.current = animations;
  }, [animations]);

  useEffect(() => {
    preparedSpineRef.current = preparedSpine;
  }, [preparedSpine]);

  useEffect(() => {
    if (!googleClientId) {
      setGoogleAuthError("Google OAuth Client ID is not configured.");
    }
  }, []);

  useEffect(() => {
    setIsSkeletonUploadTipVisible(!hasDismissedSkeletonUploadTip(googleUser, anonymousAccount));
  }, [anonymousAccount, googleUser]);

  const fileSummary = useMemo(() => {
    if (!preparedSpine) return "No files selected yet";
    const pages = preparedSpine.atlasPages.length ? preparedSpine.atlasPages.join(", ") : "atlas pages are not specified";
    return `${preparedSpine.skeletonName} + ${preparedSpine.atlasName} + ${pages}`;
  }, [preparedSpine]);

  const activeRenderSettings = useMemo<SkeletonRenderSettings>(
    () => ({
      pma: renderSettingsByLabel[preparedSpine?.label ?? ""]?.pma ?? preparedSpine?.premultipliedAlpha ?? false,
      blend: renderSettingsByLabel[preparedSpine?.label ?? ""]?.blend ?? "original",
    }),
    [preparedSpine, renderSettingsByLabel],
  );
  const shouldShowStatus = isLoading || Boolean(error) || !preparedSpine || /failed|error|stopped/i.test(status);
  const shouldShowSkeletonUploadTip = isSkeletonUploadTipVisible && !preparedSpine && !isEditPage;

  const configuredSpine = useMemo(
    () => (preparedSpine ? applySkeletonRenderSettings(preparedSpine, activeRenderSettings) : null),
    [activeRenderSettings, preparedSpine],
  );

  const dismissSkeletonUploadTip = () => {
    storeDismissedSkeletonUploadTip(googleUser, anonymousAccount);
    setIsSkeletonUploadTipVisible(false);
  };

  const updateActiveRenderSettings = (nextSettings: Partial<SkeletonRenderSettings>) => {
    if (!preparedSpine) return;
    setRenderSettingsByLabel((currentSettings) => ({
      ...currentSettings,
      [preparedSpine.label]: {
        pma: currentSettings[preparedSpine.label]?.pma ?? preparedSpine.premultipliedAlpha ?? false,
        blend: currentSettings[preparedSpine.label]?.blend ?? "original",
        ...nextSettings,
      },
    }));
  };

  const resetPlayer = useCallback(() => {
    playerRef.current?.dispose?.();
    playerRef.current = null;
    baseViewportRef.current = null;
    fitViewportRef.current = null;
    playerCanvasSizeRef.current = { width: 1, height: 1 };
    if (playerHostRef.current) playerHostRef.current.innerHTML = "";
  }, []);

  const toggleLoopEnabled = useCallback(() => {
    setLoopEnabled((currentLoopEnabled) => {
      const nextLoopEnabled = !currentLoopEnabled;
      loopEnabledRef.current = nextLoopEnabled;
      setPlayerTrackLoop(playerRef.current, nextLoopEnabled);
      syncLoopButtons(playerRef.current, nextLoopEnabled);
      return nextLoopEnabled;
    });
  }, []);

  const playActiveAnimationFromStart = useCallback(() => {
    const animationName = activeAnimationRef.current || preparedSpineRef.current?.defaultAnimation || animationsRef.current[0] || "";
    if (playAnimationWithLoopMode(playerRef.current, animationName, loopEnabledRef.current, () => loopEnabledRef.current)) {
      // Re-fit after changing clips: the previous clip may have had a very
      // different world-space size even when the new clip is not clipped.
      if (refitSpinePlayerToAnimation(playerRef.current, animationName)) {
        rememberCurrentViewport();
        applyZoomToPlayer(zoomRef.current, false);
      }
      setActiveAnimation(animationName);
      setError("");
    } else if (animationName) {
      setError(`Animation bounds are invalid: ${animationName}.`);
      setStatus("Choose another animation.");
    }
  }, []);

  const togglePreviewPlayback = useCallback(() => {
    togglePlayerPlayback(playerRef.current, playActiveAnimationFromStart);
  }, [playActiveAnimationFromStart]);

  const applyZoomToPlayer = useCallback((
    nextZoom: number,
    animate = true,
    focus: { x: number; y: number } = { x: 0.5, y: 0.5 },
  ) => {
    const player = playerRef.current as unknown as PlayerWithViewport | null;
    const baseViewport = baseViewportRef.current;
    const currentViewport = player?.currentViewport;

    if (!currentViewport || !baseViewport) return;

    const focusX = Math.min(1, Math.max(0, focus.x));
    const focusY = Math.min(1, Math.max(0, focus.y));
    // Keep the world point beneath the pointer stationary while zooming.
    const anchorX = currentViewport.x + currentViewport.width * focusX;
    const anchorY = currentViewport.y + currentViewport.height * (1 - focusY);
    const width = baseViewport.width / nextZoom;
    const height = baseViewport.height / nextZoom;

    const nextViewport = {
      x: anchorX - width * focusX,
      y: anchorY - height * (1 - focusY),
      width,
      height,
      padLeft: baseViewport.padLeft / nextZoom,
      padRight: baseViewport.padRight / nextZoom,
      padTop: baseViewport.padTop / nextZoom,
      padBottom: baseViewport.padBottom / nextZoom,
    };

    player.previousViewport = animate ? currentViewport : { ...nextViewport };
    player.currentViewport = nextViewport;
    player.viewportTransitionStart = performance.now();
  }, []);

  const rememberCurrentViewport = useCallback(() => {
    const player = playerRef.current as unknown as PlayerWithViewport | null;
    if (!player?.currentViewport) return;

    baseViewportRef.current = { ...player.currentViewport };
    fitViewportRef.current = { ...player.currentViewport };
  }, []);

  const markLayoutDirty = useCallback(() => {
    setLayoutDirty(true);
  }, []);

  const layoutDebounceRef = useRef<number>(0);

  useEffect(() => {
    if (!layoutDirty || !preparedSpine) return;
    setShowSaveLayoutButton(false);
    window.clearTimeout(layoutDebounceRef.current);
    layoutDebounceRef.current = window.setTimeout(() => {
      setShowSaveLayoutButton(true);
    }, 2000);
    return () => {
      window.clearTimeout(layoutDebounceRef.current);
    };
  }, [layoutDirty, preparedSpine]);

  const panPlayerByPixels = useCallback((deltaX: number, deltaY: number) => {
    const player = playerRef.current as unknown as PlayerWithViewport | null;
    const baseViewport = baseViewportRef.current;
    const currentViewport = player?.currentViewport;
    if (!currentViewport || !baseViewport) return;

    const totalWidth = currentViewport.width + currentViewport.padLeft + currentViewport.padRight;
    const totalHeight = currentViewport.height + currentViewport.padTop + currentViewport.padBottom;
    const { width: canvasWidth, height: canvasHeight } = playerCanvasSizeRef.current;
    const worldDeltaX = (deltaX / Math.max(1, canvasWidth)) * totalWidth;
    const worldDeltaY = (deltaY / Math.max(1, canvasHeight)) * totalHeight;
    const baseScale = zoomRef.current;

    currentViewport.x -= worldDeltaX;
    currentViewport.y += worldDeltaY;
    baseViewport.x -= worldDeltaX * baseScale;
    baseViewport.y += worldDeltaY * baseScale;
    player.previousViewport = { ...currentViewport };
    player.viewportTransitionStart = performance.now();
    markLayoutDirty();
  }, [markLayoutDirty]);

  const prepareFromFiles = useCallback(
    async (fileList: FileList | File[]) => {
      if (preparedSpine && !isEditPage) {
        if (extraSpineSets.length >= 9) {
          setError("You can add up to 10 players on one page.");
          setStatus("Extra player limit reached.");
          setIsDragging(false);
          return;
        }
        setStatus("Reading files for an extra player...");
        setError("");
        try {
          const nextSpineOptions = await loadFiles(Array.from(fileList));
          const nextSpine = chooseInitialSet(nextSpineOptions);
          if (!nextSpine) throw new Error("Could not create an extra player from these files.");
          const nextAnimations = nextSpine.animations.length ? nextSpine.animations : [nextSpine.defaultAnimation || "animation"].filter(Boolean);
          const nextActiveAnimation = nextSpine.defaultAnimation && nextAnimations.includes(nextSpine.defaultAnimation) ? nextSpine.defaultAnimation : nextAnimations[0] || "";
          setExtraSpineSets((currentSets) => [
            ...currentSets,
            {
              id: `extra-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
              set: nextSpine,
              animations: nextAnimations,
              activeAnimation: nextActiveAnimation,
            },
          ]);
          setStatus(`Extra player added. Total extra players: ${extraSpineSets.length + 1}.`);
        } catch (nextError) {
          setError(nextError instanceof Error ? nextError.message : "Could not prepare extra Spine files.");
          setStatus("Extra player upload stopped.");
        } finally {
          setIsDragging(false);
        }
        return;
      }

      const shouldDockIntro = !preparedSpine;
      setIsIntroDocking(shouldDockIntro);
      setIsLoading(true);
      setError("");
      setStatus("Reading files locally...");

      try {
        const nextSpineOptions = await loadFiles(Array.from(fileList));
        if (shouldDockIntro) await wait(650);
        resetPlayer();
        setAnimations([]);
        setActiveAnimation("");
        setZoom(1);
        setGeneratedPreviewUrl("");
        setIsPublishingLink(false);
        setIsLinkBannerOpen(false);
        setCopyStatus("");
        setPreviewNoteStatus("");
        setSelectedCardSize("auto");
        setCurrentLibraryEntry(null);
        publishedKeysRef.current.clear();
        setSpineOptions(nextSpineOptions);
        setPreparedSpine(chooseInitialSet(nextSpineOptions));
        setStatus(nextSpineOptions.length > 1 ? `Sets found: ${nextSpineOptions.length}. Starting preview...` : "Files ready. Starting preview...");
      } catch (nextError) {
        setSpineOptions([]);
        setPreparedSpine(null);
        setAnimations([]);
        setActiveAnimation("");
        setGeneratedPreviewUrl("");
        setIsPublishingLink(false);
        setIsLinkBannerOpen(false);
        setCopyStatus("");
        setPreviewNoteStatus("");
        setCurrentLibraryEntry(null);
        setError(nextError instanceof Error ? nextError.message : "Could not prepare Spine files.");
        setStatus("Upload stopped.");
      } finally {
        setIsIntroDocking(false);
        setIsLoading(false);
      }
    },
    [extraSpineSets.length, isEditPage, preparedSpine, resetPlayer],
  );

  const handleSelectedFiles = useCallback(
    (files: File[]) => {
      if (!files.length) return;
      setIsDragging(false);
      setError("");
      if (window.__spineLinkReceiveDrop &&
          (files.some(file => /\.spine$/i.test(file.name)) || window.__spineLinkHasPendingProject?.())) {
        window.__spineLinkReceiveDrop(files);
        setStatus("Preparing Spine project upload...");
        return;
      }
      setStatus(`Selected ${files.length} file${files.length === 1 ? "" : "s"}. Reading files locally...`);
      void prepareFromFiles(files);
    },
    [prepareFromFiles],
  );

  const handleDroppedFiles = useCallback(
    (files: File[], items?: DataTransferItemList | null) => {
      const hasDirectory = Array.from(items ?? []).some(item =>
        Boolean((item as DataTransferItem & { webkitGetAsEntry?: () => { isDirectory?: boolean } | null }).webkitGetAsEntry?.()?.isDirectory));
      if (hasDirectory && window.__spineLinkReceiveDrop) {
        setIsDragging(false);
        setError("");
        setStatus("Reading dropped folder...");
        window.__spineLinkReceiveDrop(files, items);
        return;
      }
      handleSelectedFiles(files);
    },
    [handleSelectedFiles],
  );

  useEffect(() => {
    window.__spineLinkReceiveFiles = handleSelectedFiles;
    return () => {
      if (window.__spineLinkReceiveFiles === handleSelectedFiles) {
        window.__spineLinkReceiveFiles = undefined;
      }
    };
  }, [handleSelectedFiles]);

  const handleFileInputChange = useCallback(
    (event: React.ChangeEvent<HTMLInputElement> | React.FormEvent<HTMLInputElement>) => {
      const input = event.currentTarget;
      const files = Array.from(input.files ?? []);
      window.setTimeout(() => {
        input.value = "";
      }, 0);
      handleSelectedFiles(files);
    },
    [handleSelectedFiles],
  );

  const clearFileInputBeforePick = useCallback((event: React.MouseEvent<HTMLInputElement>) => {
    event.currentTarget.value = "";
  }, []);

  // The visible drop zone is only a ~500x260 box in the middle of the page, so a
  // drop anywhere else used to be swallowed silently: the document-level handler
  // below called preventDefault() and the browser did nothing, leaving the user
  // with no reaction at all. Treat the whole page as an accept target instead.
  // Drops that already land inside a .drop-zone are left alone, so those keep
  // going through the zone's own onDrop and are not handled twice.
  useEffect(() => {
    const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer?.types ?? []).includes("Files");
    const insideDropZone = (target: EventTarget | null) => target instanceof Element && !!target.closest(".drop-zone");

    const handleDocumentDragOver = (event: DragEvent) => {
      if (!carriesFiles(event) || insideDropZone(event.target)) return;
      // Without preventDefault on dragover the browser refuses the drop entirely.
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      setIsDragging(true);
    };

    const handleDocumentDrop = (event: DragEvent) => {
      if (!carriesFiles(event) || insideDropZone(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      const files = Array.from(event.dataTransfer?.files ?? []);
      const items = event.dataTransfer?.items ?? null;
      setIsDragging(false);
      handleDroppedFiles(files, items);
    };

    const handleDocumentDragLeave = (event: DragEvent) => {
      if (!carriesFiles(event) || insideDropZone(event.target)) return;
      // relatedTarget is null when the pointer actually left the window; while
      // still inside, dragleave fires for every child element it crosses.
      if (!event.relatedTarget) setIsDragging(false);
    };

    document.addEventListener("dragover", handleDocumentDragOver);
    document.addEventListener("drop", handleDocumentDrop, true);
    document.addEventListener("dragleave", handleDocumentDragLeave);
    return () => {
      document.removeEventListener("dragover", handleDocumentDragOver);
      document.removeEventListener("drop", handleDocumentDrop, true);
      document.removeEventListener("dragleave", handleDocumentDragLeave);
    };
  }, [handleDroppedFiles]);

  useEffect(() => {
    const disposers: Array<() => void> = [];
    const mountedPlayers: Array<SpinePlayerInstance> = [];
    let isCancelled = false;

    const mountExtraPlayers = async () => {
      if (!extraSpineSets.length) return;
      if (isCancelled) return;
      const hosts = Array.from(document.querySelectorAll<HTMLDivElement>(".extra-player-host[data-extra-player-id]"));
      for (const host of hosts) {
        const setId = host.dataset.extraPlayerId || "";
        const extraSet = extraSpineSets.find((candidate) => candidate.id === setId);
        const prepared = extraSet?.set;
        if (!prepared) continue;
        const { SpinePlayer } = await loadSpinePlayerForSet(prepared);
        if (isCancelled) return;
        host.innerHTML = "";
        const player = new SpinePlayer(host, {
          ...spinePlayerSourceConfig(prepared),
          rawDataURIs: prepared.rawDataURIs,
          animation: extraSet?.activeAnimation || prepared.defaultAnimation,
          ...(prepared.defaultSkin ? { skin: prepared.defaultSkin } : {}),
          premultipliedAlpha: prepared.premultipliedAlpha,
          showControls: true,
          showLoading: true,
          alpha: true,
          preserveDrawingBuffer: true,
          backgroundColor: "00000000",
        } as unknown as SpinePlayerConfig);
        mountedPlayers.push(player as unknown as SpinePlayerInstance);
      }
    };

    void mountExtraPlayers();
    return () => {
      isCancelled = true;
      disposers.forEach((dispose) => dispose());
      mountedPlayers.forEach((player) => player.dispose?.());
    };
  }, [extraSpineSets]);

  const [editLoadAttempt, setEditLoadAttempt] = useState(0);
  const initialFilesLoadedRef = useRef(false);
  const editEntryLoadedRef = useRef(false);

  useEffect(() => {
    if (initialFilesLoadedRef.current || !initialFiles?.length) return;
    initialFilesLoadedRef.current = true;
    void prepareFromFiles(initialFiles);
  }, [initialFiles, prepareFromFiles]);

  useEffect(() => {
    const editEntryId = editEntryIdFromLocation();
    if (!editEntryId || editEntryLoadedRef.current) return;
    // A signed-in user's Google token may arrive after the edit route mounts.
    // Do not consume the one-shot loader until authentication is ready.
    if (!googleIdToken && !anonymousAccount) return;
    editEntryLoadedRef.current = true;

    let isCancelled = false;
    const fetchLibraryAction = async (action: "get-index" | "get-entry") => {
      const requestHeaders: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (googleIdToken) requestHeaders.Authorization = `Bearer ${googleIdToken}`;
      return fetchWithTimeout("/api/github-upload", {
        method: "POST",
        headers: requestHeaders,
        cache: "no-store",
        body: JSON.stringify({
          action,
          googleIdToken,
          anonymousAccount,
          settings: githubPublishSettings,
          ...(action === "get-entry" ? { entryId: editEntryId } : {}),
        }),
      }, 25_000);
    };

    const loadEditableEntry = async () => {
      setIsLoading(true);
      setError("");
      setStatus("Loading editable preview...");
      try {
        const response = await fetchLibraryAction("get-entry");
        const entryResult = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(typeof entryResult.error === "string" ? entryResult.error : `Library API ${response.status}`);
        const entry = entryResult.entry ? { ...entryResult.entry, canEdit: entryResult.canEdit === true } as LibraryEntry : undefined;
        if (!entry) throw new Error("This preview is not in the library.");
        const entryFiles = Array.isArray(entry.files) ? entry.files : [];
        if (!entryFiles.length) throw new Error("This preview has no editable files.");
        const files = await Promise.all(entryFiles.map((fileName) => fileFromLibraryPath(entry, fileName)));
        const nextSpineOptions = (await loadFiles(files)).map((set) => {
          const isEntrySet = basename(set.skeletonName) === basename(entry.skeleton);
          return isEntrySet && entry.defaultAnimation ? { ...set, defaultAnimation: entry.defaultAnimation } : set;
        });
        if (isCancelled) return;
        const nextSpine =
          nextSpineOptions.find((set) => basename(set.skeletonName) === basename(entry.skeleton)) ?? chooseInitialSet(nextSpineOptions);
        resetPlayer();
        setAnimations([]);
        setActiveAnimation(entry.defaultAnimation || nextSpine?.defaultAnimation || "");
        setZoom(1);
        setSpineOptions(nextSpineOptions);
        setPreparedSpine(nextSpine);
        setCurrentLibraryEntry(entry);
        setLibraryEntries((currentEntries) => [entry, ...currentEntries.filter((currentEntry) => currentEntry.id !== entry.id)]);
        setPreviewNote(entry.note || "");
        setSelectedCardSize(entry.cardSize || "auto");
        setGeneratedPreviewUrl(previewUrlForEntry(entry.id, entry.defaultAnimation || nextSpine?.defaultAnimation || ""));
        setIsLinkBannerOpen(false);
        setCopyStatus("");
        setPreviewNoteStatus("");
        publishedKeysRef.current.clear();
        setStatus(`Editing "${entry.title || entry.id}". Choose an animation and save.`);
      } catch (nextError) {
        if (isCancelled) return;
        // A failed request must not permanently consume the edit route's one-shot guard.
        editEntryLoadedRef.current = false;
        setError(nextError instanceof Error ? nextError.message : "Could not load editable preview.");
        setStatus("Edit stopped.");
      } finally {
        if (!isCancelled) setIsLoading(false);
      }
    };

    void loadEditableEntry();
    return () => {
      isCancelled = true;
    };
  }, [anonymousAccount, editLoadAttempt, googleIdToken, resetPlayer]);

  useEffect(() => {
    if (!configuredSpine || !playerHostRef.current) return;

    let isCancelled = false;
    resetPlayer();
    const config = {
      ...spinePlayerSourceConfig(configuredSpine),
      rawDataURIs: configuredSpine.rawDataURIs,
      animation: configuredSpine.defaultAnimation,
      ...(configuredSpine.defaultSkin ? { skin: configuredSpine.defaultSkin } : {}),
      premultipliedAlpha: configuredSpine.premultipliedAlpha,
      showControls: true,
      showLoading: true,
      alpha: true,
      preserveDrawingBuffer: true,
      backgroundColor: "00000000",
      viewport: {
        ...configuredSpine.viewport,
        padLeft: "14%",
        padRight: "14%",
        padTop: "14%",
        padBottom: "14%",
      },
      success: (player: SpinePlayerInstance) => {
        const names = player.skeleton?.data.animations.map((animation: { name: string }) => animation.name) ?? [];
        const initialAnimation = configuredSpine.defaultAnimation && names.includes(configuredSpine.defaultAnimation) ? configuredSpine.defaultAnimation : names[0];
        const playableAnimation =
          initialAnimation && playAnimationWithLoopMode(player, initialAnimation, loopEnabledRef.current, () => loopEnabledRef.current)
            ? initialAnimation
            : names.find((animationName: string) => playAnimationWithLoopMode(player, animationName, loopEnabledRef.current, () => loopEnabledRef.current));
        setAnimations(names);
        setActiveAnimation(playableAnimation ?? initialAnimation ?? "");
        if (playableAnimation) {
          refitSpinePlayerToAnimation(player, playableAnimation);
          installLoopButton(player, loopEnabledRef.current, toggleLoopEnabled, playActiveAnimationFromStart);
          rememberCurrentViewport();
          applyZoomToPlayer(zoomRef.current, false);
          if (!currentLibraryEntry) void publishToGitHub(configuredSpine, names, playableAnimation);
        } else if (initialAnimation) {
          setError(`Animation bounds are invalid: ${initialAnimation}.`);
        }
        setStatus(
          playableAnimation
            ? `Ready. Animations found: ${names.length}. Creating permanent link...`
            : names.length
              ? "Ready, but the available animations have invalid bounds."
            : "Ready, but the animation list is empty.",
        );
      },
      error: (_player: SpinePlayerInstance, message: unknown) => {
        const runtimeMessage = message as unknown;
        setError(runtimeMessage instanceof Error ? runtimeMessage.message : String(runtimeMessage || "Spine runtime could not open these files."));
        setStatus("Preview error.");
      },
    } as unknown as SpinePlayerConfig;

    void loadSpinePlayerForSet(configuredSpine)
      .then(({ SpinePlayer }) => {
        if (isCancelled || !playerHostRef.current) return;
        playerRef.current = new SpinePlayer(playerHostRef.current, config);
        const playerCanvas = (playerRef.current as unknown as { canvas?: HTMLCanvasElement | null }).canvas;
        if (playerCanvas) {
          playerCanvasSizeRef.current = {
            width: playerCanvas.clientWidth || playerCanvas.width || 1,
            height: playerCanvas.clientHeight || playerCanvas.height || 1,
          };
        }
      })
      .catch((runtimeError: unknown) => {
        if (isCancelled) return;
        const message = runtimeError instanceof Error ? runtimeError.message : String(runtimeError || "");
        setError(message.trim() || "Spine runtime could not be loaded.");
        setStatus("Preview error.");
      });

    return () => {
      isCancelled = true;
      resetPlayer();
    };
  }, [applyZoomToPlayer, configuredSpine, googleIdToken, googleUser, playActiveAnimationFromStart, rememberCurrentViewport, resetPlayer, toggleLoopEnabled]);

  useEffect(() => {
    applyZoomToPlayer(zoom, true, zoomFocusRef.current);
  }, [applyZoomToPlayer, zoom]);

  useEffect(() => {
    const host = playerHostRef.current;
    if (!host) return;

    const updateCanvasSize = () => {
      const playerCanvas = (playerRef.current as unknown as { canvas?: HTMLCanvasElement | null } | null)?.canvas;
      if (!playerCanvas) return;

      playerCanvasSizeRef.current = {
        width: playerCanvas.clientWidth || playerCanvas.width || 1,
        height: playerCanvas.clientHeight || playerCanvas.height || 1,
      };
    };

    updateCanvasSize();
    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        updateCanvasSize();
        return;
      }

      const nextSize = {
        width: entry.contentRect.width || playerCanvasSizeRef.current.width || 1,
        height: entry.contentRect.height || playerCanvasSizeRef.current.height || 1,
      };
      const previousSize = playerCanvasSizeRef.current;
      const hasMeaningfulResize =
        Math.abs(nextSize.width - previousSize.width) > 2 ||
        Math.abs(nextSize.height - previousSize.height) > 2;
      playerCanvasSizeRef.current = nextSize;

      // The runtime recalculates its viewport when the host changes size.
      // Rebuild our unzoomed reference viewport from the selected animation,
      // then re-apply the user's zoom so 500%/1000% stays consistent.
      const player = playerRef.current;
      const animationName = activeAnimationRef.current;
      if (hasMeaningfulResize && player && animationName && refitSpinePlayerToAnimation(player, animationName)) {
        rememberCurrentViewport();
        applyZoomToPlayer(zoomRef.current, false, zoomFocusRef.current);
      }
    });
    resizeObserver.observe(host);

    return () => {
      resizeObserver.disconnect();
    };
  }, [applyZoomToPlayer, preparedSpine, rememberCurrentViewport]);

  const selectAnimation = (animationName: string) => {
    if (!playAnimationWithLoopMode(playerRef.current, animationName, loopEnabledRef.current, () => loopEnabledRef.current)) {
      setError(`Animation bounds are invalid: ${animationName}.`);
      setStatus("Choose another animation.");
      return;
    }

    setActiveAnimation(animationName);
    setError("");
    // Each clip can have different world-space bounds. Re-fit first, then
    // restore the existing zoom level instead of carrying a stale viewport
    // from the previously selected animation.
    if (refitSpinePlayerToAnimation(playerRef.current, animationName)) {
      rememberCurrentViewport();
    }
    applyZoomToPlayer(zoomRef.current, false, zoomFocusRef.current);
    window.setTimeout(() => {
      const canvas = (playerRef.current as unknown as { canvas?: HTMLCanvasElement | null } | null)?.canvas;
      if (!canvas) return;
      try {
        setSelectedPreviewImage(canvas.toDataURL("image/webp", 0.72));
      } catch {
        setSelectedPreviewImage("");
      }
    }, 160);
    if (currentLibraryEntry) {
      setGeneratedPreviewUrl(previewUrlForEntry(currentLibraryEntry.id, animationName));
      return;
    }
    if (!generatedPreviewUrl && preparedSpine && animations.length) {
      void publishToGitHub(preparedSpine, animations, animationName);
    }
  };

  const fitPlayerToAnimation = useCallback(() => {
    if (!preparedSpine || !activeAnimation) return;
    if (!refitSpinePlayerToAnimation(playerRef.current, activeAnimation)) return;
    rememberCurrentViewport();
    zoomRef.current = 1;
    zoomFocusRef.current = { x: 0.5, y: 0.5 };
    setZoom(1);
    markLayoutDirty();
  }, [activeAnimation, markLayoutDirty, preparedSpine, rememberCurrentViewport]);

  const centerPlayerView = useCallback(() => {
    const player = playerRef.current as unknown as PlayerWithViewport | null;
    const fittedViewport = fitViewportRef.current;
    if (!player || !fittedViewport) return;

    // Restore the last fitted animation frame, not the mutable panned frame.
    // Keep the current zoom factor so the user can recenter while inspecting
    // details at 500%–1000% without losing their magnification.
    const centeredViewport = { ...fittedViewport };
    baseViewportRef.current = { ...centeredViewport };
    player.currentViewport = { ...centeredViewport };
    player.previousViewport = { ...centeredViewport };
    player.viewportTransitionStart = performance.now();
    zoomFocusRef.current = { x: 0.5, y: 0.5 };
    applyZoomToPlayer(zoomRef.current, false, zoomFocusRef.current);
    markLayoutDirty();
  }, [applyZoomToPlayer, markLayoutDirty]);

  const changeZoom = useCallback((nextZoom: number, focus?: { x: number; y: number }) => {
    const clampedZoom = Math.min(10, Math.max(0.1, nextZoom));
    zoomRef.current = clampedZoom;
    setZoom(clampedZoom);
    zoomFocusRef.current = focus ?? { x: 0.5, y: 0.5 };
    markLayoutDirty();
  }, [applyZoomToPlayer, markLayoutDirty]);

  useEffect(() => {
    const panel = previewPanelRef.current;
    if (!panel) return;

    const isInteractivePlayerTarget = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest(
        "button, input, select, textarea, a, [contenteditable='true'], .spine-player-controls, .spine-player-buttons, .spine-player-button, .link-ready-banner, .zoom-panel, .tree-drawer",
      ));

    // Anchor zoom to the actual WebGL canvas, not the outer panel that may
    // also contain toolbars, borders, or responsive spacing.
    const zoomFocusAt = (clientX: number, clientY: number) => {
      const canvas = (playerRef.current as unknown as { canvas?: HTMLCanvasElement | null } | null)?.canvas;
      const bounds = canvas?.getBoundingClientRect()
        ?? playerHostRef.current?.getBoundingClientRect()
        ?? panel.getBoundingClientRect();
      return {
        x: Math.min(1, Math.max(0, (clientX - bounds.left) / Math.max(1, bounds.width))),
        y: Math.min(1, Math.max(0, (clientY - bounds.top) / Math.max(1, bounds.height))),
      };
    };

    const handleWheel = (event: WheelEvent) => {
      if (!preparedSpine || isInteractivePlayerTarget(event.target)) return;

      event.preventDefault();
      const focus = zoomFocusAt(event.clientX, event.clientY);
      const rawDeltaY = event.deltaMode === WheelEvent.DOM_DELTA_LINE
        ? event.deltaY * 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
          ? event.deltaY * Math.max(1, panel.clientHeight)
          : event.deltaY;
      // Normalize Firefox line/page wheel modes and avoid a one-event jump
      // from a full-page delta; trackpad pixel deltas keep their native feel.
      const normalizedDeltaY = Math.min(240, Math.max(-240, rawDeltaY));
      const sensitivity = event.ctrlKey || event.metaKey ? 0.0035 : 0.0025;
      const factor = Math.exp(-normalizedDeltaY * sensitivity);
      changeZoom(zoomRef.current * factor, focus);
    };

    const handleTouchStart = (event: TouchEvent) => {
      if (!preparedSpine || isInteractivePlayerTarget(event.target)) return;
      if (event.touches.length === 2) {
        pinchDistanceRef.current = distanceBetweenTouches(event.touches);
      } else if (event.touches.length === 1) {
        event.preventDefault();
        const touch = event.touches.item(0);
        if (touch) touchPanPositionRef.current = { x: touch.clientX, y: touch.clientY };
      }
    };

    const handleTouchMove = (event: TouchEvent) => {
      if (!preparedSpine) return;

      if (event.touches.length === 2 && pinchDistanceRef.current !== null) {
        event.preventDefault();
        const nextDistance = distanceBetweenTouches(event.touches);
        const zoomFactor = nextDistance / Math.max(1, pinchDistanceRef.current);
        pinchDistanceRef.current = nextDistance;
        const firstTouch = event.touches.item(0);
        const secondTouch = event.touches.item(1);
        const focus = firstTouch && secondTouch
          ? zoomFocusAt(
              (firstTouch.clientX + secondTouch.clientX) / 2,
              (firstTouch.clientY + secondTouch.clientY) / 2,
            )
          : undefined;
        changeZoom(zoomRef.current * zoomFactor, focus);
      } else if (event.touches.length === 1 && touchPanPositionRef.current) {
        event.preventDefault();
        const touch = event.touches.item(0);
        if (!touch) return;
        const deltaX = touch.clientX - touchPanPositionRef.current.x;
        const deltaY = touch.clientY - touchPanPositionRef.current.y;
        touchPanPositionRef.current = { x: touch.clientX, y: touch.clientY };
        panPlayerByPixels(deltaX, deltaY);
      }
    };

    const handleTouchEnd = () => {
      pinchDistanceRef.current = null;
      touchPanPositionRef.current = null;
    };

    const handleContextMenu = (event: MouseEvent) => {
      if (!preparedSpine || isInteractivePlayerTarget(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    const handleMouseDown = (event: MouseEvent) => {
      if (!preparedSpine || isInteractivePlayerTarget(event.target)) return;
      if (event.button !== 0) return;
      panel.focus({ preventScroll: true });
      event.preventDefault();
      event.stopImmediatePropagation();
      panPositionRef.current = { x: event.clientX, y: event.clientY };
    };

    const handlePreviewClick = (event: MouseEvent) => {
      if (!preparedSpine || isInteractivePlayerTarget(event.target)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.type === "click" && event.button === 2) togglePreviewPlayback();
    };

    const handleMouseMove = (event: MouseEvent) => {
      if (!panPositionRef.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const deltaX = event.clientX - panPositionRef.current.x;
      const deltaY = event.clientY - panPositionRef.current.y;
      panPositionRef.current = { x: event.clientX, y: event.clientY };
      panPlayerByPixels(deltaX, deltaY);
    };

    const handleMouseUp = (event: MouseEvent) => {
      if (event.button !== 0 || !panPositionRef.current) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      panPositionRef.current = null;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!preparedSpine || isInteractivePlayerTarget(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "+" || key === "=") {
        event.preventDefault();
        changeZoom(zoomRef.current * 1.2);
      } else if (key === "-" || key === "_") {
        event.preventDefault();
        changeZoom(zoomRef.current / 1.2);
      } else if (key === "0" || key === "c") {
        event.preventDefault();
        centerPlayerView();
      } else if (key === "f") {
        event.preventDefault();
        fitPlayerToAnimation();
      } else if (key === "arrowleft" || key === "arrowright" || key === "arrowup" || key === "arrowdown") {
        event.preventDefault();
        const panStep = event.shiftKey ? 100 : 40;
        panPlayerByPixels(
          key === "arrowleft" ? -panStep : key === "arrowright" ? panStep : 0,
          key === "arrowup" ? -panStep : key === "arrowdown" ? panStep : 0,
        );
      }
    };

    panel.addEventListener("keydown", handleKeyDown);
    panel.addEventListener("wheel", handleWheel, { passive: false });
    panel.addEventListener("contextmenu", handleContextMenu, true);
    panel.addEventListener("mousedown", handleMouseDown, true);
    panel.addEventListener("click", handlePreviewClick, true);
    panel.addEventListener("dblclick", handlePreviewClick, true);
    window.addEventListener("mousemove", handleMouseMove, { passive: false, capture: true });
    window.addEventListener("mouseup", handleMouseUp, true);
    panel.addEventListener("touchstart", handleTouchStart, { passive: false });
    panel.addEventListener("touchmove", handleTouchMove, { passive: false });
    panel.addEventListener("touchend", handleTouchEnd);
    panel.addEventListener("touchcancel", handleTouchEnd);

    return () => {
      panel.removeEventListener("keydown", handleKeyDown);
      panel.removeEventListener("wheel", handleWheel);
      panel.removeEventListener("contextmenu", handleContextMenu, true);
      panel.removeEventListener("mousedown", handleMouseDown, true);
      panel.removeEventListener("click", handlePreviewClick, true);
      panel.removeEventListener("dblclick", handlePreviewClick, true);
      window.removeEventListener("mousemove", handleMouseMove, true);
      window.removeEventListener("mouseup", handleMouseUp, true);
      panel.removeEventListener("touchstart", handleTouchStart);
      panel.removeEventListener("touchmove", handleTouchMove);
      panel.removeEventListener("touchend", handleTouchEnd);
      panel.removeEventListener("touchcancel", handleTouchEnd);
    };
  }, [centerPlayerView, changeZoom, fitPlayerToAnimation, panPlayerByPixels, preparedSpine, togglePreviewPlayback]);

  const selectSpineSet = (label: string) => {
    const nextSpine = spineOptions.find((option) => option.label === label);
    if (!nextSpine) return;

    resetPlayer();
    setAnimations([]);
    setActiveAnimation("");
    zoomRef.current = 1;
    zoomFocusRef.current = { x: 0.5, y: 0.5 };
    setZoom(1);
    setPreparedSpine(nextSpine);
    setStatus("Switching Spine set...");
  };

  const copyGeneratedLink = async () => {
    if (!generatedPreviewUrl) return;

    try {
      await navigator.clipboard.writeText(generatedPreviewUrl);
      setCopyStatus("Link copied");
    } catch {
      setCopyStatus("Open the link with the button nearby");
    }
  };

  const copyPublicLibraryLink = async () => {
    try {
      await navigator.clipboard.writeText(publicLibraryUrl);
      setProfileVisibilityStatus("Public library link copied");
    } catch {
      setProfileVisibilityStatus(publicLibraryUrl);
    }
  };

  const shareGeneratedLink = async () => {
    if (!generatedPreviewUrl) return;

    if (navigator.share) {
      try {
        await navigator.share({
          title: currentLibraryEntry?.title || "Spine-Link preview",
          text: "Spine animation preview",
          url: generatedPreviewUrl,
        });
        setCopyStatus("Link shared");
        return;
      } catch (shareError) {
        if (shareError instanceof DOMException && shareError.name === "AbortError") return;
      }
    }

    await copyGeneratedLink();
  };

  const savePreviewNote = async (nextNote = previewNote) => {
    if (!currentLibraryEntry) {
      setPreviewNoteStatus("Upload files first, then save text.");
      return;
    }

    const limitedNote = limitWords(nextNote);
    setPreviewNote(limitedNote);
    setPreviewNoteStatus("Saving...");

    try {
      const requestHeaders: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (googleIdToken) requestHeaders.Authorization = `Bearer ${googleIdToken}`;
      const response = await fetch("/api/github-upload", {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          action: "update-note",
          googleIdToken,
          anonymousAccount,
          settings: githubPublishSettings,
          entryId: currentLibraryEntry.id,
          note: limitedNote,
          commitPrefix: `Update Spine preview ${currentLibraryEntry.title}`,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof result?.error === "string" ? result.error : `Library API ${response.status}`);
      }
      const nextEntry = { ...currentLibraryEntry, note: limitedNote || undefined };
      setCurrentLibraryEntry(nextEntry);
      setLibraryEntries((currentEntries) => currentEntries.map((entry) => (entry.id === nextEntry.id ? nextEntry : entry)));
      setPreviewNoteStatus(limitedNote ? "Text saved" : "Text deleted");
    } catch (nextError) {
      setPreviewNoteStatus(nextError instanceof Error ? nextError.message : "Could not save text.");
    }
  };

  const deletePreviewNote = () => {
    void savePreviewNote("");
  };

  const readPlayerLayout = (): PlayerViewport | null => {
    const player = playerRef.current as unknown as PlayerWithViewport | null;
    const current = player?.currentViewport;
    if (!current) return null;
    return { ...current };
  };

  const saveLayout = async () => {
    const entry = currentLibraryEntry;
    if (!entry) {
      setStatus("Create the page first, then save the layout.");
      return;
    }
    const layout = readPlayerLayout();
    if (!layout) {
      setStatus("No player layout to save yet.");
      return;
    }
    setIsSavingLayout(true);
    setStatus("Saving layout...");
    try {
      const requestHeaders: Record<string, string> = { "Content-Type": "application/json" };
      if (googleIdToken) requestHeaders.Authorization = `Bearer ${googleIdToken}`;
      const response = await fetch("/api/github-upload", {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          action: "update-layout",
          googleIdToken,
          anonymousAccount,
          settings: githubPublishSettings,
          entryId: entry.id,
          layout,
          commitPrefix: `Update layout ${entry.title}`,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof result?.error === "string" ? result.error : `Library API ${response.status}`);
      }
      const nextEntry = { ...currentLibraryEntry, layout: { ...layout } };
      setCurrentLibraryEntry(nextEntry);
      setLibraryEntries((currentEntries) => currentEntries.map((e) => (e.id === nextEntry.id ? nextEntry : e)));
      setLayoutDirty(false);
      setShowSaveLayoutButton(false);
      setStatus("Layout saved.");
    } catch (nextError) {
      setStatus(nextError instanceof Error ? nextError.message : "Could not save layout.");
    } finally {
      setIsSavingLayout(false);
    }
  };

  const copyLibraryEntryLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setLibraryError("");
      setProfileVisibilityStatus("Preview link copied");
    } catch {
      setProfileVisibilityStatus(url);
    }
  };

  const toggleEntryLike = async (entry: Pick<LibraryEntry, "id">) => {
    const sourceEntry = libraryEntries.find((item) => item.id === entry.id) ||
      (currentLibraryEntry?.id === entry.id ? currentLibraryEntry : null);
    const collectionBasePath = String(sourceEntry?.previewPath || '').split('/')[0];
    const currentMetric = entryMetrics[entry.id] ?? emptyEntryMetric();
    const nextLiked = !currentMetric.liked;
    const optimisticMetric = {
      ...currentMetric,
      liked: nextLiked,
      likes: Math.max(0, currentMetric.likes + (nextLiked ? 1 : -1)),
    };
    setEntryMetrics((currentMetrics) => ({ ...currentMetrics, [entry.id]: optimisticMetric }));

    try {
      const response = await fetch("/api/github-upload", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "track-metric",
          metricAction: "like",
          entryId: entry.id,
          collectionBasePath: /^library(?:_\d+)?$/.test(collectionBasePath) ? collectionBasePath : '',
          liked: nextLiked,
          visitorId: metricsVisitorId,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : `Metrics API ${response.status}`);
      if (result.metric) {
        setEntryMetrics((currentMetrics) => ({ ...currentMetrics, [entry.id]: result.metric }));
      }
    } catch (nextError) {
      setEntryMetrics((currentMetrics) => ({ ...currentMetrics, [entry.id]: currentMetric }));
      setLibraryError(nextError instanceof Error ? nextError.message : "Could not update like.");
    }
  };

  const updateLibraryEntryVisibility = async (entry: LibraryEntry, hiddenFromPublicLibrary: boolean) => {
    setLibraryError("");
    try {
      const requestHeaders: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (googleIdToken) requestHeaders.Authorization = `Bearer ${googleIdToken}`;
      const response = await fetch("/api/github-upload", {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          action: "update-entry-visibility",
          googleIdToken,
          anonymousAccount,
          settings: githubPublishSettings,
          entryId: entry.id,
          hiddenFromPublicLibrary,
          commitPrefix: `${hiddenFromPublicLibrary ? "Hide" : "Show"} Spine preview ${entry.title || entry.id}`,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : `Library API ${response.status}`);
      const nextEntry = { ...entry, hiddenFromPublicLibrary };
      setLibraryEntries((currentEntries) => currentEntries.map((currentEntry) => (currentEntry.id === entry.id ? nextEntry : currentEntry)));
      if (currentLibraryEntry?.id === entry.id) setCurrentLibraryEntry(nextEntry);
      setProfileVisibilityStatus(hiddenFromPublicLibrary ? "Preview hidden from public library" : "Preview visible in public library");
    } catch (nextError) {
      setLibraryError(nextError instanceof Error ? nextError.message : "Could not update preview visibility.");
    }
  };

  const moveLibraryEntry = async (entry: LibraryEntry, direction: "up" | "down") => {
    setLibraryError("");
    setProfileVisibilityStatus("Saving order...");
    setLibraryEntries((currentEntries) => moveLibraryEntryInList(currentEntries, entry.id, direction));
    try {
      const requestHeaders: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (googleIdToken) requestHeaders.Authorization = `Bearer ${googleIdToken}`;
      const response = await fetch("/api/github-upload", {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          action: "update-library-order",
          googleIdToken,
          anonymousAccount,
          settings: githubPublishSettings,
          entryId: entry.id,
          direction,
          commitPrefix: "Reorder Spine-Link library",
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : `Library API ${response.status}`);
      if (Array.isArray(result.entries)) {
        setLibraryEntries(normalizeLibraryOrder(result.entries));
      } else {
        await loadLibrary();
      }
      setProfileVisibilityStatus("Library order saved");
    } catch (nextError) {
      await loadLibrary();
      setLibraryError(nextError instanceof Error ? nextError.message : "Could not save library order.");
      setProfileVisibilityStatus("");
    }
  };

  const deleteLibraryEntry = async (entry: LibraryEntry) => {
    if (!window.confirm(`Delete "${entry.title || entry.id}" from library?`)) return;
    setLibraryError("");
    try {
      const requestHeaders: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (googleIdToken) requestHeaders.Authorization = `Bearer ${googleIdToken}`;
      const response = await fetch("/api/github-upload", {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          action: "delete-entry",
          googleIdToken,
          anonymousAccount,
          settings: githubPublishSettings,
          entryId: entry.id,
          collectionBasePath: entry.collectionBasePath,
          commitPrefix: `Delete Spine preview ${entry.title || entry.id}`,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result?.ok !== true || result?.deleted !== entry.id) {
        throw new Error(typeof result?.error === "string" ? result.error : `Library API ${response.status}`);
      }
      setLibraryEntries((currentEntries) => currentEntries.filter((currentEntry) => currentEntry.id !== entry.id));
      if (currentLibraryEntry?.id === entry.id) {
        setCurrentLibraryEntry(null);
        setGeneratedPreviewUrl("");
        setIsLinkBannerOpen(false);
        setPreviewNote("");
      }
    } catch (nextError) {
      setLibraryError(nextError instanceof Error ? nextError.message : "Could not delete library entry.");
    }
  };

  const signOutGoogle = () => {
    window.google?.accounts.id.disableAutoSelect();
    void fetch("/api/github-upload", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "sign-out" }) }).catch(() => {});
    clearStoredGoogleSession();
    setGoogleUser(null);
    setGoogleIdToken("");
    setHasPersistentGoogleSession(false);
    setIsCheckingPersistentSession(false);
    setProfileNameInput("");
    setGoogleAuthError("");
    setIsAccountMenuOpen(false);
    setIsLibraryOpen(false);
    setLibraryEntries([]);
    setLibraryError("");
    setStatus("Browser library is active. Google can merge it later.");
  };

  async function mergeAnonymousLibrary(accessToken: string, user: GoogleUser) {
    try {
      const response = await fetch("/api/github-upload", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify({
          action: "merge-anonymous-account",
          googleIdToken: accessToken,
          anonymousAccount,
          settings: githubPublishSettings,
          ownerName: cleanAccountDisplayName(profileNameInput || user.name || ""),
          ownerPicture: user.picture,
          commitPrefix: `Merge Spine-Link library ${user.email}`,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof result?.error === "string" ? result.error : `Library API ${response.status}`);
      }
      const nextEntries = Array.isArray(result.entries) ? normalizeLibraryOrder(result.entries) : [];
      setLibraryEntries(nextEntries);
      setIsPortfolioMode(nextEntries.some((entry) => entry.portfolioMode === true));
    } catch (nextError) {
      setGoogleAuthError(nextError instanceof Error ? nextError.message : "Could not merge browser library.");
    }
  }

  const loadLibrary = useCallback(async (silent = false) => {
    if (!silent) setIsLibraryLoading(true);
    if (!silent) setLibraryError("");

    try {
      const requestHeaders: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (googleIdToken) requestHeaders.Authorization = `Bearer ${googleIdToken}`;

      const response = await fetch("/api/github-upload", {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          action: "get-index",
          // Scope to this account: the shared index holds every public work on
          // the site, so without this a brand new visitor opening MY PORTFOLIO
          // was shown the whole library instead of their own empty portfolio.
          scope: "mine",
          googleIdToken,
          anonymousAccount,
          settings: githubPublishSettings,
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof result?.error === "string" ? result.error : `Library API ${response.status}`);
      }

      const nextEntries = Array.isArray(result.entries) ? normalizeLibraryOrder(result.entries) : [];
      setLibraryEntries(nextEntries);
      setIsPortfolioMode(nextEntries.some((entry) => entry.portfolioMode === true));
    } catch (nextError) {
      if (!silent) setLibraryError(nextError instanceof Error ? nextError.message : "Could not load library.");
    } finally {
      if (!silent) setIsLibraryLoading(false);
    }
  }, [anonymousAccount, googleIdToken]);

  const postAnonymousRecoveryAction = useCallback(async (action: string, extra: Record<string, unknown> = {}) => {
    const requestHeaders: Record<string, string> = { "Content-Type": "application/json" };
    if (googleIdToken) requestHeaders.Authorization = `Bearer ${googleIdToken}`;
    const response = await fetch("/api/github-upload", {
      method: "POST",
      headers: requestHeaders,
      cache: "no-store",
      body: JSON.stringify({
        action,
        googleIdToken,
        anonymousAccount,
        settings: githubPublishSettings,
        ...extra,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(typeof result?.error === "string" ? result.error : `Recovery API ${response.status}`);
    }
    return result as { recoverySecret?: string; recoveredCount?: number; revokedCount?: number; revokedPushSubscriptions?: number; publicKey?: string; registeredUploads?: number; revokedUploads?: number };
  }, [anonymousAccount, googleIdToken]);

  const createAnonymousRecoveryKey = useCallback(async () => {
    setIsRecoveryLoading(true);
    setRecoveryError("");
    setRecoveryStatus("");
    setRecoverySecretToSave("");
    try {
      const result = await postAnonymousRecoveryAction("create-anonymous-recovery-key");
      if (!result.recoverySecret) throw new Error("The server did not return a recovery key.");
      setRecoverySecretToSave(result.recoverySecret);
      setRecoveryStatus("Save or download this key now. It is not stored in this browser.");
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : "Could not create a recovery key.");
    } finally {
      setIsRecoveryLoading(false);
    }
  }, [postAnonymousRecoveryAction]);

  const revokeAnonymousRecoveryKey = useCallback(async () => {
    setIsRecoveryLoading(true);
    setRecoveryError("");
    setRecoveryStatus("");
    try {
      const result = await postAnonymousRecoveryAction("revoke-anonymous-recovery-key");
      try {
        if ("serviceWorker" in navigator) {
          const registration = await navigator.serviceWorker.getRegistration("/");
          const subscription = await registration?.pushManager.getSubscription();
          if (subscription) await subscription.unsubscribe().catch(() => false);
        }
      } catch {
        // The server has already revoked every upload-scoped Push record.
      }
      setIsPushConsentChecked(false);
      setRecoverySecretToSave("");
      setRecoveryStatus(result.revokedCount || result.revokedPushSubscriptions
        ? `Recovery key revoked. ${Number(result.revokedPushSubscriptions) || 0} push subscription(s) also revoked. Create a new key if you need recovery again.`
        : "There was no active recovery key to revoke.");
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : "Could not revoke the recovery key.");
    } finally {
      setIsRecoveryLoading(false);
    }
  }, [postAnonymousRecoveryAction]);

  const recoverAnonymousLibrary = useCallback(async () => {
    setIsRecoveryLoading(true);
    setRecoveryError("");
    setRecoveryStatus("");
    try {
      const result = await postAnonymousRecoveryAction("recover-anonymous-library", {
        recoverySecret: recoverySecretInput.trim(),
      });
      setRecoverySecretInput("");
      setRecoverySecretToSave("");
      await loadLibrary();
      setRecoveryStatus(`Restored ${Number(result.recoveredCount) || 0} work(s) to this browser account.`);
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : "Could not restore the library.");
    } finally {
      setIsRecoveryLoading(false);
    }
  }, [loadLibrary, postAnonymousRecoveryAction, recoverySecretInput]);

  const copyAnonymousRecoveryKey = useCallback(async () => {
    if (!recoverySecretToSave) return;
    try {
      await navigator.clipboard.writeText(recoverySecretToSave);
      setRecoveryStatus("Recovery key copied. Keep it somewhere safe.");
    } catch {
      setRecoveryError("Clipboard access is unavailable. Select and copy the key manually.");
    }
  }, [recoverySecretToSave]);

  const enableAnonymousPushNotifications = useCallback(async () => {
    const recoverySecret = recoverySecretToSave || recoverySecretInput.trim();
    if (!isPushConsentChecked) {
      setRecoveryError("Confirm consent before enabling push notifications.");
      return;
    }
    if (!/^[A-Za-z0-9_-]{43}$/.test(recoverySecret)) {
      setRecoveryError("Create or enter your recovery key before enabling notifications.");
      return;
    }
    setIsRecoveryLoading(true);
    setRecoveryError("");
    setRecoveryStatus("");
    let createdSubscription: PushSubscription | null = null;
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        throw new Error("This browser does not support web push notifications.");
      }

      // Permission is requested only from this explicit opt-in button.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Browser notification permission was not granted.");

      const keyResult = await postAnonymousRecoveryAction("get-notification-vapid-public-key");
      if (!keyResult.publicKey) throw new Error("The push public key is unavailable.");
      const normalizedKey = keyResult.publicKey.replace(/-/g, "+").replace(/_/g, "/");
      const paddedKey = normalizedKey + "=".repeat((4 - normalizedKey.length % 4) % 4);
      const decodedKey = window.atob(paddedKey);
      const applicationServerKey = Uint8Array.from(decodedKey, (character) => character.charCodeAt(0));

      await navigator.serviceWorker.register("/notification-sw.js", { scope: "/" });
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        });
        createdSubscription = subscription;
      }

      const result = await postAnonymousRecoveryAction("register-anonymous-push-subscription", {
        recoverySecret,
        subscription: subscription.toJSON(),
        consent: true,
        consentPurpose: "all_updates",
      });
      setRecoveryStatus(`Push notifications enabled for ${Number(result.registeredUploads) || 0} upload(s).`);
      setIsPushConsentChecked(false);
    } catch (error) {
      if (createdSubscription) await createdSubscription.unsubscribe().catch(() => false);
      setRecoveryError(error instanceof Error ? error.message : "Could not enable push notifications.");
    } finally {
      setIsRecoveryLoading(false);
    }
  }, [isPushConsentChecked, postAnonymousRecoveryAction, recoverySecretInput, recoverySecretToSave]);

  const revokeAnonymousPushNotifications = useCallback(async () => {
    const recoverySecret = recoverySecretToSave || recoverySecretInput.trim();
    if (!/^[A-Za-z0-9_-]{43}$/.test(recoverySecret)) {
      setRecoveryError("Enter the recovery key to revoke this push subscription.");
      return;
    }
    setIsRecoveryLoading(true);
    setRecoveryError("");
    setRecoveryStatus("");
    try {
      const registration = await navigator.serviceWorker.getRegistration("/");
      const subscription = await registration?.pushManager.getSubscription();
      if (!subscription) {
        setRecoveryStatus("No active push subscription exists in this browser.");
        return;
      }
      const result = await postAnonymousRecoveryAction("revoke-anonymous-push-subscription", {
        recoverySecret,
        endpoint: subscription.endpoint,
      });
      await subscription.unsubscribe();
      setIsPushConsentChecked(false);
      setRecoveryStatus(`Push notifications revoked for ${Number(result.revokedUploads) || 0} upload(s).`);
    } catch (error) {
      setRecoveryError(error instanceof Error ? error.message : "Could not revoke push notifications.");
    } finally {
      setIsRecoveryLoading(false);
    }
  }, [postAnonymousRecoveryAction, recoverySecretInput, recoverySecretToSave]);

  const openLibrary = () => {
    setIsAccountMenuOpen(false);
    setIsLibraryOpen(true);
    void loadLibrary();
  };

  useEffect(() => {
    if (!initialOpenLibraryRef.current) return;
    // Wait for the cookie check or a one-time legacy-token renewal. A valid
    // persistent session is enough to open the private portfolio without GIS.
    if (googleUser && !googleIdToken && !hasPersistentGoogleSession) return;
    initialOpenLibraryRef.current = false;
    openLibrary();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleIdToken, googleUser, hasPersistentGoogleSession]);

  useEffect(() => {
    const hasPending = libraryEntries.some(entry => entry.webmStatus === "pending");
    if (!hasPending) return;
    
    const interval = window.setInterval(() => {
      void loadLibrary(true);
    }, 15000); // Poll every 15 seconds for WebM completion
    
    return () => window.clearInterval(interval);
  }, [libraryEntries, loadLibrary]);

  useEffect(() => {
    if (!initialLoginRef.current) return;
    initialLoginRef.current = false;
    void openGoogleSignIn();
  }, []);

  useEffect(() => {
    if (!initialUploadRef.current) return;
    initialUploadRef.current = false;
    window.setTimeout(() => startNewLibraryEntry(), 120);
  }, []);

  const startNewLibraryEntry = (
    sourceElement?: HTMLElement | null,
    options: { openPicker?: boolean; picker?: HTMLInputElement | null } = {},
  ) => {
    void sourceElement;
    const { openPicker = true, picker = uploadInputRef.current } = options;
    if (!hasDismissedSkeletonUploadTip(googleUser, anonymousAccount)) {
      setIsSkeletonUploadTipVisible(true);
    }
    setIsUploadPage(true);
    setIsUploadModalOpen(true);
    setIsLibraryOpen(false);
    setCurrentLibraryEntry(null);
    setGeneratedPreviewUrl("");
    setIsLinkBannerOpen(false);
    setCopyStatus("");
    setPreviewNote("");
    setPreviewNoteStatus("");
    setSelectedCardSize("auto");
    setError("");
    setStatus("Choose files for a new library card.");
    publishedKeysRef.current.clear();
    if (openPicker) picker?.click();
  };

  const closeUploadModal = useCallback(() => {
    setIsUploadModalOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("upload");
    history.pushState({}, "", url.toString());
  }, []);

  useEffect(() => {
    if (!isUploadModalOpen) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("upload") !== "work") {
      url.searchParams.set("upload", "work");
      history.pushState({ upload: true }, "", url.toString());
    }
  }, [isUploadModalOpen]);

  useEffect(() => {
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      if (params.get("upload") !== "work" && isUploadModalOpen) {
        setIsUploadModalOpen(false);
      }
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [isUploadModalOpen]);

  const updateOwnerPortfolioMode = async (nextMode: boolean) => {
    setIsPortfolioMode(nextMode);
    setLibraryError("");
    setProfileVisibilityStatus(nextMode ? "Portfolio mode saved" : "Library mode saved");

    try {
      const requestHeaders: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (googleIdToken) requestHeaders.Authorization = `Bearer ${googleIdToken}`;

      const response = await fetch("/api/github-upload", {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          action: "update-owner-portfolio-mode",
          googleIdToken,
          anonymousAccount,
          settings: githubPublishSettings,
          portfolioMode: nextMode,
          ownerName: accountDisplayName || googleUser?.name,
          ownerPicture: googleUser?.picture,
          publicOwnerId: publicLibraryOwnerId,
          commitPrefix: nextMode ? "Enable Spine-Link portfolio mode" : "Enable Spine-Link library mode",
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(typeof result?.error === "string" ? result.error : `Library API ${response.status}`);
      if (Array.isArray(result.entries)) {
        const nextEntries = normalizeLibraryOrder(result.entries);
        setLibraryEntries(nextEntries);
        setIsPortfolioMode(nextEntries.some((entry) => entry.portfolioMode === true));
      }
    } catch (nextError) {
      setIsPortfolioMode(!nextMode);
      setLibraryError(nextError instanceof Error ? nextError.message : "Could not save portfolio mode.");
      setProfileVisibilityStatus("");
    }
  };

  const updateSharedProfileVisibility = async (nextValue: boolean) => {
    setShowProfileOnSharedPages(nextValue);
    storeProfileVisibility(nextValue);
    setProfileVisibilityStatus("Saving...");

    try {
      const requestHeaders: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (googleIdToken) requestHeaders.Authorization = `Bearer ${googleIdToken}`;

      const response = await fetch("/api/github-upload", {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          action: "update-profile-visibility",
          googleIdToken,
          anonymousAccount,
          settings: githubPublishSettings,
          showOwnerLibrary: nextValue,
          ownerName: accountDisplayName || googleUser?.name,
          ownerPicture: googleUser?.picture,
          commitPrefix: "Update Spine-Link public profile setting",
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof result?.error === "string" ? result.error : `Library API ${response.status}`);
      }
      setLibraryEntries(Array.isArray(result.entries) ? normalizeLibraryOrder(result.entries) : []);
      setProfileVisibilityStatus(nextValue ? "Your name is visible" : "Your name is hidden");
    } catch (nextError) {
      setProfileVisibilityStatus(nextError instanceof Error ? nextError.message : "Could not save profile setting.");
    }
  };

  const saveAccountDisplayName = async () => {
    const nextName = cleanAccountDisplayName(profileNameInput);
    if (!nextName) {
      setProfileVisibilityStatus("Enter account name");
      return;
    }

    setIsSavingProfileName(true);
    setProfileVisibilityStatus("Saving account name...");
    const nextGoogleUser = googleUser ? { ...googleUser, name: nextName } : null;
    if (nextGoogleUser) {
      setGoogleUser(nextGoogleUser);
      updateStoredGoogleUser(nextGoogleUser);
    }

    try {
      const requestHeaders: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (googleIdToken) requestHeaders.Authorization = `Bearer ${googleIdToken}`;

      const response = await fetch("/api/github-upload", {
        method: "POST",
        headers: requestHeaders,
        body: JSON.stringify({
          action: "update-profile-name",
          googleIdToken,
          anonymousAccount,
          settings: githubPublishSettings,
          ownerName: nextName,
          ownerPicture: googleUser?.picture,
          publicOwnerId: publicLibraryOwnerId,
          commitPrefix: "Update Spine-Link account name",
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(typeof result?.error === "string" ? result.error : `Library API ${response.status}`);
      }
      if (Array.isArray(result.entries)) {
        setLibraryEntries(normalizeLibraryOrder(result.entries));
      } else {
        setLibraryEntries((currentEntries) =>
          currentEntries.map((currentEntry) => ({
            ...currentEntry,
            ownerName: nextName,
            ...(googleUser?.picture ? { ownerPicture: googleUser.picture } : {}),
          })),
        );
      }
      setProfileVisibilityStatus("Account name saved");
    } catch (nextError) {
      setProfileVisibilityStatus(nextError instanceof Error ? nextError.message : "Could not save account name.");
    } finally {
      setIsSavingProfileName(false);
    }
  };

  const ensureGoogleAuth = async () => {
    if (!googleClientId) {
      setGoogleAuthError("Google OAuth Client ID is not configured.");
      return false;
    }

    try {
      await loadGoogleIdentityScript();
    } catch {
      setGoogleAuthError("Could not load Google sign-in.");
      return false;
    }

    if (!window.google) {
      setGoogleAuthError("Could not load Google sign-in.");
      return false;
    }

    if (!googleTokenClientRef.current) {
      googleTokenClientRef.current = window.google.accounts.oauth2.initTokenClient({
        client_id: googleClientId,
        scope: "openid email profile",
        callback: async (response) => {
          if (response.error || !response.access_token) {
            const wasSilentRefresh = silentGoogleRefreshRef.current;
            silentGoogleRefreshRef.current = false;
            if (wasSilentRefresh || googleUser || readStoredGoogleSession()?.user?.email) {
              setGoogleIdToken("");
              setLibraryEntries([]);
              setGoogleAuthError("Google session expired. Reconnect to continue.");
              return;
            }
            setGoogleAuthError(response.error || "Google sign-in failed.");
            return;
          }

          try {
            const userResponse = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
              headers: { Authorization: `Bearer ${response.access_token}` },
            });
            const payload = (await userResponse.json()) as { email?: string; name?: string; picture?: string; email_verified?: boolean };
            const email = payload.email ?? "";
            if (!userResponse.ok || !payload.email_verified || !email) {
              setGoogleUser(null);
              setGoogleIdToken("");
              clearStoredGoogleSession();
              setGoogleAuthError("Google email is not verified.");
              return;
            }

            const googleDisplayName = cleanAccountDisplayName(payload.name || "");
            const storedSession = readStoredGoogleSession();
            const storedDisplayName =
              storedSession?.user?.email?.toLowerCase() === email.toLowerCase()
                ? cleanAccountDisplayName(storedSession.user.name || "")
                : "";
            const currentDisplayName = cleanAccountDisplayName(profileNameInput);
            const nextDisplayName =
              (currentDisplayName && currentDisplayName !== googleDisplayName ? currentDisplayName : "") ||
              storedDisplayName ||
              googleDisplayName;
            const nextGoogleUser = { email, name: nextDisplayName || payload.name, picture: payload.picture };

            // Establish the durable HttpOnly session before rendering the signed-in
            // avatar. Otherwise a fast Portfolio click can race the background
            // account merge and mount the app without a server-recognized session.
            const sessionResponse = await fetch("/api/github-upload", {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${response.access_token}`,
              },
              body: JSON.stringify({
                action: "get-session",
                googleIdToken: response.access_token,
              }),
            });
            const sessionResult = await sessionResponse.json().catch(() => ({}));
            if (!sessionResponse.ok || sessionResult?.authenticated !== true) {
              throw new Error(
                typeof sessionResult?.error === "string"
                  ? sessionResult.error
                  : "Could not establish a persistent Google session.",
              );
            }

            silentGoogleRefreshRef.current = false;
            setHasPersistentGoogleSession(true);
            setGoogleUser(nextGoogleUser);
            setProfileNameInput(nextDisplayName);
            setGoogleIdToken(response.access_token);
            storeGoogleSession(nextGoogleUser, response.access_token, response.expires_in);
            setGoogleAuthError("");
            setStatus("Signed in. Library account merged.");
            void mergeAnonymousLibrary(response.access_token, nextGoogleUser);
          } catch {
            silentGoogleRefreshRef.current = false;
            setGoogleAuthError("Could not read Google profile. Reconnect to continue.");
          }
        },
      });
    }

    return true;
  };

  const openGoogleSignIn = async () => {
    const isReady = await ensureGoogleAuth();
    if (!isReady || !googleTokenClientRef.current) return;

    setGoogleAuthError("");
    googleTokenClientRef.current.requestAccessToken({ prompt: "select_account" });
  };

  // First ask the server whether the HttpOnly session cookie is still valid.
  // This survives Google access-token expiry and browser restarts without exposing
  // a refresh token or trusting the editable profile stored in localStorage.
  useEffect(() => {
    const storedSession = readStoredGoogleSession();
    if (!storedSession?.user?.email) {
      setIsCheckingPersistentSession(false);
      return;
    }
    let cancelled = false;
    setIsCheckingPersistentSession(true);
    const checkSession = async () => {
      try {
        const response = await fetch("/api/github-upload", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "get-session" }),
        });
        const result = await response.json().catch(() => ({}));
        if (cancelled) return;
        if (response.ok && result.authenticated === true) {
          setHasPersistentGoogleSession(true);
          setGoogleUser((current) => current || storedSession.user);
          setGoogleAuthError("");
        } else {
          setHasPersistentGoogleSession(false);
        }
      } catch {
        // If the persistent session endpoint is unavailable, fall back to the
        // existing Google silent-renewal path below.
      } finally {
        if (!cancelled) setIsCheckingPersistentSession(false);
      }
    };
    void checkSession();
    return () => { cancelled = true; };
  }, []);

  // Older installations without a session cookie get one silent token renewal.
  // Once the server confirms its durable session, repeated Google prompts stop.
  useEffect(() => {
    const storedSession = readStoredGoogleSession();
    if (isCheckingPersistentSession || hasPersistentGoogleSession || !storedSession?.user?.email || googleIdToken) return;
    if (hasUsableGoogleSession(storedSession, googleClientId)) return;
    let cancelled = false;
    const restoreSession = async () => {
      setGoogleAuthError("Restoring Google session...");
      const ready = await ensureGoogleAuth();
      if (cancelled) return;
      if (!ready || !googleTokenClientRef.current) {
        setGoogleAuthError("Google session expired. Reconnect to continue.");
        return;
      }
      silentGoogleRefreshRef.current = true;
      googleTokenClientRef.current.requestAccessToken({ prompt: "" });
    };
    void restoreSession();
    return () => { cancelled = true; };
  }, [googleIdToken, isCheckingPersistentSession, hasPersistentGoogleSession]);

  async function publishToGitHub(spine: PreparedSpine, animationNames: string[], defaultAnimation: string) {
    const existingEntry = currentLibraryEntry;
    const nextSettings = {
      ...githubPublishSettings,
      owner: githubPublishSettings.owner.trim(),
      repo: githubPublishSettings.repo.trim(),
      branch: githubPublishSettings.branch.trim() || "main",
      basePath: cleanRepoPath(githubPublishSettings.basePath),
      title: existingEntry?.title || githubPublishSettings.title.trim() || spine.label,
    };

    if (!nextSettings.owner || !nextSettings.repo || isPublishingRef.current) return;

    const isEditingEntry = Boolean(existingEntry?.id);
    const publishKey = `${existingEntry?.id || spine.label}:${spine.skeletonName}:${spine.atlasName}:${defaultAnimation}`;
    if (!isEditingEntry && publishedKeysRef.current.has(publishKey)) return;

    isPublishingRef.current = true;
    setIsPublishingLink(true);
    setPublishProgress({
      open: true,
      status: "running",
      value: 4,
      kicker: isEditingEntry ? "Updating page" : "Creating page",
      label: isEditingEntry ? "Updating Spine page" : "Converting Spine preview",
      error: "",
      permalink: "",
      jobId: "",
    });
    publishedKeysRef.current.add(publishKey);

    let uploadId = "";
    try {
      const uploadedAt = new Date().toISOString();
      uploadId = existingEntry?.id || `${safePathSegment(nextSettings.title)}-${uploadedAt.replace(/[:.]/g, "-")}`;
      const uploadPath = cleanRepoPath(existingEntry?.previewPath || joinRepoPath(nextSettings.basePath, uploadId));
      const permanentPreviewUrl = previewUrlForEntry(uploadId, defaultAnimation);
      const setsForPublish = spineOptions.length ? spineOptions : [spine];
      const note = limitWords(previewNote);
      const playerCanvas = (playerRef.current as unknown as { canvas?: HTMLCanvasElement | null } | null)?.canvas;
      setPublishProgress({ jobId: uploadId, label: "Capturing thumbnail", value: 8 });
      await waitForRenderedFrame(playerCanvas);
      const thumbnailPoster = await createCanvasImageThumbnail(playerCanvas);
      const fileMap = new Map<string, string>();
      for (const nextSpine of setsForPublish) {
        for (const file of filesForLibrary(nextSpine)) {
          fileMap.set(`${nextSpine.label}/${file.name}`, file.dataUri);
        }
      }
      const thumbnailPosterName = safePreviewFileName(defaultAnimation || "animation", "preview.webp");
      const thumbnailPosterPath = thumbnailPoster ? joinRepoPath(uploadPath, thumbnailPosterName) : "";
      if (thumbnailPoster) fileMap.set(thumbnailPosterName, thumbnailPoster);
      const proofFileName = "source-proof.json";
      const proofPath = joinRepoPath(uploadPath, proofFileName);
      let files = Array.from(fileMap.entries()).map(([name, dataUri]) => ({ name, contentBase64: dataUriToBase64(dataUri) }));
      const sourceProof = await createSourceProof(files, {
        uploadId,
        title: nextSettings.title || existingEntry?.title || spine.label,
        uploadedAt,
        uploadPath,
        proofPath,
        proofUrl: assetUrlForRepoPath(proofPath, uploadedAt),
        settings: nextSettings,
        user: googleUser ? { ...googleUser, name: accountDisplayName || googleUser.name } : googleUser,
        anonymousAccount,
      });
      fileMap.set(proofFileName, textDataUri("application/json", JSON.stringify(sourceProof, null, 2)));
      files = Array.from(fileMap.entries()).map(([name, dataUri]) => ({ name, contentBase64: dataUriToBase64(dataUri) }));
      const commitPrefix = `${isEditingEntry ? "Update" : "Add"} Spine preview ${nextSettings.title}`;

      if (files.length < 3) {
        throw new Error("Could not collect skeleton, atlas, and texture for publishing.");
      }

      // Everything below is handed to the background job: it batches the files
      // into as few requests as the platform allows, writes the job to
      // IndexedDB first and reports progress through the shared store, so the
      // popup stays alive across navigation instead of dying with this screen.
      const anchorPath = joinRepoPath(uploadPath, "blockchain-anchor.json");
      const entry: LibraryEntry = {
        id: uploadId,
        title: nextSettings.title || existingEntry?.title || spine.label,
        ownerName: accountDisplayName || existingEntry?.ownerName || googleUser?.name,
        ownerPicture: googleUser?.picture || existingEntry?.ownerPicture,
        showOwnerLibrary: existingEntry?.showOwnerLibrary ?? showProfileOnSharedPages,
        portfolioMode: existingEntry?.portfolioMode ?? isPortfolioMode,
        hiddenFromPublicLibrary: existingEntry?.hiddenFromPublicLibrary,
        uploadedAt: existingEntry?.uploadedAt || uploadedAt,
        webmGeneratedAt: uploadedAt,
        skeleton: spine.skeletonName,
        atlas: spine.atlasName,
        textures: Array.from(new Set(setsForPublish.flatMap((nextSpine) => nextSpine.atlasPages.map(basename)))),
        ...(spine.inferredAtlas ? { inferredAtlas: spine.inferredAtlas } : {}),
        animations: animationNames,
        defaultAnimation,
        files: files.map((file) => file.name),
        previewPath: uploadPath,
        repositoryUrl: existingEntry?.repositoryUrl || "",
        ...(note ? { note } : {}),
        ...(thumbnailPosterPath ? { thumbnail: assetUrlForRepoPath(thumbnailPosterPath, uploadedAt), thumbnailPath: thumbnailPosterPath } : {}),
        ...(thumbnailPosterPath
          ? {
              thumbnailPoster: assetUrlForRepoPath(thumbnailPosterPath, uploadedAt),
              thumbnailPosterPath,
              cardSize: selectedCardSize === "auto" ? undefined : selectedCardSize,
            }
          : existingEntry?.thumbnailPoster && /^https:\/\//i.test(existingEntry.thumbnailPoster)
            ? { thumbnailPoster: existingEntry.thumbnailPoster, ...(existingEntry.thumbnailPosterPath ? { thumbnailPosterPath: existingEntry.thumbnailPosterPath } : {}) }
            : {}),
        ...(thumbnailPosterPath ? { thumbnailType: "image" } : {}),
        webmStatus: existingEntry?.webmStatus === "ready" ? "ready" : "pending",
        sourceProof,
        sourceProofPath: proofPath,
        sourceProofUrl: assetUrlForRepoPath(proofPath, uploadedAt),
      };

      setStatus(`Files ready. Publishing ${files.length} files in a single request...`);

      await startPublishJob({
        id: uploadId,
        permalink: permanentPreviewUrl,
        kicker: isEditingEntry ? "Updating page" : "Creating page",
        settings: nextSettings,
        commitPrefix,
        entry: entry as unknown as PublishJob["entry"],
        files: files.map((file) => ({ path: joinRepoPath(uploadPath, file.name), contentBase64: file.contentBase64 })),
        sourceProof: sourceProof as unknown as PublishJob["sourceProof"],
        anchorPath,
        googleIdToken,
        anonymousAccount,
        startedAt: Date.now(),
        attempts: 0,
      });

      const finalProgress = getPublishProgress();
      if (finalProgress.status !== "done" || finalProgress.jobId !== uploadId) {
        // runPublishJob already wrote the visible error; this only stops the
        // duplicate "published" key from blocking a retry.
        publishedKeysRef.current.delete(publishKey);
        setStatus(`Ready. Animations found: ${animationNames.length}. Upload failed: ${finalProgress.error || "publishing error"}`);
      } else if (notificationConsent && notificationEmail.trim()) {
        try {
          const response = await fetch("https://sctuuheqwwylptshfqlc.supabase.co/functions/v1/notification-consent", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              consent: true,
              purpose: "upload_status",
              uploadId,
              email: notificationEmail.trim(),
            }),
          });
          const result = await response.json().catch(() => ({}));
          if (response.ok && result.alreadyVerified) {
            setStatus("Upload complete. Email notifications are already verified.");
          } else if (response.ok && result.verificationSent) {
            setStatus("Upload complete. Check your email to confirm upload notifications.");
          } else {
            setStatus("Upload complete. Email notification setup is unavailable; your upload is safe.");
          }
        } catch {
          setStatus("Upload complete. Email notification setup is unavailable; your upload is safe.");
        } finally {
          setNotificationConsent(false);
          setNotificationEmail("");
        }
      }
    } catch (nextError) {
      const message = nextError instanceof Error ? nextError.message : "publishing error";
      setPublishProgress({ open: true, status: "failed", label: "Saving failed", error: message, jobId: uploadId });
      publishedKeysRef.current.delete(publishKey);
      setStatus(`Ready. Animations found: ${animationNames.length}. Upload failed: ${message}`);
    } finally {
      isPublishingRef.current = false;
      setIsPublishingLink(false);
    }
  }
  const handleDrop = (event: React.DragEvent) => {
    event.preventDefault();
    event.stopPropagation();
    handleDroppedFiles(Array.from(event.dataTransfer.files ?? []), event.dataTransfer.items);
  };

  const updateExtraPlayerAnimation = (id: string, animationName: string) => {
    setExtraSpineSets((currentSets) =>
      currentSets.map((currentSet) =>
        currentSet.id === id
          ? {
              ...currentSet,
              activeAnimation: animationName,
            }
          : currentSet,
      ),
    );
  };

  const showHomeFeed = !preparedSpine && !isEditPage && homeFeedEntries.length > 0;
  // The lane width is only known after layout, so card width is measured here
  // rather than while the feed is being built.
  const homeFeedCardWidthPx = showHomeFeed
    ? (() => {
        const lane = document.querySelector<HTMLElement>(".home-feed-viewport");
        const width = lane?.clientWidth || (typeof window !== "undefined" ? window.innerWidth : 1120);
        return Math.max(160, Math.round((width - 40) / 3));
      })()
    : 0;
  const homeFeedLoop = showHomeFeed ? homeFeedEntries.slice(0, 12) : [];
  const isHomeDropOnly = !preparedSpine && !isEditPage && extraSpineSets.length === 0 && !isUploadModalOpen;
  const siteReadingPages = [
    { href: "/world-spine-archive", title: "Browse", description: "World SPINE ARCHIVE" },
    { href: "/api-docs.html", title: "API", description: "Connect an animation agent" },
    { href: "/api-keys.html", title: "API Keys", description: "Create keys for your own server" },
    { href: "/sdk.html", title: "SDK", description: "Download the server-side agent SDK" },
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

  function DetailModalInner() {
    const entry = selectedHomeEntry ?? selectedLibraryEntry;
    if (!entry) return null;
    const prepared = modalPreparedSpineRef.current;

    useEffect(() => {
      if (!prepared || !modalPlayerHostRef.current) return;
      let cancelled = false;
      setModalIsLoading(true);
      setModalError("");
      setModalAnimations([]);
      setModalActiveAnimation("");

      loadSpinePlayerForSet(prepared)
        .then(({ SpinePlayer }) => {
          if (cancelled || !modalPlayerHostRef.current) return;
          modalPlayerHostRef.current.innerHTML = "";
          const player = new SpinePlayer(modalPlayerHostRef.current, {
          ...spinePlayerSourceConfig(prepared),
            rawDataURIs: prepared.rawDataURIs,
            animation: prepared.defaultAnimation,
            ...(prepared.defaultSkin ? { skin: prepared.defaultSkin } : {}),
            premultipliedAlpha: prepared.premultipliedAlpha,
            showControls: true,
            showLoading: true,
            alpha: true,
            preserveDrawingBuffer: true,
            backgroundColor: "00000000",
            viewport: {
              ...(prepared.viewport || {}),
              padLeft: "14%",
              padRight: "14%",
              padTop: "14%",
              padBottom: "14%",
            },
            success: (player: SpinePlayerInstance) => {
              if (cancelled) return;
              const names = player.skeleton?.data.animations.map((a: { name: string }) => a.name) ?? [];
              const initial = prepared.defaultAnimation && names.includes(prepared.defaultAnimation) ? prepared.defaultAnimation : names[0];
              setModalAnimations(names);
              setModalActiveAnimation(initial || "");
              setModalIsLoading(false);
              if (initial) {
                try {
                  player.setAnimation(initial, true);
                  refitSpinePlayerToAnimation(player, initial);
                  player.play();
                } catch {}
              }
            },
            error: (_player: SpinePlayerInstance, message: unknown) => {
              if (cancelled) return;
              setModalError(typeof message === "string" ? message : "Player error.");
              setModalIsLoading(false);
            },
          } as unknown as SpinePlayerConfig);
          modalPlayerRef.current = player as unknown as SpinePlayerInstance;
        })
        .catch((err) => {
          if (cancelled) return;
          setModalError(err instanceof Error ? err.message : "Could not load Spine player.");
          setModalIsLoading(false);
        });

      return () => {
        cancelled = true;
        if (modalPlayerRef.current) {
          try { modalPlayerRef.current.dispose?.(); } catch {}
          modalPlayerRef.current = null;
        }
        if (modalPlayerHostRef.current) modalPlayerHostRef.current.innerHTML = "";
      };
    }, [prepared?.label]);

    const handleOverlayClick = (event: React.MouseEvent) => {
      if (event.target === event.currentTarget) closeDetailModal();
    };

    return (
      <div className="detail-modal-overlay" onClick={handleOverlayClick}>
        <div className="detail-modal-content" role="dialog" aria-modal="true" aria-label={entry.title || "Preview"}>
          <div className="detail-modal-header">
            <strong>{entry.title || "Preview"}</strong>
            <button className="detail-modal-close" type="button" onClick={closeDetailModal} aria-label="Close preview">
              <X size={22} />
            </button>
          </div>
          {modalIsLoading && (
            <div className="detail-modal-loading">
              <Loader2 size={28} className="spin" />
              <span>Loading preview...</span>
            </div>
          )}
          {modalError && <div className="detail-modal-error">{modalError}</div>}
          {!modalIsLoading && !modalError && prepared && (
            <>
              <div className="detail-modal-player" ref={modalPlayerHostRef} />
              {modalAnimations.length > 1 && (
                <div className="detail-modal-animations">
                  <label htmlFor="detail-animation-select">Animation:</label>
                  <select
                    id="detail-animation-select"
                    value={modalActiveAnimation}
                    onChange={(e) => playModalAnimation(e.target.value)}
                  >
                    {modalAnimations.map((name) => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <main
      className={`app-shell ${!preparedSpine ? "is-empty" : ""} ${isIntroDocking ? "is-docking" : ""} ${isEditPage ? "is-edit-page" : ""} ${isUploadPage ? "is-upload-page" : ""}`}
    >
      <section className="seo-intro" aria-label="Spine-Link SEO description">
        <h1>Spine-Link is an animation portfolio platform with Google accounts and uploads</h1>
        <p>
          World SPINE ARCHIVE is the public archive of user Spine animation works. Anyone can create an anonymous
          preview with Create preview, or sign in with Google to create a profile, choose a public portfolio with likes,
          views, showcase and archive publishing, or keep a private library profile that is not listed on the site or in
          Google.
        </p>
      </section>
      <ParticleField />
      {publishProgress.open && (
        <div
          className={`publish-progress-overlay is-compact is-${publishProgress.status}`}
          role="status"
          aria-live="polite"
        >
          <div className="publish-progress-dialog">
            <div className="publish-progress-kicker">{publishProgress.kicker}</div>
            <strong>{publishProgress.label || "Saving Spine preview"}</strong>
            {publishProgress.status === "failed" ? (
              <p className="publish-progress-error">{publishProgress.error || "Saving failed"}</p>
            ) : publishProgress.status === "done" && publishProgress.permalink ? (
              <a className="publish-progress-link" href={publishProgress.permalink}>
                Open permanent page
              </a>
            ) : (
              <div
                className="publish-progress-bar"
                aria-label="Save progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={publishProgress.value}
              >
                <span style={{ width: `${Math.min(100, Math.max(0, publishProgress.value))}%` }} />
              </div>
            )}
            <div className="publish-progress-stages" aria-label="Upload stages">
              <span className={publishProgress.value < 15 && publishProgress.status === "running" ? "active" : ""}>01 · Preparing</span>
              <span className={publishProgress.value >= 15 && publishProgress.status === "running" ? "active" : ""}>02 · Saving</span>
              <span className={publishProgress.status === "done" ? "active" : ""}>03 · Page ready</span>
            </div>
            <div className="publish-progress-meta">
              <span>{publishProgress.status === "done" ? "Permanent link ready" : publishProgress.status === "failed" ? "Save failed" : "Saving to library"}</span>
              <b>{publishProgress.status === "failed" ? "!" : `${Math.min(100, Math.max(0, publishProgress.value))}%`}</b>
            </div>
            <button
              type="button"
              className="publish-progress-close"
              onClick={() => hidePublishProgress()}
              aria-label="Close save status"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}
      <section className="workspace">
        <header className="topbar">
          <a className="brand-link" href="/" aria-label="Spine-Link home">
            <span className="brand-mobile-text">spine link</span>
            <span className="brand-logo" aria-hidden="true">
              <span>s</span>
              <span>p</span>
              <span className="brand-spine-mark">
                <i />
                <i />
                <i />
                <i />
                <i />
              </span>
              <span>n</span>
              <span>e</span>
              <span className="brand-plus">link</span>
            </span>
            <img className="brand-logo-image brand-logo-mobile" src="/logo-mobile.png" alt="" aria-hidden="true" />
          </a>
          <div className="top-actions-row">
            <a className="world-archive-link" href="/world-spine-archive" aria-label="Reel" title="Browse public Spine animations">Reel</a>
            <div className="auth-panel">
              {googleUser ? (
                <div className={`auth-user ${isAccountMenuOpen ? "is-account-menu-open" : ""}`}>
                  <span>{googleUser.email}</span>
                  {googleIdToken || hasPersistentGoogleSession ? (
                    <button type="button" onClick={openLibrary}>MY PORTFOLIO</button>
                  ) : (
                    <button type="button" aria-label="Reconnect Google" onClick={() => void openGoogleSignIn()}>RECONNECT</button>
                  )}
                  <div className="avatar-menu">
                    <button
                      className="avatar-menu-toggle"
                      type="button"
                      title="Account"
                      aria-label="Account menu"
                      aria-expanded={isAccountMenuOpen}
                      onClick={() => setIsAccountMenuOpen((isOpen) => !isOpen)}
                    >
                      {googleUser.picture ? <img src={googleUser.picture} alt="" /> : <span>{(googleUser.name || googleUser.email || "A").charAt(0).toUpperCase()}</span>}
                    </button>
                    <button className="sign-out-icon-button" type="button" onClick={signOutGoogle} title="Sign out" aria-label="Sign out">
                      <LogOut size={17} />
                      <span>Sign out</span>
                    </button>
                  </div>
                  {googleAuthError && <span className="auth-error">{googleAuthError}</span>}
                </div>
              ) : (
                <>
                  <a className="my-library-button" href="/?portfolio=1" onClick={(event) => { event.preventDefault(); openLibrary(); }}>
                    Portfolio
                  </a>
                  <button className="guest-account-button" type="button" onClick={() => { setIsAccountMenuOpen(false); void openGoogleSignIn(); }} title="Sign in" aria-label="Sign in">
                    <User className="user_icon" size={22} />
                  </button>
                  {googleAuthError && <span className="auth-error">{googleAuthError}</span>}
                </>
              )}
            </div>
            <div className="site-menu-group">
              <button className="site-add-button" type="button" onClick={(event) => startNewLibraryEntry(event.currentTarget)} aria-label="Add new animation card" title="Add new animation card">
                <Plus size={24} />
              </button>
              <details className="site-menu">
                <summary className="site-menu-toggle" aria-label="Open site menu" title="Menu">
                  <span />
                  <span />
                  <span />
                </summary>
                <nav className="site-menu-panel" aria-label="Site pages">
                  {siteReadingPages.map((page) => (
                    <a href={page.href} key={page.href}>
                      <strong>{page.title}</strong>
                      <span>{page.description}</span>
                    </a>
                  ))}
                </nav>
              </details>
            </div>
          </div>
        </header>

        {showHomeFeed && (
          <section className="home-portfolio-feed" aria-label="World SPINE ARCHIVE public portfolio and library work feed" ref={homeFeedRef}>
            <div className="home-feed-heading">
              <span className="home-feed-archive-label">World SPINE ARCHIVE</span>
              <strong>Public user works from portfolios and libraries</strong>
              <small>Anyone can add a Spine animation with Create preview or publish through a Google account profile.</small>
            </div>
            <div className="home-feed-viewport">
              <div className="home-feed-track is-scrolling">
                {[...homeFeedLoop, ...homeFeedLoop].map((entry, index) => {
                  const metric = entryMetrics[entry.id] ?? entry.metrics ?? emptyEntryMetric();
                  const poster = firstUsablePoster(
                    entry.thumbnailPoster,
                    entry.thumbnail,
                    // Canonical name the exporter writes for every entry; a few
                    // stored thumbnail values name a file that no longer exists.
                    `/assets/library/${encodeURIComponent(entry.id)}/preview.webp`,
                  );
                  const likedEntry = Boolean(metric.liked);
                  const previewWidth = Number(entry.previewWidth || 0);
                  const previewHeight = Number(entry.previewHeight || 0);
                  const mediaRatio =
                    previewWidth > 0 && previewHeight > 0
                      ? previewWidth / previewHeight
                      : Number(entry.mediaAspectRatio || 0);
                  const cardStyle = {
                    ...(poster ? { "--home-feed-poster": `url(${poster})` } : {}),
                    ...(Number.isFinite(mediaRatio) && mediaRatio > 0
                      ? {
                          "--home-feed-ratio": `${Math.max(1, Math.round(mediaRatio * 1000))} / 1000`,
                          // Ширина от экрана, а не от пропорций видео: иначе одна
                          // широкая работа растягивалась на весь экран и в ленте
                          // помещалось меньше трёх карточек.
                          "--home-feed-card-width": `${homeFeedCardWidthPx}px`,
                        }
                      : {}),
                  } as React.CSSProperties;
                  const bestWebm = ownEntryWebm(entry.webmPreview);
                  const webmSrc = videosEnabled && bestWebm ? bestWebm : undefined;
                  return (
                    <div
                      className="home-feed-card"
                      key={`${entry.id}-${index}`}
                      style={cardStyle}
                    >
                      {poster ? (
                        <img
                          src={poster}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          onError={(event) => {
                            // Some stored thumbnail values name a per-animation
                            // file that was deleted later. Fall back once to the
                            // canonical poster the exporter writes for every
                            // entry.
                            //
                            // Compare against the src we last asked for rather
                            // than endsWith(): image.src resolves to an absolute
                            // URL, so a relative path only ever matched by
                            // accident, and a wrongly-repeated swap could loop.
                            const image = event.currentTarget;
                            if (image.dataset.fallbackApplied) {
                              // The per-entry preview is missing too. Leave the
                              // card neutral rather than letting a broken image
                              // icon sit there: an entry that has no preview yet
                              // should look empty, not wrong.
                              image.style.display = "none";
                              image.parentElement?.classList.add("home-feed-poster-missing");
                              return;
                            }
                            const attempted = image.dataset.posterAttempt || image.getAttribute("src") || "";
                            if (attempted.split(/[?#]/, 1)[0].endsWith("/preview.webp")) {
                              image.style.display = "none";
                              image.parentElement?.classList.add("home-feed-poster-missing");
                              return;
                            }
                            const fallback = `/assets/library/${encodeURIComponent(entry.id)}/preview.webp`;
                            image.dataset.fallbackApplied = "1";
                            image.dataset.posterAttempt = fallback;
                            image.src = fallback;
                          }}
                        />
                      ) : (
                        <span className="home-feed-fallback">{entry.animations ?? 0}</span>
                      )}
                      {webmSrc && (
                        <video
                          className="home-feed-video"
                          src={webmSrc}
                          poster={poster || undefined}
                          muted
                          playsInline
                          preload="none"
                          aria-hidden="true"
                          ref={(el) => {
                            if (el) {
                              homeFeedAllVideoRefs.current.set(entry.id, el);
                              if (el.readyState < 1) { el.preload = "metadata"; el.load(); }
                            } else {
                              homeFeedAllVideoRefs.current.delete(entry.id);
                            }
                          }}
                        />
                      )}
                      <button
                        className={`home-feed-like ${likedEntry ? "is-liked" : ""}`}
                        type="button"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          void toggleEntryLike(entry);
                        }}
                        aria-pressed={likedEntry}
                        title={likedEntry ? "Liked" : "Like"}
                      >
                        <Heart size={30} fill={likedEntry ? "currentColor" : "none"} />
                        <span>{metric.likes}</span>
                      </button>
                      <span className="home-feed-overlay">
                        <strong>{entry.title}</strong>
                        <em>{entry.ownerName || "Spine creator"} · {entry.pageMode || "Library"} · {metric.views} views</em>
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        <div className="stage">
          <div
            className={isHomeDropOnly ? "home-drop-panel" : `preview-panel ${extraSpineSets.length ? "has-multiple-players" : ""}`}
            ref={previewPanelRef}
            tabIndex={0}
            aria-label="Spine preview. Keyboard shortcuts: plus and minus to zoom, C or 0 to center, F to fit, arrow keys to pan."
          >
            {!preparedSpine && !isEditPage && !isLibraryOpen && !isUploadModalOpen && (
              <>
                <label
                  className={`drop-zone main-drop-zone ${isDragging ? "is-dragging" : ""}`}
                  onClick={(event) => {
                    if ((event.target as Element | null)?.closest("input")) return;
                    startNewLibraryEntry(event.currentTarget, { openPicker: false, picker: homeUploadInputRef.current });
                  }}
                  onDragOver={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setIsDragging(true);
                  }}
                  onDragLeave={(event) => {
                    event.stopPropagation();
                    setIsDragging(false);
                  }}
                  onDrop={handleDrop}
                >
                  <input
                    ref={homeUploadInputRef}
                    name="spine-files"
                    type="file"
                    multiple
                    accept=".spine,.json,.skel,.atlas,.txt,.docx,.png,.jpg,.jpeg,.webp,.dds"
                    aria-label="Select Spine project, export files or textures"
                    onDragOver={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setIsDragging(true);
                    }}
                    onDrop={handleDrop}
                    onClick={clearFileInputBeforePick}
                    onChange={handleFileInputChange}
                    onInput={handleFileInputChange}
                  />
                  <Upload size={44} strokeWidth={1.5} />
                  <strong>Drop Spine files to preview</strong>
                  <span>JSON/SKEL + atlas + textures or .spine + images/</span>
                  <small className="spine-import-status" id="spine-project-status" role="status" aria-live="polite" />
                </label>
                <button
                  id="spine-project-upload-button"
                  className="spine-project-upload-action"
                  type="button"
                  hidden
                  onClick={() => window.__spineLinkCommitProjectSelection?.()}
                >
                  Upload complete project
                </button>
                {isHomeDropOnly && (
                  <p className="home-drop-caption" style={{ fontSize: "8px", lineHeight: 1.2 }}>
                    <strong>Upload agreement:</strong> by adding files here, you agree to the{" "}
                    <a href="/spine-link-manifesto.html">Spine-Link Manifesto</a>. Public works and uploaded animation
                    files may be analyzed by automated systems and used as learning, testing, and reference material for
                    AI animator agents. Personal account data is not sold or shared for unrelated marketing.
                  </p>
                )}
                {(error || isLoading || isDragging || isPublishingLink) && (
                  <div
                    className="home-upload-monitor"
                    data-state={error ? "error" : isLoading ? "loading" : isDragging ? "dragging" : isPublishingLink ? "saving" : "ready"}
                    role="status"
                    aria-live="polite"
                  >
                    <strong>
                      {error
                        ? "Upload stopped"
                        : isLoading
                          ? "Reading files"
                          : isPublishingLink
                            ? "Creating portfolio card"
                            : "Drop files now"}
                    </strong>
                    <span>{error || status}</span>
                  </div>
                )}
                <p className="upload-agreement main-upload-agreement" style={{ fontSize: "8px", lineHeight: 1.2 }}>
                  Upload agreement: by dropping or choosing files here, you agree to the{" "}
                  <a href="/spine-link-manifesto.html">Spine-Link Manifesto</a>. Public animation files may be
                  processed, indexed, studied, and used to build educational datasets, evaluation material, and
                  training examples for AI animator agents. Upload only work you own or have permission to publish.
                </p>
              </>
            )}
            {shouldShowSkeletonUploadTip && (
              <div className="skeleton-upload-tip" role="status" aria-live="polite">
                <span>Drop up to 10 skeleton files at once</span>
                <button type="button" onClick={dismissSkeletonUploadTip} aria-label="Dismiss hint">
                  <X size={14} />
                </button>
              </div>
            )}
            <div className="player-host" ref={playerHostRef} />
            {showSaveLayoutButton && preparedSpine && (
              <button
                className={`save-layout-button ${isSavingLayout ? "is-saving" : ""}`}
                type="button"
                onClick={() => void saveLayout()}
                disabled={isSavingLayout || !currentLibraryEntry}
                title="Save current animation position and size"
              >
                {isSavingLayout ? <Loader2 className="spin" size={16} /> : <Save size={16} />}
                Save
              </button>
            )}
            {extraSpineSets.map((extraSet) => (
              <div key={extraSet.id} className="extra-player-shell">
                <div className="extra-player-toolbar">
                  <strong>{extraSet.set.label}</strong>
                  <select
                    aria-label={`Animation for ${extraSet.set.label}`}
                    value={extraSet.activeAnimation}
                    onChange={(event) => updateExtraPlayerAnimation(extraSet.id, event.target.value)}
                  >
                    {extraSet.animations.map((animationName) => (
                      <option key={animationName} value={animationName}>
                        {animationName}
                      </option>
                    ))}
                  </select>
                  <button
                    className="extra-player-remove"
                    type="button"
                    onClick={() => {
                      setExtraSpineSets((currentSets) => currentSets.filter((currentSet) => currentSet.id !== extraSet.id));
                      setStatus("Extra player removed.");
                    }}
                  >
                    Remove
                  </button>
                </div>
                <div className="player-host extra-player-host" data-extra-player-id={extraSet.id} />
              </div>
            ))}
            {generatedPreviewUrl && isLinkBannerOpen && (
              <div className="link-ready-banner" role="status" aria-live="polite">
                <div className="link-ready-banner-main">
                  <strong>Permanent link ready</strong>
                  <a href={generatedPreviewUrl} target="_blank" rel="noreferrer">
                    {generatedPreviewUrl}
                  </a>
                  {currentLibraryEntry?.sourceProof?.proofHash && (
                    <div className="proof-summary">
                      <span>proof {shortHash(currentLibraryEntry.sourceProof.proofHash)}</span>
                      <a
                        href={currentLibraryEntry.sourceProofUrl || currentLibraryEntry.sourceProof.proofUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        source-proof.json
                      </a>
                      {currentLibraryEntry.blockchainAnchor?.anchorUrl && (
                        <a href={currentLibraryEntry.blockchainAnchor.anchorUrl} target="_blank" rel="noreferrer">
                          blockchain-anchor.json
                        </a>
                      )}
                    </div>
                  )}
                </div>
                <div className="link-ready-banner-actions">
                  <button type="button" onClick={copyGeneratedLink}>
                    <Copy size={15} />
                    Copy
                  </button>
                  <button type="button" onClick={shareGeneratedLink}>
                    <Send size={15} />
                    Share
                  </button>
                  <button type="button" onClick={() => setIsLinkBannerOpen(false)} aria-label="Close link banner">
                    <X size={16} />
                  </button>
                </div>
              </div>
            )}
          </div>

          <aside className="inspector">
            <div className="animation-list">
              <div className="animation-list-top">
                <div className="section-title">{isEditPage ? "select card preview/this video in Google Video Search shows" : "Animations"}</div>
                {isEditPage && (
                  <button
                    className="save-selected-preview-button"
                    type="button"
                    onClick={() => {
                      if (!preparedSpine || !animations.length || !activeAnimation) return;
                      void publishToGitHub(preparedSpine, animations, activeAnimation);
                    }}
                    disabled={!preparedSpine || !animations.length || !activeAnimation || isPublishingLink}
                  >
                    {isPublishingLink ? <Loader2 className="spin" size={15} /> : <LinkIcon size={15} />}
                    Save selected preview
                  </button>
                )}
              </div>
              {animations.length === 0 ? (
                <p className="muted">Clickable skeleton animations will appear here after upload.</p>
              ) : (
                <div className="animation-grid">
                  {animations.map((animationName) => (
                    <button
                      className={animationName === activeAnimation ? "active" : ""}
                      key={animationName}
                      type="button"
                      onClick={() => selectAnimation(animationName)}
                      title={animationName}
                    >
                      {animationName}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="tree-panel-top">
              <div className="tree-tab">Tree</div>
              <div className="tree-actions">
                <button
                  className={activeTreeDrawer === "render" ? "active" : ""}
                  type="button"
                  onClick={() => setActiveTreeDrawer((currentDrawer) => (currentDrawer === "render" ? null : "render"))}
                  title="Render settings"
                  aria-label="Render settings"
                  aria-expanded={activeTreeDrawer === "render"}
                >
                  ☷
                </button>
                <button
                  className={activeTreeDrawer === "zoom" ? "active" : ""}
                  type="button"
                  onClick={() => setActiveTreeDrawer((currentDrawer) => (currentDrawer === "zoom" ? null : "zoom"))}
                  title="Zoom"
                  aria-label="Zoom"
                  aria-expanded={activeTreeDrawer === "zoom"}
                >
                  ☰
                </button>
              </div>
            </div>
            <div className={`tree-drawer ${activeTreeDrawer ? "is-open" : ""}`}>
              {activeTreeDrawer === "render" && (
                <div className="tree-drawer-panel render-drawer is-active">
                  <SlidersHorizontal size={20} />
                  <div className="render-settings">
                    <div className="render-setting-group" aria-label="Premultiplied alpha">
                      <span>PMA</span>
                      <button
                        className={activeRenderSettings.pma ? "active" : ""}
                        disabled={!preparedSpine}
                        type="button"
                        onClick={() => updateActiveRenderSettings({ pma: true })}
                      >
                        true
                      </button>
                      <button
                        className={!activeRenderSettings.pma ? "active" : ""}
                        disabled={!preparedSpine}
                        type="button"
                        onClick={() => updateActiveRenderSettings({ pma: false })}
                      >
                        false
                      </button>
                    </div>
                    <div className="render-setting-group" aria-label="Blend mode">
                      <span>Blend</span>
                      {(["original", "normal", "screen", "additive"] as BlendOverride[]).map((blendMode) => (
                        <button
                          className={activeRenderSettings.blend === blendMode ? "active" : ""}
                          disabled={!preparedSpine}
                          key={blendMode}
                          type="button"
                          onClick={() => updateActiveRenderSettings({ blend: blendMode })}
                        >
                          {blendMode}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {activeTreeDrawer === "zoom" && (
                <div className="tree-drawer-panel zoom-drawer is-active">
                  <div className="zoom-panel">
                    <div className="zoom-header">
                      <div className="section-title">Zoom</div>
                      <div className="zoom-header-actions">
                        <button type="button" onClick={centerPlayerView} disabled={!preparedSpine} title="Center the animation without changing zoom">
                          Center
                        </button>
                        <button type="button" onClick={fitPlayerToAnimation} disabled={!preparedSpine || !activeAnimation} title="Fit the selected animation into the player and reset zoom">
                          Fit
                        </button>
                        <button type="button" onClick={() => changeZoom(1)} disabled={zoom === 1} title="Reset zoom to 100%">
                          <RefreshCw size={15} />
                          100%
                        </button>
                      </div>
                    </div>
                    <div className="zoom-controls">
                      <button type="button" onClick={() => changeZoom(zoom / 1.2)} disabled={zoom <= 0.1} title="Zoom out">
                        <ZoomOut size={17} />
                      </button>
                      <span className="zoom-range-bound">10%</span>
                      <input
                        type="range"
                        min="0"
                        max="1000"
                        step="1"
                        value={Math.round((Math.log(zoom / 0.1) / Math.log(100)) * 1000)}
                        onChange={(event) => changeZoom(0.1 * Math.pow(100, Number(event.target.value) / 1000))}
                        aria-label="Preview zoom (logarithmic)"
                        aria-valuetext={`${Math.round(zoom * 100)} percent`}
                        title="Logarithmic zoom from 10% to 1000%"
                      />
                      <span className="zoom-range-bound">1000%</span>
                      <output className="zoom-value" aria-live="polite">{Math.round(zoom * 100)}%</output>
                      <button type="button" onClick={() => changeZoom(zoom * 1.2)} disabled={zoom >= 10} title="Zoom in">
                        <ZoomIn size={17} />
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
            {isEditPage && selectedPreviewImage ? (
              <div className="preview-card seo-video-card is-visible" id="seo-video-card">
                <div className="section-title">Video preview</div>
                <div className="seo-video-frame" style={videoPreviewAspectRatioStyle(currentLibraryEntry)}>
                  <ProgressiveVideo
                    className="seo-video-preview"
                    sources={
                      currentLibraryEntry
                        ? [
                            ownEntryWebm(currentLibraryEntry.webmPreviewLow) ? withAssetVersion(currentLibraryEntry.webmPreviewLow || "", assetVersionForLibraryEntry(currentLibraryEntry, "webm")) : "",
                            ownEntryWebm(currentLibraryEntry.webmPreviewMedium) ? withAssetVersion(currentLibraryEntry.webmPreviewMedium || "", assetVersionForLibraryEntry(currentLibraryEntry, "webm")) : "",
                            ownEntryWebm(currentLibraryEntry.webmPreview) ? withAssetVersion(currentLibraryEntry.webmPreview || "", assetVersionForLibraryEntry(currentLibraryEntry, "webm")) : "",
                          ]
                        : []
                    }
                    poster={selectedPreviewImage}
                    onLoadedMetadata={(event) => applySeoVideoPreviewAspect(event.currentTarget)}
                  />
                </div>
               </div>
             ) : isAdminPage ? (
               <div className="portfolio-upload-form">
                 <div className="portfolio-upload-form-top">
                   <div>
                     <div className="section-title">Admin Settings</div>
                     <strong>Blockchain anchoring</strong>
                   </div>
                 </div>
                 <label className="admin-setting-row">
                   <span>Enable blockchain anchoring</span>
                   <input
                     type="checkbox"
                     checked={blockchainEnabled}
                     onChange={async (event) => {
                       const enabled = event.target.checked;
                       try {
                         const r = await fetch("/api/github-upload", {
                           method: "POST",
                           headers: { "Content-Type": "application/json" },
                           body: JSON.stringify({ action: "set-admin-settings", blockchainEnabled: enabled }),
                         });
                         if (r.ok) setBlockchainEnabled(enabled);
                       } catch { /* ignore */ }
                     }}
                   />
                 </label>
                 <div className="portfolio-upload-form-top" style={{ marginTop: 16 }}>
                   <div>
                     <div className="section-title">Add More Work</div>
                     <strong>Allow extra spine players on animation pages</strong>
                   </div>
                 </div>
                  <label className="admin-setting-row">
                    <span>Enable add more work</span>
                    <input
                      type="checkbox"
                      checked={addMoreWorkEnabled}
                      onChange={async (event) => {
                        const enabled = event.target.checked;
                        try {
                          const r = await fetch("/api/github-upload", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "set-admin-settings", addMoreWorkEnabled: enabled }),
                          });
                          if (r.ok) setAddMoreWorkEnabled(enabled);
                        } catch { /* ignore */ }
                      }}
                    />
                  </label>

                  <div className="admin-setting-block">
                    <div className="section-title">Licensed Spine project export</div>
                    <p className="admin-setting-hint">
                      Retry a failed or pending .spine conversion. This action is restricted to archive administrators.
                    </p>
                    <label className="admin-setting-column">
                      <span>Upload ID</span>
                      <input
                        className="admin-censorship-textarea"
                        value={exportRetryUploadId}
                        onChange={(event) => setExportRetryUploadId(event.target.value)}
                        spellCheck={false}
                      />
                    </label>
                    <button
                      type="button"
                      className="admin-setting-button"
                      disabled={isRetryingProjectExport || !exportRetryUploadId.trim()}
                      onClick={async () => {
                        setIsRetryingProjectExport(true);
                        setExportRetryStatus("");
                        try {
                          const response = await fetch("/api/github-upload", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              action: "retry-spine-project-export",
                              uploadId: exportRetryUploadId.trim(),
                            }),
                          });
                          const result = await response.json().catch(() => ({}));
                          if (!response.ok) throw new Error(result.error || "Export retry failed");
                          setExportRetryStatus("Export workflow dispatched. Check conversion status before opening preview.");
                        } catch (error) {
                          setExportRetryStatus(error instanceof Error ? error.message : "Export retry failed");
                        } finally {
                          setIsRetryingProjectExport(false);
                        }
                      }}
                    >
                      {isRetryingProjectExport ? "Dispatching…" : "Retry licensed export"}
                    </button>
                    {exportRetryStatus ? <span className="admin-setting-status">{exportRetryStatus}</span> : null}
                  </div>

                  <div className="admin-setting-block">
                    <div className="section-title">Censored accounts</div>
                    <p className="admin-setting-hint">
                      Accounts hidden from the home feed and the archive. Add one owner id per line.
                      An exception names one work id, so a closed account can keep a single piece visible.
                    </p>
                    <div className="admin-censorship-grid">
                      <label className="admin-setting-column">
                        <span>Hidden accounts</span>
                        <textarea
                          className="admin-censorship-textarea"
                          rows={6}
                          spellCheck={false}
                          value={censoredOwners.join("\n")}
                          onChange={(event) => setCensoredOwners(splitIdLines(event.target.value))}
                          placeholder={"u_aljr55\nanon_1eh1wur_v2y62s"}
                        />
                      </label>
                      <label className="admin-setting-column">
                        <span>Exception: keep these works visible</span>
                        <textarea
                          className="admin-censorship-textarea"
                          rows={6}
                          spellCheck={false}
                          value={allowedOwners.join("\n")}
                          onChange={(event) => setAllowedOwners(splitIdLines(event.target.value))}
                          placeholder={"113301_b-2026-08-05T04-17-16-481Z"}
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      className="admin-setting-button"
                      onClick={async () => {
                        try {
                          const response = await fetch("/api/github-upload", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "set-censorship", blocked: censoredOwners, allowed: allowedOwners }),
                          });
                          if (response.ok) setIsCensorshipSaved(true);
                        } catch { /* ignore */ }
                      }}
                    >
                      Save censorship lists
                    </button>
                    {isCensorshipSaved ? <span className="admin-setting-status">Saved</span> : null}
                  </div>
               </div>
              ) : isUploadPage && isUploadModalOpen && !preparedSpine && spineOptions.length === 0 && extraSpineSets.length === 0 && !generatedPreviewUrl ? (
                <div className="upload-modal-overlay" onClick={(event) => { if (event.target === event.currentTarget) closeUploadModal(); }}>
                  <div className="upload-modal-content" role="dialog" aria-modal="true" aria-label="Upload files">
                    <div className="upload-modal-header">
                      <strong>Upload</strong>
                      <button className="upload-modal-close" type="button" onClick={closeUploadModal} aria-label="Close upload">
                        <X size={20} />
                      </button>
                    </div>
                    <div className="upload-modal-body">
                      <label
                        className={`drop-zone ${isDragging ? "is-dragging" : ""}`}
                        onDragOver={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          setIsDragging(true);
                        }}
                        onDragLeave={(event) => {
                          event.stopPropagation();
                          setIsDragging(false);
                        }}
                        onDrop={handleDrop}
                      >
                        <input
                          ref={uploadInputRef}
                          name="spine-files"
                          type="file"
                          multiple
                          accept=".spine,.json,.skel,.atlas,.txt,.docx,.png,.jpg,.jpeg,.webp,.dds"
                          aria-label="Upload Spine project or JSON SKEL atlas and texture files"
                          onDragOver={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            setIsDragging(true);
                          }}
                          onDrop={handleDrop}
                          onClick={clearFileInputBeforePick}
                          onChange={handleFileInputChange}
                          onInput={handleFileInputChange}
                        />
                        <Upload size={20} />
                        <strong>Choose files</strong>
                        <span>JSON/SKEL + atlas + textures or .spine + images/</span>
                      </label>
                      <p className="upload-modal-agreement">
                        Upload agreement: by adding files here, you agree to the{" "}
                        <a href="/spine-link-manifesto.html">Spine-Link Manifesto</a>. Public works and uploaded animation
                        files may be analyzed by automated systems and used as learning, testing, and reference material for
                        AI animator agents. Personal account data is not sold or shared for unrelated marketing.
                      </p>
                      {notificationConsentAvailable && (
                        <div className="upload-notification-consent">
                          <label className="upload-notification-consent-choice">
                            <input
                              type="checkbox"
                              checked={notificationConsent}
                              onChange={(event) => setNotificationConsent(event.target.checked)}
                            />
                            <span>Email me about this upload. I will verify the address using a one-time link before it can receive status updates.</span>
                          </label>
                          <input
                            type="email"
                            value={notificationEmail}
                            onChange={(event) => setNotificationEmail(event.target.value)}
                            placeholder="Email address"
                            autoComplete="email"
                            maxLength={254}
                            aria-label="Email address for upload status notifications"
                          />
                        </div>
                      )}
                      {googleUser && (
                        <span className="portfolio-upload-status" title={googleUser.email}>
                          Account connected
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              ) : null}

            {shouldShowStatus && (
              <div className="status-line" data-state={error ? "error" : "ready"}>
                {isLoading ? <Loader2 className="spin" size={17} /> : error ? <X size={17} /> : <RefreshCw size={17} />}
                <span>{error || status}</span>
              </div>
            )}
            {isEditPage && error && !currentLibraryEntry && !isLoading && (
              <button
                type="button"
                onClick={() => {
                  setError("");
                  setEditLoadAttempt((attempt) => attempt + 1);
                }}
              >
                Retry loading editable preview
              </button>
            )}

            <div className="asset-list">
              <div className="asset-row">
                <FileArchive size={17} />
                <span>{fileSummary}</span>
              </div>
            </div>

            {spineOptions.length > 1 && (
              <div className="set-panel">
                <div className="section-title">Set</div>
                <select value={preparedSpine?.label ?? ""} onChange={(event) => selectSpineSet(event.target.value)}>
                  {spineOptions.map((option) => (
                    <option key={option.label} value={option.label}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="link-panel">
              <div className="section-title">Link</div>
              <div className="generated-link-row">
                <input
                  aria-label="Generated permanent preview link"
                  readOnly
                  value={
                    generatedPreviewUrl ||
                    (isPublishingLink ? "Creating permanent link..." : "Upload files and choose an animation to create a permanent link")
                  }
                />
                <button type="button" onClick={copyGeneratedLink} disabled={!generatedPreviewUrl} title="Copy link">
                  <Copy size={16} />
                </button>
              </div>
              <div className="link-actions">
                <button
                  type="button"
                  onClick={() => {
                    if (!preparedSpine || !animations.length || !activeAnimation) return;
                    void publishToGitHub(preparedSpine, animations, activeAnimation);
                  }}
                  disabled={(!currentLibraryEntry && Boolean(generatedPreviewUrl)) || !preparedSpine || !animations.length || !activeAnimation || isPublishingLink}
                >
                  {isPublishingLink ? <Loader2 className="spin" size={16} /> : <LinkIcon size={16} />}
                  {currentLibraryEntry ? "Save" : "Create"}
                </button>
                {generatedPreviewUrl ? (
                  <a href={generatedPreviewUrl} target="_blank" rel="noreferrer">
                    <ExternalLink size={16} />
                    Open
                  </a>
                ) : (
                  <button type="button" disabled>
                    <ExternalLink size={16} />
                    Open
                  </button>
                )}
                {generatedPreviewUrl ? (
                  <a href={generatedPreviewUrl} download={`${activeAnimation || "spine"}-preview.html`}>
                    <Download size={16} />
                    Download HTML
                  </a>
                ) : (
                  <button type="button" disabled>
                    <Download size={16} />
                    Download HTML
                  </button>
                )}
              </div>
              <p className="link-note">
                {copyStatus || (googleUser ? "This work is stored in your portfolio database." : "Google sign-in stores the work in your portfolio database.")}
              </p>
              {currentLibraryEntry?.sourceProof?.proofHash && (
                <div className="link-proof-row">
                  <span>Origin proof</span>
                  <code>{shortHash(currentLibraryEntry.sourceProof.proofHash, 12, 10)}</code>
                  <a href={currentLibraryEntry.sourceProofUrl || currentLibraryEntry.sourceProof.proofUrl} target="_blank" rel="noreferrer">
                    source
                  </a>
                  {currentLibraryEntry.blockchainAnchor?.anchorUrl && (
                    <a href={currentLibraryEntry.blockchainAnchor.anchorUrl} target="_blank" rel="noreferrer">
                      {currentLibraryEntry.blockchainAnchor.blockchain?.status === "submitted" ? "on-chain" : "anchor"}
                    </a>
                  )}
                </div>
              )}
            </div>

             {isEditPage && (
              <div className="card-size-panel">
                <div className="section-title">Size</div>
                <div className="card-size-grid">
                  {libraryCardSizeOptions.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={selectedCardSize === option.value ? "is-selected" : ""}
                      onClick={() => setSelectedCardSize(option.value)}
                      aria-pressed={selectedCardSize === option.value}
                    >
                      <strong>{option.label}</strong>
                      <span>{option.dimensions}</span>
                    </button>
                  ))}
                </div>
                <p className="link-note">
                  Save selected preview writes this size to the portfolio card. Auto uses the real WebM aspect ratio.
                </p>
              </div>
            )}

            <div className="animation-download-block">
              <div className="animation-download-title">Download animations</div>
              <div className="animation-download-row">
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "webm", "high")}
                  download
                >
                  <Download size={13} /> WebM · 1080p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "webm", "medium")}
                  download
                >
                  <Download size={13} /> WebM · 720p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "webm", "low")}
                  download
                >
                  <Download size={13} /> WebM · 360p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "mp4", "high")}
                  download
                >
                  <Download size={13} /> MP4 · 1080p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "mp4", "medium")}
                  download
                >
                  <Download size={13} /> MP4 · 720p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "mp4", "low")}
                  download
                >
                  <Download size={13} /> MP4 · 360p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "mov", "high")}
                  download
                >
                  <Download size={13} /> MOV α · 1080p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "mov", "medium")}
                  download
                >
                  <Download size={13} /> MOV α · 720p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "mov", "low")}
                  download
                >
                  <Download size={13} /> MOV α · 360p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "gif", "high")}
                  download
                >
                  <Download size={13} /> GIF α · 1080p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "gif", "medium")}
                  download
                >
                  <Download size={13} /> GIF α · 720p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "gif", "low")}
                  download
                >
                  <Download size={13} /> GIF α · 360p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "png", "high")}
                  download
                >
                  <Download size={13} /> PNG seq α · 1080p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "png", "medium")}
                  download
                >
                  <Download size={13} /> PNG seq α · 720p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "png", "low")}
                  download
                >
                  <Download size={13} /> PNG seq α · 360p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "mov", "high", true)}
                  download
                >
                  <Download size={13} /> All MOV α · 1080p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "gif", "high", true)}
                  download
                >
                  <Download size={13} /> All GIF α · 1080p
                </a>
                <a
                  className="animation-download-button"
                  href={buildAnimationDownloadUrl(currentLibraryEntry, activeAnimation, "png", "high", true)}
                  download
                >
                  <Download size={13} /> All PNG seq α · 1080p
                </a>
              </div>
            </div>
          </aside>
        </div>
      </section>
      {isLibraryOpen && (
        <div className={`library-modal ${isPortfolioMode ? "is-portfolio-mode" : ""}`} role="dialog" aria-modal="true" aria-label="Portfolio">
          <div className="library-modal-top">
            <div>
              <div className="library-kicker">ACCOUNT DATABASE</div>
              <h2>{isPortfolioMode ? "Portfolio gallery" : "Portfolio database"}</h2>
              <p className="library-modal-subtitle">
                {googleUser
                  ? `Signed in as ${accountDisplayName || googleUser.email}${accountDisplayName ? ` · ${googleUser.email}` : ""}`
                  : "Browser account is active. Sign in with Google to register and merge uploads."}
              </p>
            </div>
            <div className="library-modal-actions">
              {ownsLibraryEntries && (
                <button className="library-add-button" type="button" onClick={(event) => startNewLibraryEntry(event.currentTarget)} title="Add new animation card">
                  <Plus size={18} />
                </button>
              )}
              <button type="button" onClick={() => void loadLibrary()} disabled={isLibraryLoading} title="Refresh library">
                {isLibraryLoading ? <Loader2 className="spin" size={18} /> : <RefreshCw size={18} />}
              </button>
              <button type="button" onClick={() => { setIsLibraryOpen(false); setRecoverySecretToSave(""); }} title="Close library">
                <X size={18} />
              </button>
            </div>
          </div>

          {libraryError && <div className="library-error">{libraryError}</div>}

          {!googleUser && (
            <section className="anonymous-recovery-panel" aria-label="Anonymous library recovery">
              <div className="anonymous-recovery-copy">
                <strong>Anonymous library recovery</strong>
                <p>
                  Create a 256-bit recovery key before changing devices. Only its SHA-256 hash is stored with your library;
                  the key itself is shown once and is never saved in this browser. It remains valid until you rotate or revoke it.
                </p>
              </div>
              <div className="anonymous-recovery-actions">
                <button type="button" onClick={() => void createAnonymousRecoveryKey()} disabled={isRecoveryLoading || isLibraryLoading || libraryEntries.length === 0}>
                  {isRecoveryLoading ? <Loader2 className="spin" size={15} /> : <KeyRound size={15} />}
                  Create / rotate key
                </button>
                <button type="button" onClick={() => void revokeAnonymousRecoveryKey()} disabled={isRecoveryLoading}>
                  <ShieldOff size={15} />
                  Revoke key
                </button>
              </div>
              {recoverySecretToSave && (
                <div className="anonymous-recovery-secret" role="status">
                  <strong>Save this recovery key now</strong>
                  <code>{recoverySecretToSave}</code>
                  <div className="anonymous-recovery-secret-actions">
                    <button type="button" onClick={() => void copyAnonymousRecoveryKey()}>
                      <Copy size={15} /> Copy key
                    </button>
                    <a
                      href={`data:text/plain;charset=utf-8,${encodeURIComponent(recoverySecretToSave)}`}
                      download="spine-link-recovery-key.txt"
                    >
                      <Download size={15} /> Download key
                    </a>
                  </div>
                </div>
              )}
              <form
                className="anonymous-recovery-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void recoverAnonymousLibrary();
                }}
              >
                <label htmlFor="spine-anonymous-recovery-key">Restore an existing library</label>
                <input
                  id="spine-anonymous-recovery-key"
                  type="password"
                  value={recoverySecretInput}
                  onChange={(event) => setRecoverySecretInput(event.currentTarget.value)}
                  placeholder="Paste your 43-character recovery key"
                  autoComplete="off"
                  maxLength={43}
                />
                <button type="submit" disabled={isRecoveryLoading || recoverySecretInput.trim().length !== 43}>
                  {isRecoveryLoading ? <Loader2 className="spin" size={15} /> : <KeyRound size={15} />}
                  Restore library
                </button>
              </form>
              <div className="anonymous-push-consent">
                <label>
                  <input
                    type="checkbox"
                    checked={isPushConsentChecked}
                    onChange={(event) => setIsPushConsentChecked(event.currentTarget.checked)}
                    disabled={isRecoveryLoading}
                  />
                  I consent to upload-status and recovery push notifications.
                </label>
                <div className="anonymous-recovery-actions">
                  <button
                    type="button"
                    onClick={() => void enableAnonymousPushNotifications()}
                    disabled={isRecoveryLoading || !isPushConsentChecked || (recoverySecretToSave || recoverySecretInput.trim()).length !== 43}
                  >
                    Enable push notifications
                  </button>
                  <button
                    type="button"
                    onClick={() => void revokeAnonymousPushNotifications()}
                    disabled={isRecoveryLoading}
                  >
                    Revoke push subscription
                  </button>
                </div>
                <p>Permission is requested only after you choose Enable. Your recovery key is used once to verify ownership and is never stored by this browser. The push endpoint is HMAC-indexed and the encrypted subscription is linked only to your verified uploads. Messages contain generic upload-status or recovery updates; revoke access here at any time.</p>
              </div>
              {recoveryError && <div className="library-error">{recoveryError}</div>}
              {recoveryStatus && <div className="anonymous-recovery-status" role="status">{recoveryStatus}</div>}
            </section>
          )}

          {ownsLibraryEntries && (
            <div className="library-profile-settings">
              <div className="library-profile-settings-copy">
                <form
                  className="account-name-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveAccountDisplayName();
                  }}
                >
                  <label htmlFor="spine-account-name">Account name</label>
                  <input
                    id="spine-account-name"
                    type="text"
                    value={profileNameInput}
                    onChange={(event) => setProfileNameInput(event.currentTarget.value)}
                    placeholder="Spine creator"
                    maxLength={80}
                    autoComplete="name"
                  />
                  <button type="submit" disabled={isSavingProfileName || !cleanAccountDisplayName(profileNameInput)}>
                    {isSavingProfileName ? <Loader2 className="spin" size={15} /> : <Save size={15} />}
                    {isSavingProfileName ? "Saving" : "Save"}
                  </button>
                </form>
                {!isEditPage && <div className="section-title">{isPortfolioMode ? "Portfolio link" : "Library link"}</div>}
                <strong>{isPortfolioMode ? "Public portfolio link" : "Private library link"}</strong>
                <a href={publicLibraryUrl} target="_blank" rel="noreferrer">
                  {publicLibraryUrl}
                </a>
                <span>
                  {isPortfolioMode
                    ? "Public portfolio mode is indexable, has real likes and views, can appear in the showcase, and publishes visible works to World SPINE ARCHIVE."
                    : "Library mode is private by default: it stores uploaded works for the owner and is not listed through the site or Google like public portfolios."}
                </span>
                {profileVisibilityStatus && <em>{profileVisibilityStatus}</em>}
              </div>
              <div className="library-profile-settings-actions">
                <button
                  className={`portfolio-mode-button ${isPortfolioMode ? "active" : ""}`}
                  type="button"
                  onClick={() => {
                    void updateOwnerPortfolioMode(!isPortfolioMode);
                  }}
                  aria-pressed={isPortfolioMode}
                  title={isPortfolioMode ? "Switch to library mode" : "Switch to portfolio mode"}
                >
                  {isPortfolioMode ? <FileArchive size={17} /> : <Layers size={17} />}
                  <span className="action-label">{isPortfolioMode ? "Library" : "Portfolio"}</span>
                </button>
                <button type="button" onClick={copyPublicLibraryLink} title="Copy profile link">
                  <Copy size={17} />
                  <span className="action-label">Copy</span>
                </button>
                <button
                  className={!showProfileOnSharedPages ? "active" : ""}
                  type="button"
                  onClick={() => void updateSharedProfileVisibility(!showProfileOnSharedPages)}
                  aria-pressed={!showProfileOnSharedPages}
                  title={showProfileOnSharedPages ? "Hide my name" : "Show my name"}
                >
                  {showProfileOnSharedPages ? <EyeOff size={17} /> : <Eye size={17} />}
                  <span className="action-label">{showProfileOnSharedPages ? "Hide name" : "Show name"}</span>
                </button>
              </div>
            </div>
          )}

          {isPortfolioMode && (
            <div className="portfolio-gallery-tools" aria-label="Portfolio gallery controls">
              <div className="portfolio-stat">
                <strong>{portfolioStats.total}</strong>
                <span>works</span>
              </div>
              <div className="portfolio-stat">
                <strong>{portfolioStats.visible}</strong>
                <span>public</span>
              </div>
              <div className="portfolio-stat">
                <strong>{portfolioStats.animations}</strong>
                <span>animations</span>
              </div>
              <input
                type="search"
                value={portfolioSearch}
                onChange={(event) => setPortfolioSearch(event.target.value)}
                placeholder="Search portfolio"
                aria-label="Search portfolio"
              />
              <select value={portfolioFilter} onChange={(event) => setPortfolioFilter(event.target.value as typeof portfolioFilter)} aria-label="Filter portfolio">
                <option value="all">All works</option>
                <option value="visible">Public only</option>
                <option value="hidden">Hidden only</option>
              </select>
              <select value={portfolioSort} onChange={(event) => setPortfolioSort(event.target.value as typeof portfolioSort)} aria-label="Sort portfolio">
                <option value="curated">Curated</option>
                <option value="newest">Newest</option>
                <option value="name">Name A-Z</option>
              </select>
            </div>
          )}

          {isLibraryLoading && libraryEntries.length === 0 ? (
            <div className="library-empty">
              <Loader2 className="spin" size={26} />
              <span>Loading history</span>
            </div>
          ) : libraryEntries.length === 0 ? (
            <div className="library-empty">
              <Layers size={28} />
              <span>No uploads yet</span>
            </div>
          ) : (
            <div className="library-grid" ref={libraryGridRef}>
              {(isPortfolioMode ? visiblePortfolioEntries : libraryEntries).map((entry, index) => {
                const previewUrl = previewUrlForEntry(entry.id, entry.defaultAnimation);
                const editUrl = new URL(`/?edit=${encodeURIComponent(entry.id)}`, window.location.origin).toString();
                const uploadedDate = entry.uploadedAt ? new Date(entry.uploadedAt) : null;
                const bestWebmPreview = ownEntryWebm(entry.webmPreviewMedium || entry.webmPreview || entry.webmPreviewLow);
                const webmPreviewUrl = isWebmPreview(bestWebmPreview)
                  ? withAssetVersion(bestWebmPreview, assetVersionForLibraryEntry(entry, "webm"))
                  : derivedLibraryAssetUrl(entry, [".webm"]);
                const safeThumbnail = withAssetVersion(safeLibraryAssetUrl(entry.thumbnail || ""), assetVersionForLibraryEntry(entry, "thumbnail"));
                const bestWebpPoster = firstUsablePoster(
                  entry.webpPosterMedium,
                  entry.webpPoster,
                  entry.webpPosterLow,
                  entry.thumbnailPoster,
                );
                const safePoster =
                  withAssetVersion(safeLibraryAssetUrl(bestWebpPoster), assetVersionForLibraryEntry(entry, "poster")) ||
                  derivedLibraryAssetUrl(entry, [".webp", ".png", ".jpg", ".jpeg"]);
                const isGifThumbnail = entry.thumbnailType === "gif" || /^data:image\/gif;base64,/i.test(entry.thumbnail || "");
                const posterCandidates = Array.from(
                  new Set(
                    [
                      isGifThumbnail ? "" : safePoster,
                      isGifThumbnail ? "" : safeThumbnail,
                      derivedLibraryAssetUrl(entry, [".webp"]),
                      // Canonical name written by the exporter for every entry.
                      // Some stored thumbnail/thumbnailPoster values point at a
                      // per-animation file that was deleted later, so this is the
                      // final candidate before a card is left posterless.
                      `/assets/library/${encodeURIComponent(entry.id)}/preview.webp`,
                    ].filter((value) => Boolean(value) && !isBlockedPosterUrl(value)),
                  ),
                );
                const thumbnailForCard = posterCandidates[posterAttempt[entry.id] ?? 0] || "";
                const advancePoster = () =>
                  setPosterAttempt((previous) => {
                    const next = (previous[entry.id] ?? 0) + 1;
                    return next < posterCandidates.length ? { ...previous, [entry.id]: next } : previous;
                  });
                const entryMetric = entryMetrics[entry.id] ?? emptyEntryMetric();
                const likedEntry = Boolean(entryMetric.liked);
                const likeCount = entryMetric.likes;
                const shouldIgnoreCardOpen = (target: EventTarget | null) =>
                  target instanceof HTMLElement &&
                  Boolean(target.closest(".library-card-actions, .library-card-order-actions, .portfolio-like-button"));
                return (
                  <div
                    className={`library-card-shell ${libraryCardSizeClass(entry, index)}${entry.hiddenFromPublicLibrary ? " is-hidden" : ""}`}
                    key={entry.id}
                    data-card-size-mode={entry.cardSize && entry.cardSize !== "auto" ? "manual" : "auto"}
                    style={{
                      "--library-card-offset": `${(index % 4) * 18}px`,
                      ...(thumbnailForCard ? { "--library-thumbnail": `url(${thumbnailForCard})` } : {}),
                    } as React.CSSProperties}
                  >
                    <div
                      className="library-card"
                    onClickCapture={(event) => {
                      if (shouldIgnoreCardOpen(event.target)) return;
                      event.preventDefault();
                      void openDetailModal(entry);
                    }}
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      if (shouldIgnoreCardOpen(event.target)) return;
                      event.preventDefault();
                      void openDetailModal(entry);
                    }}
                    tabIndex={0}
                  >
                    {isPortfolioMode && (
                      <button
                        className={`portfolio-like-button ${likedEntry ? "is-liked" : ""}`}
                        type="button"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          void toggleEntryLike(entry);
                        }}
                        aria-pressed={likedEntry}
                        title={likedEntry ? "Liked" : "Like"}
                      >
                        <Heart size={18} fill={likedEntry ? "currentColor" : "none"} />
                        <span>{likeCount}</span>
                      </button>
                    )}
                    <div className="library-card-link" role="link" aria-label={`Edit ${entry.title || entry.id}`}>
                    <div className="library-card-visual">
                      <img
                        src={thumbnailForCard || undefined}
                        className="library-card-poster-img"
                        style={{ display: 'none' }}
                        alt=""
                        onError={thumbnailForCard ? advancePoster : undefined}
                      />
                      <video
                        className="library-card-webm"
                        src={videosEnabled ? (webmPreviewUrl || undefined) : undefined}
                        poster={thumbnailForCard || undefined}
                        onError={thumbnailForCard ? advancePoster : undefined}
                        muted
                        playsInline
                        preload="none"
                        aria-hidden="true"
                        onLoadedMetadata={(event) => applyLibraryCardVideoAspect(event.currentTarget)}
                      />
                      <Layers size={24} />
                      <span>{entry.animations?.length ?? 0}</span>
                    </div>
                    <div className="library-card-body">
                      <div className="library-card-title-row">
                        <strong>{entry.title || entry.id}</strong>
                        <span className="library-card-date">
                          <Calendar size={13} />
                          {uploadedDate && !Number.isNaN(uploadedDate.getTime())
                            ? `${uploadedDate.toLocaleDateString()} ${uploadedDate.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                            : "Saved"}
                        </span>
                      </div>
                      {isPortfolioMode && entry.note && <p>{entry.note}</p>}
                      <div className="library-card-meta">
                        <span>
                          <Eye size={13} />
                          {entryMetric.views} views
                        </span>
                        <span>{entry.files?.length ?? 0} files</span>
                      </div>
                    </div>
                    </div>
                    </div>
                    {entry.canEdit === true && (
                      <>
                        <div className="library-card-actions" aria-label={`${entry.title || entry.id} actions`}>
                          <a href={editUrl}>Edit</a>
                          <button type="button" onClick={() => void updateLibraryEntryVisibility(entry, !entry.hiddenFromPublicLibrary)}>
                            {entry.hiddenFromPublicLibrary ? "Show" : "Hide"}
                          </button>
                          <button type="button" onClick={() => void copyLibraryEntryLink(previewUrl)}>Link</button>
                          <button className="danger" type="button" onClick={() => void deleteLibraryEntry(entry)}>Delete</button>
                        </div>
                        <div className="library-card-order-actions" aria-label={`${entry.title || entry.id} order`}>
                          <button type="button" onClick={() => void moveLibraryEntry(entry, "up")} disabled={index === 0}>
                            Up
                          </button>
                          <button type="button" onClick={() => void moveLibraryEntry(entry, "down")} disabled={index === libraryEntries.length - 1}>
                            Down
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
      <DetailModalInner />
      {isDragging && (
        <div className="page-drop-overlay" aria-hidden="true">
          <div className="page-drop-overlay-card">
            <strong>Drop anywhere to add a Spine animation</strong>
            <span>JSON or SKEL, atlas, and textures.</span>
          </div>
        </div>
      )}
      <a className="site-credit" href="https://t.me/vladleopold" target="_blank" rel="noreferrer">
        by leopold
      </a>
    </main>
  );
}
