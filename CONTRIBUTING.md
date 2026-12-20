# Contributing

Use Node 22.12 or newer. Run `npm ci` and `npm run check`. Never add a cluster write or an arbitrary kubectl argument path.

Dependabot opens weekly grouped updates. Patch and minor updates merge themselves once required checks are green; majors wait for the maintainer, and `@toon-format/toon` stays on 2.x. A scheduled workflow merges the release-please pull request on the first Monday of each month; run "Release merge" by hand for an urgent fix, with the dry-run input cleared so it merges instead of only inspecting.
