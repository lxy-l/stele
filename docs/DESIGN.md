# Stele v2 design

## Scope

Stele is a routing-only Hako/Mihomo post-merge transform.

The incoming profile remains authoritative for DNS, TUN, listeners, controller,
proxy providers and real proxy nodes. Stele rebuilds only policy groups,
rule providers and routing rules.

## Core groups

### Proxy

`Proxy` is the normal manual proxy selector. It exposes only regions that
actually exist in the merged node set, plus `DIRECT`.

Preferred order:

`US -> JP -> SG -> CN -> Other -> DIRECT`

There is no separate global automatic-selection group.

### Final

`Final` is independent from `Proxy` and receives only unmatched traffic:

`MATCH,Final`

This keeps catch-all behavior independently controllable.

## Regions

Only five visible regions are generated:

- `CN` — mainland China, Hong Kong and Taiwan nodes
- `US`
- `JP`
- `SG`
- `Other`

Every node not recognized as CN/US/JP/SG enters `Other`.

Two or more nodes in a region use `url-test` with a 600s interval; one node
uses a one-member `select` group. Provider-backed region groups carry
`empty-fallback: REJECT`: membership is decided by the core at load time, so
a region can end up empty, and the default `COMPATIBLE` fallback is a
direct-type outbound that would silently leak.

## Protocol lanes

A region whose inline nodes are protocol variants of one egress — exactly
one AnyTLS and one Reality (VLESS with `reality-opts`), at most one
Hysteria2, one XHTTP and one unclassified node — is not a server pool, and
latency-based `url-test` selection measures the wrong thing for it: AnyTLS
session reuse looks slow on a cold health check (an extra round trip) and
fast on real small requests, which no health check can see. Such a region
group becomes a preference-ordered `fallback` lane instead:

`AnyTLS -> Reality -> Hysteria2 -> XHTTP -> other`

Classification reads node fields (`type`, `network`, `reality-opts`), never
names; XHTTP wins over `reality-opts` because the transport decides the
failure mode. Two nodes of the same class mean a pool, and pool behavior is
unchanged. Provider-backed and mixed profiles never enter lane mode:
provider membership and node fields are invisible to the script, and a lane
built from inline members alone would silently drop provider members.

Only the region `Proxy` would already default to (first available of
`US -> JP -> SG -> CN -> Other`) is the primary lane. Service groups drop the
redundant `Proxy` hop and follow the lane group; lane nodes scatter only
where per-service protocol pinning has a real use: streaming services
(YouTube, Netflix, Disney+, HBO, PrimeVideo, TikTok, Emby) default to the
Reality node with Hysteria2 next for evening-peak video, and Steam keeps
`DIRECT` first then Reality. Interactive services list just the lane (plus
region options and DIRECT where direct is a real choice); protocol pinning
lives on the `Proxy` group. Region-locked Bahamut/BiliIntl keep their
region order with the lane group appended. When the lane is the only
region, no region group is emitted at all: `Proxy` itself becomes the
fallback lane (without `DIRECT` in the chain, so dead nodes cannot fall
through to direct egress; the global direct escape moves to `Final`).
With no region group to pin through, every service group also lists the
lane nodes after the lane default, so each service's protocol stays
manually controllable (pinning trades away failover for that service).
`DIRECT` is likewise only
offered where direct egress is a real choice (default-direct services,
Emby, and the Proxy/push/adblock escape hatches), never on Final. Non-primary lanes still work as fallback
region groups but never move service defaults to another egress region.
`WebRTC` replaces the primary region with its UDP-capable nodes
(Hysteria2, Reality, XHTTP; AnyTLS-over-TCP and `udp: false` nodes are
excluded), and `APNs-Fallback` checks Reality before AnyTLS because push
wants connection reliability over small-request latency.

Accepted tradeoffs: `fallback` reacts to failure, not degradation, so an
alive-but-slow AnyTLS keeps daily traffic while streaming sits on Reality;
a streaming default pinned to the Reality node does not auto-switch if that
node alone dies (the lane group and Hysteria2 are one manual tap away in the
same service group). After upgrading, clients with `store-selected` may
keep earlier manual selections and mask the new defaults — clear the stored
selection once if a group does not show the expected default.

## Apple Push

APNs remains independently controllable:

