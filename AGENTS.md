# Ridgeline

## Standalone HTML

`pnpm build` produces the complete offline game in `dist/Ridgeline.html`.
The uncompressed file must never exceed **500 KB (500,000 bytes)**. A build
of exactly 500,000 bytes passes. Keep the game self-contained and reduce the
output if it goes over budget. Gzip size is informational.

Each PR may increase the uncompressed `dist/Ridgeline.html` size by at most
**10%** over its base. Compare whole bytes before rounding percentages.
For a major overhaul, Noah can apply the `size-override` PR label to waive
only the growth limit. Never apply it without explicit approval.

## Flight performance

Use [`pnpm fps`](README.md#measure-flight-performance) for browser performance comparisons.
Run the same guided flight on the base and change with the same GPU and browser.
Report FPS, p95 frame time and scenery resolution together. The game can reduce
terrain detail to sustain FPS. Keep software runs separate from GPU results.

## Pull request workflow

- Every change goes through a pull request, including documentation and CI.
  Work on a branch and never push directly to `main`.
- Rebase onto the latest target branch, review the full diff and run
  `pnpm test` and `pnpm build`. Check the standalone size against the base.
- Check for an existing PR for the branch. Update it or open a ready-for-review
  PR. Check the CI summary for the size comparison and fix failing checks.
- Merge only with explicit authorization and passing checks. Merging to
  `main` triggers a production deployment for the repository owner.

## Writing a pull request

Use a conventional title in plain language that describes the result, such as
`fix(terrain): rivers follow the valley through sharp bends`.

Open with the problem or requested change in one or two sentences, then
explain how the change solves it. Keep the description short. Include what
you verified, the standalone HTML size before and after, and any material
limitations. For rendering changes, include a screenshot and the terrain seed
so reviewers can reproduce the view.

Check the diff, description and attachments for secrets and private details
before publishing. End agent-authored descriptions with
`Created with <model> in <harness>.` Use the public model name when known.
