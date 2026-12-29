import assert from 'node:assert/strict'
import {visit} from './session.mjs'
await visit(async(ctx,a,b,version)=>{
  const page=await ctx.newPage()
  await page.goto(a)
  console.log('Chromium',version,'loaded',await page.title(),await page.locator('#status').innerText())
  await page.screenshot({path:'.work/home.png'})
  await page.click('#search')
  await page.click('#allow')
  await page.waitForSelector("#search:enabled")
  console.log(await page.locator('#outcome').innerText())
  await page.screenshot({path:'.work/trip.png'})
  assert.match(await page.locator('#outcome').innerText(),/22:57/)
})
