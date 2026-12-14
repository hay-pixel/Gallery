export async function readAsStringAsync(_uri: string) {
  return "";
}

export async function writeAsStringAsync(_uri: string, _contents: string) {}

export async function deleteAsync(_uri: string) {}

export const documentDirectory = "file:///mock-document/";
export const cacheDirectory = "file:///mock-cache/";

export default {
  readAsStringAsync,
  writeAsStringAsync,
  deleteAsync,
  documentDirectory,
  cacheDirectory,
};