```text
*.push.apple.com
        ↓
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

Apple Push lists each available region as a direct selection and defaults to
`APNs-Fallback`, which checks exits in this order with Mihomo `fallback`
semantics:

`US -> JP -> SG -> Other -> CN -> DIRECT`

Non-mainland exits come first: since ~2026-05, mainland-China APNs
selectively fails to deliver pushes for some overseas apps (Telegram, X,
Reddit, Facebook) while domestic apps push fine, and a non-mainland egress
restores them. `CN` merges mainland with HK/TW, so it cannot guarantee a
non-mainland exit and sits with `DIRECT` as a last resort. The health check
only proves an exit is alive; it cannot prove APNs delivery.

The rule block claims every APNs form before `RS_AppleIP`: the
`push.apple.com` domain, its exact Akamai CNAME suffix
`courier-push-apple.com.akadns.net` (never bare `akadns.net`), and bare-IP
connections on Apple's official APNs ranges (support article 102266) with
`no-resolve`, so domain connections never trigger a lookup just to test
them. No `AND`/`DST-PORT` wrapper: a logic rule cannot carry `no-resolve`
for its IP sub-rule, so it would resolve domains at this early position.

## Service policies

AI traffic has named service policies plus a fallback for other non-China AI
chat domains:

- Apple AI
- OpenAI
- Anthropic
- Google (including Gemini)

Named service rules precede the generic AI chat fallback, which routes to
`Proxy`.

Other visible service groups are Microsoft, GitHub, Telegram, X, Cloudflare,
Cloudflare CN, Amazon, TikTok, Disney+, Spotify, Meta, Emby, YouTube, Netflix,
HBO, PrimeVideo, Bahamut, BiliIntl and Steam.

Service groups keep service-specific target choices and also include `CN`
whenever the `CN` region group exists.

## Rule ordering

Specific services must precede broader overlapping rules:

1. private/LAN direct
2. leak guards (DoT/DoQ port reject, domestic STUN release, `category-stun`
   and port/keyword STUN pins to `WebRTC`)
3. user `stele-rules` (after the guards, before service routing)
4. Apple Push (APNs domain, Akamai CNAME target, official APNs ranges)
5. Apple AI / Private Relay exceptions, then the Qwen direct pins
6. ad/tracker rejection (`category-ads-all` via the switchable `AdBlock`
   group, allowlist first)
7. general Apple (iCloud Mail Akamai pin, Apple domains, Apple IPs)
8. OpenAI / Anthropic
9. YouTube / Google
10. GitHub / Telegram / X
11. Cloudflare CN
12. TikTok, then the mainland majors' overseas `@!cn` sets and BiliIntl,
    all proxied
13. CN domains direct, then Cloudflare international domains
14. streaming services (Netflix / Disney+ / HBO / PrimeVideo / Spotify /
    Emby / Bahamut)
15. Amazon / Meta / Steam
16. Microsoft
17. leftover Bilibili domains direct
18. mainland company sets direct (ByteDance / Alibaba / Tencent / Baidu /
    Netease)
19. generic AI chat fallback
20. CN IP direct, then Google / Cloudflare network IP routing
21. `MATCH,Final`

Important guarantees:

- Apple Push before Apple
- Apple AI exceptions and Apple Intelligence before general Apple
- YouTube before Google
- GitHub before Microsoft (the microsoft set lists github.com)
- TikTok before the ByteDance `@!cn` set, which lists tiktokv/tiktokcdn domains
- The `@!cn` sets and BiliIntl before the CN domain rule, whose set lists coze.com and biliintl.com
- PrimeVideo before Amazon
- BiliIntl before the Bilibili domain rule, which only pins the remaining Bilibili domains to `DIRECT`
- Named AI services before generic AI chat fallback
- Cloudflare international service domains and IPs use `Cloudflare`; `cloudflare@cn` domains use the separate `Cloudflare CN` group, whose first choice is `DIRECT`
- CN, Google and Cloudflare IP rules use `no-resolve` so those rules do not initiate DNS lookups just to match an IP range
- `cloudflare@cn` covers Cloudflare's own China-related domains, not every customer domain behind its CDN; CN site classification comes from the CN domain set or explicit domain rules
- Cloudflare CDN uses anycast, so its shared destination IPs do not identify which edge location will serve a connection
- Google IP routing also matches Google Cloud frontends, including GCP Anycast load balancers; the published Google IP set is not specific to load balancers

## Rule providers

MRS from MetaCubeX/meta-rules-dat is preferred for domain/ipcidr providers.

Emby uses a small self-hosted classical rule file to retain domain-keyword
matching for self-hosted servers. MetaCubeX now also provides
`category-emby.mrs`, which can supplement the local rules if its domain coverage
fits the deployment.

## Icons

Every generated visible group has a self-hosted PNG icon under
`assets/icons/png/`, generated from the SVG sources in `assets/icons/`.

Functional icons use Lucide:

- Proxy — waypoints
- Final — fish-symbol
- Other — globe
- Apple Push — bell-ring
- APNs-Fallback — refresh-cw
- AdBlock — shield-ban

Region flags use flag-icons. Brand icons are self-hosted copies from the
approved upstream SVG sources documented in `assets/icons/README.md`.
PNG generation keeps a square canvas and scales artwork proportionally within
it. Apple AI and Microsoft icons use a 288×288 canvas at twice the default
144×144 resolution.

## Preserving dialer-proxy dependencies

Original groups are not blindly retained. Stele computes the dependency
closure of groups referenced by proxy `dialer-proxy` fields and preserves only
those required groups.

Dangling references fail generation instead of producing a silently broken
profile.

## Validation

Stele validates:

- merged proxies (an empty `proxies` list is allowed when `proxy-providers` exist)
- duplicate proxy names — later duplicates are renamed with a ` (2)` suffix
  instead of rejecting the whole profile; the core keys proxies by name and
  keeps only the last one, so failing here would leave the device with nothing
- generated group-name collisions
- node names colliding with built-in outbounds (`DIRECT`, `REJECT`, ...)
- preserved-group collisions, empty preserved groups, and reference cycles
  among preserved groups
- dangling `dialer-proxy`
- missing group members
- missing rule providers
- missing rule targets
- malformed `stele-rules` (per-segment trim, `MATCH`/`SUB-RULE` banned,
  target taken from the trailing segment)

## Leak model

Four leaks matter, and each has exactly one owner:

| Leak | Mechanism | Owner |
| --- | --- | --- |
| DNS query | plaintext `:53` sent to the ISP resolver | incoming profile — fake-ip plus no `system` resolver |
| DNS bypass | app speaks DoT/DoQ on `:853` | Stele — `DST-PORT,853,REJECT` |
| WebRTC | STUN reveals the real public IP | Stele — `WebRTC` group |
| Route bypass | socket bound to the physical interface | incoming profile — `tun.strict-route` |

DNS stays in the profile. With fake-ip the client never receives a real address
for a blocked domain, and the name is resolved by the proxy exit instead, so no
local query exists to leak. Stele must never add DNS settings: two owners
for one section is how a leak comes back.

WebRTC cannot rely on sniffing — STUN carries no SNI, so it is matched by
domain when one is known and by port otherwise. A blanket port rule is not
enough: cross-border UDP 3478 is routinely dropped, so a domestic STUN server
sent through an exit node never answers and the call dies. The guards therefore
split by ownership — `STUN_CN` (the servers apps actually dial) is released to
`DIRECT` first, `category-stun` pins every other known STUN domain to `WebRTC`,
a logic rule covers STUN that arrives as a bare IP, and the port/keyword rules
fall back for anything the set does not list. The order is load-bearing:
`category-stun` also contains `stun.miwifi.com` and `stun.qq.com`, so the
domestic list has to come first.

The domestic release trades a narrow leak — a page that explicitly asks for
`stun:stun.qq.com` learns the local public IP — for calls that actually connect.
Removing it needs a domestic exit node; with only overseas nodes there is no
configuration that satisfies both.

All guards run after the private/LAN DIRECT rules and before every DIRECT rule
that can capture public traffic, because `RS_CNIP` or `MATCH,DIRECT` would
otherwise claim the flow and expose the real public IP. The `WebRTC` group
holds region groups only — in protocol-lane mode, the primary region's
UDP-capable nodes plus the other region groups — so a DIRECT selection on
`Proxy` or `Final` cannot undo the protection.

The guards and the `WebRTC` group are generated whenever region groups exist,
which is every profile Stele actually rebuilds. A profile with no usable nodes
(all info entries and no providers) is returned untouched before any of this:
there is no proxy to leak through in the first place.

## Security

No subscription URLs, tokens, UUID credentials, controller secrets or private
keys belong in this repository.

## References

- https://clash.md/zh/guide/config/best-practice
- https://clash.md/zh/guide/config/
- https://github.com/MetaCubeX/meta-rules-dat
