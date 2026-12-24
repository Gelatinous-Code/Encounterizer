# Changelog

## [1.6.1](https://github.com/Gelatinous-Code/Encounterizer/compare/v1.6.0...v1.6.1) (2026-12-24)


### Bug Fixes

* **analytics:** allow the Cloudflare Web Analytics beacon ([21b9471](https://github.com/Gelatinous-Code/Encounterizer/commit/21b947177cf71830117d5b81ce68ed7bceb8fd49))
* **analytics:** allow the Cloudflare Web Analytics beacon ([5400884](https://github.com/Gelatinous-Code/Encounterizer/commit/5400884de0b73e5b72f66899b5bf9722a8c30842))

## [1.6.0](https://github.com/Gelatinous-Code/Encounterizer/compare/v1.5.0...v1.6.0) (2026-12-20)


### Features

* **ops:** D1 restore drill and single-party recovery runbook ([70ad567](https://github.com/Gelatinous-Code/Encounterizer/commit/70ad5677fd33302ba65688e5d6c47ad8f7fa71da)), closes [#233](https://github.com/Gelatinous-Code/Encounterizer/issues/233)
* **party:** cloud Party Library UI with revision-checked saves ([a99c3ea](https://github.com/Gelatinous-Code/Encounterizer/commit/a99c3ea2cec9d646958cd99e00a1a318ade53fd4)), closes [#230](https://github.com/Gelatinous-Code/Encounterizer/issues/230) [#231](https://github.com/Gelatinous-Code/Encounterizer/issues/231)
* **party:** import Marchwarden guild party files ([d799990](https://github.com/Gelatinous-Code/Encounterizer/commit/d799990882aa459afabb102963258e0a73cfd641))
* **party:** import Marchwarden guild party files ([e1d09af](https://github.com/Gelatinous-Code/Encounterizer/commit/e1d09afeb0e9aec2801643773bd079eb2100caa3))
* **party:** one-time import of browser parties into a campaign ([a3d18ff](https://github.com/Gelatinous-Code/Encounterizer/commit/a3d18ff0ae787f88c4193617d8e4f7c38e941890)), closes [#232](https://github.com/Gelatinous-Code/Encounterizer/issues/232)


### Bug Fixes

* regenerate Cloudflare runtime types ([e62d9ea](https://github.com/Gelatinous-Code/Encounterizer/commit/e62d9ea523ff7ebca1c02b01b23be3f634e18238))

## [1.5.0](https://github.com/Gelatinous-Code/Encounterizer/compare/v1.4.4...v1.5.0) (2026-12-12)


### Features

* **cloud:** add CF-3 party schema and server party service ([0e87045](https://github.com/Gelatinous-Code/Encounterizer/commit/0e87045fa244ece897f5d2031395e4183915267c))
* **cloud:** CF-3.1/CF-3.2 party schema and server party service ([11d5583](https://github.com/Gelatinous-Code/Encounterizer/commit/11d5583480457c73bb556bfcf76b6900c3915b5a))
* **encounters:** support lair fights for legendary monsters ([2363b4f](https://github.com/Gelatinous-Code/Encounterizer/commit/2363b4fad9b9d28e8a56b7e02abdafbb1a38cdd9))
* **encounters:** support lair fights for legendary monsters ([8f1d1a1](https://github.com/Gelatinous-Code/Encounterizer/commit/8f1d1a10b87becf98c6e2e1a072f83f1418c408d))
* **noncombat:** vary challenge text and stop repeated clue cards ([af3c64a](https://github.com/Gelatinous-Code/Encounterizer/commit/af3c64a7c96ccb7da26fad0d2d31b2325b83d4f5))
* **noncombat:** vary challenge text and stop repeated clue cards ([#68](https://github.com/Gelatinous-Code/Encounterizer/issues/68)) ([ca2feb1](https://github.com/Gelatinous-Code/Encounterizer/commit/ca2feb19824af28c20ea7564eb9ec0a5db8456c5))


### Bug Fixes

* **deps:** upgrade next to 16.5.1 and fix the auth trailing-slash 404 ([a2ae476](https://github.com/Gelatinous-Code/Encounterizer/commit/a2ae476322477a5530bb8ce5e51bc80567df7bc2)), closes [#303](https://github.com/Gelatinous-Code/Encounterizer/issues/303)
* **deps:** upgrade Next to 16.5.1 and fix the auth trailing-slash 404 ([42ba9fe](https://github.com/Gelatinous-Code/Encounterizer/commit/42ba9fe5b12e400ce56c63c1215eff2ad59b9c95))

## [1.4.4](https://github.com/Gelatinous-Code/Encounterizer/compare/v1.4.3...v1.4.4) (2026-12-11)


### Bug Fixes

* **deps:** revert Next 16.4.5 bump that breaks auth on Workers ([5bb1a85](https://github.com/Gelatinous-Code/Encounterizer/commit/5bb1a85bda811d9f504c88fa3c35638b611b563f)); restores `next ~16.3.8` and `@opennextjs/cloudflare ~1.20.11` (see [#303](https://github.com/Gelatinous-Code/Encounterizer/issues/303))

## [1.4.3](https://github.com/Gelatinous-Code/Encounterizer/compare/v1.4.2...v1.4.3) (2026-12-03)


### Bug Fixes

* **deps:** override terser to ^5.51.4 ([c7580db](https://github.com/Gelatinous-Code/Encounterizer/commit/c7580db2a343def46e9852b13182bbe6e220e111)), closes [#326](https://github.com/Gelatinous-Code/Encounterizer/issues/326)

## [1.4.2](https://github.com/Gelatinous-Code/Encounterizer/compare/v1.4.1...v1.4.2) (2026-12-03)


### Bug Fixes

* **deps:** hold next at ~16.3.8, the newest version OpenNext can serve ([ab468f8](https://github.com/Gelatinous-Code/Encounterizer/commit/ab468f8555aea2cba76a32b44208ea674e101341)), closes [#289](https://github.com/Gelatinous-Code/Encounterizer/issues/289)
* **deps:** override the vulnerable ws, sharp and undici leaf pins ([776f570](https://github.com/Gelatinous-Code/Encounterizer/commit/776f570a5a6f82c7b5d96dc702843469553d671a))
* **deps:** raise the toolchain floors and re-pin allowScripts ([f58274a](https://github.com/Gelatinous-Code/Encounterizer/commit/f58274af0f9720c848aff3ae5a2853862b70c7da)), closes [#290](https://github.com/Gelatinous-Code/Encounterizer/issues/290)
* **deps:** update better-auth to 1.7.29 and zod to 4.6.7 ([acd42b3](https://github.com/Gelatinous-Code/Encounterizer/commit/acd42b3104abd66eced0f8e88f68076832e8fbd2))
* **deps:** update vitest-pool-workers to 0.23.0 and migrate its assets config ([a933a59](https://github.com/Gelatinous-Code/Encounterizer/commit/a933a59ab603d5f52807fbe4637d79634398f7db))
* **security:** resolve the three open CodeQL findings ([21dbd30](https://github.com/Gelatinous-Code/Encounterizer/commit/21dbd309b7d5e8295c733b964dab6f3a7911341f)), closes [#294](https://github.com/Gelatinous-Code/Encounterizer/issues/294)

## [1.4.1](https://github.com/Gelatinous-Code/Encounterizer/compare/v1.4.0...v1.4.1) (2026-10-22)


### Bug Fixes

* **forecast:** scale class template offense by exact level ([3174bbd](https://github.com/Gelatinous-Code/Encounterizer/commit/3174bbda86dbbbfa380ce1d662fcb31a8ee03831))
* **forecast:** scale class template offense by exact level ([14697e8](https://github.com/Gelatinous-Code/Encounterizer/commit/14697e884890c0831236b6133021267d87b0b2d7)), closes [#281](https://github.com/Gelatinous-Code/Encounterizer/issues/281)

## [1.4.0](https://github.com/Gelatinous-Code/Encounterizer/compare/v1.3.0...v1.4.0) (2026-08-07)


### Features

* **cloud:** deliver CF-2 identity and campaigns ([9f2fb54](https://github.com/Gelatinous-Code/Encounterizer/commit/9f2fb546596faf4c8cf1400717b00269733e8354))
* **cloud:** establish Cloudflare Worker foundation ([7d2d2f0](https://github.com/Gelatinous-Code/Encounterizer/commit/7d2d2f016fccbac2e68c3c61bca7524d2daee989))
* establish CF-1 full-stack Worker foundation ([23dbfc4](https://github.com/Gelatinous-Code/Encounterizer/commit/23dbfc4e4fcad20359c8d56add418389666f8ce9))


### Bug Fixes

* **cloud:** align production Worker name ([c347a82](https://github.com/Gelatinous-Code/Encounterizer/commit/c347a8221f345b9c330bfa75ed6dec12eb53ab6a))
* **cloud:** allow draft preview uploads ([2822013](https://github.com/Gelatinous-Code/Encounterizer/commit/282201323633c122dd20b50cd8c92f4597d30bc3))
* **cloud:** codify production domains ([84ffc57](https://github.com/Gelatinous-Code/Encounterizer/commit/84ffc57122849aee0371b73a4ac8344c2ca5068f))
* **cloud:** stabilize generated worker bindings ([b67e84e](https://github.com/Gelatinous-Code/Encounterizer/commit/b67e84e83b60b7c98699c00d20291d4cdcc3303a))

## [1.3.0](https://github.com/Daren9m/Encounterizer/compare/v1.2.0...v1.3.0) (2026-07-22)


### Features

* add complete SRD compendium ([932a95d](https://github.com/Daren9m/Encounterizer/commit/932a95db29fba0a171518eef2c189c76069b5c68))
* add DM screen and battle organizer ([3c1393e](https://github.com/Daren9m/Encounterizer/commit/3c1393e161c624862db34f0cf79e2a2da802c7fd))
* add DM screen and battle organizer ([6dc8991](https://github.com/Daren9m/Encounterizer/commit/6dc8991a0402373e20901b9138dcd60768aa1607))
* add DM screen rules reference ([76f5029](https://github.com/Daren9m/Encounterizer/commit/76f50293638190a101b4758a36eeaea64ba8ab9e))
* add fv URL param for flavor pool version on encounters page ([a287306](https://github.com/Daren9m/Encounterizer/commit/a287306b23f94f3491ed201b4b9481be771d931f))
* automate semantic releases ([17eab77](https://github.com/Daren9m/Encounterizer/commit/17eab779c468172501f96f0e7dc1d676d017677c))
* combat flavor pools behind flavorVersion with fv URL param ([#89](https://github.com/Daren9m/Encounterizer/issues/89)) ([556e8f5](https://github.com/Daren9m/Encounterizer/commit/556e8f567b0cc3114cd93cbaf020d533c32c0a65))
* complete structured SRD content wave ([afef9c9](https://github.com/Daren9m/Encounterizer/commit/afef9c98f798d207abfd3cd5d761637b5c2a9b1b))
* deepen encounter recipe playbooks ([35a47db](https://github.com/Daren9m/Encounterizer/commit/35a47dbb303c7f3e39e723e4f3826efbb7ef4d41))
* extract combat flavor pools behind flavorVersion (v1 default) ([8ef05b0](https://github.com/Daren9m/Encounterizer/commit/8ef05b06b4e9bbae66e3de8e1f05c437e0b42f78))
* make parties durable across DM tools ([29c98a4](https://github.com/Daren9m/Encounterizer/commit/29c98a467eb93b86a15fefcc5323305e0226ea00))
* **maps:** Building Interior generator ([679b7fc](https://github.com/Daren9m/Encounterizer/commit/679b7fc2b861af74526ad429ee872840bcd6e91c))
* **maps:** Building Interior generator ([b760ecd](https://github.com/Daren9m/Encounterizer/commit/b760ecd60ab4f25b84054713486de8d16697b605)), closes [#146](https://github.com/Daren9m/Encounterizer/issues/146)
* **maps:** grimmer room-flavor voice pass ([1660b6b](https://github.com/Daren9m/Encounterizer/commit/1660b6bdc23bde6b4ec45614f6a8430aa28b305e))
* **maps:** grimmer room-flavor voice pass ([09c8ae0](https://github.com/Daren9m/Encounterizer/commit/09c8ae085f271fc547fe67ec04b4a4f63ed2a693)), closes [#121](https://github.com/Daren9m/Encounterizer/issues/121)
* **maps:** layout select, scale tiers, and the City Streets generator ([8bac66e](https://github.com/Daren9m/Encounterizer/commit/8bac66e16240f74a30152d95e61ac3f53edfd914))
* **maps:** layout select, scale tiers, and the City Streets generator ([88601aa](https://github.com/Daren9m/Encounterizer/commit/88601aa959838317d2dd1314ca563a297febdcd9)), closes [#145](https://github.com/Daren9m/Encounterizer/issues/145)
* **maps:** slim map history storage to seed + options ([72d06f9](https://github.com/Daren9m/Encounterizer/commit/72d06f915a0ad000584200984afa77e7fc21dac4))
* **maps:** slim map history storage to seed + options ([f66167d](https://github.com/Daren9m/Encounterizer/commit/f66167d972328261b30caebde9838e623db3edcf)), closes [#124](https://github.com/Daren9m/Encounterizer/issues/124)
* **maps:** spatial tuning — elevated terrain cost and deployment doctrine ([cc58c5f](https://github.com/Daren9m/Encounterizer/commit/cc58c5f6a5fb3c52902bb943acc07cb956d258ec))
* **maps:** spatial tuning — elevated terrain cost and deployment doctrine ([c377da2](https://github.com/Daren9m/Encounterizer/commit/c377da2b0d1b3006a6c9eb5cf665047e4b43e94e)), closes [#122](https://github.com/Daren9m/Encounterizer/issues/122)
* **noncombat:** diegetic wager-board and rough-map player handouts ([57107c5](https://github.com/Daren9m/Encounterizer/commit/57107c53624ca8d44ef7603537845e5b4569010e))
* **noncombat:** DM toolbar — open player view, copy player markdown, download JSON ([74feb20](https://github.com/Daren9m/Encounterizer/commit/74feb204a629c795433094fd6017bce0fd4a071a))
* **noncombat:** player-screen route at /noncombat/player ([#50](https://github.com/Daren9m/Encounterizer/issues/50)) ([217c1cb](https://github.com/Daren9m/Encounterizer/commit/217c1cb4b887e5849ca0d97563ed67c2fbc79a6e))
* **noncombat:** player-view projection layer with CI spoiler lint ([#134](https://github.com/Daren9m/Encounterizer/issues/134), [#50](https://github.com/Daren9m/Encounterizer/issues/50)) ([f00d6df](https://github.com/Daren9m/Encounterizer/commit/f00d6df513f42896357b4e3ba27fa8dfdc8a130e))
* streamline navigation and add DM reference ([f5e8eeb](https://github.com/Daren9m/Encounterizer/commit/f5e8eeb7ee04874119c9929fdd68a0d12f7cff44))


### Bug Fixes

* exclude DM Screen from tool picker ([d660c61](https://github.com/Daren9m/Encounterizer/commit/d660c615a1cd7a53751709d9191eb997718688a9))
* **maps:** emit pillars as wall loops in UVTT export ([c1dbf17](https://github.com/Daren9m/Encounterizer/commit/c1dbf17b945712ce95bbe06f540b6359339c2b0c))
* **maps:** emit pillars as wall loops in UVTT export ([0fd79f1](https://github.com/Daren9m/Encounterizer/commit/0fd79f1dff1d0082cc12bd6f91a6b9be23d66626)), closes [#120](https://github.com/Daren9m/Encounterizer/issues/120)
* **noncombat:** gauntlet and social player surfaces tease instead of solve ([#134](https://github.com/Daren9m/Encounterizer/issues/134)) ([c9c2aea](https://github.com/Daren9m/Encounterizer/commit/c9c2aea58d97ebc00d8970c8617f53d60e4d9a89))
* **noncombat:** investigation deck stays DM-side; player exports regenerate from seed ([a6ee941](https://github.com/Daren9m/Encounterizer/commit/a6ee9415e58219e6bdd7902f485fbfd76e21cfb7))
* **noncombat:** player route nav suppression under trailingSlash + hydration guard ([db0dbf0](https://github.com/Daren9m/Encounterizer/commit/db0dbf008095d0b99915cf4ceec4392ed5c56a52))
* **noncombat:** player surfaces speak in scene voice — felt lines, woven speech, map guard ([#136](https://github.com/Daren9m/Encounterizer/issues/136)) ([23a1586](https://github.com/Daren9m/Encounterizer/commit/23a15867c275e5b70b27ef93a9ffeeda95dbcd9a))
* **noncombat:** review fixes — felt register and repetition, verb-list weave guard, disjointness test ([34324cf](https://github.com/Daren9m/Encounterizer/commit/34324cf2bdb8935563ffc7786eafbc8a5f48e863))
* read share params from location instead of useSearchParams ([d9dd81c](https://github.com/Daren9m/Encounterizer/commit/d9dd81c3c00a4085fd98b45926d05cd3e74719ae))
* share-link hydration dead on dev hard loads (useSearchParams dehydration) ([3be6e48](https://github.com/Daren9m/Encounterizer/commit/3be6e489d688bfb5a0aeaf5cba13ee2f9b72875c))
* smooth encounter recipe selection ([3bbe6cd](https://github.com/Daren9m/Encounterizer/commit/3bbe6cd52aa7e509c98c1c5a35ce93e99884f0fc))
