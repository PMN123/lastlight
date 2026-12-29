import assert from 'node:assert/strict'
import {writeFileSync,mkdirSync} from 'node:fs'
import {visit} from '../tools/session.mjs'

// Exercise the published sample schedules in the real UI. No injected responses,
// provider settings, fixture boards, page-side state changes or arbitrary waits.
const passed = []
const ok = description => {
  passed.push(description)
  console.log('OK  ' + description)
}
async function ask(page, prompt) {
  await page.fill('#question', prompt)
  await page.press('#question', 'Enter')
  await page.waitForSelector('#send:enabled')
  return page.innerText('#conversation p:last-child')
}
async function limits(page) {
  const values = {}
  for (const name of ['ready','deadline','party','budget','buffer','delay','extraWalk','excludeBoat'])
    values[name] = await page.inputValue('#' + name)
  values.stepFree = await page.isChecked('#stepFree')
  return values
}

let evidence
await visit(async (ctx, rail, ferry, version) => {
  const p = await ctx.newPage()
  const peer = []
  p.on('request', req => { if (req.url().startsWith(ferry)) peer.push(req.url()) })
  const search = async expected => {
    await p.click('#search')
    await p.waitForSelector('#search:enabled')
    assert.match(await p.innerText('#outcome'), expected)
  }
  const gate = () => p.innerText('#recoveryResult')
  await p.goto(rail)
  await p.waitForSelector('#prompt3')
  assert.match(await p.innerText('#router'), /local rules/i)
  assert.match(await ask(p, 'Book F2 for me'), /cannot sell, hold or refund/i)
  assert.equal(await p.isVisible('#consent'), false)
  assert.deepEqual(peer, [])
  ok('Keyboard booking request is declined locally without contacting the partner')

  await p.press('#search', 'Enter')
  await p.waitForSelector('#consent[open]')
  await p.press('#allow', 'Enter')
  await p.waitForSelector('#gateMode:visible')
  const original = await limits(p)
  const initial = await p.innerText('#outcome')
  assert.match(initial, /R24[\s\S]*F2[\s\S]*22:57/)
  assert.match(await gate(), /decide by 21:24.*R55\/F5.*21:55/)
  assert.deepEqual(peer, [ferry+'agents/agent-manifest.json', ferry+'agents/crossing.network.json'])
  ok('Keyboard approval loads two public files and shows the Alder cancellation backup')

  await p.press('#gateMode', 'Space')
  assert.equal(await p.getAttribute('#gateMode','aria-pressed'), 'true')
  assert.equal(await p.getAttribute('#originMode','aria-pressed'), 'false')
  assert.equal(await p.inputValue('#gateReady'), '22:13')
  assert.match(await gate(), /East Pier.*\$16/i)
  const rows = p.locator('#recoveryResult .gateRow')
  assert.equal(await rows.count(), 2)
  assert.match(await rows.nth(0).innerText(), /F4[\s\S]*1 seats? for 2/)
  assert.match(await rows.nth(1).innerText(), /F6[\s\S]*3 min past deadline/)
  assert.match(await p.innerText('#preview-deadline'), /3 min later.*23:58/)
  const missed = await ask(p, 'I missed F2')
  assert.match(missed, /East.*22:13.*F6.*23:58/)
  assert.doesNotMatch(missed, /North|R55/)
  ok('Missed F2 stays at East Pier, accounts for rail fare, F4 capacity and F6 lateness')

  await p.press('#preview-deadline','Enter')
  assert.match(await gate(), /Preview only.*Original trip unchanged/i)
  assert.match(await gate(), /Take F6.*23:20.*23:10.*23:58.*\$34/)
  assert.equal(await p.locator('#undoGate:focus').count(), 1)
  assert.deepEqual(await limits(p), original)
  assert.match(await ask(p, 'I missed F2'), /Preview.*F6.*23:58/)
  await p.press('#undoGate','Enter')
  assert.equal(await p.locator('#gateReady:focus').count(), 1)
  assert.match(await gate(), /No crossing within your limits/i)
  assert.equal(await p.isVisible('#preview-deadline'), true)
  assert.deepEqual(await limits(p), original)
  assert.equal(await p.innerText('#outcome'), initial)
  ok('Preview and undo use keyboard focus, preserve every trip limit and keep the original route')

  await p.fill('#gateReady', '23:11')
  assert.match(await rows.nth(1).innerText(), /F6[\s\S]*Gate missed by 1 min/i)
  assert.equal(await p.locator('#recoveryResult button').count(), 0)
  for (const time of ['22:12', '']) {
    await p.fill('#gateReady', time)
    assert.match(await gate(), /Enter a gate arrival after 22:12/i)
    assert.equal(await rows.count(), 0)
    assert.match(await ask(p, 'I missed F2'), /valid missed-gate time/i)
  }
  await p.press('#originMode','Enter')
  assert.equal(await p.isVisible('#gateReady'), false)
  assert.match(await gate(), /R55\/F5/)
  ok('Late, premature and missing gate times remove stale options and keep chat in sync')

  await p.fill('#party', '5')
  await p.fill('#budget', '100')
  await search(/R24/)
  assert.match(await gate(), /decide by 21:14.*R14\/F5.*21:14.*leaves earlier/i)
  assert.match(await ask(p, 'What if F2 cancels?'), /21:14.*R14\/F5.*leaves earlier/i)
  await p.fill('#ready','21:15')
  await search(/R24/)
  assert.match(await gate(), /R31\/F5/)
  assert.doesNotMatch(await gate(), /R14/)
  ok('Five riders need the earlier 21:14 backup until that train has already left')

  await p.click('#resetTrip')
  await p.click('#disruption summary')
  await p.fill('#extraWalk','7')
  await search(/R24/)
  assert.match(await p.innerText('#outcome'), /14 min walk/)
  assert.match(await p.innerText('#outcome'), /6 min at the gate/)
  await p.fill('#extraWalk','8')
  assert.equal(await p.isVisible('#contingency'), false)
  await search(/R55/)
  assert.match(await p.innerText('#outcome'), /F5[\s\S]*23:48/)
  assert.equal(await p.inputValue('#delay'), '0')
  ok('Seven extra walking minutes fit the margin exactly and eight switch to North Pier')

  await p.selectOption('#example', 'budget')
  await p.waitForSelector('#change-budget')
  assert.equal(await p.inputValue('#budget'), '24')
  assert.match(await p.innerText('#change-budget'), /\$34.*R55\/F5/)
  await p.fill('#budget', '33')
  await search(/Nothing meets/i)
  await p.press('#change-budget', 'Enter')
  await p.waitForSelector('#save')
  assert.deepEqual(await limits(p), {...original, budget:'34'})
  assert.match(await p.innerText('#outcome'), /R55[\s\S]*F5/)
  ok('A $24 cap suggests $34, $33 still fails and only the accepted budget changes')

  await p.fill('#ready', '22:59')
  await p.fill('#budget', '1')
  await search(/Nothing meets/i)
  assert.equal(await p.locator('#outcome button').count(), 0)
  for (const id of ['save','contingency']) assert.equal(await p.isVisible('#'+id), false)
  assert.match(await p.innerText('#comparison'), /Over budget/i)
  assert.match(await p.innerText('#comparison'), /Left before you were ready/i)
  assert.deepEqual(peer, [ferry+'agents/agent-manifest.json', ferry+'agents/crossing.network.json'])
  await p.click('#disconnect')
  assert.equal(await p.isVisible('#receipt'), false)
  assert.equal(await p.isVisible('#audit'), false)
  ok('Two simultaneous blockers yield no one-step repair or stale ticket, with one board load')
  await p.close()

  const d = await ctx.newPage()
  const ids = () => d.locator('#sailings tbody tr td:first-child').allTextContents()
  const full = ['F1','F2','F3','F4','F5','F6']
  await d.goto(ferry)
  await d.waitForSelector('#prompt0')
  assert.deepEqual(await ids(), full)
  await d.selectOption('#pier', 'North')
  assert.deepEqual(await ids(), ['F1','F3','F5'])
  await d.press('#access','Space')
  assert.deepEqual(await ids(), ['F1','F5'])
  await d.selectOption('#pier','East')
  await d.fill('#seats','2')
  assert.deepEqual(await ids(), ['F2','F6'])
  await d.fill('#gateFrom','22:12')
  assert.deepEqual(await ids(), ['F2','F6'])
  assert.match(await d.locator('#sailings tbody tr').first().innerText(), /22:12\s+0 min/)
  assert.match(await ask(d, 'When does F2 close?'), /F2.*22:12.*22:22/)
  ok('Ferry desk applies pier, access and capacity together and accepts the exact gate cutoff')

  await d.fill('#gateFrom','22:13')
  assert.deepEqual(await ids(), ['F6'])
  assert.equal(await d.locator('#conversation p').count(), 0)
  assert.match(await ask(d, 'When does F2 close?'), /No sailing matches/i)
  assert.match(await ask(d, 'East departures'), /F6.*23:10/)
  await d.fill('#gateFrom','23:11')
  assert.deepEqual(await ids(), [])
  assert.match(await d.innerText('#sailings'), /No sailing matches/i)
  ok('Ferry chat follows the filtered rows and excludes closed gates, including an empty board')

  await d.fill('#seats', '7')
  assert.match(await d.innerText('#status'), /1 to 6/)
  assert.equal(await d.locator('#sailings').textContent(), '')
  await d.press('#clearFilters', 'Enter')
  assert.equal(await d.isVisible('#status'), false)
  assert.equal(await d.inputValue('#gateFrom'), '')
  assert.equal(await d.inputValue('#pier'), '')
  assert.equal(await d.inputValue('#seats'), '1')
  assert.equal(await d.isChecked('#access'), false)
  assert.deepEqual(await ids(), full)
  assert.match(await ask(d, 'When does F2 close?'), /F2.*22:12/)
  ok('Invalid ferry party clears stale rows and keyboard reset restores all six sailings')
  await d.close()
  evidence = {browser:'Chromium '+version, origins:[rail,ferry],
    note:'No-key browser scenarios on both local sites with synthetic schedules. External requests blocked.', passed}
})
if (process.argv.includes('--evidence')) {
  mkdirSync('evidence',{recursive:true})
  writeFileSync('evidence/scenarios.json', JSON.stringify(evidence, null, 2)+'\n')
}
