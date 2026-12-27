"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const packageJson = require("../package.json");
const {
  main,
  buildRules,
  buildRuleProviders,
  buildRegionFilters,
  GROUP,
  STUN_CN,
  AD_ALLOWLIST,
  ICONS,
  SERVICE_DEFS,
} = require("../JS/Stele.js");

const steleSource = fs.readFileSync(require.resolve("../JS/Stele.js"), "utf8");
const readme = fs.readFileSync(require.resolve("../README.md"), "utf8");
const example = fs.readFileSync(
  require.resolve("../examples/minimal-mihomo.yaml"),
  "utf8",
);

assert.equal(
  steleSource.split(/\r?\n/, 1)[0],
  `// Version: ${packageJson.version}`,
);
// update-version.mjs owns the format; lock it here so a hand edit cannot drift
// back to the old run-on timestamp.
assert.match(
  packageJson.version,
  /^\d{4}\.\d{2}\.\d{2}\.\d{4}$/,
  `version should read as YYYY.MM.DD.HHMM, got ${packageJson.version}`,
);
// update-version.mjs rewrites the README pin to a commit SHA, so accept a tag or a SHA.
assert.match(
  readme,
  /raw\.githubusercontent\.com\/lxy-l\/stele\/(?:v[^/\s]+|[0-9a-f]{40})\/JS\/Stele\.js/,
);

