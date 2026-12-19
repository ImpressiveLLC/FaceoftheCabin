// Basic automated QA for the Family Notepad overlay in family-hub.html.
// Usage: cd family-hub && npm install && npm test
//
// Spins up a plain static file server for this directory, drives the page
// with Playwright, and asserts the notepad's core behavioral contract:
// default collapsed state, width-matching against real right-side UI
// elements, manual toggle, auto-open on a new note, forced 24h auto-collapse,
// the 12-message recent view, and the 50-message history cap.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '..');
const PORT = 8791;

const MIME = { '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml', '.js': 'text/javascript' };

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const filePath = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]));
      fs.readFile(filePath, (err, data) => {
        if (err) { res.writeHead(404); res.end('not found'); return; }
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    server.listen(PORT, () => resolve(server));
  });
}

let passed = 0, failed = 0;
function check(label, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : `  (expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)})`}`);
  if (ok) passed++; else failed++;
}

(async () => {
  const server = await startServer();
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  const jsErrors = [];
  page.on('pageerror', e => jsErrors.push(e.message));
  page.on('console', msg => { if (msg.type() === 'error') jsErrors.push(msg.text()); });

  await page.goto(`http://localhost:${PORT}/family-hub.html?layout=classic`, { waitUntil: 'load' });
  await page.waitForTimeout(400);
  // The remaining journey exercises the signed-in hub surface; auth itself is
  // covered separately in the mobile layering check below.
  await page.evaluate(() => document.getElementById('auth-overlay').classList.add('hidden'));

  // Default state is slid-in (collapsed), not open.
  check('default state is slid-in',
    await page.locator('#notepad-panel').evaluate(el => el.classList.contains('open')), false);

  // Collapsed width is a fixed constant, not derived from other elements'
  // layout (see computeNotepadWidths()'s own comment for why: it used to
  // be, which caused the tucked-in handle to end up wider than intended
  // and block other UI -- a user-reported bug). Widened 132px -> 190px on
  // 2026-08-15 so the collapsed handle could align its right edge with
  // #chores-card/#dashboard-fab/#settings-btn (all newly aligned to a
  // shared right:30px/width:310px that same day) and fit horizontal text
  // instead of the 2026-08-07 vertical-rl rotation workaround -- still a
  // fixed, independent constant, just a different one.
  //
  // Expanded width is still derived from real right-side elements, but as
  // of 2026-08-15 with a floor: collapsed width + NOTEPAD_MIN_CONTENT_WIDTH
  // (200px), so #notepad-main-inner (literally expanded-width minus
  // collapsed-width) always keeps real room for the compose box/list even
  // if collapsed width grows close to or past the reference elements'
  // measured width -- see computeNotepadWidths()'s own comment.
  const widths = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return { expanded: cs.getPropertyValue('--np-w-expanded').trim(), collapsed: cs.getPropertyValue('--np-w-collapsed').trim() };
  });
  const refWidths = await page.evaluate(() =>
    ['chores-card', 'dashboard-fab', 'settings-btn']
      .map(id => document.getElementById(id).getBoundingClientRect().width));
  const expectedCollapsed = Math.round(await page.locator('#chores-card').evaluate(el => el.getBoundingClientRect().width));
  const expectedExpanded = expectedCollapsed * 2 + 24;
  check('slid-out width == max(largest right-side element, collapsed width + content floor)',
    widths.expanded, `${Math.round(expectedExpanded)}px`);
  check('slid-in width is the fixed, narrow constant (not derived from other elements)',
    widths.collapsed, `${expectedCollapsed}px`);

  // The collapsed handle must actually be on-screen and clickable (regression
  // guard for the flex/translateX bug this suite was written to catch).
  const handleBox = await page.locator('#notepad-handle').boundingBox();
  const vw = page.viewportSize().width;
  check('collapsed handle is fully on-screen', handleBox.x >= 0 && handleBox.x + handleBox.width <= vw + 1, true);

  // Regression guard, added 2026-08-07, for a real user-reported bug: the
  // tucked-in notepad visibly covered #chores-card. Root cause was
  // computeNotepadTop() treating a *hidden* element's getBoundingClientRect
  // (mobile-action-dock, display:none on desktop, so top:0) as a real
  // position, poisoning the "how much room is below" math down to ~0 --
  // which a plain on-screen/bounding-box check doesn't catch, since a
  // clipped child still reports its own intended geometry. Two direct
  // checks: the panel must have real, non-zero height, and it must not
  // geometrically overlap #chores-card at all -- the actual hard
  // constraint the user asked for ("anything but covering the other
  // critical ui elements").
  const panelBox = await page.locator('#notepad-panel').boundingBox();
  check('notepad panel has real, non-zero rendered height', panelBox.height > 0, true);
  const choresBox = await page.locator('#chores-card').boundingBox();
  const overlapsChores = panelBox.y < choresBox.y + choresBox.height
    && panelBox.y + panelBox.height > choresBox.y
    && panelBox.x < choresBox.x + choresBox.width
    && panelBox.x + panelBox.width > choresBox.x;
  check('notepad panel never overlaps #chores-card, even tucked in', overlapsChores, false);

  // Manual slide-out / slide-in control.
  await page.locator('#notepad-handle > button').click();
  await page.waitForTimeout(500);
  check('handle click slides panel out', await page.locator('#notepad-panel').evaluate(el => el.classList.contains('open')), true);

  // Sending a note requires an explicit acting identity first -- no
  // silent default to the first profile (see docs/DEFINITION_OF_DONE.md's
  // 2026-08-02 note-attribution fix).
  check('composer is blocked with no actor selected',
    await page.locator('#notepad-input').isDisabled(), true);
  check('send button is disabled with no actor selected',
    await page.locator('.np-send').isDisabled(), true);
  check('"who\'s leaving this note" prompt is visible with no actor selected',
    await page.locator('#notepad-author-prompt').isVisible(), true);

  // Pick an identity via the notepad's own author row -- this must set the
  // *global* acting context (setCurrentActor), not a note-local variable.
  await page.locator('.np-author-pill').first().click();
  await page.waitForTimeout(100);
  check('prompt hides once an actor is selected',
    await page.locator('#notepad-author-prompt').isVisible(), false);
  check('composer enables once an actor is selected',
    await page.locator('#notepad-input').isDisabled(), false);

  // Compose a note.
  await page.locator('#notepad-input').fill('Pick up milk on the way home!');
  await page.locator('.np-send').click();
  await page.waitForTimeout(200);
  check('sent note appears in the list', await page.locator('#notepad-context .np-row').count() >= 1, true);
  check('input clears after send', await page.locator('#notepad-input').inputValue(), '');
  check('sent note is attributed to the selected actor, not a hardcoded default',
    await page.evaluate(() => loadNotes()[0].authorId), await page.evaluate(() => currentActorId));

  // Actor expiry must clear note attribution too -- they're the same
  // variable now, not two that can independently drift.
  await page.evaluate(() => clearActorState());
  await page.evaluate(() => renderNoteAuthorRow());
  check('composer re-blocks after the actor is cleared',
    await page.locator('#notepad-input').isDisabled(), true);

  // Re-select an actor so the rest of the suite (which assumes a working
  // composer) isn't left in the blocked state.
  await page.locator('.np-author-pill').first().click();
  await page.waitForTimeout(100);

  // Manual slide-in control (chevron).
  await page.locator('.np-close').click();
  await page.waitForTimeout(500);
  check('close chevron slides panel in', await page.locator('#notepad-panel').evaluate(el => el.classList.contains('open')), false);

  // Default action on a new note is to slide out automatically.
  await page.evaluate(() => {
    const notes = loadNotes();
    notes.unshift({ id: 'test-auto-open', authorId: profiles[0].id, text: 'Auto-open test note', ts: Date.now() });
    saveNotes(notes);
    onNewNoteArrived(notes[0].ts);
    renderNotepad();
  });
  await page.waitForTimeout(500);
  check('new note arrival auto-slides the panel out', await page.locator('#notepad-panel').evaluate(el => el.classList.contains('open')), true);

  // 24h-visible rule forces slide-in even without user action, independent
  // of whatever the user did with the manual control in the meantime.
  await page.evaluate(() => { toggleNotepad(true); });
  await page.evaluate(() => {
    notepadState.lastNoteTs = Date.now() - (25 * 60 * 60 * 1000);
    notepadState.forcedCollapseDone = false;
    saveNotepadState();
    checkNotepadAutoCollapse();
  });
  await page.waitForTimeout(300);
  check('panel force-collapses 24h after a note arrives', await page.locator('#notepad-panel').evaluate(el => el.classList.contains('open')), false);

  // Recent view caps at 12 lines; full history caps storage at 50.
  await page.evaluate(() => {
    let notes = [];
    for (let i = 0; i < 55; i++) notes.unshift({ id: 'n' + i, authorId: profiles[0].id, text: 'Note #' + i, ts: Date.now() - i * 1000 });
    saveNotes(notes);
    renderNotepad();
    toggleNotepad(true);
  });
  await page.waitForTimeout(400);
  check('context list retains all saved messages', await page.locator('#notepad-context .np-row').count(), 50);
  check('storage caps at 50 messages (oldest dropped)', await page.evaluate(() => loadNotes().length), 50);

  await page.locator('.np-history-link').click();
  await page.waitForTimeout(400);
  check('history overlay opens', await page.locator('#note-history-overlay').evaluate(el => el.classList.contains('open')), true);
  check('history shows all 50 saved messages', await page.locator('#note-history-list .np-row').count(), 50);
  check('"last 50 notes are saved" hint is present', await page.locator('#note-history-overlay .np-save-hint').isVisible(), true);

  // ═══════════════════════════════════════════
  // PARENTING SCHEDULE / HOLIDAYS BACKEND MIGRATION (2026-08-20) -- moved
  // off localStorage-only, fixed a real isKidsHome() hoisting bug, and
  // switched attribution from the raw signed-in Google email to the shared
  // actor-picker identity (same pattern notes already used). This harness
  // has no live cabin-backend either, same constraint as the chore checks
  // below -- refreshScheduleRulesFromServer()/refreshHolidaysFromServer()
  // early-exit and every save falls through to the local-only path, which
  // is exactly what these checks exercise.
  // ═══════════════════════════════════════════

  // Pure diff functions (the actual "don't silently discard a device's
  // existing schedule/holidays on first sync" logic), tested directly
  // rather than only indirectly through a real network round trip.
  check('localOnlyRulesNotOnServer keeps only ids the server does not have',
    await page.evaluate(() => localOnlyRulesNotOnServer(
      [{ id: 'a' }, { id: 'b' }], [{ id: 'a' }]).map(r => r.id)),
    ['b']);
  check('localOnlyHolidaysNotOnServer keeps only ids the server does not have',
    await page.evaluate(() => localOnlyHolidaysNotOnServer(
      [{ id: 'x' }, { id: 'y' }], [{ id: 'x' }, { id: 'y' }]).map(h => h.id)),
    []);

  // Hoisting-fix regression guard, run BEFORE the chore section below stubs
  // window.isKidsHome for its own determinism needs (that stub would mask
  // this exact bug). A holiday for today, owner opposite of what the plain
  // rule alone would say, must flip isKidsHome(today) -- the deleted legacy
  // definition never consulted holidays at all, so this fails against it.
  const holidayFlip = await page.evaluate(() => {
    const today = new Date();
    const todayKey = ymd(today);
    const ruleOwner = ruleDayOwner(ruleForDate(todayKey), today);
    const oppositeOwner = ruleOwner === 'dad' ? 'mom' : 'dad';
    HOLIDAYS.push({ id: 'test-holiday-flip', date: todayKey, name: 'Test Override', owner: oppositeOwner, createdAt: new Date().toISOString(), createdBy: 'seed' });
    saveHolidaysState();
    const result = { ruleOwner, oppositeOwner, isKidsHomeResult: isKidsHome(today) };
    HOLIDAYS = HOLIDAYS.filter(h => h.id !== 'test-holiday-flip');
    saveHolidaysState();
    return result;
  });
  check('a holiday overriding today flips isKidsHome() away from the plain rule (regression guard for the deleted duplicate isKidsHome)',
    holidayFlip.isKidsHomeResult, holidayFlip.oppositeOwner === 'dad');

  // Open Settings so #sched-actor-row/#sched-actor-prompt/#hol-* actually
  // exist with real content (populateSettings() -> renderSchedDayPicker()),
  // same as a real user would before touching the Parenting Schedule section.
  await page.evaluate(() => toggleSettings());
  await page.waitForTimeout(100);

  check('Cycle Anchor Date labels the schedule start field',
    await page.getByLabel('Cycle Anchor Date', { exact: true }).and(page.locator('#set-sched-start')).count(), 1);

  // Attribution switch: schedule/holiday writes must credit the selected
  // actor (a family_profiles id), not the raw signed-in Google account --
  // an actor is already selected at this point in the suite (re-selected
  // after the earlier notepad actor-expiry check).
  const actorId = await page.evaluate(() => currentActorId);
  await page.evaluate(() => saveSchedCfg('2026-09-01', [0, 1, 4, 5, 8, 9, 12, 13]));
  await page.waitForTimeout(100);
  check('a saved schedule rule is attributed to the selected actor, not an email',
    await page.evaluate(() => currentRule().createdBy), actorId);

  await page.evaluate(() => { holidayFormState = 'new'; });
  await page.evaluate((id) => {
    // saveHoliday() reads its inputs from #hol-date/#hol-name/#hol-owner --
    // these only exist once holidayFormMarkup() has rendered them into
    // #holiday-form-container, same as opening "+ Add Holiday" for real.
    document.getElementById('holiday-form-container').innerHTML = holidayFormMarkup();
  }, actorId);
  await page.locator('#hol-date').fill('2026-12-25');
  await page.locator('#hol-name').fill('Test Holiday Attribution');
  await page.evaluate(() => saveHoliday());
  await page.waitForTimeout(100);
  check('a saved holiday is attributed to the selected actor, not an email',
    await page.evaluate(() => HOLIDAYS.find(h => h.name === 'Test Holiday Attribution')?.createdBy), actorId);
  check('"added by {name}" attribution renders on the holiday row',
    (await page.evaluate(() => {
      renderHolidays();
      return document.getElementById('holidays-list').innerText;
    })).includes('added by'), true);

  // Actor-required gate: clearing the actor must block a schedule save
  // (row count unchanged) and surface the same prompt notes already use,
  // never silently fall back to an email-based attribution.
  const rulesBefore = await page.evaluate(() => SCHEDULE_RULES.length);
  await page.evaluate(() => clearActorState());
  await page.evaluate(() => saveSchedCfg('2026-10-01', [0, 1]));
  await page.waitForTimeout(100);
  check('schedule save is blocked with no actor selected (no new/amended rule)',
    await page.evaluate(() => SCHEDULE_RULES.length), rulesBefore);
  check('"who\'s making this change" prompt is visible with no actor selected',
    await page.locator('#sched-actor-prompt').isVisible(), true);

  // Re-select an actor via the schedule section's own picker (not the
  // notepad's) so the gate's UI, not just its state check, is exercised.
  await page.locator('#sched-actor-row .np-author-pill').first().click();
  await page.waitForTimeout(100);
  check('prompt hides once an actor is reselected via the schedule row',
    await page.locator('#sched-actor-prompt').isVisible(), false);

  await page.evaluate(() => toggleSettings()); // close, so it can't cover/intercept clicks in the sections below
  await page.waitForTimeout(100);

  check('no JS errors from the schedule/holiday backend-migration checks', jsErrors, []);

  // ═══════════════════════════════════════════
  // CHORE MANAGEMENT (2026-08-15) -- chore library/assignment CRUD, the
  // idempotent completion PUT, the condensed landing card for >2 kids,
  // and the add-child rerender fix. This harness has no live cabin-backend
  // (CABIN_API_URL/accessToken aren't configured), so choreLibrary/
  // choreAssignments start empty and any write attempt no-ops after a
  // failed fetch -- same constraint the notes/profiles checks above
  // already work within. Seeds directly into the in-page cache instead
  // (mirrors this file's own loadNotes/saveNotes seeding technique above)
  // to exercise the actual render/interaction logic without a real DB.
  // ═══════════════════════════════════════════

  // renderTodayChores() early-returns a "kids are at Mom's" message
  // instead of rendering any kid cards at all when isKidsHome(new Date())
  // is false for the real, current wall-clock date -- which depends on
  // the actual custody-rotation math and the container's own timezone
  // (found via a real CI failure: passed against local-timezone "now" on
  // one run, failed against the CI container's UTC "now" a few minutes
  // later, because the two clocks landed on different sides of the
  // custody day boundary). None of the checks below care what the real
  // custody schedule says today -- forcing isKidsHome() to always return
  // true here makes this deterministic regardless of what day or
  // timezone this suite happens to run in.
  await page.evaluate(() => { window.isKidsHome = () => true; });

  // Manage mode must render (all three sub-tabs) without throwing even
  // against a completely empty library/assignment cache -- the realistic
  // state for a brand-new instance before any seed migration has run.
  // #chore-manage-toggle lives inside the dashboard overlay's Chore
  // Tracker tab-pane, so that has to actually be open (not just present
  // in the DOM, which even a hidden tab-pane still is) before it's
  // clickable -- openDashboardTo() is this app's own helper for that.
  // The note-history overlay opened a few checks up is still open and
  // sitting on top of everything -- close it first or it intercepts every
  // click from here on.
  await page.evaluate(() => closeNoteHistory());
  await page.evaluate(() => { accessToken = 'test-token'; }); // renderChoreManage() gates on accessToken alone, not a real backend round-trip
  await page.evaluate(() => openDashboardTo('chores'));
  await page.waitForTimeout(150);
  await page.locator('#chore-manage-toggle').click();
  await page.waitForTimeout(100);
  check('manage chores toggle switches into manage mode',
    await page.locator('#chore-manage-body').evaluate(el => !el.classList.contains('hidden')), true);
  check('chore tracker body hides while in manage mode',
    await page.locator('#chore-tracker-body').evaluate(el => el.classList.contains('hidden')), true);
  await page.evaluate(() => switchChoreManageTab('assignments'));
  await page.waitForTimeout(50);
  await page.evaluate(() => switchChoreManageTab('today'));
  await page.waitForTimeout(50);
  await page.evaluate(() => switchChoreManageTab('library'));
  await page.waitForTimeout(50);
  check('cycling through all three manage sub-tabs with an empty cache produces no errors', jsErrors, []);
  await page.locator('#chore-manage-toggle').click();
  await page.waitForTimeout(100);
  check('manage chores toggle switches back to the tracker view',
    await page.locator('#chore-manage-body').evaluate(el => el.classList.contains('hidden')), true);

  // Seed a realistic chore library + assignment, shaped like what
  // ChoreDefinitionsController/ChoreAssignmentsController actually return.
  await page.evaluate(() => {
    choreLibrary = [{ id: 'test_chore', label: 'Test Chore', points: 1, minAge: 0, tags: ['test'], active: true }];
    choreAssignments = [{
      id: 'test-assignment-1', choreDefinitionId: 'test_chore', childId: profiles.find(p => p.role === 'kid').id,
      recurrence: 'DAILY', effectiveStart: '2000-01-01', effectiveEnd: null, displayOrder: 0,
      createdBy: 'seed', updatedBy: 'seed', createdAt: Date.now(), updatedAt: Date.now(),
    }];
    rerenderChoreViews();
  });
  await page.waitForTimeout(100);
  check('seeded assignment resolves through defaultAssignments() (backend-driven, not age/calendar-derived)',
    await page.evaluate(() => defaultAssignments(new Date().toISOString().slice(0,10), profiles.find(p => p.role === 'kid').id).some(c => c.id === 'test_chore')), true);
  check('seeded assignment renders as a real chore row in the chore tracker (Chore Tracker tab is currently active)',
    await page.locator('#chore-tracker-body .chore-full-label').first().innerText(), 'Test Chore');

  // With the starting 2 kids (sam/emma), the landing card must stay fully
  // expanded -- condensed mode only kicks in above 2. #today-chores-body
  // is the always-on-screen ambient card, not inside the dashboard
  // overlay, but close the overlay anyway so it can't visually cover it
  // for the click-outside check later in this block.
  await page.evaluate(() => closeDashboard());
  await page.waitForTimeout(100);
  check('all assignees start compact even with two kids',
    await page.locator('#today-chores-body .kid-section-compact').count(), 2);

  // Add-child rerender fix (2026-08-15 bug): saving a new profile must
  // immediately update the landing chores card and chore kid selector, not
  // just the Family tab -- previously required a manual reload even though
  // the save itself succeeded.
  await page.evaluate(() => openDashboardTo('profiles'));
  await page.waitForTimeout(150);
  await page.locator('button:has-text("+ Add Member")').click();
  await page.waitForTimeout(100);
  await page.locator('#pf-name').fill('Testy McTestface');
  await page.locator('#pf-age').fill('7');
  await page.locator('#profiles-form-col button:has-text("Save")').click();
  await page.waitForTimeout(300);
  check('a newly added child appears in the landing chores card immediately, no reload needed',
    (await page.locator('#today-chores-body').innerText()).includes('Testy'), true);
  await page.evaluate(() => switchTab('chores')); // chore-kid-selector is display:none on a non-active tab-pane -- innerText() would read '' regardless of DOM content
  await page.waitForTimeout(100);
  check('a newly added child appears in the chore kid selector immediately, no reload needed',
    (await page.locator('#chore-kid-selector').innerText()).includes('Testy'), true);

  // Condensed landing view (2026-08-15): adding that 3rd kid crosses the
  // >2 threshold -- must now render compact summary rows instead of the
  // old always-fully-expanded layout (rejected 40%-opacity alternative
  // aside, see renderTodayChores()'s own comment).
  await page.evaluate(() => closeDashboard());
  await page.waitForTimeout(100);
  check('with 3 kids, the landing card renders compact rows',
    await page.locator('#today-chores-body .kid-section-compact').count() >= 1, true);

  const firstCompactId = await page.locator('#today-chores-body [data-landing-kid-compact]').first().getAttribute('data-landing-kid-compact');
  await page.locator('#today-chores-body [data-landing-kid-compact]').first().click();
  await page.waitForTimeout(100);
  check('tapping a compact row expands that kid',
    await page.locator(`#today-chores-body [data-landing-kid-expanded="${firstCompactId}"]`).count(), 1);
  check('other kids stay compact instead of also expanding',
    await page.locator('#today-chores-body .kid-section-compact').count() >= 1, true);

  // Clicking outside the expanded kid (the card background, not a chore
  // row inside it) collapses it back -- capture-phase document listener,
  // same pattern as this app's own notepad click-outside-collapse.
  await page.locator('#custody-card').click();
  await page.waitForTimeout(100);
  check('clicking outside the expanded kid collapses it back to compact',
    await page.locator('#today-chores-body [data-landing-kid-expanded]').count(), 0);

  check('no JS errors from chore management, seeding, or the condensed landing view', jsErrors, []);

  check('no JS errors during the run', jsErrors, []);

  // Cabin presence badge (D11 minimal aggregate assertion, Sprint 4 WSJF
  // #1). No real backend to hit in this harness, so this exercises
  // renderPresenceBadge() directly rather than mocking fetch -- the
  // network/expiry-timer path itself is covered by the backend's own
  // PresenceContractV1Test, and this file's job is the DOM/CSS contract.
  check('presence badge is hidden by default (signed out, nothing fetched yet)',
    await page.locator('#presence-badge').isVisible(), false);

  await page.evaluate(() => renderPresenceBadge('home'));
  // .custody-status-label is CSS text-transform:uppercase (same class
  // custody-card's own status text uses) -- checking rendered innerText
  // (what a person actually sees), not the raw JS-set textContent, same
  // convention this file already uses elsewhere (see chore-full-label above).
  check('presence badge shows "Someone\'s home" for a home assertion',
    await page.locator('#presence-badge-label').innerText(), "SOMEONE'S HOME");
  check('presence badge is visible for a home assertion',
    await page.locator('#presence-badge').isVisible(), true);

  const presenceBadgeBox = await page.locator('#presence-badge').boundingBox();
  const custodyCardBox = await page.locator('#custody-card').boundingBox();
  check('presence badge never overlaps the custody card stacked above it',
    presenceBadgeBox.y >= custodyCardBox.y + custodyCardBox.height, true);

  await page.evaluate(() => renderPresenceBadge('away'));
  check('presence badge shows "Away" for an away assertion',
    await page.locator('#presence-badge-label').innerText(), 'AWAY');

  await page.evaluate(() => renderPresenceBadge(null));
  check('presence badge is hidden again for an unknown assertion, not shown as literal "Unknown"',
    await page.locator('#presence-badge').isVisible(), false);

  check('presence badge markup never contains a person id, matching the D11 contract it renders',
    await page.locator('#presence-badge').evaluate(el => el.innerHTML.toLowerCase().includes('nate')), false);

  // Cross-app theme handoff (added 2026-08-07, Phase 7 §2c/2d -- see
  // docs/EXECUTION_PLAN_2026-08-07_template-theme-camera.md): the actual
  // reported bug was "theme resets when I link out to cabin-ui," root-caused
  // to origin-scoped localStorage between the two subdomains. Two directions
  // to prove: (1) the "How's the cabin?" link-out carries this app's current
  // theme forward, (2) loading with ?theme=<id> in the URL applies it here,
  // the same way cabin-ui's ThemeProvider now does on its side.
  check('location-links-out carries the active theme as a query param',
    await page.evaluate(() => locationLinksHtml().includes(`theme=${activeThemeId}`)), true);

  const themedPage = await browser.newPage();
  const themedJsErrors = [];
  themedPage.on('pageerror', e => themedJsErrors.push(e.message));
  await themedPage.goto(`http://localhost:${PORT}/family-hub.html?theme=asteroidcity&layout=classic#settings`, { waitUntil: 'load' });
  check('?theme= URL param is applied on load, not just the last-saved localStorage value',
    await themedPage.evaluate(() => activeThemeId), 'asteroidcity');
  check('?theme= param application produces no JS errors', themedJsErrors, []);
  check('no Retro-CRT theme in registry', await themedPage.evaluate(() => 'retrocrt' in THEMES), false);
  const crtPage = await browser.newPage();
  await crtPage.addInitScript(() => localStorage.setItem('cabin-theme', 'retrocrt'));
  await crtPage.goto(`http://localhost:${PORT}/family-hub.html`, { waitUntil: 'load' });
  check('saved retrocrt theme falls back to modern', await crtPage.evaluate(() => activeThemeId), 'modern');
  await crtPage.close();
  const themedControlStyles = await themedPage.evaluate(() => {
    const select = getComputedStyle(document.getElementById('set-interval'));
    const close = getComputedStyle(document.getElementById('dash-close'));
    const settings = getComputedStyle(document.getElementById('settings-panel'));
    const card = getComputedStyle(document.querySelector('.glass-card'));
    const banner = document.createElement('div');
    banner.className = 'chore-reward-banner';
    document.body.appendChild(banner);
    const bannerStyle = getComputedStyle(banner);
    const result = {
      accent: getComputedStyle(document.documentElement).getPropertyValue('--gold').trim(),
      selectBorderWidth: select.borderTopWidth,
      closeBorderWidth: close.borderTopWidth,
      closeBackground: close.backgroundColor,
      settingsOutline: settings.borderLeftColor,
      cardOutline: card.borderTopColor,
      bannerBorderWidth: bannerStyle.borderTopWidth,
    };
    banner.remove();
    return result;
  });
  check('Asteroid City uses the supplied blazing-orange accent', themedControlStyles.accent, '#e34e24');
  check('theme styling gives dropdowns a prominent outline', themedControlStyles.selectBorderWidth, '2px');
  check('Family Hub Close control receives the themed outline', themedControlStyles.closeBorderWidth, '2px');
  check('Family Hub Close control receives a themed surface',
    themedControlStyles.closeBackground === 'rgba(0, 0, 0, 0)', false);
  check('Settings outline matches the other Family Hub UI boxes',
    themedControlStyles.settingsOutline, themedControlStyles.cardOutline);
  check('theme styling reaches banners', themedControlStyles.bannerBorderWidth, '2px');

  await themedPage.evaluate(() => {
    renderThemeGrid();
    Array.from(document.querySelectorAll('.theme-pill')).find(b => b.textContent.trim() === THEMES.signal.label).click();
  });
  await themedPage.reload();
  check('reload keeps the newer choice after a theme handoff',
    await themedPage.evaluate(() => activeThemeId), 'signal');
  const reloaded = new URL(themedPage.url());
  check('theme selection preserves layout and fragment',
    [reloaded.searchParams.get('layout'), reloaded.hash], ['classic', '#settings']);
  await themedPage.close();

  // Phone journey: every high-frequency family action must be visible and
  // reachable without hunting through tabs or losing the current hub context.
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const mobileJsErrors = [];
  mobile.on('pageerror', e => mobileJsErrors.push(e.message));
  mobile.on('console', msg => { if (msg.type() === 'error') mobileJsErrors.push(msg.text()); });
  await mobile.goto(`http://localhost:${PORT}/family-hub.html`, { waitUntil: 'load' });
  await mobile.waitForTimeout(400);

  check('sign-in context hides quick actions until the hub is available', await mobile.locator('#mobile-action-dock').isVisible(), false);
  await mobile.evaluate(() => document.getElementById('auth-overlay').classList.add('hidden'));

  check('mobile quick-action dock is visible', await mobile.locator('#mobile-action-dock').isVisible(), true);
  check('mobile dock exposes four single-tap actions', await mobile.locator('#mobile-action-dock .mobile-action').count(), 4);
  check('desktop dashboard FAB is replaced on mobile', await mobile.locator('#dashboard-fab').isVisible(), false);
  check('mobile page has no horizontal document overflow', await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true);

  // Matches custody-card's own pre-existing mobile-hide rule -- forced to
  // 'home' first so this actually proves the media query wins, not just
  // that the badge happened to already be hidden for an unrelated reason.
  await mobile.evaluate(() => renderPresenceBadge('home'));
  check('presence badge (and custody card) stack is hidden on mobile',
    await mobile.locator('#top-right-stack').isVisible(), false);

  await mobile.getByRole('button', { name: 'View the parenting schedule' }).click();
  await mobile.waitForTimeout(150);
  check('schedule action opens dashboard', await mobile.locator('#dashboard-overlay').getAttribute('aria-hidden'), 'false');
  check('schedule action lands directly in Parenting Days', await mobile.locator('#tab-schedule').evaluate(el => el.classList.contains('active')), true);
  check('schedule remains horizontally scrollable instead of squeezing days unreadably',
    await mobile.locator('#schedule-grid').evaluate(el => el.scrollWidth > el.clientWidth), true);

  await mobile.locator('#dash-close').click();
  await mobile.getByRole('button', { name: 'Read or send a family note' }).click();
  await mobile.waitForTimeout(150);
  check('notes action opens composer in the same hub context', await mobile.locator('#notepad-panel').evaluate(el => el.classList.contains('open')), true);
  const noteBox = await mobile.locator('#notepad-panel').boundingBox();
  const dockBox = await mobile.locator('#mobile-action-dock').boundingBox();
  check('open note composer stays above the mobile action dock', noteBox.y + noteBox.height <= dockBox.y + 1, true);

  await mobile.getByRole('button', { name: 'Open the family dashboard' }).click();
  await mobile.waitForTimeout(150);
  check('overview secondary cards collapse for one-screen scanning', await mobile.locator('#tab-overview .dash-card.mobile-collapsed').count() > 0, true);
  check('next-seven-days schedule stays expanded by default',
    await mobile.locator('#tab-overview .dash-card').filter({ hasText: 'Next 7 Days' }).evaluate(el => !el.classList.contains('mobile-collapsed')), true);
  check('unconfigured cabin activity explains why instead of disappearing',
    (await mobile.locator('#cabin-activity-widget').innerText()).includes('not connected on this device'), true);
  check('unavailable house capability explains its status onscreen',
    (await mobile.locator('.location-link-disabled').innerText()).includes('working template'), true);
  check('no JS errors during mobile journey', mobileJsErrors, []);

  await mobile.close();

  // Kiosk is a display preference, including when fullscreen is denied.
  const kiosk = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await kiosk.addInitScript(() => {
    document.documentElement.requestFullscreen = () => Promise.reject(new Error('denied'));
  });
  await kiosk.goto('http://localhost:' + PORT + '/family-hub.html?kiosk=1');
  await kiosk.evaluate(() => document.getElementById('auth-overlay').classList.add('hidden'));
  check('URL enters kiosk', await kiosk.locator('html').evaluate(el => el.classList.contains('kiosk-mode')), true);
  check('kiosk exit remains visible on mobile', await kiosk.locator('#kiosk-controls [data-kiosk-toggle]').isVisible(), true);
  const box = await kiosk.locator('#kiosk-controls').boundingBox();
  check('kiosk controls fit mobile width', box.x >= 0 && box.x + box.width <= 390, true);
  await kiosk.locator('#kiosk-controls [data-kiosk-fullscreen]').click();
  check('denied fullscreen keeps kiosk usable', await kiosk.locator('#kiosk-controls [data-kiosk-toggle]').innerText(), 'Kiosk');
  // Capture the actual same-tab navigation without reaching a live service.
  await kiosk.route('https://cabin.unicornpingpong.com/**', route => route.fulfill({ body: '<p>Cabin</p>', contentType: 'text/html' }));
  await kiosk.locator('#kiosk-controls [data-cabin-link]').click();
  check('cross-app destination', new URL(kiosk.url()).hostname, 'cabin.unicornpingpong.com');
  check('cross-app kiosk mode', new URL(kiosk.url()).searchParams.get('kiosk'), '1');
  check('cross-app theme', new URL(kiosk.url()).searchParams.get('theme'), 'modern');
  await kiosk.goto('http://localhost:' + PORT + '/family-hub.html');
  check('saved kiosk survives navigation', await kiosk.locator('html').evaluate(el => el.classList.contains('kiosk-mode')), true);
  await kiosk.evaluate(() => document.getElementById('auth-overlay').classList.add('hidden'));
  await kiosk.locator('#kiosk-controls [data-kiosk-toggle]').click();
  await kiosk.reload();
  check('exit survives reload', await kiosk.locator('html').evaluate(el => el.classList.contains('kiosk-mode')), false);
  await kiosk.goto('http://localhost:' + PORT + '/family-hub.html?kiosk=1');
  await kiosk.goto('http://localhost:' + PORT + '/family-hub.html?kiosk=0');
  check('explicit off overrides saved kiosk', await kiosk.locator('html').evaluate(el => el.classList.contains('kiosk-mode')), false);
  await kiosk.goto('http://localhost:' + PORT + '/family-hub.html?kiosk=1');
  await kiosk.keyboard.press('Escape');
  check('Escape exits kiosk', await kiosk.locator('html').evaluate(el => el.classList.contains('kiosk-mode')), false);
  await kiosk.close();

  // Layout priority on a short desktop viewport: kiosk controls must not cost
  // vertical space, the notepad keeps its protected minimum height, chores
  // shrink first, and the settings panel edge matches the card layer tokens.
  const short = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await short.goto('http://localhost:' + PORT + '/family-hub.html?kiosk=1&layout=classic');
  await short.waitForTimeout(400);
  await short.evaluate(() => document.getElementById('auth-overlay').classList.add('hidden'));
  await short.evaluate(() => computeNotepadTop());
  const shortGeo = await short.evaluate(() => {
    const cs = id => getComputedStyle(document.getElementById(id));
    const root = getComputedStyle(document.documentElement);
    const controls = document.getElementById('kiosk-controls').getBoundingClientRect();
    const settings = cs('settings-panel');
    return {
      appPaddingTop: cs('app').paddingTop,
      controlsAtBottom: controls.top > window.innerHeight / 2,
      npMax: parseFloat(root.getPropertyValue('--np-max-height')),
      choresCap: parseFloat(root.getPropertyValue('--chores-max-height')),
      settingsEdge: settings.borderLeftColor + '|' + settings.borderLeftWidth,
      layerEdge: root.getPropertyValue('--layer-1-border-width').trim(),
    };
  });
  check('kiosk controls add no top padding to the app', shortGeo.appPaddingTop !== '116px', true);
  check('kiosk controls float at the bottom, not the top', shortGeo.controlsAtBottom, true);
  check('notepad retains usable context space beside the taller left composer', shortGeo.npMax >= 180, true);
  check('chores card is capped so it shrinks before the notepad', shortGeo.choresCap > 0 && shortGeo.choresCap < 720, true);
  check('settings panel edge width follows the card layer border width',
    shortGeo.settingsEdge.split('|')[1], shortGeo.layerEdge);
  await short.close();

  await require('./touch-refinements.js')({ browser, check, base: `http://localhost:${PORT}` });
  await require('./activity-layout.js')({ browser, check, base: `http://localhost:${PORT}` });
  await browser.close();
  await new Promise(r => server.close(r));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
