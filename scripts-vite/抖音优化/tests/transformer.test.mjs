import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createViteTestRuntime } from "./helpers/testRuntime.mjs";

let runtime;
let AwemeInfoTransformer;

before(async () => {
  runtime = await createViteTestRuntime();
  ({ AwemeInfoTransformer } = await runtime.load("/src/main/video/filter/AwemeInfoTransformer.ts"));
});

after(async () => {
  await runtime?.close();
});

describe("AwemeInfoTransformer", () => {
  it("sets isMixInfo=true for both network mix_info and DOM mixInfo, and false when empty/absent", () => {
    const transformer = new AwemeInfoTransformer();

    const networkWithMix = transformer.parseAwemeInfoDictData(
      {
        aweme_id: "1001",
        desc: "合集视频",
        mix_info: {
          mix_name: "精选合集",
          desc: "合集简介",
        },
      },
      "network"
    );
    assert.equal(networkWithMix.isMixInfo, true);
    assert.equal(networkWithMix.mixInfoName, "精选合集");
    assert.equal(networkWithMix.mixInfoDesc, "合集简介");

    const networkEmptyMix = transformer.parseAwemeInfoDictData(
      {
        aweme_id: "1002",
        desc: "空合集对象",
        mix_info: {},
      },
      "network"
    );
    assert.equal(networkEmptyMix.isMixInfo, false);

    const domWithMix = transformer.parseAwemeInfoDictData(
      {
        awemeId: "2001",
        awemeType: 0,
        desc: "DOM合集视频",
        authorInfo: null,
        stats: { collectCount: 0, commentCount: 0, diggCount: 0, shareCount: 0, playCount: 0 },
        video: { width: 1080, height: 1920, duration: 10000, bitRateList: [], coverUrlList: [] },
        mixInfo: {
          mixName: "DOM合集",
          desc: "DOM合集描述",
        },
      },
      "dom"
    );
    assert.equal(domWithMix.isMixInfo, true);
    assert.equal(domWithMix.mixInfoName, "DOM合集");
    assert.equal(domWithMix.mixInfoDesc, "DOM合集描述");
  });

  it("extracts DOM bitrate backUrl from playAddr { src }[] objects without dropping backups", () => {
    const transformer = new AwemeInfoTransformer();
    const converted = transformer.parseAwemeInfoDictData(
      {
        awemeId: "2002",
        awemeType: 0,
        desc: "DOM码率测试",
        authorInfo: null,
        stats: { collectCount: 0, commentCount: 0, diggCount: 0, shareCount: 0, playCount: 0 },
        video: {
          width: 1920,
          height: 1080,
          duration: 15000,
          coverUrlList: ["https://cdn.example.com/cover.jpg"],
          bitRateList: [
            {
              width: 1920,
              height: 1080,
              fps: 60,
              bitRate: 4000,
              dataSize: 12000000,
              format: "mp4",
              isH265: 1,
              gearName: "normal_1080_0",
              qualityType: 1,
              playApi: "https://cdn.example.com/main.mp4",
              playAddr: [
                { src: "https://cdn.example.com/main.mp4" },
                { src: "https://cdn-b.example.com/backup1.mp4" },
                { src: "https://cdn-c.example.com/backup2.mp4" },
                { src: "https://cdn-b.example.com/backup1.mp4" },
              ],
            },
          ],
        },
      },
      "dom"
    );

    assert.equal(converted.videoBitRateList.length, 1);
    assert.equal(converted.videoBitRateList[0].url, "https://cdn.example.com/main.mp4");
    assert.deepEqual(converted.videoBitRateList[0].backUrl, [
      "https://cdn-b.example.com/backup1.mp4",
      "https://cdn-c.example.com/backup2.mp4",
    ]);
  });

  it("preserves distinct codec/format/qualityType bitrates while deduplicating identical keys", () => {
    const transformer = new AwemeInfoTransformer();
    const converted = transformer.parseAwemeInfoDictData(
      {
        aweme_id: "3001",
        desc: "多编码码率测试",
        video: {
          width: 1920,
          height: 1080,
          duration: 12000,
          cover: { url_list: ["https://cdn.example.com/cover.jpg"] },
          bit_rate: [
            {
              bit_rate: 3000,
              FPS: 60,
              format: "mp4",
              gear_name: "h264_small",
              is_h265: 0,
              quality_type: 1,
              play_addr: { width: 1920, height: 1080, data_size: 5000000, url_list: ["https://cdn/h264-small.mp4"] },
            },
            {
              bit_rate: 4500,
              FPS: 60,
              format: "mp4",
              gear_name: "h264_large",
              is_h265: 0,
              quality_type: 1,
              play_addr: { width: 1920, height: 1080, data_size: 8000000, url_list: ["https://cdn/h264-large.mp4"] },
            },
            {
              bit_rate: 4500,
              FPS: 60,
              format: "mp4",
              gear_name: "h264_same_size_dup",
              is_h265: 0,
              quality_type: 1,
              play_addr: { width: 1920, height: 1080, data_size: 8000000, url_list: ["https://cdn/h264-dup.mp4"] },
            },
            {
              bit_rate: 3500,
              FPS: 60,
              format: "mp4",
              gear_name: "h265_mp4",
              is_h265: 1,
              quality_type: 1,
              play_addr: { width: 1920, height: 1080, data_size: 6000000, url_list: ["https://cdn/h265.mp4"] },
            },
            {
              bit_rate: 3600,
              FPS: 60,
              format: "dash",
              gear_name: "h265_dash",
              is_h265: 1,
              quality_type: 1,
              play_addr: { width: 1920, height: 1080, data_size: 5500000, url_list: ["https://cdn/h265.dash"] },
            },
            {
              bit_rate: 4200,
              FPS: 60,
              format: "mp4",
              gear_name: "h265_hdr_quality",
              is_h265: 1,
              quality_type: 72,
              play_addr: { width: 1920, height: 1080, data_size: 7000000, url_list: ["https://cdn/h265-hdr.mp4"] },
            },
          ],
        },
      },
      "network"
    );

    // 4 unique (width, height, fps, format, isH265, qualityType) buckets remain
    assert.equal(converted.videoBitRateList.length, 4);
    const urls = converted.videoBitRateList.map((item) => item.url);
    assert.ok(urls.includes("https://cdn/h264-large.mp4"));
    assert.ok(!urls.includes("https://cdn/h264-small.mp4"));
    assert.ok(!urls.includes("https://cdn/h264-dup.mp4"));
    assert.ok(urls.includes("https://cdn/h265.mp4"));
    assert.ok(urls.includes("https://cdn/h265.dash"));
    assert.ok(urls.includes("https://cdn/h265-hdr.mp4"));
  });

  it("handles account_cert_info='null', missing DOM stats/video, empty playApi fallback, and exposes originDesc in template", () => {
    const transformer = new AwemeInfoTransformer();
    assert.equal(Object.prototype.hasOwnProperty.call(transformer.getTemplateData(), "originDesc"), true);

    const nullCertNet = transformer.parseAwemeInfoDictData(
      {
        aweme_id: "3002",
        desc: "正文 #话题",
        author: { nickname: "作者", account_cert_info: "null" },
      },
      "network"
    );
    assert.equal(nullCertNet.authorAccountCertInfo, "");

    // Live card DOM awemeInfo without `stats` or `video` must not throw.
    const sparseLiveDom = transformer.parseAwemeInfoDictData(
      {
        awemeId: "3003",
        desc: "直播卡片",
        authorInfo: { nickname: "主播" },
      },
      "dom"
    );
    assert.equal(sparseLiveDom.collectCount, 0);
    assert.equal(sparseLiveDom.diggCount, 0);
    assert.equal(sparseLiveDom.duration, undefined);

    // DOM bitRateList with empty playApi must promote first valid playAddr.src to main `url`.
    const fallbackDom = transformer.parseAwemeInfoDictData(
      {
        awemeId: "3004",
        desc: "DOM 回退主地址",
        stats: { collectCount: 1, commentCount: 2, diggCount: 3, shareCount: 4 },
        video: {
          width: 1080,
          height: 1920,
          duration: 5000,
          bitRateList: [
            {
              bitRate: 1000,
              dataSize: 10000,
              format: "mp4",
              isH265: 0,
              fps: 30,
              gearName: "normal",
              qualityType: 1,
              width: 1080,
              height: 1920,
              playApi: "",
              playAddr: [
                { src: "https://cdn.example.com/fallback-main.mp4" },
                { src: "https://cdn.example.com/b2.mp4" },
              ],
            },
          ],
        },
      },
      "dom"
    );
    assert.equal(fallbackDom.videoBitRateList[0].url, "https://cdn.example.com/fallback-main.mp4");
    assert.deepEqual(fallbackDom.videoBitRateList[0].backUrl, ["https://cdn.example.com/b2.mp4"]);
  });
});
