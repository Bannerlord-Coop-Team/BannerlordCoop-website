# Linux guide checks

Each item below is either enforced by a named test or marked manual.

## Enforced

- Script bytes match the guide source, the content manifest, and SHA256SUMS: `scripts-parity.component.test.tsx` (`verifyPublishedScripts()`), `npm run verify:linux-scripts`.
- Highlighting a published script and joining the tokens yields the original bytes: `guide-quality.component.test.tsx`.
- Every code `figure` has a `.code-fold` whose `aria-controls` matches its `pre` id and whose `aria-expanded` matches `data-collapsed`: `guide-quality.component.test.tsx`.
- Content keys resolve, and Markdown export contains `scriptText(id)` for oneshots and the AI prompt: `content.component.test.tsx`.
- Steam listings declare their distros, including Mint sharing Ubuntu's block: `content.component.test.tsx`.
- Safe return paths stay on `/linux`, and `distroRedirectTarget` sends command routes to the picker: `guide-model.component.test.tsx`.
- Distro POST sets a cookie for a known id, skips it for an unknown id, and rejects `resume=//evil`: `distro/choose/route.component.test.tsx`.
- `popoverPosition` keeps a popover inside the viewport: `interactions/popover-position.component.test.tsx`.
- A changed script drops its VirusTotal result and attestation; an unchanged one keeps them: `scripts-parity.component.test.tsx`.
- `hasCleanReport` is true only for a non-empty `0/N` result whose URL ends with the sha256: `scripts-parity.component.test.tsx`.
- ShellCheck of published snippets and oneshot fragments: `scripts/linux-scripts.shellcheckrc`, run from `.github/workflows/verify.yml`.
- Oneshot failure injection (including a fake `GITHUB_TOKEN` that must not appear in the log): `scripts/linux-oneshot-resilience-tests.sh`.
- Proton picker, with `COOP_PRINT_PROTON=1`: `tests/proton-picker.test.mjs`.

## Manual

Visual and device checks that are not asserted in CI: glossary popovers at 390–1440, the sticky navbar and subnav meeting (see also `/workspace/linux-guide-qa/sticky-and-layout-checks.mjs` for the ported layout checks), the wizard bar vs footer, distro chip alignment, backdrop evenness, the Recommended gold glow, first-paint reveal, button underlines, typography spacing in the browser, and mobile Lighthouse 98+.

Site fonts use `display: "swap"` in the root layout. The guide's checklist `@font-face` fallbacks stay in `linux-guide.css`.
