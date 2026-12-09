// Legacy thumbnails were generated from the page at request time. Remote variants
// carry their own immutable SHA; their ETag must match the signed grant exactly.
export function readerImageEtag(sha: string, thumbnail: boolean, remote: boolean): string {
  return '"' + sha + (thumbnail && !remote ? '-thumb-v1' : '') + '"';
}
