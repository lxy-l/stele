# Stele for Hako / Mihomo

Routing-only post-merge override for **Hako + Mihomo/Clash**.

Stele keeps the incoming network layer intact and rebuilds only:

- `proxy-groups`
- `rule-providers`
- `rules`

## About the name

A *stele* is a standing slab of stone that carries an inscription meant to
outlast the people who carved it — a law code, a decree, a boundary record. Two
things define the object: the text faces outward to be read and compared, and
the base stays buried in the ground, untouched. The stone never rearranges its
own foundation in order to display its message.

That is the contract this script keeps. Groups, rule-providers and rules are the
inscription: explicit, reproducible, meant to be read, diffed and pinned to a
commit. `dns`, `tun`, `sniffer`, `listeners`, `controller` and `proxy-providers`
are the ground: they belong to the incoming profile and are never rewritten
here. A stele that edits its own base is no longer a stele — and two owners for
one section is exactly how a leak comes back.

The name is also lineage. This script was `Runestone`; same family of carved
stone, a sharper fit for a job that only marks the path and never paves it. If
you imported the old URL, replace it with `JS/Stele.js` — the pinned URL moved
with the rename.

## v2 policy model

### Core

- `Proxy` — normal proxy-region selector
- `Final` — dedicated catch-all group used by `MATCH`

### Regions

- `CN` — mainland China + Hong Kong + Taiwan nodes
- `US`
- `JP`
- `SG`
- `Other`

A region with 2+ nodes uses `url-test` (600s interval); a one-node region becomes a one-member `select`.

One exception: a region whose inline nodes are protocol variants of one egress — exactly one AnyTLS and one Reality, at most one Hysteria2/XHTTP/other — becomes a preference-ordered `fallback` lane (`AnyTLS -> Reality -> Hysteria2 -> XHTTP`) instead of `url-test`, because a cold health check cannot see AnyTLS session-reuse speed on real small requests. Interactive services follow the lane group; lane nodes appear directly only in streaming service groups (YouTube, Netflix, Disney+, HBO, PrimeVideo, TikTok, Emby), which default to the Reality node with Hysteria2 next for manual peak-hour pinning, and on the Proxy group as the global protocol selector. With a single region, Proxy itself becomes the fallback lane and no region group is emitted. Server pools (two nodes of the same protocol) and provider-backed profiles keep the behavior above. `fallback` reacts to failure, not degradation; after upgrading, clear any stored group selection once if a default does not take effect (`store-selected`).

There is no separate Global-Auto, Global-Fallback, All-Nodes or PROXY-Gate group.

### Apple Push

`*.push.apple.com` is routed independently:

```text
Apple Push
├── APNs-Fallback
├── Proxy
├── DIRECT
├── CN
├── US
├── JP
├── SG
└── Other
```

