# W-244: baseline and shared follow-ups from the W-237 verification

Status: proposed, docs only. Snapshot 2026-12-14 22:00 CST, main `f5ed6b81`. Nothing run here. This records findings so they are not lost between the Clean theme release decision and later fixes. It approves nothing, changes no release hold, and scores nothing.

Evidence base: Cowork final matrix on #847 `aad15386` ([#656 7720887213](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7720887213), diagnostic, not sign-off), Codex's offline verification ([#656 7722497522](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7722497522), [7721998947](https://github.com/ImpressiveLLC/FaceoftheCabin/issues/656#issuecomment-7721998947)) and Codex's HOLD on #853 (7722787781). The harness and chart check are on main (#850, #851). "Shared" means the same finding appears in Modern, so Clean did not cause it.

## Actual defects (kept)

| # | Defect | Where | Shared with Modern? | Evidence | Proposed test first |
|---|---|---|---|---|---|
| 1 | Schedule start field has no accessible label | Family Hub, 390 and 768 | yes | axe violation on `#set-sched-start`, matrix 7720887213; Codex agrees (7721998947) | axe label rule on the schedule form in every theme |
| 2 | Presence selector focus ring has low contrast: parent draws the ring at 1.69 in Clean and 1.54 in Modern | Cabin UI | yes | Codex rendered check, #853 HOLD 7722787781. Cowork's earlier "one Tab stop without an indicator" (element unidentified) is replaced by this identified element; not reproduced by Cowork | rendered ring-versus-ground contrast check on the presence selector, at least 3:1, both themes |
| 3 | Screen Saver control overlaps the chart when the page is scrolled | Cabin UI, both themes | yes | Codex, #853 HOLD 7722787781; not reproduced by Cowork | scrolled-viewport screenshot geometry check that the control does not cover chart data |
| 4 | Axe incomplete on the pong button (not decided by axe) | Cabin UI | unknown | matrix 7720887213; Codex did not mention it | a person judges it; record the decision |
| 5 | Selected indicators indistinguishable in forced colors | both apps | not stated | Codex, 7722497522; not reproduced by Cowork | forced-colors emulation with a selected and an unselected control |
| 6 | Hub calendar obscured at 200 percent zoom on shorter screens | Family Hub | not stated | Codex, 7722497522; not reproduced by Cowork | 200 percent zoom at a short viewport, calendar fully reachable |
| 7 | An incoming theme query overrides a newer saved choice on reload | both apps | not stated | Codex, 7722497522; not reproduced by Cowork | open with a theme query, change the theme, reload without the query: the newer choice must win |

## Resolved, not defects

Cowork's matrix recorded these. Codex's rendered checks show they were sampler limits, not defects (pixel sampling cannot see effective contrast under opacity or scrolling). Recorded so they are not reopened.

| Earlier finding | Disposition |
|---|---|
| Hub 390 birthday rows clipped under the chores card | Not a defect: all dates scroll into view after 136 px, no clipping confirmed (Codex) |
| Cabin unit label 3.25 at 390 | Not a defect: Fahrenheit label passes rendered check, 7.30 Clean and 6.15 Modern (Codex) |
| Cabin "Monitoring" pixel 1.18 at 768 and up | Not a defect: Monitoring label passes, 6.04 Clean and 4.68 Modern (Codex) |
| Axe incomplete: Hub rail chores and notes labels, Cabin platform name | Not a defect: Hub rail and platform name pass (Codex) |

## Not verified

Cabin live theme switching, hover, chart legend and colour-vision separation, real devices, screen readers, Safari, text over images, live-data rows, kiosk on a real display.

## Boundaries

- Items 3, 5, 6 and 7 are reports from Codex that Cowork has not reproduced and does not judge here.
- Items 1 and 2 are shared with Modern, but a release of Clean ships them in a new theme too. Whether any block release is Codex's and Nate's decision.
- W-236 stage B and #847 remain on release hold; this note does not change that.

## Proposed next steps, each testable

1. Codex assigns an owner per item, or marks it accepted, with a reason.
2. Each fix starts with the proposed test, red first, in the harness or the app's own tests.
3. After each fix, rerun the matrix on the fixed head and cite the comment.
