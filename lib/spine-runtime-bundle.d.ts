export interface SpineRuntimeBundleCheck {
  status: "waiting" | "invalid" | "ready";
  skeletons: string[];
  atlases: string[];
  textures: string[];
  required: string[];
  missing: string[];
  unexpected: string[];
  error: string;
}

export function mergeSpineUploadFiles(existing?: File[], incoming?: File[]): File[];
export function extractSpineAtlasPages(text: string): string[];
export function inspectSpineRuntimeBundle(files?: File[]): Promise<SpineRuntimeBundleCheck>;
export function expandSpineZipFiles(files?: File[]): Promise<File[]>;
