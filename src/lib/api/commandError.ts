import type {
  RemoteMetadata,
  SaveConflictDetails,
} from "./api";

export function commandErrorMessage(error: unknown) {
  if (typeof error === "string") {
    return error;
  }
  if (error && typeof error === "object" && "message" in error) {
    return String((error as { message: unknown }).message);
  }

  try {
    return String(error);
  } catch {
    return "Unknown error";
  }
}

export function commandErrorKind(error: unknown) {
  if (!error || typeof error !== "object" || !("kind" in error)) {
    return "";
  }
  return typeof error.kind === "string" ? error.kind : "";
}

export function saveConflictDetailsFromCommandError(
  error: unknown,
): SaveConflictDetails | null {
  if (!error || typeof error !== "object" || !("details" in error)) {
    return null;
  }
  return isSaveConflictDetails(error.details) ? error.details : null;
}

export function openFileCommandErrorMessage(
  error: unknown,
  getMessage: (error: unknown) => string = commandErrorMessage,
) {
  const message = getMessage(error);
  switch (commandErrorKind(error)) {
    case "binaryFile":
      return `Binary file blocked: ${message}`;
    case "unsupportedEncoding":
      return `Unsupported encoding: ${message}`;
    default:
      return message;
  }
}

export function isSaveConflictDetails(
  value: unknown,
): value is SaveConflictDetails {
  if (!value || typeof value !== "object") {
    return false;
  }
  const details = value as Partial<SaveConflictDetails>;
  return isRemoteMetadata(details.expectedMetadata)
    && isRemoteMetadata(details.currentMetadata);
}

export function isRemoteMetadata(value: unknown): value is RemoteMetadata {
  if (!value || typeof value !== "object") {
    return false;
  }
  const metadata = value as Partial<RemoteMetadata>;
  return isRemoteFileKind(metadata.kind)
    && isFiniteNumber(metadata.size)
    && isNullableFiniteNumber(metadata.mtimeMs)
    && isNullableFiniteNumber(metadata.permissions)
    && isNullableFiniteNumber(metadata.uid)
    && isNullableFiniteNumber(metadata.gid);
}

function isRemoteFileKind(value: unknown): value is RemoteMetadata["kind"] {
  return value === "file"
    || value === "directory"
    || value === "symlink"
    || value === "other";
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value);
}
