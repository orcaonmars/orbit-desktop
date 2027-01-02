# What the cost of a reply counts

Each reply has one line with its cost. Hover over it, or move to it with Tab, for the tokens
and what the figure means. Steps of a task are counted in the chat's total instead.

From the second reply on, expand **This chat** after the last one. Totals follow the selected
branch, not the entire account.
The list shows the last 30 recorded replies, newest first. Older token totals still count.
The coverage line tells you how many receipts included a token total and how many had a cost.
If a provider omits usage, that reply is marked unreported, not free.

- Each completed reply uses the provider's cumulative figures once. Input can include
  earlier messages and files sent again. Cached tokens are part of input, not an extra charge.
- Native search includes reported cache reads and writes, tool input and thinking tokens
  where applicable. Provider credits and dollar estimates are never added together.
- A hosted reply that was stopped or failed after it was sent shows **Cost unknown**, and so does
  a finished reply that needed an earlier request without a receipt. A plain refusal, such as a
  rate limit, or a service Pagoda never reached adds nothing.
- Discarded branches, summaries, setup checks and other unrecorded
  requests can still be billable. Check the provider's account page for actual charges.
  This panel doesn't read your subscription balance or send a second request.

## Pricing

[Gateway credits](https://openrouter.ai/docs/cookbook/administration/usage-accounting) come
directly from a reply, including a reported zero. [The rate table](../src/model-prices.ts)
uses standard paid token rates for exact direct model IDs. Sources checked December 16, 2026:
[Chat Completions](https://developers.openai.com/api/docs/pricing/),
[Messages](https://platform.claude.com/docs/en/about-claude/pricing) and
[Gemini](https://aistudio.google.com/docs/pricing). Rates are USD per million input,
cached input, output and, where supported, default 30-minute cache-write tokens.
Without cache counts, estimates assume uncached input. Free tiers, discounts, storage and
other fees can change the cost. Saved estimates retain the rates from that turn.

There is no dollar estimate for searches, subscriptions, custom or local endpoints, other
providers, unknown model IDs, inputs above 200,000 tokens or incomplete counts. When updating
rates, check each model page and run the receipt and provider tests; don't match by prefix.