// Docs and example drift silently unless a test locks them to the code:
// every generated service group must be listed in the README, and the
// example must keep the DNS contract the README describes.
for (const service of SERVICE_DEFS) {
  assert(
    readme.includes(`- ${service.name}\n`),
    `README services list is missing ${service.name}`,
  );
}
assert.match(example, /https:\/\/1\.1\.1\.1\/dns-query#Proxy/);
assert.match(example, /"geosite:cn,private":/);
assert.match(example, /proxy-server-nameserver:/);
assert.match(example, /- name: Proxy\n/);
assert.match(example, /- MATCH,Proxy\n/);
assert(!example.includes("MATCH,PROXY"), "example group is Proxy, not PROXY");

function proxy(name, extra = {}) {
  return { name, type: "ss", server: "127.0.0.1", port: 443, ...extra };
}

function groupByName(result, name) {
  return result["proxy-groups"].find((group) => group.name === name);
}

function ruleIndex(prefix) {
  return buildRules().findIndex((rule) => rule.startsWith(prefix));
}

{
  const input = {
    "mixed-port": 7890,
    dns: { enable: true, "enhanced-mode": "fake-ip" },
    tun: { enable: true, stack: "mixed" },
    "external-controller": "127.0.0.1:9090",
    proxies: [proxy("🇯🇵 JP-01"), proxy("🇺🇸 US-01")],
  };
  const output = main(input);
  assert.equal(output["mixed-port"], 7890);
  assert.deepEqual(output.dns, input.dns);
  assert.deepEqual(output.tun, input.tun);
  assert.equal(output["external-controller"], input["external-controller"]);
  assert.equal(output.mode, "rule");
}

{
  const output = main({
    proxies: [
      proxy("🇨🇳 China-01"),
      proxy("🇭🇰 HK-01"),
      proxy("台湾 TW-01"),
      proxy("🇺🇸 US-01"),
      proxy("日本 JP-01"),
      proxy("新加坡 SG-01"),
      proxy("德国 DE-01"),
      proxy("韩国 KR-01"),
    ],
  });
  assert.deepEqual(groupByName(output, "CN").proxies, ["🇨🇳 China-01", "🇭🇰 HK-01", "台湾 TW-01"]);
  assert.deepEqual(groupByName(output, "US").proxies, ["🇺🇸 US-01"]);
  assert.deepEqual(groupByName(output, "JP").proxies, ["日本 JP-01"]);
  assert.deepEqual(groupByName(output, "SG").proxies, ["新加坡 SG-01"]);
  assert.deepEqual(groupByName(output, "Other").proxies, ["德国 DE-01", "韩国 KR-01"]);
}

{
  const output = main({
    proxies: [proxy("US-01"), proxy("US-02"), proxy("JP-01")],
  });
  assert.equal(groupByName(output, "US").type, "url-test");
  assert.equal(groupByName(output, "US").interval, 600);
  assert.equal(groupByName(output, "JP").type, "select");
}

{
  const output = main({ proxies: [proxy("US-01"), proxy("JP-01"), proxy("DE-01")] });
  const names = output["proxy-groups"].map((group) => group.name);
  for (const oldName of ["⚡ Global-Auto", "🛟 Global-Fallback", "🖥️ All-Nodes", "🧭 PROXY-Gate", "🤖 AI"]) {
    assert(!names.includes(oldName), `unexpected old group: ${oldName}`);
  }
  assert(groupByName(output, GROUP.proxy));
  assert(groupByName(output, GROUP.final));
  assert.equal(output.rules.at(-1), `MATCH,${GROUP.final}`);
}

{
  const output = main({
    proxies: [proxy("JP-01"), proxy("SG-01"), proxy("US-01"), proxy("CN-01"), proxy("DE-01")],
  });
  assert.deepEqual(groupByName(output, GROUP.applePush).proxies, [
    GROUP.apnsFallback,
    GROUP.proxy,
    "DIRECT",
    "CN",
    "US",
    "JP",
    "SG",
    "Other",
  ]);
  // Non-mainland exits first: mainland APNs selectively drops overseas-app
  // pushes, so CN and DIRECT are last resorts only.
  assert.deepEqual(groupByName(output, GROUP.apnsFallback).proxies, [
    "US",
    "JP",
    "SG",
    "Other",
    "CN",
    "DIRECT",
  ]);
  assert.equal(groupByName(output, GROUP.apnsFallback).type, "fallback");
}

{
  const output = main({ proxies: [proxy("US-01"), proxy("JP-01"), proxy("SG-01"), proxy("CN-01"), proxy("DE-01")] });
  const names = new Set(output["proxy-groups"].map((group) => group.name));
  for (const service of SERVICE_DEFS) assert(names.has(service.name), service.name);
  assert(names.has("Apple Push"));
  assert(names.has("APNs-Fallback"));
}

{
  const output = main({ proxies: [proxy("US-01")] });
  assert.deepEqual(groupByName(output, "OpenAI").proxies, ["US", "Proxy"]);
  assert(!output["proxy-groups"].some((group) => group.name === "Bilibili"));
  assert(buildRules().includes("RULE-SET,RS_Bilibili,DIRECT"));
}

{
  assert(ruleIndex("DOMAIN-SUFFIX,push.apple.com") < ruleIndex("RULE-SET,RS_Apple,"));
  // PCC pins must precede RS_Apple, whose +.apple.com covers all three.
  for (const pin of ["DOMAIN-SUFFIX,issuer.apple.com,Apple AI", "DOMAIN,ropes.apple.com,Apple AI", "DOMAIN-SUFFIX,app.apple.com,Apple AI", "DOMAIN-SUFFIX,safebrowsing.apple,Apple AI"]) {
    assert(buildRules().includes(pin), pin);
    assert(ruleIndex(pin) < ruleIndex("RULE-SET,RS_Apple,"), pin);
  }
  // Every APNs form (domain, Akamai CNAME target, bare IP on the official
  // ranges) must be claimed before RS_AppleIP can hand it to the Apple group.
  assert(ruleIndex("DOMAIN-SUFFIX,courier-push-apple.com.akadns.net") < ruleIndex("RULE-SET,RS_AppleIP,"));
  assert(ruleIndex("IP-CIDR,17.57.144.0/22,") < ruleIndex("RULE-SET,RS_AppleIP,"));
  assert(ruleIndex("IP-CIDR,17.57.144.0/22,") < ruleIndex("RULE-SET,RS_Ads,"));
  assert(ruleIndex("RULE-SET,RS_YouTube,") < ruleIndex("RULE-SET,RS_Google,"));
  assert(ruleIndex("RULE-SET,RS_PrimeVideo,") < ruleIndex("RULE-SET,RS_Amazon,"));
  // RS_CNDomain is the CN catch-all and sits above the service rules, so a
  // service group only ever sees traffic that cn itself did not claim.
  assert(ruleIndex("RULE-SET,RS_CNDomain,") < ruleIndex("RULE-SET,RS_Bilibili,"));
  assert.equal(buildRules().at(-1), "MATCH,Final");
}

{
  const providers = buildRuleProviders();
  assert(providers.RS_Google);
  assert(providers.RS_OpenAI);
  assert(providers.RS_Anthropic);
  assert(!providers.RS_AI);
  // The Apple IP set comes from the geo-lite pool, which is CIDR-only.
  assert.equal(providers.RS_AppleIP.behavior, "ipcidr");
  assert.match(providers.RS_AppleIP.url, /meta-rules-dat\/meta\/geo-lite\/geoip\/apple\.mrs$/);
  assert.equal(providers.RS_Emby.behavior, "classical");
  assert.match(providers.RS_Emby.url, /^https:\/\/raw\.githubusercontent\.com\/lxy-l\/stele\/main\/rules\/emby\.yaml$/);
  for (const [name, provider] of Object.entries(providers)) {
    if (name === "RS_Emby") continue;
    assert.match(provider.url, /^https:\/\/raw\.githubusercontent\.com\/MetaCubeX\/meta-rules-dat\/meta\//);
  }
}

{
  const output = main({ proxies: [proxy("US-01"), proxy("JP-01"), proxy("SG-01"), proxy("CN-01"), proxy("DE-01")] });
  for (const group of output["proxy-groups"]) {
    if (!ICONS[group.name]) continue;
    assert.match(group.icon, /^https:\/\/raw\.githubusercontent\.com\/lxy-l\/stele\/main\/assets\/icons\/png\/.+\.png$/);
  }
}

{
  // The guard group is listed last: it is not a destination you browse for.
  const groups = main({ proxies: [proxy("US-01"), proxy("JP-01")] })["proxy-groups"];
  assert.equal(groups.at(-1).name, GROUP.webrtc);
  assert.match(groups.at(-1).icon, /\/assets\/icons\/png\/video\.png$/);
}

{
  // Inline nodes and provider nodes share the same region groups.
  const output = main({
    proxies: [proxy("🇺🇸 Inline-US")],
    "proxy-providers": { p1: { type: "http", url: "https://example.invalid/sub" } },
  });
  const us = groupByName(output, "US");
  assert.equal(us.type, "select");
  assert.deepEqual(us.proxies, ["🇺🇸 Inline-US"]);
  assert.deepEqual(us.use, ["p1"]);
  assert.match(us.filter, /🇺🇸/);

  const jp = groupByName(output, "JP");
  assert.deepEqual(jp.use, ["p1"]);
  assert.equal(jp.proxies, undefined, "empty inline bucket must not emit proxies: []");
  assert(groupByName(output, "CN"));
  assert(groupByName(output, "SG"));
  assert(groupByName(output, "Other"));
}

{
  // Region filters follow the same first-match-wins order as inline bucketing.
  const filters = buildRegionFilters();
  assert.equal(filters.Other.filter, "(?i).*");
  assert(!filters.CN["exclude-filter"].includes("香港"));
  assert(filters.US["exclude-filter"].includes("香港"));
  assert(filters.JP["exclude-filter"].includes("美国"));
  for (const pattern of ["香港", "美国", "日本", "新加坡"]) {
    assert(filters.Other["exclude-filter"].includes(pattern), pattern);
  }
}

{
  const output = main({
    proxies: [
      proxy("Landing", { "dialer-proxy": "Chain-Outer" }),
      proxy("Transit"),
      proxy("US-01"),
    ],
    "proxy-groups": [
      { name: "Chain-Inner", type: "select", proxies: ["Transit"] },
      { name: "Chain-Outer", type: "select", proxies: ["Chain-Inner"] },
      { name: "Unused", type: "select", proxies: ["US-01"] },
    ],
  });
  const names = output["proxy-groups"].map((group) => group.name);
  assert(names.includes("Chain-Inner"));
  assert(names.includes("Chain-Outer"));
  assert(!names.includes("Unused"));
}

{
  const input = { proxies: [proxy("same"), proxy("same"), proxy("same")] };
  const output = main(input);
  assert.deepEqual(
    output.proxies.map((item) => item.name),
    ["same", "same (2)", "same (3)"],
    "duplicate node names must be renamed instead of failing the whole profile",
  );
  assert.deepEqual(
    input.proxies.map((item) => item.name),
    ["same", "same", "same"],
    "renaming must not mutate the profile object Hako handed in",
  );
}

// A rename must never claim a name that a later, legitimate node already owns.
{
  const output = main({ proxies: [proxy("A"), proxy("A"), proxy("A (2)")] });
  assert.deepEqual(
    output.proxies.map((item) => item.name),
    ["A", "A (3)", "A (2)"],
    "the duplicate must skip a name held by a real node further down the list",
  );
}

// Leak guards: STUN must never reach DIRECT, and must be matched before the
// CN IP rule that would otherwise send it out directly.
{
  const output = main({
    proxies: [proxy("🇺🇸 US-01"), proxy("🇯🇵 JP-01")],
  });
  const webrtc = groupByName(output, GROUP.webrtc);
  assert(webrtc, "WebRTC group should exist");
  assert(!webrtc.proxies.includes("DIRECT"), "WebRTC must never contain DIRECT");
  assert.deepEqual(webrtc.proxies, ["US", "JP"]);

  const rules = output.rules;
  const guard = rules.indexOf("DST-PORT,853,REJECT");
  const stunSet = rules.indexOf(`RULE-SET,RS_STUN,${GROUP.webrtc}`);
  const stunGeo = rules.findIndex((rule) =>
    rule.startsWith("AND,((DST-PORT,3478/5349/19302),(GEOIP,CN))"),
  );
  const stunPort = rules.findIndex((rule) => rule.startsWith("DST-PORT,3478/5349/19302"));
  const stunDomain = rules.indexOf(`DOMAIN-KEYWORD,stun,${GROUP.webrtc}`);
  const cnip = rules.findIndex((rule) => rule.startsWith("RULE-SET,RS_CNIP"));
  const match = rules.findIndex((rule) => rule.startsWith("MATCH,"));

  assert(guard >= 0, "DoT must be rejected");
  assert(stunSet >= 0, "STUN rule-set missing");
  assert(stunGeo >= 0, "bare-IP STUN fallback missing");
  assert(stunPort >= 0, "STUN port rule missing");
  assert(stunDomain >= 0, "STUN keyword rule missing");
  assert(guard < cnip && stunPort < cnip, "leak guards must precede RS_CNIP");
  assert(stunPort < match && stunDomain < match, "leak guards must precede MATCH");

  // Domestic STUN must be released before category-stun claims it: the set
  // also lists stun.miwifi.com and stun.qq.com. The logic rule has to sit
  // between the set and the port fallback, otherwise bare-IP STUN never
  // reaches it.
  for (const domain of STUN_CN) {
    const idx = rules.indexOf(`DOMAIN-SUFFIX,${domain},DIRECT`);
    assert(idx >= 0, `domestic STUN ${domain} must stay DIRECT`);
    assert(idx < stunSet, `${domain} must precede RULE-SET,RS_STUN`);
  }
  assert(stunSet < stunGeo && stunGeo < stunPort, "STUN rules out of order");
}

// A profile with only info nodes has nothing to route. It must come back
// untouched instead of gaining empty groups the core refuses to load.
{
  const input = { proxies: [proxy("剩余流量 10G")], rules: ["MATCH,DIRECT"] };
  const output = main(input);
  assert.equal(output, input);
}

// Provider-only profiles now build region groups with use/filter instead of
// throwing "No merged proxies found".
{
  const output = main({
    proxies: [],
    "proxy-providers": {
      p1: { type: "http", url: "https://example.com/p1.yaml", path: "./p1.yaml", interval: 3600 },
    },
  });
  const us = groupByName(output, "US");
  assert(us, "provider-only profile should still get region groups");
  assert.deepEqual(us.use, ["p1"]);
  assert(us.filter && us["exclude-filter"], "region filter pair missing");
  assert(groupByName(output, GROUP.webrtc), "WebRTC group missing in provider mode");
  // A region the provider does not populate must fail closed, not direct.
  for (const region of ["CN", "US", "JP", "SG", "Other"]) {
    assert.equal(groupByName(output, region)["empty-fallback"], "REJECT", region);
  }
}

// providerFormat switches both the format field and the URL extension, so an
// older core can load plain YAML providers instead of silently empty rule sets.
{
  const yamlProviders = buildRuleProviders("yaml");
  assert.equal(yamlProviders.RS_Apple.format, "yaml");
  assert.match(yamlProviders.RS_Apple.url, /geo\/geosite\/apple\.yaml$/);
  assert.match(yamlProviders.RS_CNIP.url, /geo\/geoip\/cn\.yaml$/);
  const mrsProviders = buildRuleProviders("mrs");
  assert.match(mrsProviders.RS_Apple.url, /geo\/geosite\/apple\.mrs$/);
}

assert.throws(
  () => main({ proxies: [proxy("Node", { "dialer-proxy": "Missing" })] }),
  /dangling dialer-proxy/,
);

// Rule providers download through the Proxy group, with staggered intervals.
{
  const providers = Object.values(buildRuleProviders());
  assert.equal(providers.length, 46);
  for (const provider of providers) {
    assert.equal(provider.proxy, GROUP.proxy);
  }
  const intervals = providers.map((provider) => provider.interval);
  assert.equal(new Set(intervals).size, intervals.length);
  assert.equal(Math.min(...intervals), 86400);
  assert.equal(Math.max(...intervals), 86400 + 45 * 300);
}

// AdBlock defaults to REJECT, can be switched off with DIRECT, and its rule
// sits after the allowlist exceptions and before the service rules.
{
  const output = main({ proxies: [proxy("US-01"), proxy("JP-01")] });
  const adBlock = groupByName(output, GROUP.adBlock);
  assert.deepEqual(adBlock.proxies, ["REJECT", "REJECT-DROP", "Proxy", "DIRECT"]);
  assert.match(adBlock.icon, /\/assets\/icons\/png\/shield-ban\.png$/);
  assert.equal(output["proxy-groups"].at(-1).name, GROUP.webrtc);
  const providers = buildRuleProviders();
  assert.equal(providers.RS_Ads.behavior, "domain");
  assert.match(providers.RS_Ads.url, /geo\/geosite\/category-ads-all\.mrs$/);
  for (const [domain] of AD_ALLOWLIST) {
    assert(
      ruleIndex(`DOMAIN-SUFFIX,${domain},`) < ruleIndex("RULE-SET,RS_Ads,"),
      `allowlist exception must precede ads rule: ${domain}`,
    );
  }
  assert(ruleIndex("RULE-SET,RS_Ads,") < ruleIndex("RULE-SET,RS_Apple,"));
  assert(ruleIndex("DOMAIN-SUFFIX,push.apple.com") < ruleIndex("RULE-SET,RS_Ads,"));
}

// Apple AI / Private Relay hosts stay pinned to the Apple AI group ahead of
// the general Apple rule, so switching Apple to DIRECT cannot strand them.
{
  const output = main({ proxies: [proxy("US-01")] });
  const rules = output.rules;
  const appleIndex = rules.indexOf("RULE-SET,RS_Apple,Apple");
  for (const domain of [
    "guzzoni.apple.com",
    "guzzoni-apple-com.v.aaplimg.com",
    "seed.siri.apple.com",
    "gdmf.apple.com",
    "iphone-ld.apple.com",
    "mask-api.fe2.apple-dns.net",
    "apple-relay.akamaized.net",
    "apple-carry-relay.cloudflare.com",
    "gateway.icloud.com",
    "probe.icloud.com",
  ]) {
    const index = rules.indexOf(`DOMAIN,${domain},${GROUP.appleAI}`);
    assert(index !== -1 && index < appleIndex, `Apple AI host not pinned: ${domain}`);
  }
}

// Health checks probe an endpoint reachable direct and via proxy alike.
{
  const output = main({ proxies: [proxy("US-01"), proxy("US-02")] });
  for (const group of output["proxy-groups"]) {
    if (group.url) {
      assert.strictEqual(group.url, "https://captive.apple.com/hotspot-detect.html");
    }
  }
}

// stele-rules from a Merge extension survive the rebuild: inserted after
// the leak guards, before service routing, field stripped from output.
{
  const output = main({
    proxies: [proxy("US-01")],
    "stele-rules": ["DOMAIN-SUFFIX,example.com,DIRECT", "DOMAIN,api.example.org,Proxy"],
  });
  assert.strictEqual(output["stele-rules"], undefined);
  const rules = output.rules;
  const custom = rules.indexOf("DOMAIN-SUFFIX,example.com,DIRECT");
  assert(custom > rules.indexOf("DOMAIN-KEYWORD,stun,WebRTC"), "custom rules after leak guards");
  assert(custom < rules.indexOf("RULE-SET,RS_Apple,Apple"), "custom rules before service rules");
  assert(rules.includes("DOMAIN,api.example.org,Proxy"));
  assert.throws(
    () => main({ proxies: [proxy("US-01")], "stele-rules": ["MATCH,DIRECT"] }),
    /must not be a MATCH/,
  );
  assert.throws(
    () => main({ proxies: [proxy("US-01")], "stele-rules": ["DOMAIN,x.com,NoSuchGroup"] }),
    /missing target/,
  );
  assert.throws(
    () => main({ proxies: [proxy("US-01")], "stele-rules": "DOMAIN,x.com,DIRECT" }),
    /must be a list/,
  );
}

// Mainland company sets route DIRECT, after the TikTok rule so overseas
// flagships inside them (tiktok.com in bytedance) stay with their group.
{
  const output = main({ proxies: [proxy("US-01")] });
  const rules = output.rules;
  const tiktok = rules.indexOf("RULE-SET,RS_TikTok,TikTok");
  for (const name of ["RS_ByteDance", "RS_Alibaba", "RS_Tencent", "RS_Baidu", "RS_Netease"]) {
    const index = rules.indexOf(`RULE-SET,${name},DIRECT`);
    assert(index > tiktok, `${name} must follow the TikTok rule`);
    assert(index < rules.indexOf("RULE-SET,RS_CNIP,DIRECT,no-resolve"));
    assert(output["rule-providers"][name], `${name} provider missing`);
  }
  // Overseas arms stay proxied and precede the company DIRECT rules.
  const bytedance = rules.indexOf("RULE-SET,RS_CNDomain,DIRECT");
  for (const name of ["RS_ByteDanceIntl", "RS_AlibabaIntl", "RS_TencentIntl", "RS_NeteaseIntl"]) {
    const index = rules.indexOf(`RULE-SET,${name},Proxy`);
    assert(index !== -1 && index < bytedance, `${name} must proxy before RS_CNDomain`);
  }
  assert(rules.indexOf("RULE-SET,RS_BiliIntl,BiliIntl") < bytedance, "BiliIntl must precede RS_CNDomain");
  // bytedance@!cn lists tiktokv.us / tiktokcdn-us.com; TikTok must claim
  // them first or the TikTok group selection never takes effect.
  assert(
    tiktok < rules.indexOf("RULE-SET,RS_ByteDanceIntl,Proxy"),
    "TikTok must precede RS_ByteDanceIntl",
  );
  assert(rules.includes("DOMAIN-SUFFIX,mail.me.com.akadns.net,Apple"), "iCloud Mail akadns pin missing");
  // Overseas flagships that work direct from the mainland stay unpinned.
  for (const domain of ["larksuite.com", "aliexpress.com", "lazada.com", "wechat.com"]) {
    assert(!rules.includes(`DOMAIN-SUFFIX,${domain},Proxy`), `${domain} must not be pinned to Proxy`);
  }
}

// Audit regressions: stele-rules validation must trim per segment, reject
// malformed rules at generation time, and take the target from the trailing
// segment so comma-bearing payloads are not misread.
{
  const withRules = (rules) => () =>
    main({ proxies: [proxy("US-01")], "stele-rules": rules });
  assert.throws(withRules([" MATCH ,DIRECT"]), /must not be a MATCH/);
  assert.throws(withRules([" SUB-RULE ,x,DIRECT"]), /must not be a SUB-RULE/);
  assert.throws(withRules(["GARBAGE"]), /not a well-formed rule/);
  assert.throws(withRules(["DOMAIN,x.com"]), /not a well-formed rule/);
  assert.throws(withRules(["DST-PORT,443"]), /not a well-formed rule/);
  assert.throws(withRules(["DOMAIN,,DIRECT"]), /not a well-formed rule/);
  // Node names containing commas cannot be referenced (rule grammar), and
  // the trailing-segment target must not let "US" pass as the target.
  assert.throws(withRules(["DOMAIN,x.com,US,01"]), /missing target/);
  const output = main({
    proxies: [proxy("US-01")],
    "stele-rules": [
      "PROCESS-NAME,C:\\a,b.exe,DIRECT",
      "AND,((DST-PORT,443),(DOMAIN,x.com)),Proxy",
      "IP-CIDR,1.2.3.0/24,DIRECT,no-resolve",
      " DOMAIN , spaced.example.com , DIRECT ",
    ],
  });
  assert(output.rules.includes("PROCESS-NAME,C:\\a,b.exe,DIRECT"));
  assert(output.rules.includes("AND,((DST-PORT,443),(DOMAIN,x.com)),Proxy"));
  assert(output.rules.includes("DOMAIN,spaced.example.com,DIRECT"));
}

// A node named like a built-in outbound would be silently shadowed by it.
{
  for (const name of ["DIRECT", "REJECT", "REJECT-DROP", "PASS", "COMPATIBLE"]) {
    assert.throws(
      () => main({ proxies: [proxy(name), proxy("US-01")] }),
      /conflicts with built-in outbound/,
      name,
    );
  }
}

// Preserved dialer-proxy groups must not be empty or cyclic; duplicate
// original group names only fail when actually referenced.
{
  assert.throws(
    () => main({
      proxies: [proxy("US-01", { "dialer-proxy": "Chain" })],
      "proxy-groups": [{ name: "Chain", type: "select", proxies: [] }],
    }),
    /is empty/,
  );
  assert.throws(
    () => main({
      proxies: [proxy("US-01", { "dialer-proxy": "G1" })],
      "proxy-groups": [
        { name: "G1", type: "select", proxies: ["G2"] },
        { name: "G2", type: "select", proxies: ["G1"] },
      ],
    }),
    /cycle: G1 -> G2 -> G1/,
  );
  const dupGroups = [
    { name: "Dup", type: "select", proxies: ["US-01"] },
    { name: "Dup", type: "select", proxies: ["US-01"] },
  ];
  const output = main({ proxies: [proxy("US-01")], "proxy-groups": dupGroups });
  assert(!output["proxy-groups"].some((group) => group.name === "Dup"));
  assert.throws(
    () => main({
      proxies: [proxy("US-01", { "dialer-proxy": "Dup" })],
      "proxy-groups": dupGroups,
    }),
    /Duplicate original proxy-group name: Dup/,
  );
}

// Info-node exclusion warns instead of silently dropping a real node whose
// name happens to contain an info keyword.
{
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (message) => warnings.push(message);
  try {
    main({ proxies: [proxy("Update US-01"), proxy("US-02")] });
  } finally {
    console.warn = originalWarn;
  }
  assert(
    warnings.some((message) => message.includes("Update US-01")),
    "info-node exclusion must warn",
  );
}

// Protocol-lane mode: one egress, four protocol variants. The region group
// becomes a preference fallback (AnyTLS daily), streaming defaults to the
// Reality node, and nodes scatter into service groups for manual pinning.
function laneNodes(prefix = "🇺🇸 US") {
  return [
    proxy(`${prefix}-Reality`, {
      type: "vless", udp: true, "reality-opts": { "public-key": "k" },
    }),
    proxy(`${prefix}-Xhttp`, { type: "vless", udp: true, network: "xhttp" }),
    proxy(`${prefix}-Hysteria2`, { type: "hysteria2", udp: true }),
    proxy(`${prefix}-AnyTLS`, { type: "anytls", udp: true }),
  ];
}

{
  const output = main({
    proxies: [...laneNodes(), proxy("🇯🇵 JP-01"), proxy("🇨🇳 CN-01")],
  });
  const us = groupByName(output, "US");
  assert.equal(us.type, "fallback");
  assert.deepEqual(us.proxies, [
    "🇺🇸 US-AnyTLS", "🇺🇸 US-Reality", "🇺🇸 US-Hysteria2", "🇺🇸 US-Xhttp",
  ]);
  assert.equal(us.interval, 600);
  assert.equal(us.timeout, 5000);
  assert.equal(us.lazy, true);
  assert.equal(us.tolerance, undefined, "fallback has no tolerance");

  assert.deepEqual(groupByName(output, GROUP.proxy).proxies, [
    "US", "🇺🇸 US-AnyTLS", "🇺🇸 US-Reality", "🇺🇸 US-Hysteria2",
    "🇺🇸 US-Xhttp", "JP", "CN", "DIRECT",
  ]);
  assert.deepEqual(groupByName(output, GROUP.final).proxies, [
    GROUP.proxy, "US", "CN", "JP",
  ]);
  // Interactive services follow the lane only; no scattered nodes.
  assert.deepEqual(groupByName(output, "OpenAI").proxies, ["US", "JP", "CN"]);
  assert.deepEqual(groupByName(output, "Telegram").proxies, ["US", "JP", "CN"]);
  // Streaming defaults to Reality, Hysteria2 one tap away.
  assert.deepEqual(groupByName(output, "YouTube").proxies, [
    "🇺🇸 US-Reality", "🇺🇸 US-Hysteria2", "US", "🇺🇸 US-AnyTLS",
    "🇺🇸 US-Xhttp", "JP", "CN",
  ]);
  assert.equal(groupByName(output, "Netflix").proxies[0], "🇺🇸 US-Reality");
  assert.equal(groupByName(output, "Netflix").proxies[1], "🇺🇸 US-Hysteria2");
  // DIRECT-first services keep DIRECT first.
  assert.deepEqual(groupByName(output, "Apple").proxies.slice(0, 2), ["DIRECT", "US"]);
  assert.deepEqual(groupByName(output, "Steam").proxies.slice(0, 3), [
    "DIRECT", "🇺🇸 US-Reality", "🇺🇸 US-Hysteria2",
  ]);
  // Region-locked services keep region order; the lane group appends.
  assert.deepEqual(groupByName(output, "Bahamut").proxies, ["CN", "JP", "US"]);
  // WebRTC: UDP-capable lane nodes only, AnyTLS excluded, never DIRECT.
  // Trailing region groups follow egress preference, not bucketing order.
  assert.deepEqual(groupByName(output, GROUP.webrtc).proxies, [
    "🇺🇸 US-Hysteria2", "🇺🇸 US-Reality", "🇺🇸 US-Xhttp", "JP", "CN",
  ]);
  // APNs: Reality first for reliability, DIRECT remains the last resort.
  assert.deepEqual(groupByName(output, GROUP.apnsFallback).proxies, [
    "🇺🇸 US-Reality", "🇺🇸 US-AnyTLS", "🇺🇸 US-Hysteria2", "🇺🇸 US-Xhttp",
    "JP", "CN", "DIRECT",
  ]);
  assert.equal(groupByName(output, GROUP.applePush).proxies[1], GROUP.proxy);
  // Groups-only change: the rule list is untouched.
  assert.deepEqual(output.rules, buildRules(true));
}

// A server pool (two Reality nodes) is not a protocol lane: url-test and
// the original service defaults stay exactly as they were.
{
  const output = main({
    proxies: [
      ...laneNodes(),
      proxy("🇺🇸 US-Reality-2", {
        type: "vless", "reality-opts": { "public-key": "k" },
      }),
    ],
  });
  assert.equal(groupByName(output, "US").type, "url-test");
  assert.equal(groupByName(output, "YouTube").proxies[0], GROUP.proxy);
  assert(!groupByName(output, "YouTube").proxies.includes("🇺🇸 US-AnyTLS"));
}

// No AnyTLS, or two unclassified extras, also disqualifies the lane.
{
  const noAnytls = main({ proxies: laneNodes().filter((n) => n.type !== "anytls") });
  assert.equal(groupByName(noAnytls, "US").type, "url-test");

  const twoOthers = main({
    proxies: [...laneNodes(), proxy("🇺🇸 US-SS1"), proxy("🇺🇸 US-SS2")],
  });
  assert.equal(groupByName(twoOthers, "US").type, "url-test");
}

// Provider presence disables lane mode: membership is invisible and the
// region group must keep carrying provider members.
{
  const output = main({
    proxies: laneNodes(),
    "proxy-providers": { p1: { type: "http", url: "https://example.invalid/sub" } },
  });
  const us = groupByName(output, "US");
  assert.equal(us.type, "select");
  assert.deepEqual(us.use, ["p1"]);
  assert.equal(groupByName(output, "YouTube").proxies[0], GROUP.proxy);
}

// Missing Hysteria2/XHTTP and one extra unclassified node still qualify.
{
  const output = main({
    proxies: [
      proxy("🇺🇸 US-AnyTLS", { type: "anytls", udp: true }),
      proxy("🇺🇸 US-Reality", {
        type: "vless", udp: true, "reality-opts": { "public-key": "k" },
      }),
      proxy("🇺🇸 US-SS"),
    ],
  });
  assert.deepEqual(groupByName(output, GROUP.proxy).proxies, [
    "🇺🇸 US-AnyTLS", "🇺🇸 US-Reality", "🇺🇸 US-SS",
  ]);
  assert.deepEqual(groupByName(output, "YouTube").proxies, [
    "🇺🇸 US-Reality", GROUP.proxy, "🇺🇸 US-AnyTLS", "🇺🇸 US-SS",
  ]);
  assert.deepEqual(groupByName(output, GROUP.webrtc).proxies, ["🇺🇸 US-Reality"]);
  assert.deepEqual(groupByName(output, GROUP.apnsFallback).proxies, [
    "🇺🇸 US-Reality", "🇺🇸 US-AnyTLS", "DIRECT",
  ]);
}

// Duplicate names are renamed before classification, so the lane sees the
// final names and still qualifies.
{
  const output = main({
    proxies: [
      proxy("🇺🇸 US-Node", { type: "anytls", udp: true }),
      proxy("🇺🇸 US-Node", {
        type: "vless", udp: true, "reality-opts": { "public-key": "k" },
      }),
    ],
  });
  assert.deepEqual(groupByName(output, GROUP.proxy).proxies, [
    "🇺🇸 US-Node", "🇺🇸 US-Node (2)",
  ]);
}

// Two qualifying regions both become fallback lanes; only the primary
// (Proxy-default) region's nodes scatter into service groups.
{
  const output = main({
    proxies: [...laneNodes(), ...laneNodes("🇯🇵 JP")],
  });
  assert.equal(groupByName(output, "US").type, "fallback");
  assert.equal(groupByName(output, "JP").type, "fallback");
  assert.deepEqual(groupByName(output, "JP").proxies, [
    "🇯🇵 JP-AnyTLS", "🇯🇵 JP-Reality", "🇯🇵 JP-Hysteria2", "🇯🇵 JP-Xhttp",
  ]);
  const youtube = groupByName(output, "YouTube").proxies;
  assert(youtube.includes("🇺🇸 US-Reality"));
  assert(!youtube.includes("🇯🇵 JP-Reality"), "non-primary nodes must not scatter");
  assert(youtube.includes("JP"), "JP region option remains");
}

// A qualifying non-default region (JP lane behind a US pool) becomes a
// fallback lane but must not move service defaults to another egress.
{
  const output = main({
    proxies: [proxy("🇺🇸 US-01"), proxy("🇺🇸 US-02"), ...laneNodes("🇯🇵 JP")],
  });
  assert.equal(groupByName(output, "US").type, "url-test");
  assert.equal(groupByName(output, "JP").type, "fallback");
  assert.equal(groupByName(output, GROUP.proxy).proxies[0], "US");
  assert.equal(groupByName(output, "Lane-AnyTLS"), undefined, "no lane groups with two regions");
  assert.equal(groupByName(output, "YouTube").proxies[0], GROUP.proxy);
  assert(!groupByName(output, "YouTube").proxies.includes("🇯🇵 JP-Reality"));
}

// WebRTC respects udp: false declarations; with no UDP-capable lane node
// the region list is unchanged instead of handing UDP to the lane.
{
  const partial = main({
    proxies: [
      proxy("🇺🇸 US-AnyTLS", { type: "anytls", udp: true }),
      proxy("🇺🇸 US-Reality", {
        type: "vless", udp: true, "reality-opts": { "public-key": "k" },
      }),
      proxy("🇺🇸 US-Hysteria2", { type: "hysteria2", udp: false }),
    ],
  });
  assert.deepEqual(groupByName(partial, GROUP.webrtc).proxies, ["🇺🇸 US-Reality"]);

  const none = main({
    proxies: [
      proxy("🇺🇸 US-AnyTLS", { type: "anytls", udp: true }),
      proxy("🇺🇸 US-Reality", {
        type: "vless", udp: false, "reality-opts": { "public-key": "k" },
      }),
    ],
  });
  assert.deepEqual(groupByName(none, GROUP.webrtc).proxies, [GROUP.proxy]);
}

// DIRECT is only offered where direct egress is a real choice: default-
// direct services, Emby (possibly LAN/self-hosted), and the global/push/
// adblock escape hatches. Region-locked or blocked services must not
// offer it (Final carries it only in single-lane mode, tested below).
{
  const output = main({ proxies: laneNodes() });
  for (const name of ["Apple AI", "Google", "GitHub", "Cloudflare", "Amazon", "Spotify"]) {
    assert(!groupByName(output, name).proxies.includes("DIRECT"), `${name} must not offer DIRECT`);
  }
  for (const name of ["Apple", "Microsoft", "Cloudflare CN", "Emby", "Steam", GROUP.adBlock]) {
    assert(groupByName(output, name).proxies.includes("DIRECT"), `${name} must keep DIRECT`);
  }
}

// Single-region lane: no region group; Proxy itself is the fallback lane.
// Final carries the global DIRECT escape Proxy cannot (fallback chain
// must not fall through to direct), interactive services follow Proxy,
// streaming still pins Reality/Hysteria2 nodes.
{
  const output = main({ proxies: laneNodes() });
  assert(!output["proxy-groups"].some((g) => g.name === "US"), "no US group in single-lane mode");
  const proxy = groupByName(output, GROUP.proxy);
  assert.equal(proxy.type, "fallback");
  assert.deepEqual(proxy.proxies, [
    "🇺🇸 US-AnyTLS", "🇺🇸 US-Reality", "🇺🇸 US-Hysteria2", "🇺🇸 US-Xhttp",
  ]);
  assert(!proxy.proxies.includes("DIRECT"), "fallback chain must not contain DIRECT");
  assert.deepEqual(groupByName(output, GROUP.final).proxies, [GROUP.proxy, "DIRECT"]);
  // No region group to pin through: nodes scatter into every service
  // group, lane (Proxy) remains the default.
  assert.deepEqual(groupByName(output, "OpenAI").proxies, [
    GROUP.proxy, "🇺🇸 US-AnyTLS", "🇺🇸 US-Reality", "🇺🇸 US-Hysteria2",
    "🇺🇸 US-Xhttp",
  ]);
  assert.deepEqual(groupByName(output, "Apple").proxies, [
    "DIRECT", GROUP.proxy, "🇺🇸 US-AnyTLS", "🇺🇸 US-Reality",
    "🇺🇸 US-Hysteria2", "🇺🇸 US-Xhttp",
  ]);
  assert.deepEqual(groupByName(output, "YouTube").proxies, [
    "🇺🇸 US-Reality", "🇺🇸 US-Hysteria2", GROUP.proxy,
    "🇺🇸 US-AnyTLS", "🇺🇸 US-Xhttp",
  ]);
  assert.deepEqual(groupByName(output, GROUP.applePush).proxies, [
    GROUP.apnsFallback, GROUP.proxy, "DIRECT",
  ]);
  assert.deepEqual(output.rules, buildRules(true));
}

// stele-regions: a shell profile over providers declares which regions
// the providers populate. Single region drops the region group entirely
// and lists provider nodes directly in each group -- no intermediate
// Lane-* groups. Proxy uses every provider unfiltered; service groups
// filter by protocol name following the inline lane split, with Proxy /
// DIRECT pinned around the node list via anchored filter patterns
// (mihomo sorts members by filter-pattern order; plain proxies members
// would precede every provider node and become the default).
{
  const output = main({
    proxies: [],
    "stele-regions": ["US"],
    "proxy-providers": {
      p1: { type: "http", url: "https://example.com/p1.yaml" },
      p2: { type: "http", url: "https://example.com/p2.yaml" },
    },
  });
  assert.equal(output["stele-regions"], undefined, "declaration must not reach the core");
  for (const region of ["CN", "US", "JP", "SG", "Other"]) {
    assert.equal(groupByName(output, region), undefined, `no ${region} group`);
  }
  assert(
    !output["proxy-groups"].some((g) => g.name.startsWith("Lane-")),
    "no intermediate lane groups",
  );
  // Proxy: all provider nodes, provider order, info nodes excluded.
  const proxyGroup = groupByName(output, GROUP.proxy);
  assert.equal(proxyGroup.type, "select");
  assert.deepEqual(proxyGroup.use, ["p1", "p2"]);
  assert.equal(proxyGroup.filter, undefined);
  assert.match(proxyGroup["exclude-filter"], /traffic/);
  assert.equal(proxyGroup["empty-fallback"], "REJECT");
  assert.equal(proxyGroup.proxies, undefined);
  assert.deepEqual(groupByName(output, GROUP.final).proxies, [GROUP.proxy, "DIRECT"]);
  // APNs-Fallback: fallback over the nodes directly, DIRECT pinned last.
  const apns = groupByName(output, GROUP.apnsFallback);
  assert.equal(apns.type, "fallback");
  assert.deepEqual(apns.use, ["p1", "p2"]);
  assert.equal(
    apns.filter,
    "(?i)(?:reality|anytls|(?:hysteria2|hy2)|xhttp)`(?i)^DIRECT$",
  );
  assert.deepEqual(apns.proxies, ["DIRECT"]);
  assert.deepEqual(groupByName(output, GROUP.applePush).proxies, [
    GROUP.apnsFallback, GROUP.proxy, "DIRECT",
  ]);
  // Every service group defaults to Proxy (pinned first by its anchored
  // filter pattern), then its protocol nodes, DIRECT last where offered.
  // Cloudflare CN is the exception: DIRECT first, then Proxy, then nodes.
  for (const service of SERVICE_DEFS) {
    const group = groupByName(output, service.name);
    if (service.name === "Apple" || service.name === "Cloudflare CN") {
      assert(
        group.filter.startsWith("(?i)^DIRECT$`(?i)^Proxy$`"),
        `${service.name} defaults to DIRECT`,
      );
      assert.deepEqual(group.proxies, ["DIRECT", GROUP.proxy]);
      continue;
    }
    assert(
      group.filter.startsWith("(?i)^Proxy$`"),
      `${service.name} defaults to Proxy`,
    );
    assert.equal(group.proxies[0], GROUP.proxy, `${service.name} Proxy first`);
    if (service.targets.includes("DIRECT")) {
      assert(group.filter.endsWith("`(?i)^DIRECT$"), `${service.name} DIRECT last`);
      assert.equal(group.proxies.at(-1), "DIRECT", `${service.name} DIRECT tail`);
    } else {
      assert(!group.filter.includes("^DIRECT$"), `${service.name} has no DIRECT`);
    }
  }
  // Streaming: Proxy, then all protocol nodes (Emby: DIRECT last).
  const youtube = groupByName(output, "YouTube");
  assert.equal(youtube.type, "select");
  assert.deepEqual(youtube.use, ["p1", "p2"]);
  assert.equal(youtube.filter, "(?i)^Proxy$`(?i)(?:anytls|reality|(?:hysteria2|hy2)|xhttp)");
  assert.deepEqual(youtube.proxies, [GROUP.proxy]);
  assert.equal(youtube["empty-fallback"], "REJECT");
  assert.equal(
    groupByName(output, "Emby").filter,
    "(?i)^Proxy$`(?i)(?:anytls|reality|(?:hysteria2|hy2)|xhttp)`(?i)^DIRECT$",
  );
  assert.deepEqual(groupByName(output, "Emby").proxies, [GROUP.proxy, "DIRECT"]);
  // Interactive: Proxy, then all protocol nodes. Region-locked
  // services have no other region to prefer and list nodes the same way.
  for (const name of ["OpenAI", "Google", "Bahamut", "BiliIntl"]) {
    const group = groupByName(output, name);
    assert.deepEqual(group.use, ["p1", "p2"], `${name} uses providers`);
    assert.equal(
      group.filter,
      "(?i)^Proxy$`(?i)(?:anytls|reality|(?:hysteria2|hy2)|xhttp)",
      `${name} filter`,
    );
    assert.deepEqual(group.proxies, [GROUP.proxy], `${name} members`);
  }
  // Microsoft defaults to Proxy; DIRECT stays available as the last
  // member. Apple and Cloudflare CN keep their DIRECT default
  // (asserted in the loop above).
  for (const name of ["Microsoft"]) {
    const group = groupByName(output, name);
    assert.equal(
      group.filter,
      "(?i)^Proxy$`(?i)(?:anytls|reality|(?:hysteria2|hy2)|xhttp)`(?i)^DIRECT$",
      `${name} filter`,
    );
    assert.deepEqual(group.proxies, [GROUP.proxy, "DIRECT"], `${name} members`);
  }
  assert.equal(
    groupByName(output, "Cloudflare CN").filter,
    "(?i)^DIRECT$`(?i)^Proxy$`(?i)(?:anytls|reality|(?:hysteria2|hy2)|xhttp)",
  );
  // Steam: Proxy first, then all protocol nodes, DIRECT last.
  const steam = groupByName(output, "Steam");
  assert.equal(
    steam.filter,
    "(?i)^Proxy$`(?i)(?:anytls|reality|(?:hysteria2|hy2)|xhttp)`(?i)^DIRECT$",
  );
  assert.deepEqual(steam.proxies, [GROUP.proxy, "DIRECT"]);
  // WebRTC: UDP-capable protocol nodes only, AnyTLS excluded, no DIRECT.
  const webrtc = groupByName(output, GROUP.webrtc);
  assert.deepEqual(webrtc.use, ["p1", "p2"]);
  assert.equal(webrtc.filter, "(?i)(?:(?:hysteria2|hy2)|reality|xhttp)");
  assert.match(webrtc["exclude-filter"], /anytls/);
  assert.equal(webrtc.proxies, undefined);
  // Leak guards still point at WebRTC.
  assert(output.rules.includes(`RULE-SET,RS_STUN,${GROUP.webrtc}`));
  assert.deepEqual(output.rules, buildRules(true));
}

// Two declared regions: only those region groups are generated, and
// WebRTC/APNs default by egress preference, never bucketing order (CN).
{
  const output = main({
    proxies: [],
    "stele-regions": ["CN", "US"],
    "proxy-providers": { p1: { type: "http", url: "https://example.com/p1.yaml" } },
  });
  assert(groupByName(output, "CN"));
  assert(groupByName(output, "US"));
  for (const region of ["JP", "SG", "Other"]) {
    assert.equal(groupByName(output, region), undefined, `no ${region} group`);
  }
  assert.deepEqual(groupByName(output, GROUP.webrtc).proxies, ["US", "CN"]);
  assert.deepEqual(groupByName(output, GROUP.apnsFallback).proxies, [
    "US", "CN", "DIRECT",
  ]);
  assert.equal(groupByName(output, GROUP.proxy).proxies[0], "US");
  assert.equal(groupByName(output, "Lane-AnyTLS"), undefined, "no lane groups with two regions");
}

// Undeclared provider mode is unchanged: every region group is emitted,
// but WebRTC still defaults to the preferred egress, not CN.
{
  const output = main({
    proxies: [],
    "proxy-providers": { p1: { type: "http", url: "https://example.com/p1.yaml" } },
  });
  for (const region of ["CN", "US", "JP", "SG", "Other"]) {
    assert(groupByName(output, region), `${region} group missing`);
  }
  assert.deepEqual(groupByName(output, GROUP.webrtc).proxies, [
    "US", "JP", "SG", "CN", "Other",
  ]);
  assert.equal(groupByName(output, "Lane-AnyTLS"), undefined, "no lane groups when undeclared");
}

// Invalid declarations fail loudly instead of silently reshaping groups.
{
  const providers = { p1: { type: "http", url: "https://example.com/p1.yaml" } };
  assert.throws(
    () => main({ proxies: [], "stele-regions": "US", "proxy-providers": providers }),
    /stele-regions must be a non-empty list/,
  );
  assert.throws(
    () => main({ proxies: [], "stele-regions": [], "proxy-providers": providers }),
    /stele-regions must be a non-empty list/,
  );
  assert.throws(
    () => main({ proxies: [], "stele-regions": ["EU"], "proxy-providers": providers }),
    /stele-regions\[0\] must be one of/,
  );
  assert.throws(
    () => main({ proxies: [], "stele-regions": ["US", "US"], "proxy-providers": providers }),
    /must not repeat a region/,
  );
}

// A declaration matching no inline node must fail loudly: without region
// groups Proxy would hold only DIRECT and all traffic would egress
// directly, silently. The error names declared vs actual regions.
{
  assert.throws(
    () => main({
      proxies: [proxy("🇯🇵 JP-01")],
      "stele-regions": ["US"],
    }),
    /stele-regions declares \[US\] but the inline nodes are in \[JP\]/,
  );
  assert.throws(
    () => main({
      proxies: [proxy("🇯🇵 JP-01"), proxy("🇸🇬 SG-01")],
      "stele-regions": ["US", "CN"],
    }),
    /declares \[US, CN\] but the inline nodes are in \[JP, SG\]/,
  );
  // Matching declaration over inline nodes keeps working.
  const output = main({
    proxies: [proxy("🇺🇸 US-01")],
    "stele-regions": ["US"],
  });
  assert(groupByName(output, "US"));
  assert.equal(groupByName(output, GROUP.proxy).proxies[0], "US");
}

// Multi-region declaration dropping inline nodes of undeclared regions:
// warn (filtering can be intentional) but still generate declared groups.
{
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  let output;
  try {
    output = main({
      proxies: [proxy("🇺🇸 US-01"), proxy("🇯🇵 JP-01")],
      "stele-regions": ["US", "CN"],
    });
  } finally {
    console.warn = originalWarn;
  }
  assert(groupByName(output, "US"));
  assert.equal(groupByName(output, "JP"), undefined);
  assert(
    warnings.some((w) => w.includes("JP-01") && w.includes("undeclared region JP")),
    `expected undeclared-region warning, got: ${warnings.join(" | ")}`,
  );
}

// Mixed profile, single declared region over providers: inline nodes are
// kept in Proxy (ahead of provider nodes) whatever their region, and do
// not appear in service/WebRTC groups, which list provider nodes only.
{
  const output = main({
    proxies: [proxy("🇯🇵 JP-inline")],
    "stele-regions": ["US"],
    "proxy-providers": { p1: { type: "http", url: "https://example.com/p1.yaml" } },
  });
  assert.deepEqual(groupByName(output, GROUP.proxy).proxies, ["🇯🇵 JP-inline"]);
  assert.deepEqual(groupByName(output, GROUP.proxy).use, ["p1"]);
  assert.equal(groupByName(output, "YouTube").proxies.includes("🇯🇵 JP-inline"), false);
  assert.equal(groupByName(output, GROUP.webrtc).proxies, undefined);
}

// stele-regions and stele-rules together: both declarations are consumed
// and removed, custom rules survive.
{
  const output = main({
    proxies: [],
    "stele-regions": ["US"],
    "stele-rules": ["DOMAIN-SUFFIX,example.com,DIRECT"],
    "proxy-providers": { p1: { type: "http", url: "https://example.com/p1.yaml" } },
  });
  assert.equal(output["stele-regions"], undefined);
  assert.equal(output["stele-rules"], undefined);
  assert(output.rules.includes("DOMAIN-SUFFIX,example.com,DIRECT"));
  assert.equal(groupByName(output, "US"), undefined, "single region: no region group");
}

console.log("Stele tests passed");
