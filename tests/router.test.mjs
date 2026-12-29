import test from 'node:test'
import assert from 'node:assert/strict'
import { chat } from '../site/router.mjs'

// Every test uses its own in-memory fetch transport. No provider is contacted.
const key = 'SYNTHETIC_visitor_401'
const base = 'https://api.openai.com/v1'
const offer = { name: 'read_board', description: 'Read the synthetic board.', parameters: {
  type: 'object', properties: { pier: { type: 'string' } }
} }
const op = (id, args = '{}', name = offer.name) => ({ id, type: 'function', function: { name, arguments: args } })
const json = message => Response.json({ choices: [{
  message, finish_reason: message.tool_calls ? 'tool_calls' : 'stop'
}] })
const event = (delta, finish_reason = null) => 'data: ' + JSON.stringify({
  choices: [{ delta, finish_reason }]
}) + '\r\n\r\n'
function sse(...events) {
  const bytes = new TextEncoder().encode(': hello\n\n' + events.join('') + 'data: [DONE]\n\n')
  return new Response(new ReadableStream({
    start(controller) {
      const width = bytes.length > 10000 ? 4096 : 3
      for (let i = 0; i < bytes.length; i += width) controller.enqueue(bytes.slice(i, i + width))
      controller.close()
    }
  }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } })
}
function run(options = {}) {
  return chat({ base, key, model: 'test/model', system: 'Use read_board.', prompt: 'Next sailing?',
    tools: [offer], dispatch: assert.fail, emit() {}, fetchImpl: assert.fail, ...options })
}

test('fragmented SSE tool call, UTF-8 reply, exact router and bounded history', async () => {
  const requests = [], calls = [], parts = []
  const reply = await run({
    base: 'https://openrouter.ai/api/v1',
    fetchImpl: async (url, init) => {
      requests.push([url, init])
      if (requests.length === 1) return sse(
        event({ role: 'assistant', content: null }),
        event({ tool_calls: [{ index: 0, ...op('c1', '{"pier":', 'read_') }] }),
        event({ tool_calls: [{ index: 0, function: { name: 'board', arguments: '"East"}' } }] }),
        event({}, 'tool_calls'))
      return sse(event({ content: 'East → ' }), event({ content: '22:00' }, 'stop'))
    },
    dispatch: async (...args) => { calls.push(args); return { depart: '22:00' } },
    emit: x => parts.push(x)
  })
  assert.equal(reply, 'East → 22:00')
  assert.equal(parts.join(''), reply)
  assert.ok(parts.length >= 2)
  assert.deepEqual(calls, [['read_board', { pier: 'East' }]])
  assert.equal(requests.length, 2)
  for (const [url, req] of requests) {
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions')
    assert.equal(req.credentials, 'omit')
    assert.equal(req.mode, 'cors')
    assert.equal(req.redirect, 'error')
    assert.equal(req.referrerPolicy, 'no-referrer')
    assert.equal(req.headers.Authorization, 'Bearer ' + key)
    assert.ok(!req.body.includes(key))
    const body = JSON.parse(req.body)
    assert.equal(body.stream, true)
    assert.deepEqual(body.tools, [{ type: 'function', function: offer }])
  }
  const history = JSON.parse(requests[1][1].body).messages
  assert.deepEqual(history.map(m => m.role), ['system', 'user', 'assistant', 'tool'])
  assert.deepEqual(history[2].tool_calls, [op('c1', '{"pier":"East"}')])
  assert.deepEqual(history.at(-1), { role: 'tool', tool_call_id: 'c1', content: '{"depart":"22:00"}' })
})

test('JSON fallback relays a safe tool failure without exception text', async () => {
  let history
  const reply = await run({
    fetchImpl: async (_, { body }) => {
      history = JSON.parse(body).messages
      if (history.length === 2) return json({ tool_calls: [op('c2')] })
      return json({ content: 'No schedule.' })
    },
    dispatch() { throw new Error('opaque ' + key) }
  })
  assert.equal(reply, 'No schedule.')
  assert.ok(JSON.parse(history.at(-1).content).error)
  assert.ok(!JSON.stringify(history).includes('opaque'))
})

test('reject credentials in prompts, split echoes, tool input or tool output', async () => {
  let requests = 0, output = '', dispatched = 0
  for (const [i, response] of [
    () => json({ content: 'should never run' }),
    () => sse(event({ content: 'echo SYNTHETIC_' }), event({ content: 'visitor_401' }, 'stop')),
    () => json({ tool_calls: [op('b', '{"pier":"\\u0053YNTHETIC_visitor_401"}')] }),
    () => json({ tool_calls: [op('c')] }),
    () => new Response(key, { status: 403 }),
    () => { throw new Error(key) }
  ].entries()) {
    await assert.rejects(run({
      prompt: i ? 'Show times.' : key, emit(t) { output += t },
      dispatch() { dispatched++; return { key } },
      fetchImpl: () => { requests++; return response() }
    }), e => !e.message.includes(key))
    assert.equal(requests, i)
  }
  assert.equal(dispatched, 1)
  assert.equal(output, 'echo ')
})

test('unknown, duplicate, malformed, excessive or interrupted calls fail before dispatch', async () => {
  let calls = 0
  for (const factory of [
    () => json({ tool_calls: [op('x'), op('x')] }),
    () => json({ tool_calls: [op('x'), op('y', '{}', 'unknown')] }),
    () => json({ tool_calls: [op('x', '[]')] }),
    () => json({ tool_calls: [op('x', '{')] }),
    () => json({ tool_calls: Array.from({ length: 9 }, (_, i) => op('i' + i)) }),
    () => sse(event({ tool_calls: [{ index: 0, ...op('x') }] })),
    () => sse(event({ content: 'x'.repeat(270000) }, 'stop')),
    () => json({ content: 'x'.repeat(16001) })
  ]) await assert.rejects(run({ fetchImpl: factory, dispatch() { calls++ } }))
  assert.equal(calls, 0)
})

test('exact destination, credentials and abort checked before any request', async () => {
  let n = 0
  for (const options of [
    { base: base + '/' }, { base: 'http://api.openai.com/v1' },
    { base: base + '.invalid' }, { key: '' }, { key: 'bad\nheader' },
    { signal: AbortSignal.abort(key) }, { model: 'bad\tmodel' },
    { tools: [offer, offer] }, { prompt: 'x'.repeat(8001) }
  ]) await assert.rejects(run({ ...options, fetchImpl() { n++ } }), e => !e.message.includes(key))
  assert.equal(n, 0)
})

test('six requests maximum and eight tool calls across the entire run', async () => {
  for (const width of [1, 2]) {
    let requests = 0, calls = 0
    await assert.rejects(run({
      fetchImpl() {
        requests++
        return json({ tool_calls: Array.from({ length: width }, (_, i) => op('c' + requests + '_' + i)) })
      },
      dispatch() { calls++; return { ok: true } }
    }))
    assert.deepEqual([requests, calls], width === 1 ? [6, 5] : [5, 8])
  }
})
