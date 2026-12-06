# Voice router

Checks the Named Talk worker's fast-model answer route ([`voiceRouter.ts`](../../apps/livekit-agent/src/voiceRouter.ts)): given a spoken question and the server's `now` map, the model must answer from the map when the map states the fact, and hand off when it does not. The run goes through the real router, so the rule pre-gate and the code that verifies cites, freshness and confidence all apply.

## Run

```sh
cd evals
pnpm voice-router --out runs/router
pnpm voice-router --out runs/router-qwen --base-url http://127.0.0.1:8080/v1 --model qwen3-1.7b --case what-model
```

- It targets an OpenAI-compatible endpoint. The defaults are the worker's: `T3_VOICE_ROUTER_LLM_URL` (else local Ollama at `http://127.0.0.1:11434/v1`) and `T3_VOICE_ROUTER_LLM_MODEL` (else `qwen3:1.7b`). `--base-url` and `--model` override them.
- Point it at a local model. The router is meant to run on one, and a hosted endpoint costs money per call.
- Flags: `--case <id>` (repeatable), `--samples <n>` (default 3), `--timeout-ms <n>` (default the router's 1500 ms budget, so slow models fail as they would live).
- A case passes when most samples pass. `summary.md` gives passes, median latency and the reasons per case; `results.ndjson` has every decision.
- Cost: none on a local model. A full run is 21 short calls.

## Add a case

Add an entry to `cases.ts` with an `id`, a `source`, the spoken `text`, the map `sections` with their ages, and whether it must `answer` (with words the answer must mention) or `handoff`. Add a handoff control for every new answer case.