Apple Push also lists each available region for direct selection. `APNs-Fallback` checks
`US -> JP -> SG -> Other -> CN -> DIRECT` in order (in protocol-lane mode, the lane's Reality node first, then AnyTLS/Hysteria2/XHTTP, then the remaining regions) and uses Mihomo `fallback`:
non-mainland exits first, because mainland-China APNs selectively fails to
deliver pushes for some overseas apps (Telegram, X, ...), while `CN`/`DIRECT`
remain last resorts so domestic push survives a full proxy outage. Bare-IP
APNs connections on Apple's official APNs ranges and the
`courier-push-apple.com.akadns.net` CNAME target are claimed by Apple Push
before the general Apple IP rule.

### AdBlock

`AdBlock` rejects ad/tracker domains from the `category-ads-all` MRS set. It
defaults to `REJECT` (fail fast); `REJECT-DROP` silently drops instead, which
slows the retry storms of telemetry SDKs that reconnect immediately on RST, at
the cost of apps waiting out their own timeout. Switch it to `Proxy` to load
ads through the proxy exit, or `DIRECT` to disable blocking when a domain is
claimed by mistake. Known false positives are pinned to their service group
before the ads rule.

### WebRTC

`WebRTC` exposes the region groups only (in protocol-lane mode, the primary lane's UDP-capable nodes plus the other region groups), never `DIRECT`. STUN is split by
ownership instead of by port alone: the domestic servers an app actually dials
(`STUN_CN`) stay `DIRECT` because cross-border UDP 3478 is routinely dropped, the
official `category-stun` set pins every other known STUN domain to `WebRTC`, a
logic rule catches STUN that arrives as a bare IP, and `DST-PORT` / `DOMAIN-KEYWORD`
fall back for servers the set does not list. `DST-PORT,853` is rejected so an app
cannot bypass the hijacked system resolver with DoT/DoQ. The guards sit after
the private/LAN DIRECT rules (a resolver on the LAN must keep working) and
before every DIRECT rule that can capture public traffic. The guards are
generated whenever region groups exist; a profile with no usable nodes (all
info entries, no providers) is returned untouched instead. The group itself is listed last among `proxy-groups`
— it is a guard, not somewhere you go on purpose.

### Services

- Apple
- Apple AI
- Google
- Microsoft
- OpenAI
- Anthropic
- GitHub
- Telegram
- X
- Cloudflare
- Cloudflare CN
- Amazon
- TikTok
- Disney+
- Spotify
- Meta
- Emby
- YouTube
- Netflix
- HBO
- PrimeVideo
- Bahamut
- BiliIntl
- Steam

Gemini stays inside the Google policy rather than creating another visible group.
Apple Intelligence, Siri and Private Relay traffic use the separate Apple AI
group; non-China AI chat domains not matched by a named service fall back to
`Proxy`.

## Rules

Most service rules use MRS files from MetaCubeX/meta-rules-dat.

Emby keeps a supplementary rule hosted in this repository to match self-hosted
domains containing `emby`:

`rules/emby.yaml`

Important ordering guarantees:

- Apple Push before Apple
- Apple AI exceptions and Apple Intelligence before general Apple
- YouTube before Google
- PrimeVideo before Amazon
- BiliIntl before the Bilibili domain rule, which only pins the remaining Bilibili domains to `DIRECT`
- Named AI services before the generic AI chat fallback
- Mainland company sets (ByteDance, Alibaba, Tencent, Baidu, NetEase) to
  `DIRECT` after every service rule: the `cn` set omits their SDK and
  infrastructure domains (e.g. `snssdk.com`). Their overseas arms
  that region-lock mainland IPs stay proxied: the `@!cn` subdivisions
  are pinned to `Proxy` before the `cn` set (which itself lists some
  overseas domains), and `tiktok.com` is claimed by the TikTok group.
  Overseas flagships that work direct from the mainland (Lark,
  AliExpress, Lazada, WeChat, Tencent Cloud intl) are not pinned
- `MATCH,Final`

## Icons

Visible groups use PNG icons generated proportionally from the SVG source files in this repository and delivered through GitHub raw. Apple AI and Microsoft use 288×288 PNGs at twice the standard 144×144 resolution; the other icons remain 144×144:

`assets/icons/png/`

Notable functional icons:

- Proxy: Lucide `waypoints.svg`
- Final: Lucide `fish-symbol.svg`
- Apple Push: Lucide `bell-ring.svg`
- APNs-Fallback: Lucide `refresh-cw.svg`
- Apple AI: Apple Intelligence icon from Apple Newsroom
- Microsoft: transparent four-color Microsoft mark
- Other: Lucide `globe.svg`

Region flags use flag-icons. Brand SVGs primarily come from Dashboard Icons, with Anthropic from Simple Icons and Bahamut from the approved SVG source. SVG source files remain in `assets/icons/`; PNG files are generated into `assets/icons/png/`. See `assets/icons/README.md`.

## Hako usage

Use the post-merge script:

```text
https://raw.githubusercontent.com/lxy-l/stele/main/JS/Stele.js
```

After importing a new version, or after changing the profile's DNS settings,
clear both caches in Hako (工具 → DNS 查询 → 清 DNS 缓存 / 清 Fake-IP 缓存).
A stale fake-ip mapping keeps sending a domain to the old destination even
though the rules already changed.

`SETTINGS.providerFormat` selects the rule-provider format. It defaults to
`mrs`; set it to `yaml` for cores that predate the `format` field, which would
otherwise load every rule set empty and drop everything to `MATCH`.

Rule providers download through the `Proxy` group, so updating them does not
depend on direct access to GitHub; if you switch `Proxy` to `DIRECT`, the
downloads follow. Update intervals are staggered across providers instead of
all firing at the same time.

### Custom rules (Clash Verge)

Stele rebuilds `rules` wholesale, so rules added through Clash Verge's
Edit Rules UI are lost: Verge applies them before the script, merged into
the subscription rules, where Stele cannot tell them apart. Put custom
rules in the Merge extension instead, under a top-level `stele-rules` list.
Merge runs before the script, so the field reaches Stele, which inserts the
rules after the leak guards and before service routing, validates their
targets, and removes the field before the core sees it:

```yaml
stele-rules:
  - DOMAIN-SUFFIX,example.com,DIRECT
  - DOMAIN,api.example.org,Proxy
```

Targets may be any generated group (`Proxy`, `Final`, a region or service
group), a node name, or a built-in outbound. `MATCH` and `SUB-RULE` are
rejected. This works the same in any client whose merge layer runs before
the script and passes unknown top-level fields through.

### Declaring provider regions

With `proxy-providers`, Stele cannot see the node names inside a provider,
so by default it emits every region group (`CN`/`US`/`JP`/`SG`/`Other`) and
lets the core's name filter sort nodes at load time; regions the provider
does not populate stay as empty placeholders. If you know which regions
your providers actually carry — a shell profile over your own servers, say
— declare them under a top-level `stele-regions` list:

```yaml
stele-regions: [US]
```

Only the declared region groups are generated. A single declared region
drops the region group entirely and lists the provider nodes directly in
each group: `Proxy` uses every provider unfiltered, service groups use
every provider filtered by protocol name (every service group lists
all protocols for per-service control; `WebRTC` UDP-capable protocols
only). Every service group defaults to `Proxy` (pinned first), then
lists its protocol nodes in provider order, with `DIRECT` last where
the service offers it. The exceptions are `Apple` and `Cloudflare CN`,
which default to `DIRECT`, then `Proxy`, then their protocol nodes. This assumes protocol
names appear in node names
(e.g. `US-Reality`, `US-AnyTLS-LC`); a filter matching nothing fails
closed via `empty-fallback: REJECT`. The field is validated and removed
before the core sees it, like `stele-rules`. A declaration matching no
inline node (and generating no region group) fails the override instead
of leaving `Proxy` holding only `DIRECT`; inline nodes in undeclared
regions are dropped with a warning.

Boundaries of provider mode, all consequences of node names being
invisible to the script: same-named nodes across providers are
deduplicated by the core in filtered groups (give each provider's nodes
distinct names, e.g. a suffix); `WebRTC` membership is inferred from
protocol names, so a node named for Reality/XHTTP/Hysteria2 must actually
carry UDP; and in a mixed profile, inline nodes appear only in `Proxy`,
not in service or `WebRTC` groups.

### What it leaves alone

The script never rewrites `dns`, `tun`, `sniffer`, `listeners`, `controller` or
`proxy-providers`: the incoming profile stays authoritative for the network
layer, and only `mode`, `profile`, `proxies` (solely to rename duplicate node
names), `proxy-groups`, `rule-providers` and `rules` are replaced.
`examples/minimal-mihomo.yaml` shows that incoming layer, not Stele's output:
its fallback `Proxy`/`AUTO` groups and `MATCH,Proxy` rule only keep the file
loadable on its own, and Stele replaces both. Its DNS splits by domain: CN and
private names use local resolvers, while other names use Cloudflare DoH pinned
to `#Proxy` — the name Stele's generated group keeps, so the reference stays
valid after the transform. Node and provider hostnames use
`proxy-server-nameserver` instead, because they must resolve before any proxy
exists. The client still needs to capture system DNS; applications that use
their own DoH can bypass Mihomo's DNS listener.

### Node sources

Node sources are handled in two ways:

- Inline `proxies` are bucketed by name in JavaScript.
- `proxy-providers` are matched with Mihomo `filter` / `exclude-filter`, because the script cannot read remote node lists.

Both can coexist. A region group keeps its inline members and adds provider members, so provider nodes do not disappear when a profile also ships inline nodes. A region the provider does not populate is an empty group; it carries `empty-fallback: REJECT` so it fails closed instead of silently going direct. Provider filters follow the same first-match-wins order as inline bucketing (`CN -> US -> JP -> SG -> Other`), so a node tagged for several regions lands in exactly one group. `exclude-filter` needs a Mihomo build that supports it; older cores ignore the key, and the region groups then overlap instead of following first-match-wins. Groups built from providers are `select` rather than `url-test`: probing an entire provider pool on a phone costs more than it returns, and the inline path still auto-selects. The incoming profile's rule list is replaced wholesale, so its own `DIRECT` exceptions do not survive. A profile with neither `proxies` nor `proxy-providers` is rejected instead of emitted as empty groups; a profile whose nodes are all info entries is returned unchanged.

For an immutable pin, use a commit SHA instead of `main`, for example:

```text
https://raw.githubusercontent.com/lxy-l/stele/3beb50ecdd520793a6ff0e710d3761b8d40f7539/JS/Stele.js
```

## Security

Never commit real subscription URLs, tokens, UUID credentials, private keys, controller secrets or private logs.

## Test

```bash
npm test
npm run check
```

## Version

The version is `YYYY.MM.DD.HHMM` in Asia/Shanghai — `2026.12.09.2131` reads as
9 December 2026, 21:31, and sorts chronologically as a string. It comes from the
committer time of the newest commit that touched `JS/` or `rules/`, so it tracks
the script rather than the repository's last idle edit.

`sync-version` runs only when a push to `main` changes `JS/**/*.js` or
`rules/**`, and it never runs on its own commits. It synchronizes `package.json`,
the script header, and the README's immutable commit URL, then pushes a bot
commit. Run `npm run version:auto` to do the same by hand using the current time
and current commit SHA.

## References

- https://clash.md/zh/guide/config/best-practice
- https://clash.md/zh/guide/config/
- https://github.com/MetaCubeX/meta-rules-dat

## License

MIT
