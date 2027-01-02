# One reviewed photo run

A draft stays on the PC. An ordinary send still allows ten files and 12 MiB of normalized images. A separate photo review can authorize **one exact sequence**, not a larger upload, a provider fallback, or permission for future turns.

- Allow 11–500 normalized images in draft order, at most 200 MiB total. Fill each request up to ten images or 12 MiB, whichever comes first. A single oversized photo blocks the review. The question is limited to 4 KiB of UTF-8 text.
- Bind the one-use, five-minute preview to the chat, ordered file IDs and content digests, question, connection, model, context, effort and request ranges. A connection change also revokes the in-memory generation. No credential is part of the receipt.
- Send the question with each group, never paths, thumbnails, prior turns, personal context or tools. Require a complete stream and one numbered note per photo. Send **one** final text request with that question and those notes. Each request may be billed, even if interrupted.
- Keep one request in flight. Each has a two-minute timeout, no redirects, retries or automatic recovery. Stop, receipt mismatch, unconfirmed output, size limit or revocation ends the run. A partially sent request may have reached the provider. A count is confirmation of returned notes, not proof of their accuracy.
- Use high detail with a conservative 10,000-token reserve per image (longest dimension at most 2048 pixels), plus the question, 4096 tokens of framing headroom and up to 8192 completion tokens per read. Reserve 16,384 completion tokens for the final answer. Use UTF-8 bytes as an upper bound for text tokens and cap effective context at the lower of the configured size and 200,000. Stop rather than truncate notes or add requests.

## Desktop review

In Chat, add a question and a photo-only selection. **Review batches** shows the saved connection, provider, model, host, exact question and a disclosure of every numbered range. **Cancel** revokes the review without sharing anything. **Send all N requests** approves the reads and the text synthesis together. The progress ring counts returned notes; the text shows the group in flight. The ordinary Send button is still unavailable for an oversized draft.

The chat records local-only turns, not a continuation bookmark. Before each dispatch the saved receipt reflects the previous acknowledged count and the next uncertain range. A new opening does not replay an interrupted run. Only a complete final answer can resolve numbered photo links against its own adjacent reviewed set. On Stop, read failure or a declined synthesis, confirmed notes remain in the chat when available.

## If the final answer is declined

The photo review never lets a second service see the images. If you enabled **Provider relay** and the first service explicitly declines the final text request, Pagoda may offer a separate review. Check the destination, instructions, question and numbered notes. The notes can contain private details from your photos.

**Share once** sends that text for one more answer, which may cost money. Another service needs a new review. **Cancel** keeps the confirmed notes in chat without sharing them. An interrupted image batch or an uncertain reply never triggers this offer.

## Capability check

Photo batches work with any connection whose model reads images, with web search off: OpenAI GPT-4o, GPT-4.1, GPT-5 and later, Claude, Gemini, Mistral's Pixtral and recent Small, Medium and Large models, Llama 4 on Groq, Grok 4, the same families through OpenRouter, and vision models on Ollama, LM Studio or another local server (names with "vision", "vl", LLaVA, Gemma 3, MiniCPM-V, Moondream and similar). Pagoda goes by the model's name, so a model it doesn't recognize is left out. If a recognized model turns out not to read images, the first group fails with the provider's own message and nothing else is sent.

OpenAI's own endpoint gets strict structured output and high-detail images. Other servers are asked for the same JSON notes in words, and Pagoda reads the one JSON object in the reply. If any photo's note is missing, the run stops there, as before. Context is planned at 10,000 tokens per image on OpenAI and 6,000 elsewhere; set the connection's context size if your local model has a small window.

`npm test -- test/photo-batches.test.ts` uses only synthetic inputs and an in-process fake transport. It checks ordering, request counts, budget limits, cancellation, revocation, partial results, and a 200-photo run with 20 reads and one text request. It does not test a live account.
