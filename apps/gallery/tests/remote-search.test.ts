import { describe, expect, it } from "vitest";
import { decodeRemoteNatural, decodeRemoteHits } from "../lib/edge/remote-search";
const hash = "sha256:" + "a".repeat(64);
const match = {asset_id: hash,content_hash: hash,score: 0.75,index_id:"verified-index",modality:"video",moment:{segment_id:"segment-1",start_ms:100,end_ms:200}};
describe("server-side search result boundary", () => {
  it("preserves verified canonical identity, score and video moment", () => {
    expect(decodeRemoteNatural({available:true,provider:{is_fixture:false},results:[match]})).toEqual([expect.objectContaining({assetId:hash,contentHash:hash,score:0.75,indexId:"verified-index",modality:"video",startMs:100,endMs:200})]);
  });
  it("does not accept fixture or unavailable results as real inference", () => {
    expect(() => decodeRemoteNatural({available:true,provider:{is_fixture:true},results:[match]})).toThrow();
    expect(() => decodeRemoteNatural({available:false,results:[]})).toThrow();
  });
  it("rejects mismatched identities and invalid scores", () => {
    expect(() => decodeRemoteHits([{...match,content_hash:"sha256:"+"b".repeat(64)}])).toThrow();
    expect(() => decodeRemoteHits([{...match,score:2}])).toThrow();
  });
});
