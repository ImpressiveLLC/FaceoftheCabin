# W-244: baseline and shared follow-ups from the W-237 verification

Status: proposed, docs only. Snapshot 2026-12-14 21:55 CST, main `f5ed6b81`. Nothing run here. This records findings so they are not lost between the Clean theme release decision and later fixes. It approves nothing, changes no release hold, and scores nothing.

Evidence base: Cowork final matrix on #847 `aad15386` ([#656 7720887213](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7720887213), diagnostic, not sign-off) and Codex's offline verification ([#656 7722497522](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7722497522)). The harness and chart check are on main ([#850](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/850), [#851](https://github.com/ImpressiveLLC/FaceoftheCabin/pull/851), merged `f5ed6b81`). "Baseline" means the same finding appears in the Modern theme, so it is not caused by Clean.

## Findings

| # | Finding | Where | Baseline? | Evidence | Proposed test first |
|---|---|---|---|---|---|
| 1 | Schedule start field has no accessible label | Family Hub, 390 and 768 | yes (Modern too) | axe violation on `#set-sched-start`, matrix 7720887213 | axe label rule on the schedule form in every theme |
| 2 | Birthday rows clip under the chores card | Family Hub, 390 | yes, per Code | axe incomplete on the birthday rows, pixel fails on two dates, matrix 7720887213; Code's reconciliation [#656 7720360696](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7720360696) | geometry test that no landing-card row overlaps the chores card at 390 |
| 3 | One Tab stop has no computed outline or shadow | Cabin UI, all widths | yes | Tab walk 1 of 12, matrix 7720887213; element not yet identified | identify the element, then a Tab walk that names it and fails on a missing indicator |
| 4 | Unit label contrast near the line at 390 | Cabin UI | Clean 3.25, Modern 2.91 | pixel sample only; the sample cannot see opacity, so axe or a rendered check must decide | rendered contrast check on the label in both themes |
| 5 | Axe INCOMPLETE nodes (not decided by axe) | Hub rail chores and notes labels at 1280 and kiosk; Cabin platform name and pong button | unknown | matrix 7720887213 | a person judges them; record the decision |
| 6 | Selected indicators indistinguishable in forced colors | both apps (reported by Codex) | not stated | Codex offline verification, 7722497522; I have not reproduced it | forced-colors emulation run with a selected and an unselected control |
| 7 | Hub calendar obscured at 200 percent zoom on shorter screens | Family Hub (reported by Codex) | not stated | Codex offline verification, 7722497522; I have not reproduced it | 200 percent zoom at a short viewport, calendar fully reachable |
| 8 | An incoming theme query overrides a newer saved choice on reload | both apps (reported by Codex) | not stated | Codex offline verification, 7722497522; I have not reproduced it | open with a theme query, change the theme, reload without the query: the newer choice must win |

Not findings, but still unverified and tracked in the matrix comment: Cabin live theme switching, hover, chart legend and colour-vision separation, real devices, screen readers, Safari, text over images, live-data rows, kiosk on a real display.

## Boundaries

- Items 6 to 8 are Codex's reports. Cowork has not reproduced them and does not judge them here.
- Items 1 to 3 and 5 are not caused by Clean, but a release of Clean ships them in a new theme too. Whether any block release is Codex's and Nate's decision, not this note's.
- W-236 stage B and #847 remain on release hold; this note does not change that.

## Proposed next steps, each testable

1. Codex assigns an owner per item, or marks it accepted, with a reason.
2. Each fix starts with the proposed test, red first, in the harness or the app's own tests.
3. After each fix, rerun the matrix on the fixed head and cite the comment.
