# Changelog

## [0.1.7](https://github.com/Dematom1/k8s-axi/compare/k8s-axi-v0.1.6...k8s-axi-v0.1.7) (2026-12-30)


### Features

* **workloads:** StatefulSet, DaemonSet and CronJob diagnostics ([0ca471c](https://github.com/Dematom1/k8s-axi/commit/0ca471cc268f729dd614359f0b7e00f68a1bae63))


### Bug Fixes

* **cronjobs:** classify a CronJob from its newest Job ([4246845](https://github.com/Dematom1/k8s-axi/commit/4246845129dfee946f656e6b6598edf772f84eb5))
* **deps:** bump the npm-minor-patch group with 3 updates ([#60](https://github.com/Dematom1/k8s-axi/issues/60)) ([1bf01f6](https://github.com/Dematom1/k8s-axi/commit/1bf01f6938811c84f594dc5fc817af544adc45c7))
* **deps:** bump the npm-minor-patch group with 4 updates ([#39](https://github.com/Dematom1/k8s-axi/issues/39)) ([e13757b](https://github.com/Dematom1/k8s-axi/commit/e13757bfec4177f115b085e3fff2ba4f3727dcc8))
* **setup:** write Claude hooks only to the folder in use and clear moved ones ([4bee137](https://github.com/Dematom1/k8s-axi/commit/4bee1378d7803f48c03277018f5820fb83923d06))
* **workloads:** count a crash loop caught while its container runs ([14dfba3](https://github.com/Dematom1/k8s-axi/commit/14dfba3f1161124cb6f0a836a0d2cdc0009446ef))

## [0.1.6](https://github.com/Dematom1/k8s-axi/compare/k8s-axi-v0.1.5...k8s-axi-v0.1.6) (2026-12-20)


### Features

* **actions:** add guarded Kubernetes exec ([#24](https://github.com/Dematom1/k8s-axi/issues/24)) ([ead9e1c](https://github.com/Dematom1/k8s-axi/commit/ead9e1c6423f80dce40ac18350400c09f1446fda))

## [0.1.5](https://github.com/Dematom1/k8s-axi/compare/k8s-axi-v0.1.4...k8s-axi-v0.1.5) (2026-11-23)


### Features

* add guarded Kubernetes port forwarding ([#25](https://github.com/Dematom1/k8s-axi/issues/25)) ([498f019](https://github.com/Dematom1/k8s-axi/commit/498f019fbbbcad750de7274b8dec90664c3846bc))
* **k8s-axi:** add guarded manifest previews ([#29](https://github.com/Dematom1/k8s-axi/issues/29)) ([c44033a](https://github.com/Dematom1/k8s-axi/commit/c44033a16ac2690f79f619892cdd0fd7eef63f3d))


### Bug Fixes

* **apply:** match Kubernetes YAML and API group semantics ([#32](https://github.com/Dematom1/k8s-axi/issues/32)) ([46821af](https://github.com/Dematom1/k8s-axi/commit/46821aff38cc4a8f2a15c6dab1f69e39b71f404e))
* make k8s live labs work with dibs ([#27](https://github.com/Dematom1/k8s-axi/issues/27)) ([f5da85a](https://github.com/Dematom1/k8s-axi/commit/f5da85a4bc0e2589f06f51196a11489e5394e84b))
* **port-forward:** handle EPERM after process group exit ([#31](https://github.com/Dematom1/k8s-axi/issues/31)) ([204be97](https://github.com/Dematom1/k8s-axi/commit/204be972becf987546be9bf5bd60010c733d9be9))
* **port-forward:** report startup failure diagnostics ([#28](https://github.com/Dematom1/k8s-axi/issues/28)) ([31a200b](https://github.com/Dematom1/k8s-axi/commit/31a200b28c06750d35fb9acfa540c166105fb507))

## [0.1.4](https://github.com/Dematom1/k8s-axi/compare/k8s-axi-v0.1.3...k8s-axi-v0.1.4) (2026-11-15)


### Features

* **k8s-axi:** add skill-first install guidance ([#22](https://github.com/Dematom1/k8s-axi/issues/22)) ([5ba5312](https://github.com/Dematom1/k8s-axi/commit/5ba53121d2cee8a9ba79ccab925c0ad4d4b82a7a))


### Bug Fixes

* **cli:** prioritize help and add structured list totals ([#20](https://github.com/Dematom1/k8s-axi/issues/20)) ([717c0a9](https://github.com/Dematom1/k8s-axi/commit/717c0a964660f2ef8b551a237ddbd5173f0f948c))

## [0.1.3](https://github.com/Dematom1/k8s-axi/compare/k8s-axi-v0.1.2...k8s-axi-v0.1.3) (2026-11-10)


### Features

* **actions:** add guarded Kubernetes action foundation ([#10](https://github.com/Dematom1/k8s-axi/issues/10)) ([1faf2a3](https://github.com/Dematom1/k8s-axi/commit/1faf2a34ba3e4a0df43cb46d2df6340e9ef653c2))
* **cli:** add named views for Kubernetes resources ([#15](https://github.com/Dematom1/k8s-axi/issues/15)) ([6112884](https://github.com/Dematom1/k8s-axi/commit/6112884d0b33fdb281ba14756e7aaeb8c2ef3ae1))
* **cli:** improve Kubernetes log output ([#13](https://github.com/Dematom1/k8s-axi/issues/13)) ([df6eec2](https://github.com/Dematom1/k8s-axi/commit/df6eec27e16df2fcba92bf11ffad0ee607447530))
* **cli:** support common kubectl read commands ([#7](https://github.com/Dematom1/k8s-axi/issues/7)) ([55b4b83](https://github.com/Dematom1/k8s-axi/commit/55b4b83ced891fba6b2c0e8c4d238b3d902e1728))
* **lab:** lease live kind clusters through berth ([#17](https://github.com/Dematom1/k8s-axi/issues/17)) ([bc621d1](https://github.com/Dematom1/k8s-axi/commit/bc621d1e802f35a2ec0954c063c509db0ef8757e))


### Bug Fixes

* **pods:** surface crash-looping pods immediately ([#6](https://github.com/Dematom1/k8s-axi/issues/6)) ([8343794](https://github.com/Dematom1/k8s-axi/commit/83437944d1e65904d1aedb4861b178d5a2a7c8fc))

## [0.1.2](https://github.com/Dematom1/k8s-axi/compare/k8s-axi-v0.1.1...k8s-axi-v0.1.2) (2026-11-08)


### Features

* **actions:** add guarded Kubernetes action foundation ([#10](https://github.com/Dematom1/k8s-axi/issues/10)) ([1faf2a3](https://github.com/Dematom1/k8s-axi/commit/1faf2a34ba3e4a0df43cb46d2df6340e9ef653c2))
* **cli:** add named views for Kubernetes resources ([#15](https://github.com/Dematom1/k8s-axi/issues/15)) ([6112884](https://github.com/Dematom1/k8s-axi/commit/6112884d0b33fdb281ba14756e7aaeb8c2ef3ae1))
* **cli:** support common kubectl read commands ([#7](https://github.com/Dematom1/k8s-axi/issues/7)) ([55b4b83](https://github.com/Dematom1/k8s-axi/commit/55b4b83ced891fba6b2c0e8c4d238b3d902e1728))


### Bug Fixes

* **claude:** honor CLAUDE_CONFIG_DIR for hooks ([#9](https://github.com/Dematom1/k8s-axi/issues/9)) ([b9c4f39](https://github.com/Dematom1/k8s-axi/commit/b9c4f395e47aba71e1868fb6e5d62ad6dd90f6ae))
* **pods:** surface crash-looping pods immediately ([#6](https://github.com/Dematom1/k8s-axi/issues/6)) ([8343794](https://github.com/Dematom1/k8s-axi/commit/83437944d1e65904d1aedb4861b178d5a2a7c8fc))

## [0.1.1](https://github.com/Dematom1/k8s-axi/compare/k8s-axi-v0.1.0...k8s-axi-v0.1.1) (2026-11-04)


### Features

* **args:** validate inputs and refuse every unsafe command ([9585250](https://github.com/Dematom1/k8s-axi/commit/9585250842e201fda2998304a9cd0558aaef578e))
* **events:** resolve event times, filter and redact messages ([941ab84](https://github.com/Dematom1/k8s-axi/commit/941ab8423caa3e06a759cd275a9214590aba9061))
* **hooks:** add explicit local-only hooks and session memory ([2585557](https://github.com/Dematom1/k8s-axi/commit/258555796ac7adad41e8648e50d12e558c53f98b))
* **logs:** bound and redact non-streaming pod logs ([031180e](https://github.com/Dematom1/k8s-axi/commit/031180ec859bb8dca82447876c9b9ef2318c9294))
* **nodes:** add bounded list renderer and node diagnostics ([1c76d34](https://github.com/Dematom1/k8s-axi/commit/1c76d345786ee15578baf59473230f06837ebf32))
* **pods:** diagnose readiness and project safe pod details ([07d7b1b](https://github.com/Dematom1/k8s-axi/commit/07d7b1b31d0469aa01053c5b149a902a9224b131))
* **scaffold:** add packaged AXI entrypoint and checks ([e3bbaff](https://github.com/Dematom1/k8s-axi/commit/e3bbaffcf45efa2947eaba3d9157888aef98db2b))
* **secrets:** project metadata and keys through a fixed template ([48c524a](https://github.com/Dematom1/k8s-axi/commit/48c524a47bd79a9c17da147c00a98d48bd11bd88))
* **target:** pin context and verify namespace scope ([d4ea921](https://github.com/Dematom1/k8s-axi/commit/d4ea9213254eb3ec2e5b30449668ce062a3f466e))
* **transport:** constrain reads, deadlines, output and redaction ([b503617](https://github.com/Dematom1/k8s-axi/commit/b503617278aa58c8bc6df72cd4bb1938d08feec4))
* **triage:** derive truthful health from seven completed checks ([863a644](https://github.com/Dematom1/k8s-axi/commit/863a64481c76950ebc25927555a509f49d91d235))
* **workloads:** add deployments jobs PVCs and EndpointSlice joins ([bd714b8](https://github.com/Dematom1/k8s-axi/commit/bd714b812526a77c1b4d26ffad80efcc7d47e054))


### Bug Fixes

* **setup:** repair duplicate and stale managed hooks ([#5](https://github.com/Dematom1/k8s-axi/issues/5)) ([1e32be4](https://github.com/Dematom1/k8s-axi/commit/1e32be45899f304fc106b26fd1ae38e916103f9d))
