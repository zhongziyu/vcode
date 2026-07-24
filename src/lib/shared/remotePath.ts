export function parentRemotePath(path: string) {
  if (!path || path === "/") {
    return "/";
  }

  if (path === ".") {
    return "/";
  }

  const normalized = normalizeRemotePath(path);
  const slashIndex = normalized.lastIndexOf("/");

  if (slashIndex < 0) {
    return ".";
  }

  if (slashIndex === 0) {
    return "/";
  }

  return normalized.slice(0, slashIndex);
}

export function basenameRemotePath(path: string) {
  const normalized = normalizeRemotePath(path);

  if (!normalized || normalized === "/") {
    return "/";
  }

  const slashIndex = normalized.lastIndexOf("/");
  if (slashIndex < 0) {
    return normalized;
  }

  return normalized.slice(slashIndex + 1) || normalized;
}

export function isRemotePathInside(path: string, possibleParent: string) {
  const parent = possibleParent.endsWith("/")
    ? possibleParent
    : `${possibleParent}/`;
  return path.startsWith(parent);
}

export function isSameOrNestedRemotePath(path: string, possibleParent: string) {
  return path === possibleParent || isRemotePathInside(path, possibleParent);
}

function normalizeRemotePath(path: string) {
  if (!path) {
    return path;
  }

  if (path === "/" || path === ".") {
    return path;
  }

  const normalized = path.replace(/\/+$/, "");
  return normalized || "/";
}
