# Lastlight

Can two riders still make the last ferry after a train cancellation? Lastlight compares 27 train and ferry pairs across two simulated operators. It checks the walk to the gate, boarding cutoff, capacity, step-free access and combined fare.

## Try the local planner

Run `node serve.mjs` using Node.js 22 or later. No package installation, account or API key is needed for the default experience.

1. Open [the rail planner](http://127.0.0.1:47261/) and select **Check crossings**. Declining leaves the ferry site untouched. **Allow once** lets the planner read two public JSON files from the [ferry desk](http://127.0.0.1:47262/).
2. Compare the first train with the joint plan. R14 reaches the gate three minutes too late. The R24 and F2 connection reaches the destination at 22:57 for $40. Add eight minutes of delay to see the recommendation change.
3. Try **Missed F2** and inspect the **Network log**. Stop the server with Control-C. If the ports are busy, run `node serve.mjs 48121` and use the two printed addresses.

All schedules, passengers, fares and disruptions are invented. No booking is possible. The default planner works locally. Optional model settings can send prompts, tool results and an authorization header to a selected provider. Leave them off for offline use. Never enter credentials on an untrusted site.

## Verify

```sh
node --test tests/*.test.mjs
node tests/evaluate.mjs
```

The evaluation covers 22 synthetic cases. The tests compare the planner with a train-first baseline. With Playwright and Chromium installed, run `node tests/browser.mjs` for local browser checks. The optional reference test requires a separate [pinned upstream checkout](https://github.com/cognizant-ai-labs/agentic-web/tree/9bc4e49a8c566e33d4f05a604a19cc53696dad3c).

The app implements the published Agentic Web browser format. Its SVG artwork, browser runtime and fixtures are original. No upstream runtime or verifier is bundled. OpenAI Codex assisted with the design, code, tests, synthetic labels and documentation. Local checks establish neither live model behavior nor hosted conformance.
