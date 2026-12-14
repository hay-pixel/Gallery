export const MediaType = {
  photo: "photo",
  video: "video",
  audio: "audio",
  unknown: "unknown",
};

export const SortBy = {
  default: "default",
  creationTime: "creationTime",
  modificationTime: "modificationTime",
  mediaType: "mediaType",
  width: "width",
  height: "height",
  duration: "duration",
};

export async function getPermissionsAsync() {
  return { status: "granted", accessPrivileges: "all", canAskAgain: true };
}

export async function requestPermissionsAsync() {
  return { status: "granted", accessPrivileges: "all", canAskAgain: true };
}

export async function getAssetsAsync() {
  return { assets: [], endCursor: "", hasNextPage: false, totalCount: 0 };
}

export default {
  MediaType,
  SortBy,
  getPermissionsAsync,
  requestPermissionsAsync,
  getAssetsAsync,
};
