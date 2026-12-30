# Changelog

## [0.5.5](https://github.com/dennisklappe/openminutes/compare/v0.5.4...v0.5.5) (2026-12-30)


### Bug Fixes

* **bot:** fill the Google authenticator code when the field is present but not visible ([#89](https://github.com/dennisklappe/openminutes/issues/89)) ([b2378f9](https://github.com/dennisklappe/openminutes/commit/b2378f941a2409c5067e9963cadc671478704f52))

## [0.5.4](https://github.com/dennisklappe/openminutes/compare/v0.5.3...v0.5.4) (2026-12-22)


### Bug Fixes

* **bot:** name the stage when the Google sign-in times out ([#86](https://github.com/dennisklappe/openminutes/issues/86)) ([843a092](https://github.com/dennisklappe/openminutes/commit/843a092bd2d653a6f744362b420a0d35673a75c9))

## [0.5.3](https://github.com/dennisklappe/openminutes/compare/v0.5.2...v0.5.3) (2026-12-15)


### Bug Fixes

* **deps:** force css-what 8.1.0 or newer ([#70](https://github.com/dennisklappe/openminutes/issues/70)) ([74d1d15](https://github.com/dennisklappe/openminutes/commit/74d1d154574130d34329aa2422675e3336e3f6cb))
* **platforms:** close Google Meet dialogs that block the bot and leave without a pointer click ([#79](https://github.com/dennisklappe/openminutes/issues/79)) ([c95faf0](https://github.com/dennisklappe/openminutes/commit/c95faf034e404d6012d8f8eda640c034690b223d))
* **teams:** detect when the bot is alone by reading the People count ([#60](https://github.com/dennisklappe/openminutes/issues/60)) ([e461a17](https://github.com/dennisklappe/openminutes/commit/e461a1715a3c4a614d95bece4e0247ebc242247b))
* **teams:** keep attendance on headcount-only snapshots ([#81](https://github.com/dennisklappe/openminutes/issues/81)) ([e451c5b](https://github.com/dennisklappe/openminutes/commit/e451c5b9399695d6d1277fccd9f0c659e26d49b0))
* **teams:** replace characters Teams rejects in the pre-join display name ([#55](https://github.com/dennisklappe/openminutes/issues/55)) ([544a5fd](https://github.com/dennisklappe/openminutes/commit/544a5fd0b3b71907fe2cfc28a2e21965bc2e0a25))

## [0.5.2](https://github.com/dennisklappe/openminutes/compare/v0.5.1...v0.5.2) (2026-12-10)


### Bug Fixes

* **bot:** rejoin after a browser crash instead of ending the meeting ([#69](https://github.com/dennisklappe/openminutes/issues/69)) ([2395714](https://github.com/dennisklappe/openminutes/commit/2395714e4fa43ff8caf869b9fef5c8d347cb4872))
* **deps:** force cross-spawn 7.1.2 ([#63](https://github.com/dennisklappe/openminutes/issues/63)) ([575f44d](https://github.com/dennisklappe/openminutes/commit/575f44dd6b0db8fbd4458173abd85e06b92082d6))
* **deps:** force dompurify 3.4.18 or newer ([#68](https://github.com/dennisklappe/openminutes/issues/68)) ([0451871](https://github.com/dennisklappe/openminutes/commit/04518713b1b2458fbeab25a23bd1c8b6e8208891))

## [0.5.1](https://github.com/dennisklappe/openminutes/compare/v0.5.0...v0.5.1) (2026-11-30)


### Bug Fixes

* show the scheduled time for meetings that never started ([#61](https://github.com/dennisklappe/openminutes/issues/61)) ([c95a78c](https://github.com/dennisklappe/openminutes/commit/c95a78ce2d21b9156fa59069e52590a133af4e4c))

## [0.5.0](https://github.com/dennisklappe/openminutes/compare/v0.4.0...v0.5.0) (2026-11-27)


### Features

* choose who gets the automatic summary mail ([#54](https://github.com/dennisklappe/openminutes/issues/54)) ([b8703b8](https://github.com/dennisklappe/openminutes/commit/b8703b85cd25ae51fd0810260cfc20ddc38df589))
* import a Microsoft session in Settings and join Teams signed in ([#57](https://github.com/dennisklappe/openminutes/issues/57)) ([5f89047](https://github.com/dennisklappe/openminutes/commit/5f89047f0e3bffb6dcf1091f3e4a18bdfd8a221d))
* keep the Microsoft bot session alive and alert per provider ([#58](https://github.com/dennisklappe/openminutes/issues/58)) ([8c6af74](https://github.com/dennisklappe/openminutes/commit/8c6af7451190c39cab00d98c49ed99d45551ce74))
* optionally mail the full summary to the meeting organizer ([#52](https://github.com/dennisklappe/openminutes/issues/52)) ([b0c8445](https://github.com/dennisklappe/openminutes/commit/b0c84453eb2843b6613c461ed4746e81f9099839))
* sign the Teams bot in with a saved Microsoft password and authenticator code ([#59](https://github.com/dennisklappe/openminutes/issues/59)) ([2a37258](https://github.com/dennisklappe/openminutes/commit/2a37258e6e1ef66f78ff34aff400b4eea037b8c9))
* store a Microsoft bot session and join Teams signed in with it ([#56](https://github.com/dennisklappe/openminutes/issues/56)) ([64d2539](https://github.com/dennisklappe/openminutes/commit/64d2539ffb6474937367447afa5061b060e2edd9))

## [0.4.0](https://github.com/dennisklappe/openminutes/compare/v0.3.1...v0.4.0) (2026-11-16)


### Features

* join Whereby meetings ([#48](https://github.com/dennisklappe/openminutes/issues/48)) ([9d64ff7](https://github.com/dennisklappe/openminutes/commit/9d64ff78ca8e9dc061aa69bab3f9f9eb92bd1c2f))
* outgoing webhooks ([#46](https://github.com/dennisklappe/openminutes/issues/46)) ([9894ae8](https://github.com/dennisklappe/openminutes/commit/9894ae8122f6c3d9bdce320cc526dc452a5c65b7))

## [0.3.1](https://github.com/dennisklappe/openminutes/compare/v0.3.0...v0.3.1) (2026-11-04)


### Bug Fixes

* keep the first voice sample playing when the card is drawn twice, and retry a failed clip once ([#41](https://github.com/dennisklappe/openminutes/issues/41)) ([3e36ada](https://github.com/dennisklappe/openminutes/commit/3e36ada6d9c99ca98e18686d1dac14ac34a4425e))

## [0.3.0](https://github.com/dennisklappe/openminutes/compare/v0.2.4...v0.3.0) (2026-11-04)


### Features

* change or remove the calendar meeting a recording is linked to ([#37](https://github.com/dennisklappe/openminutes/issues/37)) ([b74712b](https://github.com/dennisklappe/openminutes/commit/b74712b95c9e57584b22b082dd4c2bc5f092c73c))
* GitHub folder name variables and resync on edits ([#40](https://github.com/dennisklappe/openminutes/issues/40)) ([0a5669e](https://github.com/dennisklappe/openminutes/commit/0a5669ece58605a26f3333bbf55183251f3cbff2))
* send minutes and transcript to a GitHub repository ([#39](https://github.com/dennisklappe/openminutes/issues/39)) ([0d419e9](https://github.com/dennisklappe/openminutes/commit/0d419e954ff5612149316109e0f9757fbd8afa35))

## [0.2.4](https://github.com/dennisklappe/openminutes/compare/v0.2.3...v0.2.4) (2026-10-28)


### Features

* link a recording to a calendar meeting for its invitees, title and date ([#31](https://github.com/dennisklappe/openminutes/issues/31)) ([6b9a075](https://github.com/dennisklappe/openminutes/commit/6b9a075184523d613e31153ff2bf8925ac2caa17))

## [0.2.3](https://github.com/dennisklappe/openminutes/compare/v0.2.2...v0.2.3) (2026-10-28)


### Features

* voice profiles that learn from review, Check the people, speaker count and Re-run, API keys, speaker edit ([#29](https://github.com/dennisklappe/openminutes/issues/29)) ([8a1f9b8](https://github.com/dennisklappe/openminutes/commit/8a1f9b83849b7e0d1c0783b98869b28378bbe173))

## [0.2.2](https://github.com/dennisklappe/openminutes/compare/v0.2.1...v0.2.2) (2026-10-28)


### Features

* split or mark lines that hold two speakers ([#27](https://github.com/dennisklappe/openminutes/issues/27)) ([11c50b3](https://github.com/dennisklappe/openminutes/commit/11c50b394b3604349a8303f5088ef5978c7a9de3))

## [0.2.1](https://github.com/dennisklappe/openminutes/compare/v0.2.0...v0.2.1) (2026-10-28)


### Bug Fixes

* QA findings, delete-all-voices also clears stored participant voices ([#25](https://github.com/dennisklappe/openminutes/issues/25)) ([85e5da9](https://github.com/dennisklappe/openminutes/commit/85e5da964de1e80a03f81e7d7d5bb3948ca50f5a))

## [0.2.0](https://github.com/dennisklappe/openminutes/compare/v0.1.0...v0.2.0) (2026-10-28)


### Features

* cluster shared-room voices so one tile can hold several people ([#23](https://github.com/dennisklappe/openminutes/issues/23)) ([c34db2c](https://github.com/dennisklappe/openminutes/commit/c34db2c96522c1514fabb54d6a3ef5d34ab9bf36))
* import from Fireflies, AI attendee edit, several emails per person ([#13](https://github.com/dennisklappe/openminutes/issues/13)) ([7d2cbab](https://github.com/dennisklappe/openminutes/commit/7d2cbab934a117474fe3b5d8ea106ae32f2e905e))
* meeting-local anchor voices for the voice check ([#21](https://github.com/dennisklappe/openminutes/issues/21)) ([9b8798d](https://github.com/dennisklappe/openminutes/commit/9b8798d23ed8c06951d239dcc43f7bb4d31461ab))
* People tab with voice profiles and speaker suggestions ([#14](https://github.com/dennisklappe/openminutes/issues/14)) ([8416865](https://github.com/dennisklappe/openminutes/commit/841686544b56fc200833ab100314ab23099b92fc))
* review all people with scopes, do not track and a merge UI ([#16](https://github.com/dennisklappe/openminutes/issues/16)) ([a551a98](https://github.com/dennisklappe/openminutes/commit/a551a984f648fa770049c1b2674db721c62d5862))
* review cards with skip, approve and disapprove, and a profile backfill for everyone ([#15](https://github.com/dennisklappe/openminutes/issues/15)) ([a050868](https://github.com/dennisklappe/openminutes/commit/a050868f271b23aa4f7a5bac54fe475a38fef960))
* shared accounts as real people, with a how-many question and per-person emails ([#24](https://github.com/dennisklappe/openminutes/issues/24)) ([b945501](https://github.com/dennisklappe/openminutes/commit/b9455015f41a05e007b291584561e63fe4cdab3b))
* smart review queue, per-language voice profiles, auto-learning and relative scoring ([#18](https://github.com/dennisklappe/openminutes/issues/18)) ([101bf35](https://github.com/dennisklappe/openminutes/commit/101bf356f296ddd3fbe2116774ebc82b21ff9e2a))


### Bug Fixes

* count what the review queue asks, not every unsure line ([#20](https://github.com/dennisklappe/openminutes/issues/20)) ([333c952](https://github.com/dennisklappe/openminutes/commit/333c9529ae38925287e52d8019fd4d54e616bcf8))
* **deps:** override esbuild below 0.25.0 ([#11](https://github.com/dennisklappe/openminutes/issues/11)) ([565e71f](https://github.com/dennisklappe/openminutes/commit/565e71f0003d054071b9ce9419bed33b73586e98))
* no profiles for shared mailboxes, list people who joined by default ([#17](https://github.com/dennisklappe/openminutes/issues/17)) ([2d26739](https://github.com/dennisklappe/openminutes/commit/2d2673932f44ad5d5181a3893f6907df7bc046a8))
* **worker:** run the voice check before the original audio is moved away ([#22](https://github.com/dennisklappe/openminutes/issues/22)) ([509291c](https://github.com/dennisklappe/openminutes/commit/509291c63370a0175b25711020fb2689926e7d06))

## 0.1.0 (2026-10-25)


### Features

* first release ([4c3f813](https://github.com/dennisklappe/openminutes/commit/4c3f813804f7e6a846dc9f3d541387c6fc89b7dd))


### Bug Fixes

* **ci:** pin Node 22.23.4, the minimum Astro 7 supports ([#5](https://github.com/dennisklappe/openminutes/issues/5)) ([f872c63](https://github.com/dennisklappe/openminutes/commit/f872c6336a9c3712e623ed316bcaafb62b8e2a96))
* **ci:** release the first version as 0.1.0 ([#9](https://github.com/dennisklappe/openminutes/issues/9)) ([f51d130](https://github.com/dennisklappe/openminutes/commit/f51d1300f10651c324652767ca348f18adf1c67d))
